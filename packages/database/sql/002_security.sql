-- Apply as the database owner. Supabase's anon/authenticated roles never gain writes.
DO $$ BEGIN
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'cavmaps_reader') THEN
    CREATE ROLE cavmaps_reader NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS;
  END IF;
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'cavmaps_editor') THEN
    CREATE ROLE cavmaps_editor NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS;
  END IF;
END $$;
CREATE SCHEMA IF NOT EXISTS private;
REVOKE ALL ON SCHEMA private FROM PUBLIC;
REVOKE CREATE ON SCHEMA public FROM PUBLIC;
GRANT USAGE ON SCHEMA public TO cavmaps_reader, cavmaps_editor;

-- Preserve imported OSM access/one-way tags rather than dropping routing restrictions.
ALTER TABLE public.network_edges ADD COLUMN routing_tags JSONB NOT NULL DEFAULT '{}'
  CHECK (jsonb_typeof(routing_tags) = 'object' AND octet_length(routing_tags::text) < 8192);
-- Many mapped entrances have no verified building association; never invent one.
ALTER TABLE public.entrances ALTER COLUMN building_id DROP NOT NULL;
ALTER TABLE public.entrances ADD COLUMN entrance_type TEXT CHECK (length(entrance_type) <= 100);
ALTER TABLE public.bus_shapes ADD COLUMN public_properties JSONB NOT NULL DEFAULT '{}'
  CHECK (jsonb_typeof(public_properties) = 'object' AND octet_length(public_properties::text) < 4096);

ALTER TABLE public.buildings ADD CONSTRAINT buildings_name_length CHECK (length(trim(name)) BETWEEN 1 AND 250);
ALTER TABLE public.network_edges ADD CONSTRAINT network_length CHECK (length_m >= 0 AND length_m < 1000000);
ALTER TABLE public.construction ADD CONSTRAINT closure_dates CHECK (isfinite(start_date) AND isfinite(end_date) AND end_date > start_date);
ALTER TABLE public.construction ADD CONSTRAINT closure_modes CHECK (cardinality(affected_modes) BETWEEN 1 AND 4 AND affected_modes <@ ARRAY['walk','bike','drive','transit']::text[] AND array_position(affected_modes,NULL) IS NULL);
ALTER TABLE public.construction ADD CONSTRAINT closure_text CHECK (length(trim(name)) BETWEEN 1 AND 250 AND length(description) <= 2000);
ALTER TABLE public.construction ADD CONSTRAINT closure_polygon CHECK (GeometryType(geometry) IN ('POLYGON','MULTIPOLYGON') AND ST_NPoints(geometry) <= 2000);
ALTER TABLE public.parking ADD CONSTRAINT parking_capacity CHECK (capacity >= 0 AND capacity <= 100000);
ALTER TABLE public.bus_stops ADD CONSTRAINT boarding_enum CHECK (wheelchair_boarding BETWEEN 0 AND 2);
ALTER TABLE public.search_documents ADD CONSTRAINT search_text_length CHECK (length(title) BETWEEN 1 AND 250 AND length(search_text) <= 2000);

-- Validate all app geometries at the DB boundary, including coordinates and SRID.
DO $$ DECLARE r record; BEGIN
  FOR r IN SELECT c.table_name, c.column_name FROM information_schema.columns c
    WHERE c.table_schema='public' AND c.udt_name='geometry'
      AND c.table_name IN ('buildings','floors','rooms','entrances','network_edges','parking','poi','bus_stops','bus_shapes','construction','graph_nodes','search_documents')
  LOOP
    EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I CHECK (%I IS NULL OR (ST_SRID(%I)=4326 AND NOT ST_IsEmpty(%I) AND ST_IsValid(%I) AND ST_CoveredBy(%I, ST_MakeEnvelope(-180,-90,180,90,4326))))',
      r.table_name, r.column_name || '_valid_wgs84', r.column_name,r.column_name,r.column_name,r.column_name,r.column_name);
  END LOOP;
END $$;

-- RLS covers even scaffold/internal tables; those have no public SELECT policy.
DO $$ DECLARE t text; r text; public_tables text[] := ARRAY['buildings','entrances','network_edges','parking','poi','bus_routes','bus_stops','bus_route_stops','bus_shapes','construction','search_documents']; BEGIN
  FOREACH t IN ARRAY ARRAY['buildings','floors','rooms','entrances','network_edges','parking','poi','bus_routes','bus_stops','bus_route_stops','bus_shapes','construction','traffic_segments','graph_nodes','graph_edges','search_documents'] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY',t);
    EXECUTE format('ALTER TABLE public.%I FORCE ROW LEVEL SECURITY',t);
    EXECUTE format('REVOKE ALL ON public.%I FROM PUBLIC',t);
    FOREACH r IN ARRAY ARRAY['anon','authenticated'] LOOP
      IF EXISTS (SELECT FROM pg_roles WHERE rolname=r) THEN
        EXECUTE format('REVOKE ALL ON public.%I FROM %I',t,r);
        EXECUTE format('REVOKE ALL ON SCHEMA private FROM %I',r);
        EXECUTE format('REVOKE CREATE ON SCHEMA public FROM %I',r);
        IF t=ANY(public_tables) THEN
          EXECUTE format('GRANT USAGE ON SCHEMA public TO %I',r);
          EXECUTE format('GRANT SELECT ON public.%I TO %I',t,r);
          EXECUTE format('CREATE POLICY %I ON public.%I FOR SELECT TO %I USING (%s)',r || '_public_read',t,r,
            CASE WHEN t='construction' THEN 'start_date <= now() AND end_date > now()' ELSE 'true' END);
        END IF;
      END IF;
    END LOOP;
    IF t=ANY(public_tables) THEN
      EXECUTE format('GRANT SELECT ON public.%I TO cavmaps_reader',t);
      EXECUTE format('CREATE POLICY api_read ON public.%I FOR SELECT TO cavmaps_reader USING (%s)',t,
        CASE WHEN t='construction' THEN 'start_date <= now() AND end_date > now()' ELSE 'true' END);
      EXECUTE format('GRANT SELECT,INSERT,UPDATE,DELETE ON public.%I TO cavmaps_editor',t);
      EXECUTE format('CREATE POLICY private_editor ON public.%I FOR ALL TO cavmaps_editor USING (true) WITH CHECK (true)',t);
    END IF;
  END LOOP;
END $$;

CREATE TABLE private.audit_log (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  occurred_at timestamptz NOT NULL DEFAULT now(),
  actor text NOT NULL,
  table_name text NOT NULL,
  operation text NOT NULL,
  record_id text NOT NULL
);
ALTER TABLE private.audit_log ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON private.audit_log FROM PUBLIC;
-- Owner-controlled SECURITY DEFINER trigger records identifiers, never credentials.
CREATE FUNCTION private.audit_campus_change() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
BEGIN
  INSERT INTO private.audit_log(actor,table_name,operation,record_id)
  VALUES (session_user,TG_TABLE_NAME,TG_OP,COALESCE(NEW.id,OLD.id));
  RETURN COALESCE(NEW,OLD);
END $$;
REVOKE ALL ON FUNCTION private.audit_campus_change() FROM PUBLIC;
DO $$ DECLARE t text; BEGIN
  FOREACH t IN ARRAY ARRAY['buildings','entrances','network_edges','parking','poi','bus_routes','bus_stops','bus_shapes','construction','search_documents'] LOOP
    EXECUTE format('CREATE TRIGGER audit_change AFTER INSERT OR UPDATE OR DELETE ON public.%I FOR EACH ROW EXECUTE FUNCTION private.audit_campus_change()',t);
  END LOOP;
END $$;
-- Default privileges apply to future objects created by this migration owner.
ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON TABLES FROM PUBLIC;
ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE EXECUTE ON FUNCTIONS FROM PUBLIC;
DO $$ DECLARE r text; BEGIN
  FOREACH r IN ARRAY ARRAY['anon','authenticated'] LOOP
    IF EXISTS (SELECT FROM pg_roles WHERE rolname=r) THEN
      EXECUTE format('ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON TABLES FROM %I',r);
      EXECUTE format('ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE EXECUTE ON FUNCTIONS FROM %I',r);
    END IF;
  END LOOP;
END $$;
