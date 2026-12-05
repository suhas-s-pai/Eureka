import { useState } from 'react';
import { MapPin, Search, Crosshair, Plus, Save, X } from 'lucide-react';
import MapPicker from '../MapPicker';
import { captureCurrentGpsPosition } from '../../services/locationService';
import {
  FREQUENT_PLACE_LABELS,
  MANGALORE_LOCALITY_PRESETS,
  MAX_FREQUENT_RADIUS_METERS,
  MIN_FREQUENT_RADIUS_METERS,
  clampRadiusMeters,
  searchMangalorePlaces,
} from '../../services/frequentLocationsService';

export default function FrequentPlaceEditor({
  initialValue = null,
  onSave,
  onCancel = null,
  submitLabel = 'Save Frequent Location',
  busy = false,
  compactMap = false,
}) {
  const defaultPreset = MANGALORE_LOCALITY_PRESETS[0];
  const [label, setLabel] = useState(initialValue?.label || '');
  const [locality, setLocality] = useState(initialValue?.locality || defaultPreset.name);
  const [address, setAddress] = useState(initialValue?.address || '');
  const [latitude, setLatitude] = useState(
    initialValue?.latitude != null ? Number(initialValue.latitude) : defaultPreset.lat
  );
  const [longitude, setLongitude] = useState(
    initialValue?.longitude != null ? Number(initialValue.longitude) : defaultPreset.lng
  );
  const [radiusMeters, setRadiusMeters] = useState(
    clampRadiusMeters(initialValue?.radius_meters ?? 750)
  );
  const [notifyNewIssues, setNotifyNewIssues] = useState(
    initialValue?.notify_new_issues !== false
  );
  const [notifyRepairs, setNotifyRepairs] = useState(
    initialValue?.notify_repairs !== false
  );

  const [searchQuery, setSearchQuery] = useState('');
  const [searchResults, setSearchResults] = useState([]);
  const [searching, setSearching] = useState(false);
  const [gpsBusy, setGpsBusy] = useState(false);
  const [gpsNote, setGpsNote] = useState('');
  const [errorMsg, setErrorMsg] = useState('');

  const handleSearch = async (e) => {
    if (e) e.preventDefault();
    setSearching(true);
    setErrorMsg('');
    try {
      const results = await searchMangalorePlaces(searchQuery);
      setSearchResults(results);
    } finally {
      setSearching(false);
    }
  };

  const applySearchResult = (item) => {
    setLatitude(item.lat);
    setLongitude(item.lng);
    setLocality(item.locality || item.name);
    setAddress(item.address || item.name);
    if (!label.trim()) setLabel(item.name);
    setSearchResults([]);
  };

  const handleUseCurrentGps = async () => {
    setGpsBusy(true);
    setErrorMsg('');
    setGpsNote('');
    try {
      const pos = await captureCurrentGpsPosition();
      if (pos.latitude < 12.5 || pos.latitude > 13.5 || pos.longitude < 74.4 || pos.longitude > 75.5) {
        setErrorMsg('Detected GPS coordinates are outside the Mangalore service region (12.5-13.5, 74.4-75.5). Select a pin on the map instead.');
        return;
      }
      setLatitude(pos.latitude);
      setLongitude(pos.longitude);
      setGpsNote(`Location captured (±${pos.accuracy_meters}m accuracy). Click the map to fine-tune pin if needed.`);
    } catch (err) {
      setErrorMsg(err?.message || 'Unable to access current GPS location.');
    } finally {
      setGpsBusy(false);
    }
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    setErrorMsg('');
    if (label.trim().length < 2) {
      setErrorMsg('Enter a clear label (at least 2 characters), such as Home, College, or Workplace.');
      return;
    }
    if (locality.trim().length < 2) {
      setErrorMsg('Enter the area or locality name.');
      return;
    }
    await onSave({
      label: label.trim(),
      locality: locality.trim(),
      address: address.trim() || null,
      latitude: Number(latitude),
      longitude: Number(longitude),
      radius_meters: clampRadiusMeters(radiusMeters),
      notify_new_issues: notifyNewIssues,
      notify_repairs: notifyRepairs,
    });
  };

  return (
    <form onSubmit={handleSubmit} className="space-y-4">
      {errorMsg && (
        <div className="rounded-lg border border-rose-500/50 bg-rose-950/60 px-3 py-2 text-xs text-rose-200">
          {errorMsg}
        </div>
      )}

      {/* Label + Quick Chips */}
      <div>
        <label className="mb-1.5 block text-xs font-medium text-emerald-100">
          Location Label (e.g., Home, College, Workplace, Bus Stand)
        </label>
        <div className="mb-2 flex flex-wrap gap-1.5">
          {FREQUENT_PLACE_LABELS.map((preset) => (
            <button
              key={preset}
              type="button"
              onClick={() => setLabel(preset)}
              className={`rounded-full border px-2.5 py-0.5 text-[11px] font-medium transition-colors ${
                label === preset
                  ? 'border-emerald-400 bg-emerald-500/20 text-emerald-200'
                  : 'border-emerald-800/70 bg-[#071c12] text-emerald-200/75 hover:border-emerald-600'
              }`}
            >
              {preset}
            </button>
          ))}
        </div>
        <input
          type="text"
          className="input-field"
          placeholder="Custom label, e.g., Parent's House or Evening Commute"
          value={label}
          onChange={(e) => setLabel(e.target.value)}
        />
      </div>

      {/* Search Place + Opt-in GPS Permission */}
      <div className="space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <label className="text-xs font-medium text-emerald-100">
            Find Place or Drop Pin on Map
          </label>
          <button
            type="button"
            disabled={gpsBusy}
            onClick={handleUseCurrentGps}
            className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-700/80 bg-[#071c12] px-2.5 py-1 text-[11px] font-semibold text-emerald-300 hover:border-emerald-500 disabled:opacity-50"
          >
            <Crosshair className="h-3.5 w-3.5" />
            {gpsBusy ? 'Requesting GPS...' : 'Use Current GPS (One-Time)'}
          </button>
        </div>

        <div className="flex gap-2">
          <input
            type="text"
            className="input-field"
            placeholder="Search Mangalore area, college, junction..."
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                handleSearch();
              }
            }}
          />
          <button
            type="button"
            disabled={searching}
            onClick={() => handleSearch()}
            className="btn-secondary shrink-0 px-3 text-xs"
          >
            <Search className="h-3.5 w-3.5" />
            {searching ? '...' : 'Search'}
          </button>
        </div>

        {gpsNote && <p className="text-[11px] text-emerald-300/90">{gpsNote}</p>}

        {searchResults.length > 0 && (
          <div className="max-h-40 divide-y divide-emerald-900/60 overflow-y-auto rounded-lg border border-emerald-800/80 bg-[#06180f]">
            {searchResults.map((res, idx) => (
              <button
                key={`${res.name}-${idx}`}
                type="button"
                onClick={() => applySearchResult(res)}
                className="flex w-full items-start gap-2 px-3 py-2 text-left text-xs hover:bg-emerald-900/40"
              >
                <MapPin className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-400" />
                <span>
                  <span className="block font-semibold text-white">{res.name}</span>
                  <span className="block text-[11px] text-emerald-200/70">{res.address}</span>
                </span>
              </button>
            ))}
          </div>
        )}
      </div>

      {/* Interactive Map Picker with Visual <= 1,000 m Proximity Circle */}
      <div>
        <MapPicker
          mode="picker"
          selectedPosition={{ lat: latitude, lng: longitude }}
          radiusMeters={radiusMeters}
          onSelectLocation={(lat, lng) => {
            setLatitude(lat);
            setLongitude(lng);
          }}
          heightClass={compactMap ? 'h-48 sm:h-56' : 'h-56 sm:h-64'}
        />
        <p className="mt-1 text-[11px] text-emerald-200/70">
          Selected coordinates: <span className="font-mono text-emerald-300">{latitude.toFixed(5)}, {longitude.toFixed(5)}</span> • Alert radius capped strictly at {MAX_FREQUENT_RADIUS_METERS}m
        </p>
      </div>

      <div className="grid gap-3 sm:grid-cols-2">
        <div>
          <label className="mb-1 block text-xs font-medium text-emerald-100">Locality / Area</label>
          <input
            type="text"
            className="input-field"
            placeholder="e.g., Bejai, Hampankatta"
            value={locality}
            onChange={(e) => setLocality(e.target.value)}
          />
        </div>
        <div>
          <label className="mb-1 block text-xs font-medium text-emerald-100">Landmark / Address (Optional)</label>
          <input
            type="text"
            className="input-field"
            placeholder="Near KSRTC Bus Stand"
            value={address}
            onChange={(e) => setAddress(e.target.value)}
          />
        </div>
      </div>

      {/* Strict <= 1,000 m Radius Slider */}
      <div className="rounded-lg border border-emerald-800/60 bg-[#071c12] p-3">
        <div className="flex items-center justify-between text-xs">
          <span className="font-medium text-emerald-100">Alert Radius</span>
          <span className="font-mono font-bold text-emerald-400">{radiusMeters} m (max 1,000 m)</span>
        </div>
        <input
          type="range"
          min={MIN_FREQUENT_RADIUS_METERS}
          max={MAX_FREQUENT_RADIUS_METERS}
          step={50}
          value={radiusMeters}
          onChange={(e) => setRadiusMeters(clampRadiusMeters(e.target.value))}
          className="mt-2 w-full accent-emerald-500"
        />
      </div>

      {/* Independent Preference Toggles */}
      <div className="grid gap-2.5 sm:grid-cols-2">
        <label className="flex cursor-pointer items-center gap-2.5 rounded-lg border border-emerald-800/60 bg-[#071c12] px-3 py-2 text-xs text-emerald-100">
          <input
            type="checkbox"
            checked={notifyNewIssues}
            onChange={(e) => setNotifyNewIssues(e.target.checked)}
            className="h-4 w-4 accent-emerald-500"
          />
          <span>Alert me on <strong>New Civic Issues</strong></span>
        </label>
        <label className="flex cursor-pointer items-center gap-2.5 rounded-lg border border-emerald-800/60 bg-[#071c12] px-3 py-2 text-xs text-emerald-100">
          <input
            type="checkbox"
            checked={notifyRepairs}
            onChange={(e) => setNotifyRepairs(e.target.checked)}
            className="h-4 w-4 accent-emerald-500"
          />
          <span>Alert me on <strong>Repair Updates</strong></span>
        </label>
      </div>

      <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
        {onCancel && (
          <button type="button" onClick={onCancel} className="btn-secondary py-2 text-xs">
            <X className="h-3.5 w-3.5" />
            Cancel
          </button>
        )}
        <button type="submit" disabled={busy} className="btn-primary py-2 text-xs">
          {initialValue?.id ? <Save className="h-3.5 w-3.5" /> : <Plus className="h-3.5 w-3.5" />}
          {busy ? 'Saving...' : submitLabel}
        </button>
      </div>
    </form>
  );
}
