-- ============================================================================
-- KudlaNirmaan: Migration 005 - Departments & Mangalore Jurisdictions Module
-- Boundary polygons below are demonstration approximations pending official
-- MCC / PWD / NHAI GIS. PVS expansion is stored as pending official verification.
-- ============================================================================

-- Helper: approximate rectangular GeoJSON polygon around a point (degrees)
CREATE OR REPLACE FUNCTION public.demo_geo_box(
    lat DOUBLE PRECISION,
    lng DOUBLE PRECISION,
    dlat DOUBLE PRECISION DEFAULT 0.0075,
    dlng DOUBLE PRECISION DEFAULT 0.008
)
RETURNS JSONB AS $$
SELECT jsonb_build_object(
    'type', 'Polygon',
    'coordinates', jsonb_build_array(
        jsonb_build_array(
            jsonb_build_array(lng - dlng, lat - dlat),
            jsonb_build_array(lng + dlng, lat - dlat),
            jsonb_build_array(lng + dlng, lat + dlat),
            jsonb_build_array(lng - dlng, lat + dlat),
            jsonb_build_array(lng - dlng, lat - dlat)
        )
    )
);
$$ LANGUAGE sql IMMUTABLE;

-- ============================================================================
-- DEPARTMENTS: directory fields
-- ============================================================================
ALTER TABLE public.departments
    ADD COLUMN IF NOT EXISTS parent_authority TEXT NOT NULL DEFAULT 'Mangaluru City Corporation',
    ADD COLUMN IF NOT EXISTS department_category TEXT NOT NULL DEFAULT 'other_infrastructure',
    ADD COLUMN IF NOT EXISTS infrastructure_categories TEXT[] NOT NULL DEFAULT '{}',
    ADD COLUMN IF NOT EXISTS responsibilities TEXT,
    ADD COLUMN IF NOT EXISTS office_address TEXT,
    ADD COLUMN IF NOT EXISTS working_hours TEXT,
    ADD COLUMN IF NOT EXISTS escalation_authority TEXT,
    ADD COLUMN IF NOT EXISTS authorized_officers JSONB NOT NULL DEFAULT '[]'::jsonb,
    ADD COLUMN IF NOT EXISTS associated_jurisdiction_ids UUID[] NOT NULL DEFAULT '{}';

ALTER TABLE public.departments DROP CONSTRAINT IF EXISTS departments_department_category_check;
ALTER TABLE public.departments
    ADD CONSTRAINT departments_department_category_check CHECK (
        department_category IN (
            'roads_infrastructure',
            'drainage_stormwater',
            'solid_waste_sanitation',
            'water_supply',
            'streetlight_electrical',
            'public_health',
            'parks_public_spaces',
            'traffic_transport',
            'other_infrastructure'
        )
    );

-- ============================================================================
-- JURISDICTIONS: boundaries, lifecycle, officers, source
-- ============================================================================
ALTER TABLE public.jurisdictions DROP CONSTRAINT IF EXISTS jurisdictions_jurisdiction_type_check;
ALTER TABLE public.jurisdictions
    ADD CONSTRAINT jurisdictions_jurisdiction_type_check CHECK (
        jurisdiction_type IN (
            'ward',
            'pvs',
            'village',
            'zone',
            'highway_corridor',
            'other_authority',
            'port'
        )
    );

ALTER TABLE public.jurisdictions
    ADD COLUMN IF NOT EXISTS is_active BOOLEAN NOT NULL DEFAULT TRUE,
    ADD COLUMN IF NOT EXISTS ward_number TEXT,
    ADD COLUMN IF NOT EXISTS boundary_geojson JSONB,
    ADD COLUMN IF NOT EXISTS boundary_version INTEGER NOT NULL DEFAULT 1,
    ADD COLUMN IF NOT EXISTS data_source TEXT NOT NULL DEFAULT 'demonstration_approximation',
    ADD COLUMN IF NOT EXISTS official_verification_status TEXT NOT NULL DEFAULT 'pending_official_records',
    ADD COLUMN IF NOT EXISTS assigned_officer_name TEXT,
    ADD COLUMN IF NOT EXISTS assigned_officer_contact TEXT,
    ADD COLUMN IF NOT EXISTS responsible_department_id UUID REFERENCES public.departments(id) ON DELETE SET NULL,
    ADD COLUMN IF NOT EXISTS infrastructure_categories TEXT[] NOT NULL DEFAULT '{}',
    ADD COLUMN IF NOT EXISTS overlap_notes TEXT,
    ADD COLUMN IF NOT EXISTS approval_status TEXT NOT NULL DEFAULT 'approved',
    ADD COLUMN IF NOT EXISTS approved_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
    ADD COLUMN IF NOT EXISTS approved_at TIMESTAMPTZ,
    ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW();

ALTER TABLE public.jurisdictions DROP CONSTRAINT IF EXISTS jurisdictions_official_verification_status_check;
ALTER TABLE public.jurisdictions
    ADD CONSTRAINT jurisdictions_official_verification_status_check CHECK (
        official_verification_status IN (
            'pending_official_records',
            'verified_official',
            'disputed',
            'pvs_expansion_unverified'
        )
    );

ALTER TABLE public.jurisdictions DROP CONSTRAINT IF EXISTS jurisdictions_approval_status_check;
ALTER TABLE public.jurisdictions
    ADD CONSTRAINT jurisdictions_approval_status_check CHECK (
        approval_status IN ('draft', 'pending_review', 'approved', 'rejected')
    );

-- ============================================================================
-- HIGHWAY CORRIDORS (maintained separately from MCC wards)
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.highway_corridors (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    corridor_code TEXT NOT NULL UNIQUE,
    highway_category TEXT NOT NULL CHECK (highway_category IN ('national', 'state', 'major_district', 'other')),
    highway_number TEXT NOT NULL,
    official_name TEXT NOT NULL,
    start_location TEXT,
    end_location TEXT,
    alignment_geojson JSONB NOT NULL,
    buffer_meters INTEGER NOT NULL DEFAULT 80,
    maintaining_authority TEXT NOT NULL,
    maintenance_division TEXT,
    department_id UUID REFERENCES public.departments(id) ON DELETE SET NULL,
    contact_email TEXT,
    contact_phone TEXT,
    office_address TEXT,
    ownership_certainty TEXT NOT NULL DEFAULT 'mapped' CHECK (
        ownership_certainty IN ('mapped', 'uncertain', 'disputed')
    ),
    maintenance_history JSONB NOT NULL DEFAULT '[]'::jsonb,
    is_active BOOLEAN NOT NULL DEFAULT TRUE,
    data_source TEXT NOT NULL DEFAULT 'demonstration_approximation',
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- ============================================================================
-- DEPARTMENT ↔ JURISDICTION / CORRIDOR MAP
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.department_jurisdiction_map (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    department_id UUID NOT NULL REFERENCES public.departments(id) ON DELETE CASCADE,
    jurisdiction_id UUID REFERENCES public.jurisdictions(id) ON DELETE CASCADE,
    highway_corridor_id UUID REFERENCES public.highway_corridors(id) ON DELETE CASCADE,
    role_note TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT department_jurisdiction_target CHECK (
        (jurisdiction_id IS NOT NULL AND highway_corridor_id IS NULL)
        OR (jurisdiction_id IS NULL AND highway_corridor_id IS NOT NULL)
    )
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_dept_jurisdiction
    ON public.department_jurisdiction_map (department_id, jurisdiction_id)
    WHERE jurisdiction_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS uq_dept_highway
    ON public.department_jurisdiction_map (department_id, highway_corridor_id)
    WHERE highway_corridor_id IS NOT NULL;

-- ============================================================================
-- BOUNDARY VERSION HISTORY
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.jurisdiction_boundary_versions (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    jurisdiction_id UUID REFERENCES public.jurisdictions(id) ON DELETE CASCADE,
    highway_corridor_id UUID REFERENCES public.highway_corridors(id) ON DELETE CASCADE,
    version INTEGER NOT NULL,
    geojson JSONB NOT NULL,
    data_source TEXT,
    change_note TEXT,
    changed_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- ============================================================================
-- ROUTING AUDIT
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.routing_records (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    master_issue_id UUID REFERENCES public.master_issues(id) ON DELETE SET NULL,
    report_id UUID REFERENCES public.reports(id) ON DELETE SET NULL,
    category_id UUID REFERENCES public.issue_categories(id) ON DELETE SET NULL,
    latitude DOUBLE PRECISION NOT NULL,
    longitude DOUBLE PRECISION NOT NULL,
    suggested_jurisdiction_id UUID REFERENCES public.jurisdictions(id) ON DELETE SET NULL,
    suggested_department_id UUID REFERENCES public.departments(id) ON DELETE SET NULL,
    suggested_highway_id UUID REFERENCES public.highway_corridors(id) ON DELETE SET NULL,
    assigned_jurisdiction_id UUID REFERENCES public.jurisdictions(id) ON DELETE SET NULL,
    assigned_department_id UUID REFERENCES public.departments(id) ON DELETE SET NULL,
    assigned_highway_id UUID REFERENCES public.highway_corridors(id) ON DELETE SET NULL,
    confidence NUMERIC(5,2) NOT NULL DEFAULT 0,
    requires_review BOOLEAN NOT NULL DEFAULT FALSE,
    overlap_detected BOOLEAN NOT NULL DEFAULT FALSE,
    near_boundary BOOLEAN NOT NULL DEFAULT FALSE,
    reasons JSONB NOT NULL DEFAULT '[]'::jsonb,
    alternatives JSONB NOT NULL DEFAULT '[]'::jsonb,
    was_overridden BOOLEAN NOT NULL DEFAULT FALSE,
    override_reason TEXT,
    overridden_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE public.master_issues
    ADD COLUMN IF NOT EXISTS highway_corridor_id UUID REFERENCES public.highway_corridors(id) ON DELETE SET NULL,
    ADD COLUMN IF NOT EXISTS routing_confidence NUMERIC(5,2),
    ADD COLUMN IF NOT EXISTS routing_requires_review BOOLEAN NOT NULL DEFAULT FALSE,
    ADD COLUMN IF NOT EXISTS routing_notes TEXT;

-- ============================================================================
-- RLS
-- ============================================================================
ALTER TABLE public.highway_corridors ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.department_jurisdiction_map ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.jurisdiction_boundary_versions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.routing_records ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Public read highway_corridors" ON public.highway_corridors;
CREATE POLICY "Public read highway_corridors" ON public.highway_corridors FOR SELECT USING (TRUE);

DROP POLICY IF EXISTS "Public read department_jurisdiction_map" ON public.department_jurisdiction_map;
CREATE POLICY "Public read department_jurisdiction_map" ON public.department_jurisdiction_map FOR SELECT USING (TRUE);

DROP POLICY IF EXISTS "Officials read boundary versions" ON public.jurisdiction_boundary_versions;
CREATE POLICY "Officials read boundary versions" ON public.jurisdiction_boundary_versions
    FOR SELECT USING (public.is_official());

DROP POLICY IF EXISTS "Officials read routing_records" ON public.routing_records;
CREATE POLICY "Officials read routing_records" ON public.routing_records
    FOR SELECT USING (public.is_official());

DROP POLICY IF EXISTS "Admins manage departments" ON public.departments;
CREATE POLICY "Admins manage departments" ON public.departments
    FOR ALL USING (public.get_my_role() = 'government_admin');

DROP POLICY IF EXISTS "Admins manage jurisdictions" ON public.jurisdictions;
CREATE POLICY "Admins manage jurisdictions" ON public.jurisdictions
    FOR ALL USING (public.get_my_role() = 'government_admin');

DROP POLICY IF EXISTS "Admins manage highway_corridors" ON public.highway_corridors;
CREATE POLICY "Admins manage highway_corridors" ON public.highway_corridors
    FOR ALL USING (public.get_my_role() = 'government_admin');

-- ============================================================================
-- DIRECTORY SEED / UPDATES (demonstration records, not official gazette)
-- ============================================================================
UPDATE public.departments SET
    parent_authority = 'Mangaluru City Corporation',
    department_category = 'roads_infrastructure',
    infrastructure_categories = ARRAY['roads-potholes', 'damaged-footpaths', 'damaged-bridges'],
    responsibilities = 'Municipal roads, footpaths and minor bridges inside MCC ward limits. Does not automatically cover NH/SH carriageways.',
    office_address = 'MCC Corporation Building, Lalbagh, Mangaluru',
    working_hours = 'Mon–Sat 10:00–17:30',
    escalation_authority = 'Commissioner, MCC / Superintending Engineer (Roads)',
    authorized_officers = '[{"name":"Exec. Engineer (Roads)","designation":"Department Head","phone":"+91-824-2220101","email":"roads@kudla360.demo"}]'::jsonb
WHERE code = 'DEPT-ROADS';

UPDATE public.departments SET
    parent_authority = 'Mangaluru City Corporation',
    department_category = 'drainage_stormwater',
    infrastructure_categories = ARRAY['drainage-blockages', 'waterlogging-flooding'],
    responsibilities = 'Stormwater drains, culverts and monsoon waterlogging on municipal streets.',
    office_address = 'MCC Drainage Division, Mangaluru',
    working_hours = 'Mon–Sat 10:00–17:30',
    escalation_authority = 'Chief Engineer, MCC'
WHERE code = 'DEPT-DRAIN';

UPDATE public.departments SET
    parent_authority = 'Mangaluru City Corporation / MESCOM coordination',
    department_category = 'streetlight_electrical',
    infrastructure_categories = ARRAY['streetlight-failures', 'electrical-hazards'],
    responsibilities = 'MCC streetlights and civic electrical assets. Live HT/LT hazards may escalate to MESCOM.',
    office_address = 'Electrical Sub-division, Kadri, Mangaluru',
    working_hours = 'Mon–Sat 10:00–17:30',
    escalation_authority = 'MESCOM / Asst. Electrical Engineer'
WHERE code = 'DEPT-ELEC';

UPDATE public.departments SET
    parent_authority = 'Mangaluru City Corporation',
    department_category = 'water_supply',
    infrastructure_categories = ARRAY['water-pipeline-leakage', 'water-supply-disruptions'],
    responsibilities = 'Municipal water distribution mains and supply disruptions within MCC.',
    office_address = 'Water Works, MCC, Mangaluru',
    working_hours = 'Mon–Sat 10:00–17:30',
    escalation_authority = 'Water Works Engineer'
WHERE code = 'DEPT-WATER';

UPDATE public.departments SET
    parent_authority = 'Mangaluru City Corporation',
    department_category = 'solid_waste_sanitation',
    infrastructure_categories = ARRAY['garbage-overflow'],
    responsibilities = 'Door-to-door collection, bin overflow and illegal dumping on municipal land.',
    office_address = 'Health Section, MCC, Mangaluru',
    working_hours = 'Mon–Sat 08:00–17:00',
    escalation_authority = 'Health Officer, MCC'
WHERE code = 'DEPT-SWM';

UPDATE public.departments SET
    parent_authority = 'Mangaluru City Corporation',
    department_category = 'parks_public_spaces',
    infrastructure_categories = ARRAY['public-building-damage'],
    responsibilities = 'Civic buildings, bus shelters, parks and public amenities maintained by MCC.',
    office_address = 'Facilities Division, MCC, Mangaluru',
    working_hours = 'Mon–Sat 10:00–17:30',
    escalation_authority = 'Facilities Superintendent'
WHERE code = 'DEPT-FACIL';

UPDATE public.departments SET
    parent_authority = 'Multi-authority nodal cell (MCC / NHAI / PWD / NMPA)',
    department_category = 'other_infrastructure',
    infrastructure_categories = ARRAY['fallen-trees', 'other-infrastructure', 'roads-potholes'],
    responsibilities = 'Nodal routing for NHAI, PWD, port and unresolved ownership. Used when location is on a highway corridor or outside MCC maintenance.',
    office_address = 'Nodal Coordination Cell, MCC, Mangaluru',
    working_hours = 'Mon–Sat 10:00–17:30',
    escalation_authority = 'Deputy Commissioner / NHAI PIU / PWD EE'
WHERE code = 'DEPT-OTHER';

INSERT INTO public.departments (id, name, code, description, head_officer_name, contact_email, contact_phone, parent_authority, department_category, infrastructure_categories, responsibilities, office_address, working_hours, escalation_authority, authorized_officers)
VALUES
    (
        '11111111-1111-1111-1111-111111111108',
        'NHAI Project Implementation Unit — Mangaluru',
        'DEPT-NHAI',
        'National Highway carriageway maintenance. Not an MCC municipal function.',
        'Project Director, PIU Mangaluru',
        'piu.mangaluru@nhai.demo',
        '+91-824-2220201',
        'National Highways Authority of India',
        'roads_infrastructure',
        ARRAY['roads-potholes', 'damaged-bridges', 'fallen-trees'],
        'NH carriageway, median, ROW and NH structures. A location inside an MCC ward does not imply MCC ownership of the NH.',
        'NHAI PIU, Mangaluru',
        'Mon–Fri 10:00–17:30',
        'Regional Officer, NHAI Bengaluru',
        '[{"name":"Project Director, PIU Mangaluru","designation":"Department Head","phone":"+91-824-2220201","email":"piu.mangaluru@nhai.demo"}]'::jsonb
    ),
    (
        '11111111-1111-1111-1111-111111111109',
        'Karnataka PWD — State Highways (DK)',
        'DEPT-PWD-SH',
        'State Highway and PWD road sections in Dakshina Kannada.',
        'Executive Engineer, PWD Mangaluru',
        'ee.pwd.mng@karnataka.demo',
        '+91-824-2220202',
        'Public Works Department, Government of Karnataka',
        'roads_infrastructure',
        ARRAY['roads-potholes', 'damaged-bridges', 'damaged-footpaths'],
        'SH carriageways and PWD-notified roads. Distinct from MCC ward roads.',
        'PWD Division Office, Mangaluru',
        'Mon–Sat 10:00–17:30',
        'Superintending Engineer, PWD',
        '[{"name":"Executive Engineer, PWD Mangaluru","designation":"Department Head","phone":"+91-824-2220202","email":"ee.pwd.mng@karnataka.demo"}]'::jsonb
    ),
    (
        '11111111-1111-1111-1111-111111111110',
        'Public Health & Sanitation',
        'DEPT-HEALTH',
        'Public health nuisances, vector control and sanitation beyond SWM collection.',
        'Health Officer, MCC',
        'health@kudla360.demo',
        '+91-824-2220108',
        'Mangaluru City Corporation',
        'public_health',
        ARRAY['garbage-overflow', 'waterlogging-flooding'],
        'Public health response; coordinates with SWM and drainage.',
        'Health Section, MCC, Mangaluru',
        'Mon–Sat 08:00–17:00',
        'Commissioner, MCC',
        '[]'::jsonb
    ),
    (
        '11111111-1111-1111-1111-111111111111',
        'Traffic & Transport Infrastructure',
        'DEPT-TRAFFIC',
        'Signals, road markings and transport street furniture (coordination with traffic police).',
        'Traffic Engineer, MCC',
        'traffic@kudla360.demo',
        '+91-824-2220109',
        'Mangaluru City Corporation / Traffic Police',
        'traffic_transport',
        ARRAY['roads-potholes', 'other-infrastructure'],
        'Does not own NH/SH carriageways. Coordinates junction safety with Roads dept.',
        'Traffic Cell, MCC, Mangaluru',
        'Mon–Sat 10:00–17:30',
        'DCP Traffic, Mangaluru',
        '[]'::jsonb
    )
ON CONFLICT (code) DO NOTHING;

-- Existing jurisdictions: fill ward numbers, officers, demo polygons
UPDATE public.jurisdictions SET
    ward_number = '39',
    jurisdiction_type = 'ward',
    authority_name = 'Mangaluru City Corporation',
    boundary_geojson = public.demo_geo_box(12.8698, 74.8430, 0.006, 0.007),
    data_source = 'demonstration_approximation',
    official_verification_status = 'pending_official_records',
    assigned_officer_name = 'Ward Officer, Hampankatta',
    assigned_officer_contact = '+91-824-2390039',
    responsible_department_id = '11111111-1111-1111-1111-111111111101',
    infrastructure_categories = ARRAY['municipal_roads', 'drains', 'streetlights', 'water', 'swm'],
    approval_status = 'approved'
WHERE code = 'WARD-39';

UPDATE public.jurisdictions SET
    ward_number = '32',
    jurisdiction_type = 'ward',
    boundary_geojson = public.demo_geo_box(12.8856, 74.8560, 0.0065, 0.007),
    data_source = 'demonstration_approximation',
    official_verification_status = 'pending_official_records',
    assigned_officer_name = 'Ward Officer, Kadri',
    assigned_officer_contact = '+91-824-2390032',
    responsible_department_id = '11111111-1111-1111-1111-111111111101',
    infrastructure_categories = ARRAY['municipal_roads', 'drains', 'streetlights', 'parks'],
    approval_status = 'approved'
WHERE code = 'WARD-32';

UPDATE public.jurisdictions SET
    ward_number = '31',
    jurisdiction_type = 'ward',
    boundary_geojson = public.demo_geo_box(12.8872, 74.8415, 0.006, 0.007),
    data_source = 'demonstration_approximation',
    official_verification_status = 'pending_official_records',
    assigned_officer_name = 'Ward Officer, Bejai',
    assigned_officer_contact = '+91-824-2390031',
    responsible_department_id = '11111111-1111-1111-1111-111111111101',
    infrastructure_categories = ARRAY['municipal_roads', 'drains', 'streetlights', 'water'],
    approval_status = 'approved'
WHERE code = 'WARD-31';

UPDATE public.jurisdictions SET
    ward_number = '46',
    jurisdiction_type = 'ward',
    boundary_geojson = public.demo_geo_box(12.8680, 74.8615, 0.0065, 0.0075),
    data_source = 'demonstration_approximation',
    official_verification_status = 'pending_official_records',
    assigned_officer_name = 'Ward Officer, Kankanady',
    assigned_officer_contact = '+91-824-2390046',
    responsible_department_id = '11111111-1111-1111-1111-111111111101',
    infrastructure_categories = ARRAY['municipal_roads', 'drains', 'streetlights'],
    approval_status = 'approved'
WHERE code = 'WARD-46';

UPDATE public.jurisdictions SET
    ward_number = '02',
    jurisdiction_type = 'ward',
    authority_name = 'Mangaluru City Corporation',
    overlap_notes = 'NH-66 (Surathkal–NITK) crosses this ward. Highway carriageway is NHAI, not MCC.',
    boundary_geojson = public.demo_geo_box(12.9912, 74.7938, 0.01, 0.009),
    data_source = 'demonstration_approximation',
    official_verification_status = 'pending_official_records',
    assigned_officer_name = 'Ward Officer, Surathkal',
    assigned_officer_contact = '+91-824-2390002',
    responsible_department_id = '11111111-1111-1111-1111-111111111101',
    infrastructure_categories = ARRAY['municipal_roads', 'drains', 'streetlights'],
    approval_status = 'approved'
WHERE code = 'WARD-02';

UPDATE public.jurisdictions SET
    ward_number = '18',
    jurisdiction_type = 'ward',
    authority_name = 'Mangaluru City Corporation',
    boundary_geojson = public.demo_geo_box(12.9218, 74.8551, 0.007, 0.008),
    data_source = 'demonstration_approximation',
    official_verification_status = 'pending_official_records',
    assigned_officer_name = 'Ward Officer, Kavoor',
    assigned_officer_contact = '+91-824-2390018',
    responsible_department_id = '11111111-1111-1111-1111-111111111101',
    infrastructure_categories = ARRAY['municipal_roads', 'drains', 'streetlights'],
    approval_status = 'approved'
WHERE code = 'WARD-18';

UPDATE public.jurisdictions SET
    ward_number = '24',
    jurisdiction_type = 'ward',
    overlap_notes = 'NH-66 / Kottara Chowki. Service roads may be MCC; NH main carriageway is NHAI.',
    boundary_geojson = public.demo_geo_box(12.9052, 74.8355, 0.007, 0.008),
    data_source = 'demonstration_approximation',
    official_verification_status = 'pending_official_records',
    assigned_officer_name = 'Ward Officer, Derebail',
    assigned_officer_contact = '+91-824-2390024',
    responsible_department_id = '11111111-1111-1111-1111-111111111101',
    infrastructure_categories = ARRAY['municipal_roads', 'drains', 'streetlights'],
    approval_status = 'approved'
WHERE code = 'WARD-24';

UPDATE public.jurisdictions SET
    jurisdiction_type = 'other_authority',
    authority_name = 'Ullal City Municipal Council',
    overlap_notes = 'Outside MCC. PVS / other local authority — official PVS expansion and gazette boundaries pending verification.',
    boundary_geojson = public.demo_geo_box(12.8155, 74.8572, 0.012, 0.01),
    data_source = 'demonstration_approximation',
    official_verification_status = 'pvs_expansion_unverified',
    assigned_officer_name = 'Municipal Commissioner, Ullal CMC (demo)',
    assigned_officer_contact = '+91-824-2468001',
    responsible_department_id = '11111111-1111-1111-1111-111111111107',
    infrastructure_categories = ARRAY['municipal_roads', 'drains', 'swm'],
    approval_status = 'approved'
WHERE code = 'PVS-ULLAL';

INSERT INTO public.jurisdictions (
    id, name, code, jurisdiction_type, authority_name, locality_names, center_lat, center_lng,
    ward_number, boundary_geojson, data_source, official_verification_status,
    assigned_officer_name, assigned_officer_contact, responsible_department_id,
    infrastructure_categories, approval_status, overlap_notes
) VALUES
    (
        '22222222-2222-2222-2222-222222222209', 'Bunder & Port Approaches', 'WARD-09', 'ward',
        'Mangaluru City Corporation', ARRAY['Bunder', 'Port Road', 'Old Port'], 12.8689, 74.8422, '09',
        public.demo_geo_box(12.8689, 74.8422, 0.0055, 0.0055),
        'demonstration_approximation', 'pending_official_records',
        'Ward Officer, Bunder', '+91-824-2390009', '11111111-1111-1111-1111-111111111101',
        ARRAY['municipal_roads', 'drains'], 'approved',
        'Adjoins New Mangalore Port Authority land. Port operational area is not MCC.'
    ),
    (
        '22222222-2222-2222-2222-222222222210', 'Falnir & Attavar', 'WARD-15', 'ward',
        'Mangaluru City Corporation', ARRAY['Falnir', 'Attavar', 'Balmatta'], 12.8690, 74.8505, '15',
        public.demo_geo_box(12.8690, 74.8505, 0.0055, 0.006),
        'demonstration_approximation', 'pending_official_records',
        'Ward Officer, Falnir', '+91-824-2390015', '11111111-1111-1111-1111-111111111101',
        ARRAY['municipal_roads', 'drains', 'streetlights'], 'approved', NULL
    ),
    (
        '22222222-2222-2222-2222-222222222211', 'Pandeshwar', 'WARD-28', 'ward',
        'Mangaluru City Corporation', ARRAY['Pandeshwar', 'Light House Hill'], 12.8635, 74.8428, '28',
        public.demo_geo_box(12.8635, 74.8428, 0.005, 0.0055),
        'demonstration_approximation', 'pending_official_records',
        'Ward Officer, Pandeshwar', '+91-824-2390028', '11111111-1111-1111-1111-111111111101',
        ARRAY['municipal_roads', 'streetlights'], 'approved', NULL
    ),
    (
        '22222222-2222-2222-2222-222222222212', 'New Mangalore Port Authority (NMPA)', 'AUTH-NMPA', 'port',
        'New Mangalore Port Authority', ARRAY['Panambur', 'NMPT', 'Port Trust'], 12.9255, 74.8048, NULL,
        public.demo_geo_box(12.9255, 74.8048, 0.012, 0.01),
        'demonstration_approximation', 'pending_official_records',
        'Estate Officer, NMPA (demo)', '+91-824-2407341', '11111111-1111-1111-1111-111111111107',
        ARRAY['port_roads', 'drains'], 'approved',
        'Port estate is a separate statutory authority from MCC wards.'
    ),
    (
        '22222222-2222-2222-2222-222222222213',
        'PVS / Other Local Authorities (unverified gazette)',
        'PVS-PENDING',
        'pvs',
        'PVS / Other Local Authorities — full form pending official confirmation',
        ARRAY['To be verified against official records'],
        12.8400, 74.8800, NULL,
        public.demo_geo_box(12.8400, 74.8800, 0.008, 0.008),
        'pending_official_gazette',
        'pvs_expansion_unverified',
        NULL, NULL, '11111111-1111-1111-1111-111111111107',
        ARRAY[]::TEXT[], 'draft',
        'Do not treat as official PVS jurisdiction until gazette name, expansion and boundary are verified.'
    )
ON CONFLICT (code) DO NOTHING;

INSERT INTO public.highway_corridors (
    id, corridor_code, highway_category, highway_number, official_name,
    start_location, end_location, alignment_geojson, buffer_meters,
    maintaining_authority, maintenance_division, department_id,
    contact_email, contact_phone, office_address, ownership_certainty, data_source
) VALUES
    (
        'aaaaaaa1-aaaa-aaaa-aaaa-aaaaaaaaaa01',
        'NH-66-MNG-N',
        'national',
        'NH-66',
        'NH-66 Surathkal – Kottara – Pumpwell (Mangaluru urban stretch)',
        'Surathkal / Mukka',
        'Pumpwell Circle',
        jsonb_build_object(
            'type', 'LineString',
            'coordinates', jsonb_build_array(
                jsonb_build_array(74.7938, 12.9912),
                jsonb_build_array(74.8120, 12.9550),
                jsonb_build_array(74.8240, 12.9300),
                jsonb_build_array(74.8355, 12.9052),
                jsonb_build_array(74.8430, 12.8800),
                jsonb_build_array(74.8675, 12.8648)
            )
        ),
        90,
        'National Highways Authority of India',
        'NHAI PIU Mangaluru',
        '11111111-1111-1111-1111-111111111108',
        'piu.mangaluru@nhai.demo',
        '+91-824-2220201',
        'NHAI PIU, Mangaluru',
        'mapped',
        'demonstration_approximation'
    ),
    (
        'aaaaaaa1-aaaa-aaaa-aaaa-aaaaaaaaaa02',
        'NH-66-MNG-S',
        'national',
        'NH-66',
        'NH-66 Pumpwell – Thokkottu – Ullal approach',
        'Pumpwell Circle',
        'Thokkottu / Ullal',
        jsonb_build_object(
            'type', 'LineString',
            'coordinates', jsonb_build_array(
                jsonb_build_array(74.8675, 12.8648),
                jsonb_build_array(74.8620, 12.8400),
                jsonb_build_array(74.8572, 12.8155)
            )
        ),
        90,
        'National Highways Authority of India',
        'NHAI PIU Mangaluru',
        '11111111-1111-1111-1111-111111111108',
        'piu.mangaluru@nhai.demo',
        '+91-824-2220201',
        'NHAI PIU, Mangaluru',
        'mapped',
        'demonstration_approximation'
    ),
    (
        'aaaaaaa1-aaaa-aaaa-aaaa-aaaaaaaaaa03',
        'SH-67-MNG',
        'state',
        'SH-67',
        'State Highway corridor — Mangaluru to Moodbidri approach (demo alignment)',
        'Kankanady / BC Road approach',
        'Moodbidri direction',
        jsonb_build_object(
            'type', 'LineString',
            'coordinates', jsonb_build_array(
                jsonb_build_array(74.8615, 12.8680),
                jsonb_build_array(74.8800, 12.8750),
                jsonb_build_array(74.9100, 12.8900)
            )
        ),
        70,
        'Public Works Department, Government of Karnataka',
        'PWD Division Mangaluru',
        '11111111-1111-1111-1111-111111111109',
        'ee.pwd.mng@karnataka.demo',
        '+91-824-2220202',
        'PWD Division Office, Mangaluru',
        'uncertain',
        'demonstration_approximation'
    )
ON CONFLICT (corridor_code) DO NOTHING;

INSERT INTO public.department_jurisdiction_map (department_id, jurisdiction_id, role_note)
SELECT '11111111-1111-1111-1111-111111111101', id, 'MCC Roads for municipal streets inside this ward'
FROM public.jurisdictions
WHERE jurisdiction_type = 'ward'
ON CONFLICT DO NOTHING;

INSERT INTO public.department_jurisdiction_map (department_id, highway_corridor_id, role_note)
VALUES
    ('11111111-1111-1111-1111-111111111108', 'aaaaaaa1-aaaa-aaaa-aaaa-aaaaaaaaaa01', 'NHAI owns NH-66 north urban stretch'),
    ('11111111-1111-1111-1111-111111111108', 'aaaaaaa1-aaaa-aaaa-aaaa-aaaaaaaaaa02', 'NHAI owns NH-66 south urban stretch'),
    ('11111111-1111-1111-1111-111111111109', 'aaaaaaa1-aaaa-aaaa-aaaa-aaaaaaaaaa03', 'PWD SH corridor — ownership flagged uncertain until PWD chainage is verified')
ON CONFLICT DO NOTHING;
