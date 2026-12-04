import { HelpCircle, CheckCircle2 } from 'lucide-react';
import CitizenShell from './CitizenShell';

const FAQS = [
  {
    q: 'When do I receive reward points?',
    a: 'Reward points are credited only after the government verifies and approves the completed repair work. Simply submitting a report does not award points immediately.',
  },
  {
    q: 'What happens if multiple citizens report the same issue?',
    a: 'KudlaNirmaan automatically consolidates duplicate reports within GPS proximity and category into one Master Issue, preserving all citizen photos and strengthening evidence confidence.',
  },
  {
    q: 'How can I verify that a repair was actually completed?',
    a: 'Once a maintenance team finishes the repair and uploads before-and-after photos, a government officer independently verifies and approves the work. You will receive a notification with the approved completion photograph.',
  },
];

export default function CitizenHelpPage() {
  return (
    <CitizenShell title="Help & FAQ" subtitle="How KudlaNirmaan works for Mangalore citizens">
      <div className="mx-auto max-w-3xl space-y-4">
        {FAQS.map((f) => (
          <div key={f.q} className="card p-5">
            <h3 className="flex items-center gap-2 text-base font-bold text-white">
              <HelpCircle className="h-4 w-4 shrink-0 text-emerald-400" />
              {f.q}
            </h3>
            <p className="mt-2 flex items-start gap-2 text-sm text-emerald-100/80">
              <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-500" />
              <span>{f.a}</span>
            </p>
          </div>
        ))}
      </div>
    </CitizenShell>
  );
}
