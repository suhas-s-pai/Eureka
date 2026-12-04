const PRIORITY_STYLES = {
  emergency: 'bg-red-100 text-red-800 border-red-300',
  critical: 'bg-orange-100 text-orange-800 border-orange-300',
  high: 'bg-amber-100 text-amber-800 border-amber-300',
  medium: 'bg-sky-100 text-sky-800 border-sky-300',
  low: 'bg-stone-100 text-stone-700 border-stone-300',
};

const STATUS_STYLES = {
  report_submitted: 'bg-stone-100 text-stone-700 border-stone-300',
  community_verification: 'bg-amber-100 text-amber-900 border-amber-300',
  under_analysis: 'bg-sky-100 text-sky-800 border-sky-200',
  awaiting_verification: 'bg-amber-100 text-amber-800 border-amber-200',
  verified: 'bg-forest-100 text-forest-800 border-forest-200',
  prioritised: 'bg-indigo-100 text-indigo-800 border-indigo-200',
  awaiting_approval: 'bg-purple-100 text-purple-800 border-purple-200',
  repair_requested: 'bg-sky-100 text-sky-900 border-sky-300',
  quotation_submitted: 'bg-amber-100 text-amber-900 border-amber-300',
  quotation_approved: 'bg-teal-100 text-teal-900 border-teal-300',
  inspection_assigned: 'bg-violet-100 text-violet-900 border-violet-300',
  inspection_submitted: 'bg-fuchsia-100 text-fuchsia-900 border-fuchsia-300',
  work_order_created: 'bg-cyan-100 text-cyan-800 border-cyan-200',
  assigned: 'bg-blue-100 text-blue-800 border-blue-200',
  in_progress: 'bg-amber-100 text-amber-900 border-amber-300',
  repair_completed: 'bg-teal-100 text-teal-800 border-teal-200',
  awaiting_repair_verification: 'bg-yellow-100 text-yellow-800 border-yellow-300',
  resolved: 'bg-leaf-100 text-forest-900 border-leaf-400',
  reopened: 'bg-rose-100 text-rose-800 border-rose-300',
  rejected_with_reason: 'bg-stone-200 text-stone-700 border-stone-300',
  pending_approval: 'bg-amber-100 text-amber-800 border-amber-300',
  approved: 'bg-sky-100 text-sky-900 border-sky-300',
  paid: 'bg-emerald-100 text-emerald-900 border-emerald-400',
  rejected: 'bg-rose-100 text-rose-800 border-rose-300',
};

export function PriorityBadge({ level, isEmergency }) {
  const key = isEmergency ? 'emergency' : level || 'medium';
  return (
    <span
      className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-xs font-semibold uppercase tracking-wide ${
        PRIORITY_STYLES[key] || PRIORITY_STYLES.medium
      }`}
    >
      {key}
    </span>
  );
}

const STATUS_LABELS = {
  community_verification: 'Awaiting Community Confirmation',
};

export function StatusBadge({ status }) {
  const label = STATUS_LABELS[status] || (status || 'unknown').replace(/_/g, ' ');
  return (
    <span
      className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-xs font-medium capitalize ${
        STATUS_STYLES[status] || 'bg-stone-100 text-stone-700 border-stone-300'
      }`}
    >
      {label}
    </span>
  );
}

const VERIFICATION_STYLES = {
  unverified: 'bg-stone-100 text-stone-700 border-stone-300',
  community_verification: 'bg-amber-100 text-amber-900 border-amber-300',
  community_supported: 'bg-sky-100 text-sky-800 border-sky-200',
  urgent_verification_needed: 'bg-amber-100 text-amber-800 border-amber-300',
  official_verified: 'bg-emerald-100 text-emerald-900 border-emerald-300',
  field_verified: 'bg-emerald-100 text-emerald-900 border-emerald-400',
  disputed: 'bg-orange-100 text-orange-800 border-orange-300',
  rejected: 'bg-rose-100 text-rose-800 border-rose-300',
};

const VERIFICATION_LABELS = {
  community_verification: 'Community Confirmation Pending',
};

export function VerificationBadge({ status }) {
  const label = VERIFICATION_LABELS[status] || (status || 'unverified').replace(/_/g, ' ');
  return (
    <span
      className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-[11px] font-semibold capitalize ${
        VERIFICATION_STYLES[status] || VERIFICATION_STYLES.unverified
      }`}
    >
      {label}
    </span>
  );
}

export function ConfirmationEligibilityBadge({ eligible, distinctConfirmations = 0 }) {
  if (!eligible && distinctConfirmations < 2) {
    return null;
  }
  return (
    <span className="inline-flex items-center rounded-full border border-emerald-400/70 bg-emerald-500/20 px-2.5 py-0.5 text-[11px] font-semibold text-emerald-200">
      Eligible for Government Review
    </span>
  );
}

export function DemoBadge() {
  return (
    <span className="inline-flex items-center rounded border border-amber-300 bg-amber-50 px-1.5 py-0.5 font-mono text-[10px] font-semibold uppercase text-amber-800">
      Demo Data
    </span>
  );
}
