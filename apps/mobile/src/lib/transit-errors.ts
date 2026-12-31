export const transitMessages = {
  UTS_SCHEDULE_UNAVAILABLE: "The UTS schedule is missing or outdated. Check UVA service notices or try again later.",
  UTS_NO_DEPARTURES: "No UTS departures are scheduled in the next two hours. Check the schedule for later service.",
  UTS_OUTSIDE_HOURS: "Current time is outside today’s scheduled UTS hours. Check the schedule before traveling.",
  UTS_LIVE_UNAVAILABLE: "Live UTS updates are unavailable and no matching scheduled trip was found. Try again later.",
  UTS_NO_CONNECTION: "No UTS trip connects these locations within two hours using nearby stops and at most one transfer. Try another stop or travel mode.",
  UTS_CLOSURE: "A current closure blocks the available UTS itinerary. Try another stop or travel mode.",
  UTS_CLOSURES_UNAVAILABLE: "Current closure information is unavailable. Please try again shortly.",
} as const;

export function transitMessage(code: unknown) {
  return typeof code === "string" && Object.prototype.hasOwnProperty.call(transitMessages, code)
    ? transitMessages[code as keyof typeof transitMessages] : undefined;
}
