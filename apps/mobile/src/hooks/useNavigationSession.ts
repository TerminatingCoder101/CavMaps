import { useCallback, useEffect, useRef, useState } from 'react';
import { AppState } from 'react-native';
import * as Location from 'expo-location';
import type { RouteOption } from '../lib/types';
import { apiPost } from '../lib/api';
import { updateProgress, RerouteGate, type Progress } from '../lib/navigation';

export function useNavigationSession({ route, onLocation, onRoutes, startToken, onStartHandled }: {
  route: RouteOption | undefined; onLocation: (latitude: number, longitude: number) => void;
  onRoutes: (routes: RouteOption[], selectedId: string) => void; startToken: number; onStartHandled: () => void;
}) {
  const abortReroute = useRef<AbortController | undefined>(undefined);
  const resumeAfterReroute = useRef(false);
  const rerouteGate = useRef(new RerouteGate());
  const [live, setLive] = useState(false);
  const [active, setActive] = useState(false);
  const [now, setNow] = useState(Date.now());
  const [preview, setPreview] = useState(0);
  const [progress, setProgress] = useState<Progress>();
  const [message, setMessage] = useState("");
  const progressRef = useRef<Progress | undefined>(undefined);
  useEffect(() => {
    setActive(resumeAfterReroute.current); setLive(resumeAfterReroute.current); resumeAfterReroute.current=false; setPreview(0); setProgress(undefined); progressRef.current = undefined; setMessage("");
  }, [route]);
  useEffect(() => {
    if (!startToken || !route) return;
    if (progressRef.current?.arrived) { progressRef.current = undefined; setProgress(undefined); }
    setMessage('Finding your location. Start near the beginning of the route.');
    setActive(true); setNow(Date.now()); setLive(true);
    onStartHandled?.();
  }, [startToken, onStartHandled]);
  useEffect(() => {
    if (!live || !route) return;
    const currentRoute = route;
    let cancelled = false;
    let subscription: Location.LocationSubscription | undefined;

    let rerouting = false;
    let requestController: AbortController | undefined;
    async function maybeReroute(next: Progress, latitude: number, longitude: number) {
      if(rerouting || !rerouteGate.current.shouldReroute(next))return;
      requestController=new AbortController();
      abortReroute.current=requestController;
      const timeout=setTimeout(()=>requestController?.abort(),15000);
      rerouting=true;setMessage("Rerouting from your current location…");
      try {
        const destination=currentRoute.geometry.coordinates.at(-1);
        if(!destination)throw new Error("Missing destination");
        const response=await apiPost<{routes:RouteOption[]}>("/v1/route",{
          origin:{type:"Point",coordinates:[longitude,latitude]},
          destination:{type:"Point",coordinates:destination}, mode:currentRoute.mode,
          accessibility:currentRoute.accessibilityRequest, alternatives:true,
        },requestController.signal);
        if(cancelled || requestController.signal.aborted)return;
        if(!response.routes.length)throw new Error("No replacement route found");
        const selected=currentRoute.id.endsWith("-shortest") ? response.routes.find(r=>r.id.endsWith("-shortest")) ?? response.routes[0]! : response.routes[0]!;
        resumeAfterReroute.current=true;
        onRoutes(response.routes,selected.id);
      } catch {
        if(!cancelled)setMessage("Could not reroute. Keeping your route; will retry after 30 seconds while off route.");
      } finally {clearTimeout(timeout);rerouting=false;}
    }
    let lastFix = Date.now();
    const timer = setInterval(() => { setNow(Date.now()); if (Date.now()-lastFix>15000) { setMessage("Waiting for a fresh GPS signal. Progress paused."); setProgress(old => old ? { ...old, poorGps: true } : old); } }, 5000);
    const appState = AppState.addEventListener("change", state => { if (state !== "active") { setActive(false); setLive(false); setMessage("Navigation paused. Tap Go on your route when you return."); } });
    void (async () => {
      try {
        const permission = await Location.requestForegroundPermissionsAsync();
        if (cancelled) return;
        if (permission.status !== "granted") throw new Error("Location permission is needed for live navigation. You can still preview steps.");
        subscription = await Location.watchPositionAsync({ accuracy: Location.Accuracy.High, distanceInterval: 2, timeInterval: 1000 }, fix => {
          if (cancelled) return;
          lastFix = Date.now(); setNow(Date.now());
          const next = updateProgress(currentRoute, { ...fix.coords, timestamp: fix.timestamp }, progressRef.current);
          progressRef.current = next; setProgress(next);
          if(!rerouting)setMessage(next.poorGps ? "GPS accuracy is low. Progress paused." : next.offRoute ? "Off route. Checking your location before rerouting…" : "");
          void maybeReroute(next,fix.coords.latitude,fix.coords.longitude);
          if (!next.poorGps) onLocation(fix.coords.latitude, fix.coords.longitude);
          if (next.arrived) { setPreview(next.step); setLive(false); setMessage("You have arrived."); }
        });
        if (cancelled) subscription.remove();
      } catch (error) {
        if (!cancelled) { setActive(false); setLive(false); setMessage(error instanceof Error ? error.message : "Could not start location tracking."); }
      }
    })();
    return () => { cancelled = true; requestController?.abort(); subscription?.remove(); clearInterval(timer); appState.remove(); };
  }, [live, route, onLocation, onRoutes]);
  const stop = useCallback(() => {
    abortReroute.current?.abort(); resumeAfterReroute.current = false;
    setPreview(progressRef.current?.step ?? 0); setLive(false); setActive(false); setMessage('Navigation stopped.');
  }, []);
  return { live, active, progress, preview, setPreview, message, now, stop };
}
export type NavigationSession = ReturnType<typeof useNavigationSession>;
