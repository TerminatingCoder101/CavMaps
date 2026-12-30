"use client";
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { RouteOption } from "@cavmaps/types";
import { API_URL, apiPost } from "@/lib/api";
import { stepView, streetViewLink, updateProgress, RerouteGate, type Progress } from "../../../mobile/src/lib/navigation";
import styles from "./DirectionsPanel.module.css";
import { formatDistance } from "../../../mobile/src/lib/distance";

export function NavigationPanel({ route, onLocation, onRoutes }: { route: RouteOption; onLocation: (latitude: number, longitude: number) => void; onRoutes: (routes: RouteOption[], selectedId: string) => void }) {
  const abortReroute = useRef<AbortController | undefined>(undefined);
  const resumeAfterReroute = useRef(false);
  const rerouteGate = useRef(new RerouteGate());
  const [live,setLive]=useState(false);
  const [preview,setPreview]=useState(0);
  const [progress,setProgress]=useState<Progress>();
  const progressRef=useRef<Progress | undefined>(undefined);
  const [message,setMessage]=useState("");
  const [photo,setPhoto]=useState(false);
  const [photoError,setPhotoError]=useState(false);
  useEffect(()=>{setLive(resumeAfterReroute.current);resumeAfterReroute.current=false;setPreview(0);setProgress(undefined);progressRef.current=undefined;setPhoto(false);setMessage("");},[route]);
  useEffect(()=>{
    if (!live) return;
    if (!navigator.geolocation || !window.isSecureContext) { setMessage("Live location needs HTTPS on your phone, or localhost on your Mac. Preview remains available.");setLive(false);return; }
    let cancelled=false;

    let rerouting = false;
    let requestController: AbortController | undefined;
    async function maybeReroute(next: Progress, latitude: number, longitude: number) {
      if(rerouting || !rerouteGate.current.shouldReroute(next))return;
      requestController=new AbortController();
      abortReroute.current=requestController;
      const timeout=setTimeout(()=>requestController?.abort(),15000);
      rerouting=true;setMessage("Rerouting from your current location…");
      try {
        const destination=route.geometry.coordinates.at(-1);
        if(!destination)throw new Error("Missing destination");
        const response=await apiPost<{routes:RouteOption[]}>("/v1/route",{
          origin:{type:"Point",coordinates:[longitude,latitude]},
          destination:{type:"Point",coordinates:destination}, mode:route.mode,
          accessibility:route.accessibilityRequest, alternatives:true,
        },requestController.signal);
        if(cancelled || requestController.signal.aborted)return;
        if(!response.routes.length)throw new Error("No replacement route found");
        const selected=route.id.endsWith("-shortest") ? response.routes.find(r=>r.id.endsWith("-shortest")) ?? response.routes[0]! : response.routes[0]!;
        resumeAfterReroute.current=true;
        onRoutes(response.routes,selected.id);
      } catch {
        if(!cancelled)setMessage("Could not reroute. Keeping your route; will retry after 30 seconds while off route.");
      } finally {clearTimeout(timeout);rerouting=false;}
    }
    let lastFix=Date.now();
    const watch=navigator.geolocation.watchPosition(fix=>{
      if(cancelled) return;
      lastFix=Date.now();
      const next=updateProgress(route,{...fix.coords,longitude:fix.coords.longitude,latitude:fix.coords.latitude,accuracy:fix.coords.accuracy,timestamp:fix.timestamp},progressRef.current);
      progressRef.current=next;setProgress(next);
      if(!rerouting)setMessage(next.poorGps ? "GPS accuracy is low. Progress paused." : next.offRoute ? "Off route. Checking your location before rerouting…" : "");
      void maybeReroute(next,fix.coords.latitude,fix.coords.longitude);
      if(!next.poorGps) onLocation(fix.coords.latitude,fix.coords.longitude);
      if(next.arrived){setPreview(next.step);setLive(false);setMessage("You have arrived.");}
    }, error=>{if(!cancelled){setMessage(error.code===1 ? "Location permission denied. You can still preview the route." : "Location unavailable. Try again outdoors.");setLive(false);}}, {enableHighAccuracy:true,maximumAge:0,timeout:15000});
    const timer=setInterval(()=>{if(Date.now()-lastFix>15000)setMessage("Waiting for a fresh GPS signal. Progress paused.");},5000);
    const visibility=()=>{if(document.hidden){setLive(false);setMessage("Navigation paused. Tap Start when you return.");}};
    document.addEventListener("visibilitychange",visibility);
    return ()=>{cancelled=true;requestController?.abort();navigator.geolocation.clearWatch(watch);clearInterval(timer);document.removeEventListener("visibilitychange",visibility);};
  },[live,route,onLocation,onRoutes]);
  const index=live ? progress?.step ?? 0 : preview;
  const step=route.steps[index];
  const view=stepView(route,index);
  return <section className={styles.navigation} aria-label="Route navigation">
    <strong>{live ? "Live navigation" : "Route preview"} · Step {index+1}/{route.steps.length}</strong>
    <p>{step?.instruction}</p>
    {live && progress && <p>{formatDistance(progress.toNext)} to next step · {formatDistance(progress.remaining)} remaining</p>}
    <p role="status">{message}</p>
    <button className={styles.modeActive} onClick={()=>{
      if(live){abortReroute.current?.abort();resumeAfterReroute.current=false;setPreview(progress?.step ?? 0);setLive(false);setMessage("Navigation stopped.");}
      else {if(progressRef.current?.arrived){progressRef.current=undefined;setProgress(undefined);}setMessage(progressRef.current ? "Resuming location tracking…" : "Finding your location. Start near the beginning of the route.");setLive(true);}
    }}>{live ? "Stop navigation" : "Start navigation"}</button>
    {!live && <div className={styles.modes}>
      <button className={styles.mode} disabled={index===0} onClick={()=>setPreview(Math.max(0,index-1))}>Previous</button>
      <button className={styles.mode} disabled={index>=route.steps.length-1} onClick={()=>setPreview(Math.min(route.steps.length-1,index+1))}>Next step</button>
    </div>}
    {view.coordinate && <button className={styles.mode} onClick={()=>{setPhotoError(false);setPhoto(true);}}>View step picture</button>}
    {photo && createPortal(<dialog ref={node=>{if(node && !node.open)node.showModal();}} onCancel={()=>setPhoto(false)} className={styles.photoDialog} aria-label="Step picture">
      <p>{step?.instruction}</p><p>Nearby outdoor Street View · may differ from the path today</p>
      {view.coordinate && !photoError && <img width="640" height="320" style={{width:"100%",height:"auto"}} src={`${API_URL}/v1/street-view?lat=${view.coordinate[1]}&lon=${view.coordinate[0]}&heading=${view.heading}`} alt="Nearby Google Street View" onError={()=>setPhotoError(true)}/>}
      {photoError && <p>Picture unavailable here or Street View is not configured.</p>}
      <p translate="no" style={{color:"#5E5E5E",fontSize:14}}>Google Maps</p>
      {view.coordinate && <p><a href={streetViewLink(view.coordinate,view.heading)} target="_blank" rel="noreferrer">Open Street View in Google Maps</a></p>}
      <button className={styles.modeActive} onClick={()=>setPhoto(false)}>Back to directions</button>
    </dialog>,document.body)}
  </section>;
}
