# Implementation handoff — 2026-10-01

This implementation preserves CavMaps and adds an account-free, read-only backend
integration. It is not a claim that the app is ready to publish without cloud
configuration, native signing, and device testing.

1. **Existing architecture discovered.** Expo 57/React Native/TypeScript mobile app,
   a single map/navigation screen, React hook state, Apple/Google native maps,
   Next.js/MapLibre web, Fastify API, local OSM/GTFS files, a PostGIS schema and a
   custom A* routing engine. No user authentication or independent native app code.

2. **Architecture changes made.** Retained the API and providers. Added Supabase-
   compatible PostgreSQL persistence through the API, a dedicated read-only API
   database login, trusted import/migration tools, active closure queries and route
   avoidance, periodic refresh, public building caching and cached name search.
   Normal users still have no accounts/login. Expo Go remains supported.

3. **Files changed.** Mobile: `app.config.js`, `package.json`, lockfile,
   `plugins/with-network-security.js`, `config/api-url.cjs` and its declaration,
   `app/index.tsx`, `src/lib/api.ts`, `src/components/NavigationPanel.tsx`,
   `src/services/{cache,campus}.ts`, `src/hooks/useCampusData.ts`.
   API: `src/{app,index}.ts`, `src/security/schemas.ts`,
   `src/data/{database,closures}.ts`, `src/routing/{closures,engine,vehicle}.ts`,
   route handlers for route/search/layers/buildings/transit/Street View,
   `tests/security.test.ts`, and package dependencies.
   Database: `sql/002_security.sql`, `sql/003_validation.sql`,
   `src/{connection,campus,import-campus}.mjs` and declarations,
   `scripts/{migrate,import}.mjs`, `tests/security.test.mjs`, and package metadata.
   Shared routing: `packages/routing-core/src/index.ts`.
   Web: `src/components/CampusMap.tsx`, `src/lib/api.ts`, and dependencies.
   Root: npm scripts/lockfile, `.env.example`, `.gitignore`, Docker configuration,
   README, architecture/mobile docs, this report and `docs/SECURITY.md`.

4. **Dependencies added.** `pg`, `@fastify/rate-limit`, `@types/pg`, and Expo Go's
   supported AsyncStorage. Test-only: PGlite and its PostGIS extension. Updated
   vulnerable workspace dependencies, including Fastify, Next.js and MapLibre;
   scoped overrides patch Next's PostCSS and Expo Xcode tooling's UUID dependency.
   Unused mobile linking/status-bar/screens packages were removed. No Supabase JS
   SDK or auth SDK is needed because database access stays behind Fastify.

5. **Supabase tables created.** Reused all existing campus tables; no new public
   feature tables and no users/profiles/saved-location tables. Added
   `private.audit_log` and `private.schema_migrations`. Migrations and import were
   executed against disposable PostgreSQL/PostGIS during tests. No hosted Supabase
   project was created or modified.

6. **RLS policies created.** Enabled/forced RLS on 16 existing app tables. SELECT
   policies on 11 public campus tables for the API reader and, when present,
   Supabase `anon`/`authenticated`. Construction visibility is time-filtered.
   Editor policies permit controlled CRUD; unused internal tables remain denied.
   Private audit writes use an owner-controlled trigger with a fixed search path.

7. **Public permissions.** Campus SELECT only. No INSERT/UPDATE/DELETE/TRUNCATE,
   role administration, policy editing, private-audit access, reports, or admin
   endpoints. Route POST computes a result and does not write campus data.

8. **Admin permissions.** The separate NOLOGIN `cavmaps_editor` group is granted
   only to trusted database logins, never normal Supabase users. It may manage
   public campus records within constraints, but cannot manage roles/policies or
   read/delete audit records. The owner runs migrations. No admin UI/auth flow was
   added to the mobile app.

9. **Environment variables required.** Public mobile: `EXPO_PUBLIC_API_URL`.
   Server runtime: `DATABASE_URL`, `NODE_ENV=production`, ingress-specific
   `TRUSTED_PROXY_CIDRS`, and web `CORS_ORIGIN`. Trusted maintenance only:
   `DATABASE_ADMIN_URL`, `DATABASE_IMPORT_URL`. Optional DB CA:
   `DATABASE_CA_FILE`. Native Android: `GOOGLE_MAPS_ANDROID_API_KEY`.
   Web release: `NEXT_PUBLIC_API_URL`. Optional provider secrets stay server-side.
   No `EXPO_PUBLIC_SUPABASE_*` or service-role key is required by this architecture.

10. **Security protections implemented.** Database grants/RLS, bounded valid WGS84
    geometries, enums/length/date constraints, parameterized imports and queries,
    audit triggers, checked read-only startup role, verified database TLS, public
    input validation, request/body/geographic limits, per-IP and per-process quotas,
    timeouts, generic errors, no request-body/GPS logging, conditional HTTP caching,
    release HTTPS guards, iOS ATS and Android cleartext restrictions. Privileged
    public Expo variable names fail configuration. Source credential-signature
    scanning found no matches; this is a limited automated check, not proof that
    secrets can never exist.

11. **Tests performed.** All 27 API/navigation/routing/cache/security tests passed,
    plus two actual PostgreSQL/PostGIS test suites covering migrations, roles/RLS,
    write denials, invalid-data rejection, audit isolation and complete campus-data
    round trips. Reader-role startup SQL is exercised in the database tests.
    Workspace/mobile strict typechecks and workspace production build passed.
    Expo Doctor passed 21/21 checks. Both npm audits report zero known advisories
    at verification time. Release configuration guards and Xcode UUID compatibility
    were checked. Live API health/search and Rice-to-Rotunda routing were checked.

12. **iOS status.** JavaScript bundle export passes. Expo Go server starts.
    Production config keeps ATS enabled. No signed IPA, Xcode build, device GPS/map
    interaction, TestFlight submission or App Store release was performed.

13. **Android status.** JavaScript bundle export passes. Expo Go dependencies are
    compatible. Native release manifest inspection confirms cleartext is disabled.
    No signed APK/AAB, device/emulator run or Play submission was performed.
    Compilation checks used an explicit reserved `.invalid` API URL; those test
    bundles are not configured for deployment.

14. **Manual configuration.** Create/select Supabase, configure owner/reader/editor
    logins, run `npm run db:migrate` and `npm run db:import`, deploy the HTTPS API,
    set real public API URLs, configure Maps restrictions, verify hosted grants,
    configure shared ingress quotas/backups/monitoring, choose controlled app IDs,
    set up EAS/store signing and privacy disclosures, and test both physical devices.
    Follow [Security and deployment](SECURITY.md) for the exact sequence.

15. **Intentionally not implemented.** User login, admin UI, public reporting,
    anonymous writes, broad realtime subscriptions, cloud personal preferences,
    background GPS, offline route computation/downloaded basemaps, fabricated
    closures or credentials, and indoor maps. UTS timetable planning and live feeds
    were subsequently added; see [UTS integration](TRANSIT.md).
    Closures poll every 30 seconds; static data refreshes every five minutes.

16. **Remaining concerns and limits.** Hosted Supabase permissions/networking still
    need validation with your credentials. Limits are per-process and need shared
    enforcement before scaling; direct Supabase Data API reads need separate
    controls or that API can be disabled. Closures have polling/freshness windows;
    physical signs take precedence. OSM accessibility/entrances and local driving
    restrictions are incomplete. Database owners remain trusted; audit logs are not
    tamper-proof against the owner. Basemap/initial cache loads need connectivity.
    No browser connection was available for a visual web regression check, and no
    physical mobile UI tests ran. These controls reduce risk; they do not establish
    that the app is unhackable or fully secure.
