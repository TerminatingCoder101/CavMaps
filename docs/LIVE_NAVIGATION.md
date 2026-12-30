# Live navigation and step pictures

Choose a destination, request a route, then tap **Go** on the mobile route option
(**Start navigation** on web) and allow
location access. Start near the beginning of the selected route. The map follows
your location; the current instruction, distance to its end, and remaining route
distance update automatically. **Stop navigation** pauses guidance; **Go** resumes
progress on that route. Choosing a different route resets progress. Arrival ends
guidance. The blue location dot can still update while the mobile map is open.

While browsing on mobile, the location control only recenters: the blue cone
rotates with the phone, and the camera stays stationary. **Go** enters a dedicated
navigation view with a tilted map, an upcoming-maneuver banner, the following
instruction, estimated arrival time, minutes, and remaining miles. GPS advances
the instructions automatically; no manual step tapping is needed. The camera
follows heading only during active guidance. **End**, arrival, location denial,
and backgrounding stop that behavior. **Show route overview** or touching the map
pauses camera following; **Recenter navigation** restores it while guidance is live.
**Share ETA** opens the system share sheet with an estimate; it does not enable
continuous location sharing.
If the device cannot report a calibrated heading, the dot remains without a cone.
Live buses have direction arrows from the provider's reported heading.

For UTS, **Go** selects that itinerary and opens its boarding stop's live arrivals.
Close the stop card to return to the itinerary. UTS does not start GPS bus guidance.

**Previous / Next step** previews the route without GPS. **View step picture** opens
an optional nearby outdoor Street View image. An **Open Street View in Google Maps**
link works without an API key. Images are reference views, not a live camera feed;
Google may have no coverage on a campus path or inside a building.

## GPS behavior and testing

- Foreground only: switching apps/tabs pauses navigation. It does not track with
  the phone locked or provide spoken instructions.
- Accuracy worse than 35 meters or fixes older than 15 seconds pause progress.
- More than 35 meters away from the matched route corridor shows an off-route
  warning, followed by automatic rerouting after sustained accurate deviation.
- Matching is limited to 100 meters ahead of recorded progress to avoid skipping
  across looping or intersecting routes. A long interruption may require a new route.
- Web location requires HTTPS, except localhost on your Mac. A phone opening
  `http://<Mac-IP>:3000` can preview steps but generally cannot use live GPS. Use
  the native mobile app on the school-network/hotspot setup for phone testing.
- Indoor GPS can be unreliable. Building access remains approximate, as before.

Run `npm run test:navigation` for simulated GPS progress, arrival, off-route,
accuracy, route-loop matching, and mocked image-provider checks. Real-device
outdoor testing is still required. Browser and phone permission prompts cannot
be validated by these unit tests.

## Enable embedded Google Street View images

1. In Google Cloud, create/select a project, enable billing, and enable
   **Street View Static API**.
2. Create a server-side API key restricted to Street View Static API. On a deployed
   API, restrict its use to the server's outbound IP addresses. This is separate
   from the Android Maps SDK key.
3. Set `GOOGLE_STREET_VIEW_API_KEY` in the API process environment and restart it.
   The current API does not automatically load `.env` files: use your hosting
   platform's environment settings or export the variable in the terminal running
   `npm run dev:api`. Never prefix it with `EXPO_PUBLIC_` or `NEXT_PUBLIC_`, commit
   it, or paste it into chat.
4. Open one step picture to test. Missing configuration, missing coverage, quota
   errors, and provider failures fall back to the Google Maps link.

The server checks coverage metadata first, fetches an image only on demand, does
not persist image data, and returns `Cache-Control: no-store`. It limits requests
to the campus area and 30 requests/minute per server process. Before public
release, add authenticated/shared rate limits and configure Google API quotas
appropriate to your budget. This basic per-process limit is not an account-wide
billing cap. Some key configurations require signed URLs; URL signing is not
implemented in this first integration.

Retain Google's attribution (including attribution inside the uncropped image),
and provide the public Terms of Use and Privacy Policy required by Google before
release. Verify terms applicable to your account and billing region.

Official references:
- https://developers.google.com/maps/documentation/streetview/overview
- https://developers.google.com/maps/documentation/streetview/request-streetview
- https://developers.google.com/maps/documentation/streetview/policies

The native and web UIs share the pure navigation math in
`apps/mobile/src/lib/navigation.ts`; location subscriptions are platform-specific.
The image key is consumed only by `services/api/src/routes/street-view.ts`.

## Automatic rerouting and route choices

While navigation is active, three accurate off-route fixes spanning at least five
seconds trigger a new route from your current GPS position to the same destination.
Poor/stale GPS resets that detection. One request runs at a time, with a 15-second
client timeout and a 30-second cooldown between attempts. Stopping navigation,
changing routes, closing the panel, or leaving the app cancels pending work.
Failures retain the existing route and retry while you remain off route.

The replacement continues navigation automatically. A shortest-distance selection
stays shortest-distance; fastest or alternative selections reroute to the new
fastest route. Accessibility preferences are retained. The original manual start
building is cleared after rerouting. You can stop and select any replacement route.

Routes are listed in this order on web and mobile:
1. Fastest estimated travel time.
2. Shortest distance. If identical to fastest, this row explicitly says so.
3. Other distinct candidates, ordered by estimated travel time.

Local routing searches fastest and shortest objectives independently, then makes
two additional searches that penalize already-used segments. Walking can also
include an accessible candidate. These are bounded candidate searches on the
available snapped campus network, not an enumeration of every possible path.
Duplicate alternative geometries are removed. Selecting a different route stops
navigation; tap Go on mobile (Start on web) to use the selected route.

## Live driving traffic (optional TomTom integration)

Create a TomTom developer key with access to the Routing API and set the
server-only `TOMTOM_API_KEY` environment variable before starting the API. Never
put it in an `EXPO_PUBLIC_`/`NEXT_PUBLIC_` variable or commit it. As with the Street
View key, the API does not automatically load the root `.env` file.

Driving requests then ask TomTom for traffic-aware fastest routes and alternatives,
and make a separate shortest-distance request, departing now. Results display
TomTom attribution, delay, and the time checked. Traffic is refreshed when requesting
new directions or automatically rerouting; it is not a continuous traffic overlay
and does not automatically switch an on-route driver to a faster route.

Walking and cycling continue to use the campus graph. Traffic does not represent
sidewalk congestion. TomTom driving routes snap to roads; walking access between
building coordinates and those roads remains approximate. Parking is not reserved.

Without a key, when the provider fails, or when the per-process limit of 15 traffic
plans per minute is reached, the app returns local routes explicitly marked
**Live traffic unavailable · estimated time**. Each traffic plan makes two provider
requests. Configure account quotas and production authentication/shared limits
before public deployment. The integration has been tested with mocked provider
responses; real credentials, account terms, coverage, and road testing still need
verification.

Provider documentation:
https://docs.tomtom.com/routing-api/documentation/tomtom-maps/v1/calculate-route
