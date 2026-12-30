-- Shared bounds on imported IDs and public text; preserve the existing tables.
DO $$ DECLARE t text; col text; BEGIN
  FOREACH t IN ARRAY ARRAY['buildings','floors','rooms','entrances','network_edges','parking','poi','bus_routes','bus_stops','bus_shapes','construction','graph_nodes','graph_edges','search_documents'] LOOP
    EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT id_length CHECK (length(id) BETWEEN 1 AND 160)',t);
  END LOOP;
  FOREACH t IN ARRAY ARRAY['entrances','parking','poi','bus_stops'] LOOP
    EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT public_name_length CHECK (name IS NULL OR length(name) BETWEEN 1 AND 250)',t);
  END LOOP;
END $$;
ALTER TABLE public.bus_routes ADD CONSTRAINT route_name_length CHECK (length(short_name) <= 100 AND length(long_name) BETWEEN 1 AND 250);
ALTER TABLE public.bus_routes ADD CONSTRAINT route_color CHECK ((color IS NULL OR color ~ '^#[0-9A-Fa-f]{6}$') AND (text_color IS NULL OR text_color ~ '^#[0-9A-Fa-f]{6}$'));
ALTER TABLE public.network_edges ADD CONSTRAINT routing_tags_public_only CHECK ((routing_tags - ARRAY['osmId','highway','name','oneWay','oneway','oneway:bicycle','surface','stairs','footway','foot','bicycle','access','motor_vehicle','motorcar','vehicle','indoor','wheelchair']) = '{}'::jsonb);
ALTER TABLE public.bus_shapes ADD CONSTRAINT shape_properties_public_only CHECK ((public_properties - ARRAY['shortName','longName','color']) = '{}'::jsonb);
