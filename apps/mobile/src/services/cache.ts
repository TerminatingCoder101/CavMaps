export interface Storage {getItem(key:string):Promise<string|null>;setItem(key:string,value:string):Promise<void>;}
export interface Cached<T> {data:T;checkedAt:string;etag?:string;}
/** Only public campus data belongs here. Routes/GPS fixes are deliberately not persisted. */
export function publicCache(storage:Storage,scope:string) {
  return {
    async read<T>(name:string,valid:(v:unknown)=>v is T):Promise<Cached<T>|null> {
      try {
        const raw=await storage.getItem(`campus:v1:${scope}:${name}`);
        if(!raw || raw.length>3000000)return null;
        const value=JSON.parse(raw) as Cached<unknown>;
        if(!valid(value.data)||!Number.isFinite(Date.parse(value.checkedAt))||Date.parse(value.checkedAt)>Date.now()+60000)return null;
        return {...value,data:value.data,etag:typeof value.etag==='string'?value.etag:undefined};
      } catch {return null;}
    },
    async write<T>(name:string,value:Cached<T>) {
      try {const json=JSON.stringify(value);if(json.length<=3000000)await storage.setItem(`campus:v1:${scope}:${name}`,json);} catch {/* Storage failure must not prevent online use. */}
    },
  };
}
