# Account-free campus navigation: security and deployment

CavMaps keeps its React Native/Expo app, map providers, Fastify API, routing engine,
and existing PostgreSQL/PostGIS schema. Normal users never create an account or
sign in. Expo Go's developer-account requirement is unrelated to the shipped app.

## Trust boundary

The mobile and web clients are public and untrusted. They call the public Fastify
API. The API uses a separate PostgreSQL login with membership in `cavmaps_reader`.
Supabase hosts PostgreSQL/PostGIS; it is not necessary to distribute a Supabase
key in the app. This retains the existing routing API and places request validation,
rate limits and paid provider proxies behind one boundary.

The API login cannot insert, update, delete or truncate campus tables. On startup,
the API rejects database-owner, superuser, BYPASSRLS, editor, schema-creator and
public-table writer connections. Database TLS verifies certificates. If Supabase
needs a custom CA, supply its downloaded certificate with `DATABASE_CA_FILE`.
Do not disable certificate checks or use a service-role key as an API credential.

`anon` and `authenticated` receive SELECT-only privileges and RLS policies on the
12 campus-data tables used by the API. Ordinary Supabase sign-in, if enabled in
the dashboard, does not grant editing privileges. Construction SELECT policies
return only notices whose start/end times include the current time. All 17
app tables have RLS enabled and forced; unused indoor and graph tables have no
public policy. Public READ includes only campus data; there are no user profiles,
saved-route tables or cloud location histories.

## Configure Supabase/PostGIS manually

1. Create a Supabase project you control. No cloud project has been created or
   changed by this implementation. Enable PostGIS and pg_trgm, or let the migrations
   create them with a sufficiently privileged owner. The SQL uses PostGIS in the
   `public` search path; if your existing project installs it under `extensions`,
   include that schema in the migration and login search paths.
2. Copy `.env.example` to `.env` on your trusted workstation. Set
   `DATABASE_ADMIN_URL` to the owner connection string obtained from Supabase.
   Use the direct connection or session pooler for migrations. Do not put this
   file or variable on the public API host.
3. Run `npm run db:migrate`. Migrations run in one transaction, record checksums
   in `private.schema_migrations`, and hold an advisory lock. Existing data that
   violates a constraint causes rollback. Resolve the source data rather than
   bypassing the checks. The existing `001_init.sql` is preserved.
4. In a trusted SQL session create two LOGIN roles with independently generated
   passwords: `cavmaps_api` and `cavmaps_importer`, both NOSUPERUSER, NOCREATEDB,
   NOCREATEROLE, NOBYPASSRLS. Grant `cavmaps_reader` to `cavmaps_api` and
   `cavmaps_editor` to `cavmaps_importer`. Use Supabase's role management/password
   interface; no password or admin token is provided in this repository.
5. Set `DATABASE_IMPORT_URL` to the importer login, then run `npm run db:import`.
   The import uses parameters, a transaction and a lock. It preserves OSM access
   and one-way tags, validates geometry/relationships in PostGIS, upserts the current
   data, and preserves absent rows for explicit administrator review. It does not
   invent closures, building associations, indoor maps, or transit schedules.
6. Set `DATABASE_URL` on the API host to the API login. Deploy the API with
   `NODE_ENV=production` behind an HTTPS ingress. Set `TRUSTED_PROXY_CIDRS` to the
   specific ingress ranges and ensure the upstream port is reachable only from
   that ingress. The ingress must overwrite forwarded headers. The API rejects
   production HTTP requests by default. Leave proxy trust unset for direct
   connections. For Render Free, use the exception below.
7. Set `CORS_ORIGIN` to the exact web origin(s), comma-separated. Mobile requests
   do not need browser CORS. CORS is not authorization.
8. In `apps/mobile/.env` or the EAS environment set `EXPO_PUBLIC_API_URL` to the
   deployed HTTPS API. Set `NEXT_PUBLIC_API_URL` for a production web build.
   Release mobile builds reject HTTP, loopback/private hosts, embedded credentials,
   and suspicious privileged `EXPO_PUBLIC_` variable names. iOS ATS remains enabled;
   Android release configuration disables cleartext. Development permits local HTTP.
9. For an Android native/EAS build, configure `GOOGLE_MAPS_ANDROID_API_KEY` with
   Maps SDK for Android enabled and restrictions for the app package, signing
   certificate and API. Use your own application identifiers. Expo Go does not
   require your own maps key. Apple Maps remains the iOS provider.

`EXPO_PUBLIC_SUPABASE_URL` and `EXPO_PUBLIC_SUPABASE_ANON_KEY` are intentionally
not required: this client accesses Supabase through the existing API. Never add a
service-role key, database password or admin credential to either public client.

### Render Free web service

Set the non-secret `RENDER_EDGE_TLS=true` only on the Free web service. Leave
`TRUSTED_PROXY_CIDRS` unset. The exception requires `NODE_ENV=production` and
[Render's runtime flags](https://render.com/docs/environment-variables)
`RENDER=true` and `RENDER_SERVICE_TYPE=web`. These flags do not identify the plan.
[Render redirects public HTTP and terminates TLS](https://render.com/docs/web-services).
[Free web services cannot receive private network traffic](https://render.com/docs/free).
Remove the opt-in and reassess ingress before changing plans, enabling private
access or moving hosts. Any direct HTTP connection would bypass edge TLS.

Fastify accepts internal HTTP including `GET /health` and keeps HSTS enabled.
Proxy trust is disabled in this mode even if CIDRs are configured. Client IPs
identify the immediate peer, so users may share rate limits. Health checks have
a separate rate limit. Reassess secure cookies and redirects before introducing
them because Fastify sees HTTP. PostgreSQL certificate verification is independent.

### Local database

A local Docker database is optional. Set `CAVMAPS_DB_PASSWORD` yourself, run
`npm run db:up`, and use the `cavmaps_owner` database owner to migrate and provision
reader/editor logins. Docker exposes port 5432 only on localhost. The API and
migration/import commands load the root `.env` in development. For cloud deployment,
inject server secrets through the hosting platform; never ship the workstation's
migration/import credentials.

## Private editing

No admin routes or admin UI are exposed by the API or mobile app. A future admin
application must authenticate and authorize administrators on its own trusted
server, then use a login granted `cavmaps_editor`. A normal `authenticated` Supabase
user is not an editor. Do not accept a role claim or a service key from the client.
Use MFA and restrict access to the admin hosting and database accounts.

The editor can SELECT/INSERT/UPDATE/DELETE the 12 public campus tables, subject to
constraints and RLS. It cannot create roles, change policies, truncate tables or
read/delete audit records. Eleven tables with primary record IDs have change triggers
that record timestamp, database login, table, operation and ID in
`private.audit_log`. Relation-table changes (`bus_route_stops`) are not individually
audited yet. Database owners remain trusted and can change policies/audit history;
ship logs to separate controlled storage if tamper-resistant audit retention is needed.

## Closures and freshness

Create official notices in the existing `construction` table through a trusted
editor connection. Supply a Polygon/MultiPolygon in SRID 4326, explicit travel
modes, severity, source, start/end timestamps and a public description. Invalid
geometry, coordinates, modes, date ranges and oversized text are rejected.
`severity='closed'` excludes intersections from graph routing. Other severities
are displayed as notices but do not block traversal. No sample closure is enabled.

The API refreshes active notices every 30 seconds and reads consistent campus
snapshots every five minutes. Clients refresh notices every 30 seconds while
active and on foregrounding. A change clears existing mobile directions so the
user requests a route using the new restrictions. Restriction data older than two
minutes causes the database-backed API to reject new routes with 503. Static
building browsing still works. A routing request checks the snapshot at request
start; this is not an instantaneous guarantee against changes during a trip.

Local file mode is available only outside production when `DATABASE_URL` is
unset. It does not claim to know current closures. Mobile displays a notice and
route responses carry a warning. Follow physical signs and closures in all modes.
Supabase Realtime is deliberately not enabled; bounded polling serves the current
feature without broad subscriptions or another client connection.

## Offline behavior and privacy

The app persists only public building geometry/names and the UTS route/stop/shape
catalog, with ETags and a
last-checked timestamp scoped to the API URL. A corrupt/unavailable cache does not
block online use. Cached buildings support local name search when the API fails.
Refreshes use conditional requests; static data is rechecked every five minutes.
The UI labels offline data, stale restrictions, and allows retry.

Basemap tiles depend on the map SDK's cache and connectivity. There is no guaranteed
offline map download or offline routing, and the initial install has no campus
cache until a successful load. Existing directions stay in memory, with a stale
restriction warning when connectivity fails. GPS fixes, route itineraries, live buses, arrival predictions and recent searches
are not persisted. GPS navigation is foreground only. GPS denial asks the user to
select a starting building instead of silently inventing an origin.

The API does not log request URLs/bodies or GPS coordinates. Server error messages
are generic, and developer failure logs use event names/request IDs instead of
raw SQL/provider errors. Optional TomTom and Street View requests necessarily send
coordinates to those providers. Configure privacy disclosures before store release.

## Abuse controls and operational limits

The API validates JSON types, enums, coordinates, IDs, search length and pagination;
rejects extra fields; caps request bodies at 8 KB; and limits requests to the campus
geographic area. Defaults per client IP per minute: general requests 120, search 60,
routing 20, Street View 10. Routing also has a global per-process cap of 60/minute.
Paid providers retain global per-process caps (15 traffic planning requests and
30 image requests/minute); one planning request can make multiple provider calls.
UTS public feed requests have an additional shared budget of 40 upstream calls per
minute, fixed HTTPS destinations, response-size limits, eight-second timeouts and
coalesced caches. Live API responses use `Cache-Control: no-store`. Clients cannot
choose upstream URLs. Timeouts bound provider waits. ETags, limits and in-memory snapshots reduce database
and transfer load. There is no anonymous reporting endpoint or campus write endpoint.

Limits are in-memory, per process; they reset on restart and do not coordinate
multiple replicas. Before scaling, enforce shared limits/quotas at the ingress and
provider account. Direct Supabase Data API reads, when enabled, bypass the Fastify
limiter; disable the Data API if it is not needed, or configure separate controls.
Ingress request limits, DDoS protection, database backups, monitoring and credential
rotation remain deployment responsibilities. OSM data is not verified accessibility
or emergency-routing guidance; driving lacks local turn restrictions, and indoor
routing remains unimplemented. UTS timetable estimates are distinct from live
arrival predictions and have explicit freshness and search limits; see [Transit](TRANSIT.md).

## Verification

- `npm test`: routing/navigation/API security tests plus actual PostgreSQL/PostGIS
  migration, RLS, write denial, role, audit, constraint and full campus import tests.
  The database tests use a disposable PGlite engine, not mocked SQL. They do not
  certify the permissions or network configuration of your hosted Supabase project.
- `npm run typecheck` and `npm run typecheck:mobile`.
- `npm run doctor:mobile`: Expo compatibility.
- `npm run build:mobile`: both platforms' JavaScript bundles. Set the real HTTPS
  API URL first. A reserved `.invalid` URL may be used explicitly for compilation
  tests only; never deploy a build made with that test URL.
- `npm run build`: workspace production build; set the real web HTTPS API URL.
- `npm audit` and `npm audit --prefix apps/mobile`.

Before release, verify the deployed reader login, Supabase Data API grants/RLS,
HTTPS ingress and rate limits, then exercise map rendering, GPS denial/grant,
walking/biking/driving, closure changes and offline recovery on real iOS/Android
phones. EAS signing, store review and physical-device testing are not performed
by JavaScript bundle export.

References: [Supabase RLS](https://supabase.com/docs/guides/database/postgres/row-level-security),
[Supabase API controls](https://supabase.com/docs/guides/api/securing-your-api),
[Fastify proxy trust](https://fastify.dev/docs/latest/Reference/Server/),
[PGlite extensions](https://pglite.dev/extensions/).
