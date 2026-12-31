import { useCallback, useEffect, useRef, useState } from 'react';
import { AppState } from 'react-native';
import { backend } from '../lib/api';
import type { Connection } from '../lib/readiness';
import { cache,isBuildings,refreshBuildings,refreshClosures,type BuildingCollection,type ClosureSnapshot } from '../services/campus';
import type { Cached } from '../services/cache';
export function useCampusData() {
  const [connection,setConnection]=useState<Connection>('idle');
  const [buildings,setBuildings]=useState<BuildingCollection['features']>([]);
  const [offline,setOffline]=useState(false);
  const [checkedAt,setCheckedAt]=useState<string|null>(null);
  const [closures,setClosures]=useState<ClosureSnapshot>({closures:[],configured:false,stale:true,checkedAt:null});
  const snapshot=useRef<Cached<BuildingCollection>|null>(null);
  const busy=useRef(false),alive=useRef(false);
  const refresh=useCallback(async(force=false)=>{
    if(busy.current)return;busy.current=true;
    try {
      if(force||!snapshot.current||Date.now()-Date.parse(snapshot.current.checkedAt)>300000) {
        const current=await refreshBuildings(snapshot.current);
        if(!alive.current)return;
        snapshot.current=current;setBuildings(current.data.features);setCheckedAt(current.checkedAt);
      }
      const restrictions=await refreshClosures();
      if(alive.current){setClosures(restrictions);setOffline(false);}
    } catch {if(alive.current){setOffline(true);setClosures(old=>({...old,stale:true}));}}
    finally {busy.current=false;}
  },[]);
  useEffect(()=>{
    alive.current=true;
    const unsubscribe=backend.subscribe(setConnection);
    const activate=()=>{void backend.foreground().catch(()=>{});};
    if(AppState.currentState==='background') backend.background();
    else activate();
    void (async()=>{
      const previous=await cache.read('buildings',isBuildings);
      if(!alive.current)return;
      if(previous){snapshot.current=previous;setBuildings(previous.data.features);setCheckedAt(previous.checkedAt);}
      await refresh(true);
    })();
    const timer=setInterval(()=>{if(AppState.currentState==='active')void refresh();},30000);
    const subscription=AppState.addEventListener('change',state=>{
      if(state==='background') backend.background();
      if(state==='active'){activate();void refresh(true);}
    });
    return()=>{alive.current=false;unsubscribe();backend.background();clearInterval(timer);subscription.remove();};
  },[refresh]);
  const retry=()=>{void backend.retry().then(()=>refresh(true)).catch(()=>{});};
  return {buildings,offline,checkedAt,closures,refresh,connection,retry,cancel:backend.cancel};
}
