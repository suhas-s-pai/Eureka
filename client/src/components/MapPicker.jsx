import { MapContainer, TileLayer, Marker, Popup, CircleMarker, useMapEvents } from 'react-leaflet';
import L from 'leaflet';

// Fix default marker icon paths for Vite bundling
delete L.Icon.Default.prototype._getIconUrl;
L.Icon.Default.mergeOptions({
  iconRetinaUrl: 'https://unpkg.com/leaflet@1.9.4/dist/images/marker-icon-2x.png',
  iconUrl: 'https://unpkg.com/leaflet@1.9.4/dist/images/marker-icon.png',
  shadowUrl: 'https://unpkg.com/leaflet@1.9.4/dist/images/marker-shadow.png',
});

const MANGALORE_CENTER = [12.8698, 74.843];

const PRIORITY_COLORS = {
  emergency: '#b91c1c',
  critical: '#ea580c',
  high: '#d97706',
  medium: '#0284c7',
  low: '#1b5e3a',
};

function ClickHandler({ onSelectLocation }) {
  useMapEvents({
    click(e) {
      if (onSelectLocation) {
        onSelectLocation(Number(e.latlng.lat.toFixed(6)), Number(e.latlng.lng.toFixed(6)));
      }
    },
  });
  return null;
}

export default function MapPicker({
  mode = 'picker', // 'picker' | 'issues'
  selectedPosition = null,
  onSelectLocation = null,
  issues = [],
  onSelectIssue = null,
  height = null,
  heightClass = 'h-64 sm:h-80 lg:h-[380px]',
}) {
  const center = selectedPosition ? [selectedPosition.lat, selectedPosition.lng] : MANGALORE_CENTER;

  return (
    <div className="overflow-hidden rounded-xl border border-stone-200 bg-white">
      <div style={height ? { height } : undefined} className={`w-full ${height ? '' : heightClass}`}>
        <MapContainer center={center} zoom={13} className="h-full w-full">
          <TileLayer
            attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>'
            url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"
          />

          {mode === 'picker' && (
            <>
              <ClickHandler onSelectLocation={onSelectLocation} />
              {selectedPosition && <Marker position={[selectedPosition.lat, selectedPosition.lng]} />}
            </>
          )}

          {mode === 'issues' &&
            issues.map((issue) => {
              const color = issue.is_emergency
                ? PRIORITY_COLORS.emergency
                : PRIORITY_COLORS[issue.priority_level] || PRIORITY_COLORS.medium;

              return (
                <CircleMarker
                  key={issue.id}
                  center={[issue.latitude, issue.longitude]}
                  radius={issue.is_emergency ? 10 : 8}
                  pathOptions={{
                    color: '#ffffff',
                    weight: 2,
                    fillColor: color,
                    fillOpacity: 0.9,
                  }}
                >
                  <Popup>
                    <div className="min-w-[200px] space-y-1.5 text-xs">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-mono font-semibold text-forest-800">{issue.issue_code}</span>
                        <span className="rounded bg-stone-100 px-1.5 py-0.5 font-semibold uppercase text-[10px]">
                          {issue.is_emergency ? 'EMERGENCY' : issue.priority_level}
                        </span>
                      </div>
                      <p className="font-semibold text-charcoal">{issue.title}</p>
                      <p className="text-stone-600">{issue.locality || issue.address || 'Mangalore'}</p>
                      <div className="flex items-center justify-between pt-1 text-stone-700">
                        <span>Risk: <strong>{issue.risk_score}/100</strong></span>
                        <span>Conf: <strong>{issue.evidence_confidence}%</strong></span>
                      </div>
                      {onSelectIssue && (
                        <button
                          type="button"
                          onClick={() => onSelectIssue(issue)}
                          className="mt-1 w-full rounded bg-forest-800 px-2 py-1 text-center font-medium text-white hover:bg-forest-900"
                        >
                          Inspect Issue
                        </button>
                      )}
                    </div>
                  </Popup>
                </CircleMarker>
              );
            })}
        </MapContainer>
      </div>

      {mode === 'issues' && (
        <div className="flex flex-wrap items-center gap-4 border-t border-stone-200 bg-stone-50 px-4 py-2 text-xs text-stone-700">
          <span className="font-semibold">Legend:</span>
          {Object.entries(PRIORITY_COLORS).map(([label, hex]) => (
            <span key={label} className="inline-flex items-center gap-1.5 capitalize">
              <span className="h-2.5 w-2.5 rounded-full" style={{ backgroundColor: hex }} />
              {label}
            </span>
          ))}
        </div>
      )}
    </div>
  );
}
