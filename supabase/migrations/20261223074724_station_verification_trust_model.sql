-- Station audit, evidence provenance, duplicate resolution and fail-closed trust gates.
-- Applied to the isolated chargewise-platform Supabase project on 2026-12-23.
-- Production D1 remains unchanged.

ALTER TABLE public.charging_stations
  ADD COLUMN IF NOT EXISTS audit_verdict varchar(32) NOT NULL DEFAULT 'pending',
  ADD COLUMN IF NOT EXISTS audit_tier smallint,
  ADD COLUMN IF NOT EXISTS audit_checked_at timestamptz,
  ADD COLUMN IF NOT EXISTS audit_report_version varchar(64),
  ADD COLUMN IF NOT EXISTS audit_summary text,
  ADD COLUMN IF NOT EXISTS access_level varchar(24) NOT NULL DEFAULT 'unknown',
  ADD COLUMN IF NOT EXISTS planner_eligible boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS navigation_eligible boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS canonical_station_id uuid REFERENCES public.charging_stations(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS duplicate_group_id uuid,
  ADD COLUMN IF NOT EXISTS retired_at timestamptz,
  ADD COLUMN IF NOT EXISTS retirement_reason text,
  ADD COLUMN IF NOT EXISTS google_place_id text;

ALTER TABLE public.charging_connectors
  ADD COLUMN IF NOT EXISTS power_semantics varchar(24) NOT NULL DEFAULT 'unknown',
  ADD COLUMN IF NOT EXISTS power_evidence_url text;

CREATE TABLE IF NOT EXISTS public.station_audit_batches (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  report_name text NOT NULL,
  report_version varchar(64) NOT NULL,
  report_date date,
  baseline_as_of date,
  baseline_active_count integer CHECK (baseline_active_count IS NULL OR baseline_active_count >= 0),
  verdict_counts jsonb NOT NULL DEFAULT '{}'::jsonb,
  source_file_sha256 varchar(64),
  status varchar(24) NOT NULL DEFAULT 'prepared'
    CHECK (status IN ('prepared','importing','matching','partially_applied','completed','failed')),
  created_at timestamptz NOT NULL DEFAULT now(),
  completed_at timestamptz
);

CREATE TABLE IF NOT EXISTS public.station_audit_import_rows (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  audit_batch_id uuid NOT NULL REFERENCES public.station_audit_batches(id) ON DELETE RESTRICT,
  report_ref varchar(24) NOT NULL,
  verdict varchar(32) NOT NULL
    CHECK (verdict IN ('confirmed_operational','confirmed_location_only','plausible_listed','contradicted_field','not_found','pending')),
  priority_tier smallint CHECK (priority_tier BETWEEN 1 AND 4),
  station_name text NOT NULL,
  operator_name text,
  city text,
  state text,
  baseline_latitude double precision CHECK (baseline_latitude BETWEEN -90 AND 90),
  baseline_longitude double precision CHECK (baseline_longitude BETWEEN -180 AND 180),
  baseline_power_kw numeric(7,2) CHECK (baseline_power_kw IS NULL OR baseline_power_kw >= 0),
  problem_summary text,
  corrected_values jsonb NOT NULL DEFAULT '{}'::jsonb,
  unresolved_notes text,
  evidence_urls text[] NOT NULL DEFAULT '{}'::text[],
  matched_station_id uuid REFERENCES public.charging_stations(id) ON DELETE SET NULL,
  match_status varchar(24) NOT NULL DEFAULT 'unmatched'
    CHECK (match_status IN ('unmatched','matched_exact','matched_review','ambiguous','not_in_baseline','applied')),
  match_method varchar(32),
  match_score numeric(4,3) CHECK (match_score IS NULL OR match_score BETWEEN 0 AND 1),
  applied_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT uq_station_audit_report_ref UNIQUE(audit_batch_id, report_ref)
);

CREATE TABLE IF NOT EXISTS public.station_evidence (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  station_id uuid NOT NULL REFERENCES public.charging_stations(id) ON DELETE CASCADE,
  audit_batch_id uuid REFERENCES public.station_audit_batches(id) ON DELETE SET NULL,
  source_type varchar(32) NOT NULL
    CHECK (source_type IN ('operator_official','government_registry','independent_location','recent_checkin','aggregator','openstreetmap','other')),
  evidence_type varchar(24) NOT NULL
    CHECK (evidence_type IN ('operational','location','specification','access','contradiction','not_found')),
  evidence_url text NOT NULL,
  source_label text,
  observed_at timestamptz,
  confidence_score numeric(4,3) CHECK (confidence_score IS NULL OR confidence_score BETWEEN 0 AND 1),
  notes text,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.station_field_evidence (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  station_id uuid NOT NULL REFERENCES public.charging_stations(id) ON DELETE CASCADE,
  audit_batch_id uuid REFERENCES public.station_audit_batches(id) ON DELETE SET NULL,
  audit_import_row_id uuid REFERENCES public.station_audit_import_rows(id) ON DELETE SET NULL,
  evidence_id uuid REFERENCES public.station_evidence(id) ON DELETE SET NULL,
  field_name varchar(64) NOT NULL,
  previous_value jsonb,
  corrected_value jsonb,
  correction_applied boolean NOT NULL DEFAULT false,
  notes text,
  created_at timestamptz NOT NULL DEFAULT now(),
  applied_at timestamptz
);

CREATE TABLE IF NOT EXISTS public.station_duplicate_groups (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  audit_batch_id uuid REFERENCES public.station_audit_batches(id) ON DELETE SET NULL,
  canonical_station_id uuid REFERENCES public.charging_stations(id) ON DELETE SET NULL,
  status varchar(24) NOT NULL DEFAULT 'needs_review'
    CHECK (status IN ('needs_review','merged','rejected','split_required')),
  resolution_reason text,
  evidence_urls text[] NOT NULL DEFAULT '{}'::text[],
  created_at timestamptz NOT NULL DEFAULT now(),
  resolved_at timestamptz
);

ALTER TABLE public.charging_stations
  DROP CONSTRAINT IF EXISTS ck_charging_stations_audit_verdict,
  ADD CONSTRAINT ck_charging_stations_audit_verdict
    CHECK (audit_verdict IN ('confirmed_operational','confirmed_location_only','plausible_listed','contradicted_field','not_found','pending')) NOT VALID,
  DROP CONSTRAINT IF EXISTS ck_charging_stations_access_level,
  ADD CONSTRAINT ck_charging_stations_access_level
    CHECK (access_level IN ('public','private','restricted','unknown')) NOT VALID,
  DROP CONSTRAINT IF EXISTS ck_charging_stations_audit_tier,
  ADD CONSTRAINT ck_charging_stations_audit_tier
    CHECK (audit_tier IS NULL OR audit_tier BETWEEN 1 AND 4) NOT VALID;

ALTER TABLE public.charging_connectors
  DROP CONSTRAINT IF EXISTS ck_charging_connectors_power_semantics,
  ADD CONSTRAINT ck_charging_connectors_power_semantics
    CHECK (power_semantics IN ('per_connector','aggregate','unknown')) NOT VALID,
  DROP CONSTRAINT IF EXISTS ck_charging_connectors_power_nonnegative,
  ADD CONSTRAINT ck_charging_connectors_power_nonnegative
    CHECK (power_kw IS NULL OR power_kw >= 0) NOT VALID;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'fk_charging_stations_duplicate_group'
      AND conrelid = 'public.charging_stations'::regclass
  ) THEN
    ALTER TABLE public.charging_stations
      ADD CONSTRAINT fk_charging_stations_duplicate_group
      FOREIGN KEY (duplicate_group_id)
      REFERENCES public.station_duplicate_groups(id) ON DELETE SET NULL;
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS ix_stations_audit_verdict_active
  ON public.charging_stations(audit_verdict, is_active);
CREATE INDEX IF NOT EXISTS ix_stations_planner_eligible
  ON public.charging_stations(planner_eligible, audit_verdict, is_active);
CREATE INDEX IF NOT EXISTS ix_stations_duplicate_group
  ON public.charging_stations(duplicate_group_id);
CREATE INDEX IF NOT EXISTS ix_audit_import_batch_verdict
  ON public.station_audit_import_rows(audit_batch_id, verdict);
CREATE INDEX IF NOT EXISTS ix_audit_import_match
  ON public.station_audit_import_rows(match_status, matched_station_id);
CREATE INDEX IF NOT EXISTS ix_audit_import_coordinates
  ON public.station_audit_import_rows(baseline_latitude, baseline_longitude);
CREATE INDEX IF NOT EXISTS ix_station_evidence_station
  ON public.station_evidence(station_id, evidence_type);
CREATE INDEX IF NOT EXISTS ix_station_field_evidence_station
  ON public.station_field_evidence(station_id, field_name);
CREATE INDEX IF NOT EXISTS ix_station_duplicate_canonical
  ON public.station_duplicate_groups(canonical_station_id, status);

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY[
    'station_audit_batches','station_audit_import_rows','station_evidence',
    'station_field_evidence','station_duplicate_groups'
  ]
  LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('REVOKE ALL ON TABLE public.%I FROM PUBLIC, anon, authenticated', t);
    EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.%I TO chargewise_runtime', t);
    EXECUTE format('DROP POLICY IF EXISTS chargewise_runtime_access ON public.%I', t);
    EXECUTE format(
      'CREATE POLICY chargewise_runtime_access ON public.%I FOR ALL TO chargewise_runtime USING (true) WITH CHECK (true)',
      t
    );
  END LOOP;
END $$;
