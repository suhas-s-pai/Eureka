-- ============================================================================
-- Kudla360: Seed Data (Mangalore Demonstration Dataset)
-- NOTE: All master issues and operational records below are clearly marked
-- as synthetic demonstration data (is_demo_data = TRUE) for Mangalore (Kudla).
-- ============================================================================

-- 1. DEPARTMENTS
INSERT INTO public.departments (id, name, code, description, head_officer_name, contact_email, contact_phone) VALUES
    ('11111111-1111-1111-1111-111111111101', 'Roads & Public Works', 'DEPT-ROADS', 'Road surfacing, potholes, footpaths, and bridges across MCC & PWD corridors.', 'Exec. Engineer (Roads)', 'roads@kudla360.demo', '+91-824-2220101'),
    ('11111111-1111-1111-1111-111111111102', 'Drainage & Sanitation', 'DEPT-DRAIN', 'Stormwater drains, culvert desilting, and monsoon waterlogging mitigation.', 'Chief Drainage Officer', 'drainage@kudla360.demo', '+91-824-2220102'),
    ('11111111-1111-1111-1111-111111111103', 'Electrical & Streetlight Maintenance', 'DEPT-ELEC', 'Streetlights, electrical poles, and exposed wiring coordination with MESCOM.', 'Asst. Electrical Engineer', 'electrical@kudla360.demo', '+91-824-2220103'),
    ('11111111-1111-1111-1111-111111111104', 'Water Supply & Pipelines', 'DEPT-WATER', 'Potable water distribution lines, valve leaks, and supply disruptions.', 'Water Works Engineer', 'water@kudla360.demo', '+91-824-2220104'),
    ('11111111-1111-1111-1111-111111111105', 'Solid Waste Management', 'DEPT-SWM', 'Waste collection, bin overflow, and illegal dumping clearance.', 'Health & SWM Officer', 'swm@kudla360.demo', '+91-824-2220105'),
    ('11111111-1111-1111-1111-111111111106', 'Public Facilities & Parks', 'DEPT-FACIL', 'Public buildings, bus shelters, and civic amenities.', 'Facilities Superintendent', 'facilities@kudla360.demo', '+91-824-2220106'),
    ('11111111-1111-1111-1111-111111111107', 'Inter-Agency & Other Authorities', 'DEPT-OTHER', 'NHAI, Railways, MESCOM, and multi-jurisdiction escalations.', 'Nodal Coordination Officer', 'nodal@kudla360.demo', '+91-824-2220107')
ON CONFLICT (code) DO NOTHING;

-- 2. JURISDICTIONS (Mangalore Wards & PVS/Localities)
INSERT INTO public.jurisdictions (id, name, code, jurisdiction_type, authority_name, locality_names, center_lat, center_lng) VALUES
    ('22222222-2222-2222-2222-222222222201', 'Hampankatta Central Ward', 'WARD-39', 'ward', 'Mangalore City Corporation', ARRAY['Hampankatta', 'Bunts Hostel', 'Jyothi Circle'], 12.8698, 74.8430),
    ('22222222-2222-2222-2222-222222222202', 'Kadri North & Mallikatte', 'WARD-32', 'ward', 'Mangalore City Corporation', ARRAY['Kadri', 'Mallikatte', 'Shivabagh'], 12.8856, 74.8560),
    ('22222222-2222-2222-2222-222222222203', 'Bejai & Lalbagh', 'WARD-31', 'ward', 'Mangalore City Corporation', ARRAY['Bejai', 'Lalbagh', 'Kapikad'], 12.8872, 74.8415),
    ('22222222-2222-2222-2222-222222222204', 'Kankanady & Valencia', 'WARD-46', 'ward', 'Mangalore City Corporation', ARRAY['Kankanady', 'Valencia', 'Pumpwell'], 12.8680, 74.8615),
    ('22222222-2222-2222-2222-222222222205', 'Surathkal & NITK Corridor', 'WARD-02', 'ward', 'Mangalore City Corporation / NHAI', ARRAY['Surathkal', 'Iddya', 'Mukka'], 12.9912, 74.7938),
    ('22222222-2222-2222-2222-222222222206', 'Kavoor & Bondel', 'WARD-18', 'pvs', 'Mangalore City Corporation', ARRAY['Kavoor', 'Bondel', 'Pachchanady'], 12.9218, 74.8551),
    ('22222222-2222-2222-2222-222222222207', 'Derebail & Kottara', 'WARD-24', 'ward', 'Mangalore City Corporation', ARRAY['Derebail', 'Kottara Chowki', 'Konchady'], 12.9052, 74.8355),
    ('22222222-2222-2222-2222-222222222208', 'Ullal & Thokkottu', 'PVS-ULLAL', 'pvs', 'Ullal City Municipal Council / PWD', ARRAY['Ullal', 'Thokkottu', 'Deralakatte'], 12.8155, 74.8572)
ON CONFLICT (code) DO NOTHING;

-- 3. ISSUE CATEGORIES (All 13 Required Categories)
INSERT INTO public.issue_categories (id, slug, name, description, default_department_id, emergency_capable, icon_name, display_order) VALUES
    ('33333333-3333-3333-3333-333333333301', 'roads-potholes', 'Roads and potholes', 'Surface craters, eroded asphalt, and carriageway damage.', '11111111-1111-1111-1111-111111111101', TRUE, 'Construction', 1),
    ('33333333-3333-3333-3333-333333333302', 'drainage-blockages', 'Drainage blockages', 'Clogged stormwater drains, silt accumulation, and broken slabs.', '11111111-1111-1111-1111-111111111102', FALSE, 'Waves', 2),
    ('33333333-3333-3333-3333-333333333303', 'waterlogging-flooding', 'Waterlogging and flooding', 'Roadway inundation and monsoon stagnation.', '11111111-1111-1111-1111-111111111102', TRUE, 'CloudRain', 3),
    ('33333333-3333-3333-3333-333333333304', 'water-pipeline-leakage', 'Water pipeline leakage', 'Burst mains, joint leaks, and potable water wastage.', '11111111-1111-1111-1111-111111111104', FALSE, 'Droplets', 4),
    ('33333333-3333-3333-3333-333333333305', 'water-supply-disruptions', 'Water supply disruptions', 'Low pressure or prolonged interruption in municipal water supply.', '11111111-1111-1111-1111-111111111104', FALSE, 'DropletOff', 5),
    ('33333333-3333-3333-3333-333333333306', 'streetlight-failures', 'Streetlight failures', 'Non-functioning street lamps creating dark stretches.', '11111111-1111-1111-1111-111111111103', FALSE, 'LightbulbOff', 6),
    ('33333333-3333-3333-3333-333333333307', 'electrical-hazards', 'Damaged electrical poles and exposed wires', 'Leaning poles, open junction boxes, and live/exposed cables.', '11111111-1111-1111-1111-111111111103', TRUE, 'Zap', 7),
    ('33333333-3333-3333-3333-333333333308', 'damaged-footpaths', 'Damaged footpaths', 'Broken pedestrian slabs, missing grates, and unsafe walkways.', '11111111-1111-1111-1111-111111111101', FALSE, 'Footprints', 8),
    ('33333333-3333-3333-3333-333333333309', 'public-building-damage', 'Public building damage', 'Structural wear, roof leaks, or hazards at public civic buildings.', '11111111-1111-1111-1111-111111111106', TRUE, 'Building2', 9),
    ('33333333-3333-3333-3333-333333333310', 'garbage-overflow', 'Garbage overflow and illegal dumping', 'Overflowing bins and uncollected waste hotspots.', '11111111-1111-1111-1111-111111111105', FALSE, 'Trash2', 10),
    ('33333333-3333-3333-3333-333333333311', 'damaged-bridges', 'Damaged bridges', 'Expansion joint failure, parapet damage, or abutment erosion.', '11111111-1111-1111-1111-111111111101', TRUE, 'AlertOctagon', 11),
    ('33333333-3333-3333-3333-333333333312', 'fallen-trees', 'Fallen trees and road obstructions', 'Uprooted trees, fallen branches, or debris blocking traffic.', '11111111-1111-1111-1111-111111111107', TRUE, 'TreeDeciduous', 12),
    ('33333333-3333-3333-3333-333333333313', 'other-infrastructure', 'Other infrastructure problems', 'General civic infrastructure issues requiring routing.', '11111111-1111-1111-1111-111111111107', FALSE, 'HelpCircle', 13)
ON CONFLICT (slug) DO NOTHING;

-- 4. SCORING CONFIGURATION (Configurable, Clearly Labelled Initial Demo Weights)
INSERT INTO public.scoring_configurations (id, version, name, description, is_active) VALUES
    ('44444444-4444-4444-4444-444444444401', 'DEMO-WEIGHTS-v1.0', 'Initial Configurable Demonstration Weights', 'Transparent baseline weights for demonstration. Not claimed as scientifically validated; configurable by authorized administrators.', TRUE)
ON CONFLICT (version) DO NOTHING;

INSERT INTO public.scoring_criteria (config_id, category_id, criterion_key, criterion_label, weight, description) VALUES
    ('44444444-4444-4444-4444-444444444401', NULL, 'severity', 'Visible Damage Severity', 0.2500, 'Assessed physical severity from reports and inspections'),
    ('44444444-4444-4444-4444-444444444401', NULL, 'safety', 'Safety Exposure', 0.2500, 'Immediate hazard to pedestrians, motorists, and commuters'),
    ('44444444-4444-4444-4444-444444444401', NULL, 'exposure', 'Public & Traffic Exposure', 0.1500, 'Volume of commuters, households, or traffic affected'),
    ('44444444-4444-4444-4444-444444444401', NULL, 'impact', 'Infrastructure Impact', 0.1500, 'Potential for cascading asset failure or service disruption'),
    ('44444444-4444-4444-4444-444444444401', NULL, 'duration', 'Unresolved Duration', 0.1000, 'Time elapsed since first reported without resolution'),
    ('44444444-4444-4444-4444-444444444401', NULL, 'context', 'Location Context Sensitivity', 0.1000, 'Proximity to schools, hospitals, bus stands, and arterial junctions');

-- 5. MAINTENANCE TEAMS, EQUIPMENT & BUDGETS
INSERT INTO public.maintenance_teams (id, name, department_id, status, capacity_jobs, active_jobs_count, base_locality, contact_phone) VALUES
    ('55555555-5555-5555-5555-555555555501', 'MCC Road Rapid Patch Unit A', '11111111-1111-1111-1111-111111111101', 'deployed', 3, 1, 'Hampankatta', '+91-98450-11001'),
    ('55555555-5555-5555-5555-555555555502', 'MCC Road Surfacing Squad B', '11111111-1111-1111-1111-111111111101', 'available', 4, 0, 'Bejai', '+91-98450-11002'),
    ('55555555-5555-5555-5555-555555555503', 'Monsoon Drainage Desilting Team', '11111111-1111-1111-1111-111111111102', 'available', 3, 1, 'Kankanady', '+91-98450-11003'),
    ('55555555-5555-5555-5555-555555555504', 'Electrical & Streetlight Quick Response', '11111111-1111-1111-1111-111111111103', 'available', 4, 0, 'Kadri', '+91-98450-11004'),
    ('55555555-5555-5555-5555-555555555505', 'Water Main Emergency Repair Crew', '11111111-1111-1111-1111-111111111104', 'deployed', 2, 1, 'Surathkal', '+91-98450-11005')
ON CONFLICT (name) DO NOTHING;

INSERT INTO public.equipment (name, code, department_id, assigned_team_id, status, quantity, location) VALUES
    ('Cold-Mix Asphalt Compactor', 'EQ-ROADS-01', '11111111-1111-1111-1111-111111111101', '55555555-5555-5555-5555-555555555501', 'in_use', 2, 'Hampankatta Yard'),
    ('High-Pressure Jetting Suction Truck', 'EQ-DRAIN-01', '11111111-1111-1111-1111-111111111102', '55555555-5555-5555-5555-555555555503', 'available', 1, 'Kankanady Depot'),
    ('Insulated Hydraulic Boom Lift', 'EQ-ELEC-01', '11111111-1111-1111-1111-111111111103', '55555555-5555-5555-5555-555555555504', 'available', 1, 'Kadri Sub-station'),
    ('Pipe Leak Acoustic Detector & Clamp Kit', 'EQ-WATER-01', '11111111-1111-1111-1111-111111111104', '55555555-5555-5555-5555-555555555505', 'in_use', 2, 'Surathkal Store')
ON CONFLICT (code) DO NOTHING;

INSERT INTO public.budgets (id, department_id, fiscal_year, allocated_amount, approved_amount, spent_amount) VALUES
    ('66666666-6666-6666-6666-666666666601', '11111111-1111-1111-1111-111111111101', '2026-27', 2500000.00, 950000.00, 420000.00),
    ('66666666-6666-6666-6666-666666666602', '11111111-1111-1111-1111-111111111102', '2026-27', 1800000.00, 620000.00, 290000.00),
    ('66666666-6666-6666-6666-666666666603', '11111111-1111-1111-1111-111111111103', '2026-27', 1200000.00, 410000.00, 185000.00),
    ('66666666-6666-6666-6666-666666666604', '11111111-1111-1111-1111-111111111104', '2026-27', 1500000.00, 500000.00, 210000.00),
    ('66666666-6666-6666-6666-666666666605', '11111111-1111-1111-1111-111111111105', '2026-27', 900000.00, 250000.00, 110000.00)
ON CONFLICT (department_id, fiscal_year) DO NOTHING;

-- 6. SYNTHETIC DEMONSTRATION MASTER ISSUES (Mangalore Coordinates)
INSERT INTO public.master_issues (
    id, issue_code, title, description, category_id, department_id, jurisdiction_id,
    latitude, longitude, address, locality, ward,
    status, verification_status, risk_score, evidence_confidence, priority_level,
    recommended_action, is_emergency, emergency_reason, report_count, is_demo_data, first_reported_at
) VALUES
(
    '77777777-7777-7777-7777-777777777701', 'KD-1001',
    '[DEMO] Deep arterial potholes near Hampankatta Signal & School Zone',
    'Multiple deep carriageway craters along the busy Hampankatta-Jyothi stretch near school crossing, causing sudden braking and two-wheeler skids.',
    '33333333-3333-3333-3333-333333333301', '11111111-1111-1111-1111-111111111101', '22222222-2222-2222-2222-222222222201',
    12.8704, 74.8436, 'Near Wenlock & Milagres School Stretch, Hampankatta', 'Hampankatta', 'WARD-39',
    'prioritised', 'field_verified', 91.50, 88.00, 'critical',
    'priority_repair', FALSE, NULL, 7, TRUE, NOW() - INTERVAL '9 days'
),
(
    '77777777-7777-7777-7777-777777777702', 'KD-1002',
    '[DEMO] Exposed live junction wires & tilted pole at Kadri Park Road',
    'Damaged electrical feeder box with exposed wiring at pedestrian height near Kadri Park entrance.',
    '33333333-3333-3333-3333-333333333307', '11111111-1111-1111-1111-111111111103', '22222222-2222-2222-2222-222222222202',
    12.8861, 74.8554, 'Kadri Park Main Gate, Mallikatte', 'Kadri', 'WARD-32',
    'awaiting_approval', 'field_verified', 96.00, 92.00, 'emergency',
    'immediate_safety_escalation', TRUE, 'Exposed electrical hazard in high-footfall public park corridor', 4, TRUE, NOW() - INTERVAL '1 day'
),
(
    '77777777-7777-7777-7777-777777777703', 'KD-1003',
    '[DEMO] Stormwater drain blockage & overflow at Kottara Chowki',
    'Heavy silt and plastic blockage in roadside culvert causing waterlogging across two lanes during rain.',
    '33333333-3333-3333-3333-333333333302', '11111111-1111-1111-1111-111111111102', '22222222-2222-2222-2222-222222222207',
    12.9058, 74.8348, 'Kottara Chowki Junction, NH-66 Service Road', 'Derebail', 'WARD-24',
    'in_progress', 'field_verified', 82.00, 85.00, 'high',
    'priority_repair', FALSE, NULL, 5, TRUE, NOW() - INTERVAL '6 days'
),
(
    '77777777-7777-7777-7777-777777777704', 'KD-1004',
    '[DEMO] Continuous potable water pipeline leak near Bejai Church Road',
    'Sub-surface joint leak seeping clean water onto asphalt for 4 days.',
    '33333333-3333-3333-3333-333333333304', '11111111-1111-1111-1111-111111111104', '22222222-2222-2222-2222-222222222203',
    12.8878, 74.8422, 'Bejai Church Cross Road', 'Bejai', 'WARD-31',
    'awaiting_verification', 'urgent_verification_needed', 76.50, 42.00, 'high',
    'urgent_verification', FALSE, NULL, 2, TRUE, NOW() - INTERVAL '4 days'
),
(
    '77777777-7777-7777-7777-777777777705', 'KD-1005',
    '[DEMO] 6 consecutive streetlights out along Surathkal NITK stretch',
    'Dark stretch near pedestrian crossing creating night-time visibility risk.',
    '33333333-3333-3333-3333-333333333306', '11111111-1111-1111-1111-111111111103', '22222222-2222-2222-2222-222222222205',
    12.9905, 74.7944, 'Surathkal Market to NITK Gate', 'Surathkal', 'WARD-02',
    'verified', 'community_supported', 71.00, 78.00, 'high',
    'scheduled_maintenance', FALSE, NULL, 3, TRUE, NOW() - INTERVAL '5 days'
),
(
    '77777777-7777-7777-7777-777777777706', 'KD-1006',
    '[DEMO] Broken footpath slabs near Kankanady Market',
    'Missing concrete drain cover slabs on pedestrian walkway.',
    '33333333-3333-3333-3333-333333333308', '11111111-1111-1111-1111-111111111101', '22222222-2222-2222-2222-222222222204',
    12.8685, 74.8609, 'Kankanady Bypass Footpath', 'Kankanady', 'WARD-46',
    'resolved', 'field_verified', 64.00, 90.00, 'medium',
    'scheduled_maintenance', FALSE, NULL, 3, TRUE, NOW() - INTERVAL '15 days'
),
(
    '77777777-7777-7777-7777-777777777707', 'KD-1007',
    '[DEMO] Reopened pothole patch near Pumpwell Circle',
    'Previously patched pothole eroded again after heavy rain; reopened for quality inspection.',
    '33333333-3333-3333-3333-333333333301', '11111111-1111-1111-1111-111111111101', '22222222-2222-2222-2222-222222222204',
    12.8648, 74.8675, 'Pumpwell Circle Service Lane', 'Kankanady', 'WARD-46',
    'reopened', 'field_verified', 84.50, 89.00, 'high',
    'priority_repair', FALSE, NULL, 4, TRUE, NOW() - INTERVAL '12 days'
)
ON CONFLICT (issue_code) DO NOTHING;

-- 7. EXPLAINABLE RISK ASSESSMENTS FOR DEMO ISSUES
INSERT INTO public.risk_assessments (master_issue_id, config_id, scoring_version, risk_score, evidence_confidence, priority_level, recommended_action, is_emergency, calculation_breakdown, explanation_reasons) VALUES
(
    '77777777-7777-7777-7777-777777777701', '44444444-4444-4444-4444-444444444401', 'DEMO-WEIGHTS-v1.0',
    91.50, 88.00, 'critical', 'priority_repair', FALSE,
    '{"severity": 92, "safety": 95, "exposure": 94, "impact": 85, "duration": 88, "context": 96}'::jsonb,
    '["High visible carriageway damage severity", "High arterial traffic exposure", "Located near school & hospital zone", "7 supporting citizen/police reports consolidated", "Unresolved for 9 days"]'::jsonb
),
(
    '77777777-7777-7777-7777-777777777702', '44444444-4444-4444-4444-444444444401', 'DEMO-WEIGHTS-v1.0',
    96.00, 92.00, 'emergency', 'immediate_safety_escalation', TRUE,
    '{"severity": 95, "safety": 100, "exposure": 92, "impact": 90, "duration": 60, "context": 98}'::jsonb,
    '["EMERGENCY ESCALATION: Exposed electrical hazard", "High pedestrian footfall near Kadri Park", "Field-verified safety threat"]'::jsonb
),
(
    '77777777-7777-7777-7777-777777777704', '44444444-4444-4444-4444-444444444401', 'DEMO-WEIGHTS-v1.0',
    76.50, 42.00, 'high', 'urgent_verification', FALSE,
    '{"severity": 72, "safety": 65, "exposure": 80, "impact": 88, "duration": 70, "context": 75}'::jsonb,
    '["High potential water loss impact", "Low evidence confidence (42%) — triggers urgent field verification rather than rejection"]'::jsonb
);

-- 8. DEMO WORK ORDER
INSERT INTO public.work_orders (
    id, work_order_code, master_issue_id, department_id, budget_id,
    title, work_description, estimated_cost, approved_budget, actual_cost,
    status, start_date, target_completion_date
) VALUES (
    '88888888-8888-8888-8888-888888888801', 'WO-2001',
    '77777777-7777-7777-7777-777777777703',
    '11111111-1111-1111-1111-111111111102',
    '66666666-6666-6666-6666-666666666602',
    '[DEMO] Desilting & Culvert Clearance at Kottara Chowki',
    'Deploy jetting suction unit and clear 40m stormwater culvert.',
    45000.00, 45000.00, 18000.00,
    'in_progress', CURRENT_DATE - 2, CURRENT_DATE + 2
) ON CONFLICT (work_order_code) DO NOTHING;

INSERT INTO public.work_order_assignments (work_order_id, team_id, notes) VALUES
    ('88888888-8888-8888-8888-888888888801', '55555555-5555-5555-5555-555555555503', 'Assigned Monsoon Drainage Desilting Team with Jetting Truck');
