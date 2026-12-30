-- A validated GTFS snapshot is replaced atomically by the private importer.
-- Live vehicle positions stay in API memory, never in the public database.
CREATE TABLE public.transit_feeds (
  id text PRIMARY KEY CHECK (id = 'uva'),
  fetched_at timestamptz NOT NULL CHECK (isfinite(fetched_at)),
  payload jsonb NOT NULL CHECK (
    jsonb_typeof(payload) = 'object' AND payload->>'version' = '1'
    AND payload->>'timezone' = 'America/New_York'
    AND jsonb_typeof(payload->'routes') = 'array'
    AND jsonb_typeof(payload->'stops') = 'array'
    AND jsonb_typeof(payload->'trips') = 'array'
    AND octet_length(payload::text) < 16000000
  )
);
ALTER TABLE public.transit_feeds ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.transit_feeds FORCE ROW LEVEL SECURITY;
REVOKE ALL ON public.transit_feeds FROM PUBLIC;
GRANT SELECT ON public.transit_feeds TO cavmaps_reader;
CREATE POLICY api_read ON public.transit_feeds FOR SELECT TO cavmaps_reader USING (true);
GRANT SELECT,INSERT,UPDATE,DELETE ON public.transit_feeds TO cavmaps_editor;
CREATE POLICY private_editor ON public.transit_feeds FOR ALL TO cavmaps_editor USING (true) WITH CHECK (true);
DO $$ DECLARE role_name text; BEGIN
  FOREACH role_name IN ARRAY ARRAY['anon','authenticated'] LOOP
    IF EXISTS (SELECT FROM pg_roles WHERE rolname=role_name) THEN
      EXECUTE format('REVOKE ALL ON public.transit_feeds FROM %I',role_name);
      EXECUTE format('GRANT SELECT ON public.transit_feeds TO %I',role_name);
      EXECUTE format('CREATE POLICY %I ON public.transit_feeds FOR SELECT TO %I USING (true)', role_name || '_public_read', role_name);
    END IF;
  END LOOP;
END $$;
CREATE TRIGGER audit_change AFTER INSERT OR UPDATE OR DELETE ON public.transit_feeds FOR EACH ROW EXECUTE FUNCTION private.audit_campus_change();
