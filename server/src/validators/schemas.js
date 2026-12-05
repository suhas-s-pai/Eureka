import { z } from 'zod';

export const createReportSchema = z.object({
  title: z.string().min(3).max(200).optional().nullable(),
  category_id: z
    .string()
    .trim()
    .min(1, 'Valid category_id or slug is required')
    .refine(
      (val) =>
        /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(val) ||
        /^[a-z0-9-]+$/i.test(val) ||
        [
          'road and pothole repair',
          'drainage and sewerage',
          'streetlight and electrical maintenance',
          'water pipeline maintenance',
          'waste management',
          'general infrastructure maintenance',
        ].includes(val.toLowerCase()),
      'Invalid infrastructure category format'
    ),
  description: z.string().min(10, 'Description must be at least 10 characters').max(2000),
  severity_observation: z.enum(['low', 'moderate', 'high', 'critical']).optional().default('moderate'),
  traffic_exposure_note: z.string().max(500).optional().nullable(),
  is_accident_prone: z
    .union([z.boolean(), z.string()])
    .transform((v) => v === true || v === 'true')
    .optional()
    .default(false),
  latitude: z.coerce.number().min(12.5).max(13.5, 'Latitude must be within Mangalore/DK region (12.5 - 13.5)'),
  longitude: z.coerce.number().min(74.4).max(75.5, 'Longitude must be within Mangalore/DK region (74.4 - 75.5)'),
  address: z.string().max(300).optional().nullable(),
  locality: z.string().max(120).optional().nullable(),
  ward: z.string().max(60).optional().nullable(),
  gps_accuracy_meters: z.coerce.number().min(0).max(50000).optional().nullable(),
  location_captured_at: z.string().optional().nullable(),
  location_permission_status: z.string().max(40).optional().nullable(),
  evidence_capture_method: z.string().max(40).optional().nullable(),
});

export const validationVoteSchema = z.object({
  vote_type: z.enum(['confirm', 'flag']),
  reason: z.string().max(500).optional().nullable(),
});

export const inspectionSchema = z.object({
  master_issue_id: z.string().uuid(),
  verification_request_id: z.string().uuid().optional().nullable(),
  inspection_type: z.enum(['field', 'engineering']).default('field'),
  physical_observations: z.string().min(10, 'Inspection explanation must be at least 10 characters').max(2000),
  technical_notes: z.string().max(2000).optional().nullable(),
  recommended_method: z.string().max(500).optional().nullable(),
  safety_concerns: z.string().max(1500).optional().nullable(),
  damage_measurements: z
    .union([
      z.record(z.any()),
      z.string().transform((val) => {
        if (!val || !val.trim()) return {};
        try {
          return JSON.parse(val);
        } catch {
          return { raw: val };
        }
      }),
    ])
    .optional()
    .default({}),
  estimated_repair_cost: z.coerce.number().min(0).optional().nullable(),
  estimated_duration_hours: z.coerce.number().int().min(1).optional().nullable(),
  inspection_outcome: z.enum(['issue_confirmed', 'issue_not_found']).optional(),
  verification_result: z.enum(['verified', 'needs_more_evidence', 'rejected', 'emergency_escalated']).optional(),
  actual_latitude: z.coerce.number().min(-90).max(90).optional().nullable(),
  actual_longitude: z.coerce.number().min(-180).max(180).optional().nullable(),
  gps_accuracy_meters: z.coerce.number().min(0).max(50000).optional().nullable(),
  location_captured_at: z.string().optional().nullable(),
  reverse_geocoded_address: z.string().max(400).optional().nullable(),
});

export const verifyComplaintSchema = z.object({
  decision: z.enum(['verify', 'reject', 'needs_info']),
  notes: z.string().max(1000).optional().nullable(),
});

export const executionPathSchema = z.object({
  execution_path: z.enum(['hire_repair_team', 'field_engineer', 'government_crew', 'standard']),
});

export const createRepairRequestSchema = z.object({
  master_issue_id: z.string().uuid(),
  team_id: z.string().uuid(),
  scope_notes: z.string().min(5, 'Repair scope notes must be at least 5 characters').max(2000),
  priority_note: z.string().max(500).optional().nullable(),
  target_date: z.string().optional().nullable(),
  quotation_required: z.boolean().optional().default(true),
  allow_reassignment: z.boolean().optional().default(false),
  reassignment_reason: z.string().max(1000).optional().nullable(),
});

export const respondRepairRequestSchema = z.object({
  decision: z.enum(['accept', 'reject']),
  note: z.string().max(1000).optional().nullable(),
});

export const submitQuotationSchema = z.object({
  quoted_amount: z.coerce.number().min(0, 'Quoted amount must be zero or positive'),
  estimated_duration_days: z.coerce.number().int().min(1).max(365),
  proposed_method: z.string().min(5, 'Proposed repair method must be at least 5 characters').max(1500),
  materials_breakdown: z.string().min(3, 'Materials breakdown is required').max(1500),
  quotation_notes: z.string().max(1500).optional().nullable(),
});

export const reviewQuotationSchema = z.object({
  decision: z.enum(['approve', 'reject']),
  review_notes: z.string().max(1500).optional().nullable(),
  target_completion_date: z.string().optional().nullable(),
});

export const inspectionDecisionSchema = z.object({
  decision: z.enum(['arrange_government_crew', 'hire_external_team', 'request_reinspection']),
  notes: z.string().max(1500).optional().nullable(),
  team_id: z.string().uuid().optional().nullable(),
  estimated_cost: z.coerce.number().min(0).optional().nullable(),
  target_completion_date: z.string().optional().nullable(),
  required_equipment: z.string().max(500).optional().nullable(),
  instructions: z.string().max(2000).optional().nullable(),
  reassign_engineer_id: z.string().uuid().optional().nullable(),
});

export const overridePrioritySchema = z.object({
  risk_score: z.coerce.number().min(0).max(100),
  priority_level: z.enum(['emergency', 'critical', 'high', 'medium', 'low']),
  recommended_action: z.enum([
    'immediate_safety_escalation',
    'urgent_verification',
    'priority_repair',
    'scheduled_maintenance',
    'routine_monitoring',
    'request_additional_evidence',
  ]),
  reason: z.string().min(10, 'Mandatory override reason must be at least 10 characters').max(1000),
});

export const emergencyEscalationSchema = z.object({
  action: z.enum(['escalate', 'acknowledge', 'clear']),
  reason: z.string().min(5, 'Reason must be at least 5 characters').max(1000),
});

export const createWorkOrderSchema = z.object({
  master_issue_id: z.string().uuid(),
  department_id: z.string().uuid().optional().nullable(),
  title: z.string().min(5).max(250),
  work_description: z.string().min(10).max(2000),
  estimated_cost: z.coerce.number().min(0),
  approved_budget: z.coerce.number().min(0).optional(),
  start_date: z.string().optional().nullable(),
  target_completion_date: z.string().optional().nullable(),
});

export const assignWorkOrderSchema = z.object({
  team_id: z.string().uuid().optional().nullable(),
  contractor_id: z.string().uuid().optional().nullable(),
  notes: z.string().max(500).optional().nullable(),
});

export const workProgressSchema = z.object({
  progress_percent: z.coerce.number().int().min(0).max(100),
  status_note: z.string().min(5).max(1000),
  materials_used: z.array(z.string()).optional().default([]),
  actual_cost_incurred: z.coerce.number().min(0).optional().default(0),
  mark_completed: z.boolean().optional().default(false),
});

export const repairVerificationSchema = z.object({
  verification_status: z.enum(['approved_resolved', 'rejected_reopen']),
  observations: z.string().min(5).max(1000),
});

export const followedLocationSchema = z.object({
  label: z.string().trim().min(2, 'Location label must be at least 2 characters').max(100),
  locality: z.string().trim().min(2, 'Locality or area name is required').max(100),
  ward: z.string().trim().max(60).optional().nullable(),
  address: z.string().trim().max(240).optional().nullable(),
  latitude: z.coerce.number().min(12.5, 'Latitude must be within Mangalore region (12.5 - 13.5)').max(13.5),
  longitude: z.coerce.number().min(74.4, 'Longitude must be within Mangalore region (74.4 - 75.5)').max(75.5),
  radius_meters: z
    .coerce
    .number()
    .int()
    .min(50, 'Radius must be between 50m and 1,000m')
    .max(1000, 'Maximum proximity alert radius is 1,000m')
    .default(1000),
  notify_new_issues: z.boolean().optional().default(true),
  notify_repairs: z.boolean().optional().default(true),
});

export const followedLocationUpdateSchema = z
  .object({
    label: z.string().trim().min(2).max(100).optional(),
    locality: z.string().trim().min(2).max(100).optional(),
    ward: z.string().trim().max(60).optional().nullable(),
    address: z.string().trim().max(240).optional().nullable(),
    latitude: z.coerce.number().min(12.5).max(13.5).optional(),
    longitude: z.coerce.number().min(74.4).max(75.5).optional(),
    radius_meters: z.coerce.number().int().min(50).max(1000).optional(),
    notify_new_issues: z.boolean().optional(),
    notify_repairs: z.boolean().optional(),
  })
  .refine((v) => Object.keys(v).length > 0, { message: 'Provide at least one field to update' });

export const followedLocationBatchSchema = z.object({
  locations: z.array(followedLocationSchema).min(1, 'Add at least one location').max(20),
});

export const deviceTokenSchema = z.object({
  fcm_token: z.string().trim().min(20, 'Valid FCM registration token is required').max(4096),
  platform: z.enum(['android', 'web', 'ios']).default('android'),
  app_package_id: z.string().trim().max(160).optional().nullable(),
  device_id: z.string().trim().max(255).optional().nullable(),
  device_name: z.string().trim().max(255).optional().nullable(),
});

export const refreshDeviceTokenSchema = z.object({
  old_token: z.string().trim().min(20).max(4096).optional().nullable(),
  new_token: z.string().trim().min(20, 'Valid new FCM token is required').max(4096),
  platform: z.enum(['android', 'web', 'ios']).default('android'),
  app_package_id: z.string().trim().max(160).optional().nullable(),
  device_id: z.string().trim().max(255).optional().nullable(),
  device_name: z.string().trim().max(255).optional().nullable(),
});

export const proceedVerificationAssignSchema = z.object({
  department_id: z.string().uuid().optional().nullable(),
  team_leader_id: z.string().uuid().optional().nullable(),
  team_id: z.string().uuid().optional().nullable(),
  required_workers: z.coerce.number().int().min(1).max(50).optional().nullable(),
  reason: z.string().trim().min(5, 'Verification scope/instructions (min 5 chars) required').max(1500),
  instructions: z.string().trim().max(2000).optional().nullable(),
  deadline: z.string().optional().nullable(),
  allow_reassignment: z.boolean().optional().default(false),
  reassignment_reason: z.string().trim().max(1000).optional().nullable(),
  save_pending: z.boolean().optional().default(false),
});

export const requestAdditionalInfoAssignSchema = z.object({
  department_id: z.string().uuid().optional().nullable(),
  engineer_id: z.string().uuid().optional().nullable(),
  requested_info_details: z
    .string()
    .trim()
    .min(5, 'Please specify the additional information required (min 5 characters)')
    .max(2000),
  instructions: z.string().trim().max(2000).optional().nullable(),
  deadline: z.string().optional().nullable(),
  allow_reassignment: z.boolean().optional().default(false),
  reassignment_reason: z.string().trim().max(1000).optional().nullable(),
  save_pending: z.boolean().optional().default(false),
});

export const teamLeaderWorkersSchema = z.object({
  assigned_worker_ids: z.array(z.string().uuid()).min(1, 'Select at least one active team worker'),
  notes: z.string().trim().max(1000).optional().nullable(),
});

export const teamLeaderProgressSchema = z.object({
  status: z.enum(['accepted', 'in_progress', 'findings_submitted']),
  progress_percent: z.coerce.number().int().min(0).max(100).optional(),
  findings_summary: z.string().trim().min(5, 'Verification remarks/findings (min 5 characters) required').max(3000),
  latitude: z.coerce.number().min(-90).max(90).optional().nullable(),
  longitude: z.coerce.number().min(-180).max(180).optional().nullable(),
  gps_accuracy_meters: z.coerce.number().min(0).max(50000).optional().nullable(),
});

export const adminCreateUserSchema = z.object({
  email: z.string().email(),
  password: z.string().min(8),
  full_name: z.string().min(2).max(120),
  phone: z.string().max(20).optional().nullable(),
  role: z.enum([
    'citizen',
    'government_admin',
    'department_officer',
    'field_inspector',
    'engineer',
    'maintenance_supervisor',
    'contractor',
    'auditor',
  ]),
  department_id: z.string().uuid().optional().nullable(),
  locality: z.string().max(120).optional().nullable(),
});

export const citizenLocationSchema = z.object({
  latitude: z.coerce.number().min(-90).max(90),
  longitude: z.coerce.number().min(-180).max(180),
  accuracy_meters: z.coerce.number().min(0).max(50000).optional().nullable(),
  captured_at: z.string().optional().nullable(),
  permission_status: z.enum(['granted', 'denied', 'prompt', 'unavailable']).optional().default('granted'),
});

export const communityVoteSchema = z.object({
  decision: z.enum(['APPROVE', 'REJECT']),
});

const geojsonObject = z.record(z.any());

export const departmentUpsertSchema = z.object({
  name: z.string().min(3).max(160),
  code: z.string().min(3).max(40),
  description: z.string().max(2000).optional().nullable(),
  parent_authority: z.string().max(200).optional().nullable(),
  department_category: z
    .enum([
      'roads_infrastructure',
      'drainage_stormwater',
      'solid_waste_sanitation',
      'water_supply',
      'streetlight_electrical',
      'public_health',
      'parks_public_spaces',
      'traffic_transport',
      'other_infrastructure',
    ])
    .optional(),
  infrastructure_categories: z.array(z.string()).optional(),
  responsibilities: z.string().max(4000).optional().nullable(),
  head_officer_name: z.string().max(160).optional().nullable(),
  contact_email: z.string().email().optional().nullable().or(z.literal('')),
  contact_phone: z.string().max(30).optional().nullable(),
  office_address: z.string().max(400).optional().nullable(),
  working_hours: z.string().max(120).optional().nullable(),
  escalation_authority: z.string().max(200).optional().nullable(),
  authorized_officers: z.array(z.record(z.any())).optional(),
  is_active: z.boolean().optional(),
});

export const jurisdictionUpsertSchema = z.object({
  name: z.string().min(3).max(160),
  code: z.string().min(2).max(40),
  jurisdiction_type: z.enum(['ward', 'pvs', 'village', 'zone', 'highway_corridor', 'other_authority', 'port']),
  authority_name: z.string().min(3).max(200),
  locality_names: z.array(z.string()).optional(),
  ward_number: z.string().max(20).optional().nullable(),
  center_lat: z.coerce.number().min(12.5).max(13.5),
  center_lng: z.coerce.number().min(74.4).max(75.5),
  assigned_officer_name: z.string().max(160).optional().nullable(),
  assigned_officer_contact: z.string().max(40).optional().nullable(),
  responsible_department_id: z.string().uuid().optional().nullable(),
  infrastructure_categories: z.array(z.string()).optional(),
  overlap_notes: z.string().max(2000).optional().nullable(),
  data_source: z.string().max(200).optional(),
  official_verification_status: z
    .enum(['pending_official_records', 'verified_official', 'disputed', 'pvs_expansion_unverified'])
    .optional(),
  is_active: z.boolean().optional(),
  approval_status: z.enum(['draft', 'pending_review', 'approved', 'rejected']).optional(),
  boundary_geojson: geojsonObject.optional().nullable(),
});

export const highwayUpsertSchema = z.object({
  corridor_code: z.string().min(3).max(40),
  highway_category: z.enum(['national', 'state', 'major_district', 'other']),
  highway_number: z.string().min(2).max(40),
  official_name: z.string().min(3).max(200),
  start_location: z.string().max(160).optional().nullable(),
  end_location: z.string().max(160).optional().nullable(),
  alignment_geojson: geojsonObject,
  buffer_meters: z.coerce.number().int().min(10).max(400).optional(),
  maintaining_authority: z.string().min(3).max(200),
  maintenance_division: z.string().max(200).optional().nullable(),
  department_id: z.string().uuid().optional().nullable(),
  contact_email: z.string().email().optional().nullable().or(z.literal('')),
  contact_phone: z.string().max(30).optional().nullable(),
  office_address: z.string().max(400).optional().nullable(),
  ownership_certainty: z.enum(['mapped', 'uncertain', 'disputed']).optional(),
  is_active: z.boolean().optional(),
  data_source: z.string().max(200).optional(),
});

export const boundaryUploadSchema = z.object({
  geojson: geojsonObject,
  data_source: z.string().min(2).max(200),
  change_note: z.string().max(500).optional().nullable(),
});

export const routeSuggestSchema = z.object({
  latitude: z.coerce.number().min(12.5).max(13.5),
  longitude: z.coerce.number().min(74.4).max(75.5),
  category_id: z.string().uuid().optional().nullable(),
});

export const routingOverrideSchema = z.object({
  department_id: z.string().uuid(),
  jurisdiction_id: z.string().uuid().optional().nullable(),
  highway_corridor_id: z.string().uuid().optional().nullable(),
  reason: z.string().min(10).max(1000),
});

export const upsertBudgetSchema = z.object({
  department_id: z.string().uuid(),
  jurisdiction_id: z.string().uuid().optional().nullable(),
  fiscal_year: z.string().min(4).max(20).default('2026-27'),
  allocated_amount: z.coerce.number().min(0),
});

export const createExpenditureSchema = z.object({
  budget_id: z.string().uuid(),
  department_id: z.string().uuid(),
  work_order_id: z.string().uuid().optional().nullable(),
  master_issue_id: z.string().uuid().optional().nullable(),
  category_id: z.string().uuid().optional().nullable(),
  fiscal_year: z.string().min(4).max(20).default('2026-27'),
  approved_amount: z.coerce.number().min(0),
  paid_amount: z.coerce.number().min(0).optional().default(0),
  expenditure_date: z.string().optional().nullable(),
  payment_reference: z.string().max(120).optional().nullable(),
  description: z.string().min(5).max(1000),
});

export const reviewExpenditureSchema = z.object({
  action: z.enum(['approve', 'mark_paid', 'reject']),
  paid_amount: z.coerce.number().min(0).optional(),
  payment_reference: z.string().max(120).optional().nullable(),
  notes: z.string().max(500).optional().nullable(),
});
