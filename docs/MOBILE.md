# Running CavMaps locally and preparing store builds

## Start with your Mac browser

From the repository root:

```sh
npm install
npm run dev:api
# In a second terminal:
npm run dev:web
```

Open http://localhost:3000. Check http://localhost:4000/health if data is missing.
This runs the existing web UI, which differs from the native mobile UI. No tunnel,
phone, Xcode, or store account is needed. Processed campus data is already present;
run `npm run ingest` only if you need to regenerate it. Map tiles still need internet.

## Expo Go on your phone (recommended for local previews)

The public CavMaps app has no user accounts or login. Expo Go sign-in below is for
development only.

The mobile app uses Expo SDK 57, React Native, and TypeScript. Install an
SDK 57-compatible Expo Go from [expo.dev/go](https://expo.dev/go) on your phone.
Use Node.js 22.19+ LTS on your Mac. You do not need Xcode, Android Studio, or
an Apple Developer membership for Expo Go.

From the repository root, install both sets of dependencies once:

```sh
npm install
npm install --prefix apps/mobile
npm run login:mobile
```

Sign in to **the same Expo account** in the Expo Go app. Current Expo Go on a
physical iPhone requires matching CLI and app accounts; signing in on Android
also makes your development server easier to find.

Put your Mac and phone on the same private Wi-Fi network, then keep these two
terminals running:

```sh
# Terminal 1: API (also builds its shared packages)
npm run dev:api
```

```sh
# Terminal 2: Expo Go, using your Mac's LAN address
npm run dev:mobile
```

Scan the terminal QR code with the iPhone Camera app, or use Scan QR code in
Expo Go on Android. Accept local network and location permissions when prompted.
Saving a mobile source file refreshes the app automatically. Press `r` in the
Expo terminal to reload manually. Stop each server with Ctrl+C when finished.

The API defaults to the same host as Expo, on port 4000. Existing processed
campus data is included, so ingestion is not required just to preview the app.
Map tiles need internet access. Location works while the app is open; background
navigation would require a development build.

### Using the map interface

Search lives in the dark bottom sheet. Tap the search field to expand it, type a
campus place, then tap a result for directions. Drag the handle up for more room,
down to reveal the map, or tap the handle to expand/collapse it. The results stay
above the keyboard. Cancel returns to the previous place or campus suggestions.

The floating controls reset north, switch between 2D and a tilted 3D camera,
choose Explore or Satellite, and find your location. Satellite is the default;
3D building detail depends on the map provider's coverage. Libraries, Dining,
Parking, and UTS stops run campus searches. Recently viewed places last for the
current app session only.

To route without GPS, select your starting building, tap **Start here**, then
select a destination and tap **Directions**. Walk, Bike, Drive, accessible walking,
alternative routes, step previews, and foreground navigation share the same
sheet. Choose **UTS** for a schedule-based bus trip with walking legs and at most
one transfer. Bus itineraries show estimated arrival times and boarding steps;
GPS turn-by-turn navigation remains limited to walk/bike/drive.

Each route option has its own **Go** button to start that route. The blue location
dot includes a heading cone, and live buses have direction arrows. While browsing,
only the cone follows your heading; the location button recenters without enabling
auto-rotation. **Go** switches to a tilted navigation map, a large upcoming-turn
card, the following maneuver, and an estimated arrival/minutes/miles panel. GPS
automatically advances instructions as you walk. **Share ETA** opens the native
share sheet; **End** returns to your route options. Touching the map pauses camera
following; use **Recenter navigation** to resume. Arrival, End, permission denial,
and backgrounding stop heading-following. Sensor updates stop in the background.

Tap **UTS** beside Explore Grounds to browse route lines, live bus markers, and
stops. Tap a route, then a stop for live arrival predictions or **Walk to this stop**.
Buses and arrivals refresh every 15 seconds while the app is active. Offline route
geometry can be cached, but expired live positions and predictions are hidden.
Run `npm run ingest:gtfs` regularly and restart the local API afterward. See
[UTS feeds, database migration, and limitations](TRANSIT.md).

iOS panels use `expo-blur`, which is included in Expo Go. Android uses a dark
translucent surface over the native map. No custom native modules were added.

### If the app cannot connect

- If Expo reports a version mismatch, compare the app's SDK with the available
  Expo Go build at [expo.dev/go](https://expo.dev/go). This project uses SDK 57.
- If Expo asks you to log in, run `npm run login:mobile` and use that same account
  inside Expo Go.
- Open `http://<Mac-LAN-IP>:4000/health` in the phone's browser. If it does not
  return JSON with `ok: true`, check the API terminal, macOS firewall, local
  network permissions, and Wi-Fi connection. Find the Mac's IP in System
  Settings > Wi-Fi > Details > TCP/IP.
- If Expo selects the wrong network adapter, copy `apps/mobile/.env.example` to
  `apps/mobile/.env` and set `EXPO_PUBLIC_API_URL=http://<Mac-LAN-IP>:4000`.
  Restart Expo after changing it. `localhost` on a phone points to the phone.
- School Wi-Fi may isolate devices even on the same SSID. Use a personal hotspot
  or private Wi-Fi, or use the tunnel workflow below.
- To clear Metro's cache, run `npm run dev:mobile -- --clear`.

### Tunnel fallback

An Expo tunnel exposes the JavaScript development server only. Campus search,
buildings, and routing still need a reachable API. First deploy or separately
tunnel the API on port 4000, then set its HTTPS URL in `apps/mobile/.env`:

```dotenv
EXPO_PUBLIC_API_URL=https://your-api.example.com
```

Then start Expo with:

```sh
npm run dev:mobile:tunnel
```

Expo may prompt to install its `@expo/ngrok` tunnel helper the first time. Scan
the new QR code. Leave the API and any API tunnel running too. A tunnel for Metro
alone does not fix an "API offline" message.

## Stack and Expo Go compatibility

- **UI and device APIs:** React Native + Expo SDK 57 + TypeScript; foreground
  location uses `expo-location`. No custom native modules are required.
- **Maps:** `react-native-maps`, included in Expo Go. The default provider is
  Apple Maps on iOS and Google Maps on Android. No personal Maps API key is
  required inside Expo Go. Native Mapbox and `expo-maps` require a development
  build and are not used here.
- **Backend:** the existing Fastify API now supports Supabase-hosted PostGIS through a
  read-only server login. File-based previews work without credentials. No user
  authentication is implemented or required. See [Security and deployment](SECURITY.md)
  for migrations, database roles, import and HTTPS setup.
- **Routing:** the existing custom campus graph engine runs on the API server;
  the phone requests routes over HTTP. OSRM or GraphHopper could likewise run
  behind that API.
- **Transit:** official UVA GTFS supplies routes, ordered stops, calendars, shapes
  and frequency-based schedules. Public TransLoc endpoints supply live positions
  and arrivals through the API. No additional native module or API key is required.

## Simulators and optional native builds

For an iOS simulator, install full Xcode and an iOS runtime, then use
`npm run dev:ios`. For an Android emulator, install Android Studio and a virtual
device, then use `npm run dev:android`. These commands explicitly target Expo Go.
Keep `npm run dev:api` running in another terminal.

Only use a native build when you need functionality outside Expo Go. The existing
`npm run run:ios`, `npm run run:ios:device`, and `npm run run:android` commands
compile your own app and need the respective native build tools and signing.
After an SDK upgrade, generated native projects need regeneration before building.

Native Android builds need a Google Maps SDK for Android key for the basemap:
set `GOOGLE_MAPS_ANDROID_API_KEY` in `apps/mobile/.env` before compiling. Restrict
it to your package and signing certificate; native configuration changes require
rebuilding the app. iOS uses Apple Maps by default.

For Android USB, after installing your native app, you can forward both ports:

```sh
adb reverse tcp:8081 tcp:8081
adb reverse tcp:4000 tcp:4000
# Set EXPO_PUBLIC_API_URL=http://localhost:4000 in apps/mobile/.env, then:
npm run dev:mobile:local
```

Explicit API URLs are used verbatim. Without an override, an Android emulator
uses `10.0.2.2` for a localhost Metro host. iPhone USB installation alone does not
forward these ports; use a reachable network.

## Validation

Set `EXPO_PUBLIC_API_URL` to your deployed HTTPS API before a release export.

```sh
npm run typecheck:mobile
npm run test:mobile
npm run test:mobile -- --preset jest-expo/android
npm run build:mobile
npm run doctor:mobile
```

These check types, search/directions/control interactions with mocked native APIs,
iOS/Android JavaScript bundles, and Expo dependencies. They do
not replace testing the map, location permissions, and routing on a real phone.

## Store preparation (not yet published)

`apps/mobile/eas.json` provides simulator, internal preview, and production profiles.
Preview builds bundle JavaScript and do not need Metro, but need a reachable API:
set `EXPO_PUBLIC_API_URL` for every release/preview build. These are starter profiles; check current store submission requirements before release.

Before publishing:

- Check Expo SDK and store tooling requirements, then test on real iOS and
  Android devices before publishing.
- Choose identifiers you control. `edu.virginia.cavmaps` is currently a placeholder;
  confirm authorization before using university branding or identifiers.
- Deploy the API and processed campus data behind HTTPS. Set
  `EXPO_PUBLIC_API_URL` in the corresponding EAS build environment. Localhost and
  LAN addresses cannot serve store users. Public Expo variables ship in the app.
- Configure `GOOGLE_MAPS_ANDROID_API_KEY` in the build environment, with Maps SDK
  for Android enabled. Include the Play App Signing certificate restriction for
  Play-distributed builds (and the development certificate for local builds).
- Set up your Expo project, Apple Developer/App Store Connect account and Google
  Play Console account. Prepare icons, screenshots, privacy policy, location
  disclosures, and the applicable testing/review requirements.

Run from `apps/mobile` once those prerequisites are complete:

```sh
npx eas-cli@latest login
npx eas-cli@latest build:configure
npx eas-cli@latest build --platform all --profile production
# After reviewing the builds and completing the store listings:
npx eas-cli@latest submit --platform ios --latest
npx eas-cli@latest submit --platform android --latest
```

Production configuration rejects a missing HTTPS API URL and, for Android EAS
builds, a missing Maps key. Submission uploads builds; it does not complete store
review or release automatically. Google requires the first upload manually before
API submissions. Use TestFlight / Play internal testing before releasing publicly.

Security configuration, offline limitations and release checklist: [Security and deployment](SECURITY.md).

Official references:
- https://docs.expo.dev/more/expo-cli/
- https://docs.expo.dev/troubleshooting/expo-go-version-mismatch/
- https://docs.expo.dev/workflow/upgrading-expo-sdk-walkthrough/
- https://docs.expo.dev/deploy/build-project/
- https://docs.expo.dev/submit/android/

- https://docs.expo.dev/versions/latest/sdk/map-view/
- https://expo.dev/changelog/expo-go-57-login
## Background bus alerts on Render

1. Follow SECURITY.md to prepare and import PostGIS. Run `npm run db:migrate` with
   DATABASE_ADMIN_URL locally to apply migration 005. Create a separate non-owner
   login with a unique password and grant it only `cavmaps_reminders`. Keep
   the existing reader login separate.
2. Create a Render Blueprint from render.yaml (one paid always-on Starter web
   service). Supply DATABASE_URL (reader), REMINDER_DATABASE_URL (new login),
   TRUSTED_PROXY_CIDRS (trusted ingress only), and EXPO_ACCESS_TOKEN (enable
   enhanced push security in Expo). Use TLS-verifiable Postgres hostnames.
   Check /health and /v1/transit/catalog on the public HTTPS domain.
3. Link the mobile app to EAS and confirm extra.eas.projectId is set. Set
   EXPO_PUBLIC_API_URL to the Render HTTPS origin in preview and production.
   Configure APNs and Firebase v1 push credentials in EAS. For Android set
   GOOGLE_SERVICES_JSON as an EAS file variable containing google-services.json
   and configure GOOGLE_MAPS_ANDROID_API_KEY. Build a new preview binary.
4. On a physical phone schedule a live reminder, confirm “Live push”, lock the
   phone and check delivery. Expo Go and builds without EXPO_PUBLIC_BUS_PUSH=true
   retain local reminders. Existing local alarms stay local until recreated.

The API checks pending stops every minute, every 15 seconds inside five minutes,
and at the alert threshold. It uses the last estimate if live data disappears.
It removes tokens and selections five minutes after the ETA or after three hours,
whichever comes first. Include this retention in the beta privacy notice.
Push tickets indicate acceptance, not confirmed device delivery.

