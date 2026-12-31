import { transitMessage } from "./transit-errors";
/** API base URL for Expo (iOS simulator → localhost; Android emulator → 10.0.2.2). */
import { Platform } from "react-native";
import Constants from "expo-constants";
import { validateApiUrl } from "../../config/api-url.cjs";
import { isDevice } from "expo-device";
import { createReadiness } from "./readiness";

function resolveApiUrl(): string {
  // Explicit URLs are used verbatim, including localhost for Android USB reverse.
  const configured =
    process.env.EXPO_PUBLIC_API_URL ||
    (Constants.expoConfig?.extra?.apiUrl as string | undefined);
  if (configured) return validateApiUrl(configured, !__DEV__);

  if (__DEV__) {
    // Metro's LAN host is also the Mac running our API. Never use a Metro
    // tunnel hostname: that tunnel would only forward Metro, not port 4000.
    const hostUri = Constants.expoConfig?.hostUri;
    if (hostUri) {
      const hostname = new URL(`http://${hostUri}`).hostname;
      if (!hostname.endsWith(".exp.direct") && !hostname.endsWith(".ngrok.io")) {
        const host =
          Platform.OS === "android" &&
          !isDevice &&
          (hostname === "localhost" || hostname === "127.0.0.1")
            ? "10.0.2.2"
            : hostname;
        return `http://${host}:4000`;
      }
    }
    return Platform.OS === "android" && !isDevice
      ? "http://10.0.2.2:4000"
      : "http://localhost:4000";
  }

  throw new Error("Set EXPO_PUBLIC_API_URL to your HTTPS API before building a release.");
}

export const API_URL = resolveApiUrl();
export const backend = createReadiness(API_URL);

const FRIENDLY = "Unable to load campus information. Please check your connection and try again.";

export async function apiRequest(path: string, init: RequestInit = {}): Promise<Response> {
  // Only the readiness probe retries. Dispatch each actual operation once.
  await backend.ensure(init.signal);
  if (init.signal?.aborted) throw new Error(FRIENDLY);
  const controller = new AbortController();
  const abort = () => controller.abort();
  init.signal?.addEventListener("abort", abort, {once:true});
  const timeout=setTimeout(abort, path === "/v1/route" ? 30000 : 15000);
  try { return await fetch(`${API_URL}${path}`, {...init, signal:controller.signal}); }
  catch {throw new Error(FRIENDLY);}
  finally {clearTimeout(timeout);init.signal?.removeEventListener("abort",abort);}
}
export async function apiGet<T>(path: string, signal?: AbortSignal): Promise<T> {
  const res=await apiRequest(path, { signal });
  if(!res.ok)throw new Error(FRIENDLY);
  return res.json() as Promise<T>;
}
export async function apiPost<T>(path:string,body:unknown,signal?:AbortSignal):Promise<T> {
  const res=await apiRequest(path,{method:"POST",signal,headers:{"Content-Type":"application/json"},body:JSON.stringify(body)});
  if(!res.ok) {
    // Only local messages: never render untrusted server/SQL/provider error text.
    const messages:Record<number,string>={400:"Choose valid campus locations.",404:"No route is available between these locations with the current restrictions.",429:"Too many requests. Please wait a moment and try again.",501:"UTS trip planning is not available yet.",503:"Current campus restrictions could not be checked. Please try again shortly."};
    if (path === '/v1/route' && res.status === 404 && body && typeof body === 'object' &&
        'mode' in body && body.mode === 'walk' && 'accessibility' in body) {
      const access = body.accessibility as {wheelchair?:boolean;avoidStairs?:boolean} | undefined;
      if (access?.wheelchair || access?.avoidStairs) throw new Error(
        'No connected stair-free path could be confirmed. Choose a building or a mapped walkway as your starting point.');
    }
    if (path === '/v1/route' && body && typeof body === 'object' && 'mode' in body && body.mode === 'transit') {
      const failure = await res.json().catch(() => null);
      const message = transitMessage(failure?.code);
      if (message) throw new Error(message);
      if (res.status === 404) throw new Error('No UTS trip was found in the next two hours with nearby stops and at most one transfer. Try walking or check the UTS route map.');
      if (res.status === 503) throw new Error('UTS schedule or campus closure information is unavailable. Try again shortly.');
    }
    throw new Error(messages[res.status] ?? FRIENDLY);
  }
  return res.json() as Promise<T>;
}
