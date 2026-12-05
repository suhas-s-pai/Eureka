import { useEffect, useState } from 'react';
import { MapPin, Plus, Pencil, Trash2, Bell, Wrench, Sparkles } from 'lucide-react';
import FrequentPlaceEditor from './FrequentPlaceEditor';
import { useToast } from '../../contexts/ToastContext';
import {
  listFrequentLocations,
  createFrequentLocation,
  updateFrequentLocation,
  deleteFrequentLocation,
  isOnboardingPromptDismissed,
  dismissOnboardingPrompt,
} from '../../services/frequentLocationsService';

export default function FrequentLocationsSection({
  userId = null,
  showOnboardingPrompt = true,
}) {
  const toast = useToast();
  const [locations, setLocations] = useState([]);
  const [loading, setLoading] = useState(true);
  const [mode, setMode] = useState('list'); // 'list' | 'add' | 'edit'
  const [editingLoc, setEditingLoc] = useState(null);
  const [saving, setSaving] = useState(false);
  const [dismissedPrompt, setDismissedPrompt] = useState(() =>
    isOnboardingPromptDismissed(userId)
  );

  const loadLocations = async () => {
    setLoading(true);
    try {
      const rows = await listFrequentLocations();
      setLocations(rows);
    } catch {
      // Leave empty safely
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    setDismissedPrompt(isOnboardingPromptDismissed(userId));
    loadLocations();
  }, [userId]);

  const handleSaveNew = async (payload) => {
    setSaving(true);
    try {
      const created = await createFrequentLocation(payload);
      setLocations((prev) => [created, ...prev]);
      setMode('list');
      toast.success(`Saved frequent location "${created.label}"`);
    } catch (err) {
      toast.error(err?.message || 'Failed to save frequent location');
    } finally {
      setSaving(false);
    }
  };

  const handleSaveEdit = async (payload) => {
    if (!editingLoc?.id) return;
    setSaving(true);
    try {
      const updated = await updateFrequentLocation(editingLoc.id, payload);
      setLocations((prev) => prev.map((x) => (x.id === updated.id ? updated : x)));
      setEditingLoc(null);
      setMode('list');
      toast.success(`Updated "${updated.label}"`);
    } catch (err) {
      toast.error(err?.message || 'Failed to update location');
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (loc) => {
    try {
      await deleteFrequentLocation(loc.id);
      setLocations((prev) => prev.filter((x) => x.id !== loc.id));
      toast.info(`Removed "${loc.label}"`);
    } catch (err) {
      toast.error(err?.message || 'Could not delete location');
    }
  };

  const handleTogglePref = async (loc, field) => {
    const nextVal = !(loc[field] !== false);
    setLocations((prev) =>
      prev.map((x) => (x.id === loc.id ? { ...x, [field]: nextVal } : x))
    );
    try {
      const updated = await updateFrequentLocation(loc.id, { [field]: nextVal });
      setLocations((prev) => prev.map((x) => (x.id === updated.id ? updated : x)));
    } catch (err) {
      setLocations((prev) =>
        prev.map((x) => (x.id === loc.id ? { ...x, [field]: !nextVal } : x))
      );
      toast.error(err?.message || 'Failed to update notification preference');
    }
  };

  const handleSkipPrompt = () => {
    dismissOnboardingPrompt(userId);
    setDismissedPrompt(true);
  };

  return (
    <div className="card p-5 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="flex items-center gap-2 text-base font-bold text-white">
            <MapPin className="h-4 w-4 text-emerald-400" />
            Frequent Locations
          </h3>
          <p className="mt-0.5 text-xs text-emerald-200/75">
            Opt-in proximity alerts (max 1,000m) for places you visit daily — no continuous background tracking.
          </p>
        </div>

        {mode === 'list' && (
          <button
            type="button"
            onClick={() => {
              setEditingLoc(null);
              setMode('add');
            }}
            className="btn-primary py-1.5 text-xs"
          >
            <Plus className="h-3.5 w-3.5" />
            Add Location
          </button>
        )}
      </div>

      {/* First-login / skipped onboarding banner */}
      {showOnboardingPrompt && !loading && locations.length === 0 && !dismissedPrompt && mode === 'list' && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-emerald-500/40 bg-emerald-950/50 p-4 text-xs">
          <div className="flex items-start gap-2.5">
            <Sparkles className="mt-0.5 h-4 w-4 shrink-0 text-emerald-400" />
            <div>
              <p className="font-semibold text-white">Which places do you frequently visit?</p>
              <p className="mt-0.5 text-emerald-200/80">
                Save your Home, College, Workplace, or Bus Stand to receive civic issue &amp; repair alerts within 1 km.
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <button type="button" onClick={handleSkipPrompt} className="btn-secondary py-1.5 text-xs">
              Skip for now
            </button>
            <button type="button" onClick={() => setMode('add')} className="btn-primary py-1.5 text-xs">
              <Plus className="h-3.5 w-3.5" />
              Add Frequent Place
            </button>
          </div>
        </div>
      )}

      {mode === 'add' && (
        <div className="rounded-xl border border-emerald-800/70 bg-[#06180f] p-4">
          <h4 className="mb-3 text-sm font-bold text-white">Add a Frequently Visited Location</h4>
          <FrequentPlaceEditor
            onSave={handleSaveNew}
            onCancel={() => setMode('list')}
            submitLabel="Save Frequent Location"
            busy={saving}
            compactMap
          />
        </div>
      )}

      {mode === 'edit' && editingLoc && (
        <div className="rounded-xl border border-emerald-700/70 bg-[#06180f] p-4">
          <h4 className="mb-3 text-sm font-bold text-white">Edit Frequent Location: {editingLoc.label}</h4>
          <FrequentPlaceEditor
            initialValue={editingLoc}
            onSave={handleSaveEdit}
            onCancel={() => {
              setEditingLoc(null);
              setMode('list');
            }}
            submitLabel="Update Location"
            busy={saving}
            compactMap
          />
        </div>
      )}

      {mode === 'list' && (
        loading ? (
          <div className="grid gap-3 sm:grid-cols-2">
            {[1, 2].map((n) => (
              <div key={n} className="h-24 animate-pulse rounded-xl bg-emerald-950/60" />
            ))}
          </div>
        ) : locations.length === 0 ? (
          <div className="rounded-xl border border-emerald-800/50 bg-[#071c12] p-5 text-center text-xs text-emerald-200/75">
            No frequent locations saved yet. Click <strong>Add Location</strong> to monitor areas like Home, College, or Workplace.
          </div>
        ) : (
          <div className="grid gap-3 md:grid-cols-2">
            {locations.map((loc) => (
              <div
                key={loc.id}
                className="flex flex-col justify-between gap-3 rounded-xl border border-emerald-800/60 bg-[#071c12] p-3.5"
              >
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <p className="text-sm font-bold text-white">{loc.label}</p>
                      <span className="rounded-full bg-emerald-900/70 px-2 py-0.5 font-mono text-[10px] font-semibold text-emerald-300">
                        ≤ {Math.min(1000, Number(loc.radius_meters || 1000))}m
                      </span>
                    </div>
                    <p className="mt-0.5 text-xs text-emerald-200/80">
                      {loc.address || loc.locality}
                      {loc.address && loc.locality && !loc.address.includes(loc.locality) ? ` • ${loc.locality}` : ''}
                    </p>
                    <p className="mt-0.5 font-mono text-[10px] text-emerald-300/60">
                      {Number(loc.latitude).toFixed(4)}, {Number(loc.longitude).toFixed(4)}
                    </p>
                  </div>

                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      aria-label={`Edit ${loc.label}`}
                      onClick={() => {
                        setEditingLoc(loc);
                        setMode('edit');
                      }}
                      className="rounded-lg p-1.5 text-emerald-300/75 hover:bg-emerald-900/50 hover:text-white"
                    >
                      <Pencil className="h-3.5 w-3.5" />
                    </button>
                    <button
                      type="button"
                      aria-label={`Delete ${loc.label}`}
                      onClick={() => handleDelete(loc)}
                      className="rounded-lg p-1.5 text-emerald-300/60 hover:bg-rose-950/60 hover:text-rose-300"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>

                {/* Per-location notification preference toggles */}
                <div className="flex flex-wrap gap-2 border-t border-emerald-900/60 pt-2.5 text-[11px]">
                  <button
                    type="button"
                    onClick={() => handleTogglePref(loc, 'notify_new_issues')}
                    className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 font-medium transition-colors ${
                      loc.notify_new_issues !== false
                        ? 'border-emerald-500/60 bg-emerald-500/15 text-emerald-200'
                        : 'border-stone-700 bg-stone-900/50 text-stone-400'
                    }`}
                  >
                    <Bell className="h-3 w-3" />
                    New Issues: {loc.notify_new_issues !== false ? 'ON' : 'OFF'}
                  </button>
                  <button
                    type="button"
                    onClick={() => handleTogglePref(loc, 'notify_repairs')}
                    className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 font-medium transition-colors ${
                      loc.notify_repairs !== false
                        ? 'border-sky-500/60 bg-sky-500/15 text-sky-200'
                        : 'border-stone-700 bg-stone-900/50 text-stone-400'
                    }`}
                  >
                    <Wrench className="h-3 w-3" />
                    Repairs: {loc.notify_repairs !== false ? 'ON' : 'OFF'}
                  </button>
                </div>
              </div>
            ))}
          </div>
        )
      )}
    </div>
  );
}
