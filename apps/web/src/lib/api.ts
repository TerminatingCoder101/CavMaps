import { transitMessage } from "@cavmaps/types";
const configuredUrl = process.env.NEXT_PUBLIC_API_URL;
if(process.env.NODE_ENV === "production" && (!configuredUrl || !configuredUrl.startsWith("https://"))) {
  throw new Error("Configure NEXT_PUBLIC_API_URL with your deployed HTTPS API.");
}
const API_URL = configuredUrl ?? "http://localhost:4000";

export async function apiGet<T>(path: string): Promise<T> {
  const res = await fetch(`${API_URL}${path}`);
  if (!res.ok) {
    throw new Error("Unable to load campus information. Please check your connection and try again.");
  }
  return res.json() as Promise<T>;
}

export async function apiPost<T>(path: string, body: unknown, signal?: AbortSignal): Promise<T> {
  const res = await fetch(`${API_URL}${path}`, {
    method: "POST",
    signal,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const data = (await res.json()) as T & { error?: string; code?: unknown };
  if (!res.ok) {
    const transit = !!body && typeof body === 'object' && 'mode' in body && body.mode === 'transit';
    const message = transit && transitMessage(data?.code);
    if (message) throw new Error(message);
    throw new Error(res.status === 404 && transit ? "No UTS trip found within the next two hours using nearby stops and at most one transfer. Try walking or check UVA’s tracker."
      : res.status === 503 ? "Current schedules or campus restrictions could not be checked. Please try again shortly."
      : "Unable to find a route. Check the locations and try again.");
  }
  return data;
}

export { API_URL };
