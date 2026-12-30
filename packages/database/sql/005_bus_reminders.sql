DO $$ BEGIN
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname='cavmaps_reminders') THEN
    CREATE ROLE cavmaps_reminders NOLOGIN;
  END IF;
END $$;
CREATE TABLE private.bus_reminders (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  token text NOT NULL,
  stop text NOT NULL,
  route text NOT NULL,
  vehicle text NOT NULL,
  minutes smallint NOT NULL CHECK (minutes IN (2,5,10,15)),
  eta timestamptz NOT NULL,
  next_check timestamptz NOT NULL DEFAULT now(),
  expires timestamptz NOT NULL DEFAULT now()+interval '3 hours',
  sent boolean NOT NULL DEFAULT false,
  UNIQUE(token,stop,route,vehicle,eta)
);
CREATE INDEX bus_due ON private.bus_reminders(next_check) WHERE NOT sent;
REVOKE ALL ON private.bus_reminders FROM PUBLIC;
GRANT USAGE ON SCHEMA private TO cavmaps_reminders;
GRANT SELECT,INSERT,UPDATE,DELETE ON private.bus_reminders TO cavmaps_reminders;
