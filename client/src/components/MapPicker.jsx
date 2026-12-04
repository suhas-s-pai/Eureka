import { useEffect, useState } from 'react';
import { MapContainer, TileLayer, Marker, Popup, CircleMarker, useMap, useMapEvents } from 'react-leaflet';
import L from 'leaflet';
import { AlertTriangle } from 'lucide-react';

// Fix default marker icon paths for Vite bundling
delete L.Icon.Default.prototype._getIconUrl;
L.Icon.Default.mergeOptions({
  iconRetinaUrl: 'https://unpkg.com/leaflet@1.9.4/dist/images/marker-icon-2x.png',
  iconUrl: 'https://unpkg.com/leaflet@1.9.4/dist/images/marker-icon.png',
  shadowUrl: 'https://unpkg.com/leaflet@1.9.4/dist/images/marker-shadow.png',
});

const MANGALORE_CENTER = [12.8698, 74.843];
const MAPTILER_API_KEY = import.meta.env.VITE_MAPTILER_API_KEY;
const isMapTilerConfigured = Boolean(MAPTILER_API_KEY) && !MAPTILER_API_KEY.includes('your-');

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

function RecenterMap({ position }) {
  const map = useMap();
  useEffect(() => {
    if (position?.lat && position?.lng) {
      map.setView([position.lat, position.lng], map.getZoom(), { animate: true });
    }
  }, [position?.lat, position?.lng, map]);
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
  const [tileError, setTileError] = useState(false);
  const center = selectedPosition ? [selectedPosition.lat, selectedPosition.lng] : MANGALORE_CENTER;

  if (!isMapTilerConfigured) {
    return (
      <div
        style={height ? { height } : undefined}
        className={`flex flex-col items-center justify-center rounded-xl border border-amber-500/40 bg-[#071c12] p-6 text-center ${
          height ? '' : heightClass
        }`}
      >
        <AlertTriangle className="h-8 w-8 text-amber-400" />
        <p className="mt-2 text-sm font-semibold text-white">Map Tile Provider Key Not Configured</p>
        <p className="mt-1 max-w-md text-xs text-emerald-200/80">
          To prevent OpenStreetMap 403 tile blocking, configure <code>VITE_MAPTILER_API_KEY</code> in your environment variables and rebuild.
        </p>
      </div>
    );
  }

  return (
    <div className="relative overflow-hidden rounded-xl border border-emerald-800/70 bg-[#071c12]">
      {tileError && (
        <div className="flex items-center gap-2 border-b border-red-500/40 bg-red-950/80 px-4 py-2 text-xs text-red-200">
          <AlertTriangle className="h-4 w-4 shrink-0 text-red-400" />
          <span>Map tiles failed to load. Please verify your MapTiler API key and network connection.</span>
        </div>
      )}

      <div style={height ? { height } : undefined} className={`w-full ${height ? '' : heightClass}`}>
        <MapContainer center={center} zoom={14} className="h-full w-full">
          <TileLayer
            attribution='&copy; <a href="https://www.maptiler.com/copyright/">MapTiler</a> &copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'
            url={`https://api.maptiler.com/maps/streets-v2/{z}/{x}/{y}.png?key=${MAPTILER_API_KEY}`}
            tileSize={512}
            zoomOffset={-1}
            eventHandlers={{
              tileerror: () => setTileError(true),
              load: () => setTileError(false),
            }}
          />

          <RecenterMap position={selectedPosition} />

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
                    <div className="min-w-[210px] space-y-1.5 text-xs text-charcoal">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-mono font-semibold text-forest-800">{issue.issue_code}</span>
                        <span className="rounded bg-stone-100 px-1.5 py-0.5 text-[10px] font-semibold uppercase">
                          {issue.is_emergency ? 'EMERGENCY' : issue.priority_level}
                        </span>
                      </div>
                      <p className="font-semibold text-charcoal">{issue.title}</p>
                      <p className="text-stone-600">
                        {issue.category?.name ? `${issue.category.name} • ` : ''}
                        {issue.locality || issue.address || 'Mangalore'}
                      </p>
                      <div className="flex items-center justify-between pt-1 text-stone-700">
                        <span>Risk: <strong>{issue.risk_score}/100</strong></span>
                        <span>Status: <strong className="capitalize">{(issue.status || '').replace(/_/g, ' ')}</strong></span>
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
        <div className="flex flex-wrap items-center gap-4 border-t border-emerald-800/60 bg-[#082014] px-4 py-2 text-xs text-emerald-100/85">
          <span className="font-semibold text-white">Legend:</span>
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
