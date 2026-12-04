const PRIORITY_STYLES = {
  emergency: 'bg-red-100 text-red-800 border-red-300',
  critical: 'bg-orange-100 text-orange-800 border-orange-300',
  high: 'bg-amber-100 text-amber-800 border-amber-300',
  medium: 'bg-sky-100 text-sky-800 border-sky-300',
  low: 'bg-stone-100 text-stone-700 border-stone-300',
};

const STATUS_STYLES = {
  report_submitted: 'bg-stone-100 text-stone-700 border-stone-300',
  community_verification: 'bg-teal-100 text-teal-900 border-teal-300',
  under_analysis: 'bg-sky-100 text-sky-800 border-sky-200',
  awaiting_verification: 'bg-amber-100 text-amber-800 border-amber-200',
  verified: 'bg-forest-100 text-forest-800 border-forest-200',
  prioritised: 'bg-indigo-100 text-indigo-800 border-indigo-200',
  awaiting_approval: 'bg-purple-100 text-purple-800 border-purple-200',
  work_order_created: 'bg-cyan-100 text-cyan-800 border-cyan-200',
  assigned: 'bg-blue-100 text-blue-800 border-blue-200',
  in_progress: 'bg-amber-100 text-amber-900 border-amber-300',
  repair_completed: 'bg-teal-100 text-teal-800 border-teal-200',
  awaiting_repair_verification: 'bg-yellow-100 text-yellow-800 border-yellow-300',
  resolved: 'bg-leaf-100 text-forest-900 border-leaf-400',
  reopened: 'bg-rose-100 text-rose-800 border-rose-300',
  rejected_with_reason: 'bg-stone-200 text-stone-700 border-stone-300',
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

export function StatusBadge({ status }) {
  const label = (status || 'unknown').replace(/_/g, ' ');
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

export function DemoBadge() {
  return (
    <span className="inline-flex items-center rounded border border-amber-300 bg-amber-50 px-1.5 py-0.5 font-mono text-[10px] font-semibold uppercase text-amber-800">
      Demo Data
    </span>
  );
}
