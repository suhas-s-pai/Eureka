# Kudla360 Architecture

## 1. End-to-End Lifecycle
1. **Submission:** Citizen or Traffic Police submits a geotagged report with photos via `POST /api/reports`.
2. **Evidence Storage & AI Adapter:** Images upload to Supabase Storage (`kudla360-evidence`); `aiEvidenceService` performs preliminary checks (clearly labelled demo mode if no vision API key is set).
3. **Duplicate Consolidation:** `duplicateDetectionService` checks open `master_issues` in the same category within category-specific radius (60m–250m) + token similarity.
4. **Intelligence Engine:** `intelligenceEngine.assessMasterIssueRisk` computes `risk_score` (0–100), `evidence_confidence` (0–100), `priority_level`, `recommended_action`, and `is_emergency`, storing an explainable snapshot in `risk_assessments`.
5. **Inspection & Work Orders:** Field Inspectors/Engineers verify on site; Department Officers/Supervisors create and assign Work Orders; Contractors update progress (`awaiting_repair_verification`); Inspectors independently verify (`resolved` or `reopened`).
6. **Auditability:** All state transitions, priority overrides, and role changes are appended to `audit_logs`.

## 2. Role-Based Access Control (9 Roles)
- `citizen`
- `traffic_police`
- `government_admin`
- `department_officer`
- `field_inspector`
- `engineer`
- `maintenance_supervisor`
- `contractor`
- `auditor`

Citizens can only self-register as `citizen` (enforced by database trigger `handle_new_user` and backend middleware). Official roles must be provisioned by `government_admin`.
