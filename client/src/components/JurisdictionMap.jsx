import { useEffect, useMemo } from 'react';
import { MapContainer, TileLayer, GeoJSON, CircleMarker, Popup, useMap } from 'react-leaflet';
import L from 'leaflet';

const MANGALORE_CENTER = [12.8698, 74.843];

export const JURISDICTION_COLORS = {
  ward: { color: '#059669', fill: '#34d399' },
  pvs: { color: '#7c3aed', fill: '#c4b5fd' },
  other_authority: { color: '#7c3aed', fill: '#ddd6fe' },
  port: { color: '#0369a1', fill: '#7dd3fc' },
  village: { color: '#a16207', fill: '#fde68a' },
  zone: { color: '#4f46e5', fill: '#a5b4fc' },
  highway_corridor: { color: '#ea580c', fill: '#fdba74' },
};

const PRIORITY_COLORS = {
  emergency: '#b91c1c',
  critical: '#ea580c',
  high: '#d97706',
  medium: '#0284c7',
  low: '#1b5e3a',
};

function FlyTo({ position, zoom = 14 }) {
  const map = useMap();
  useEffect(() => {
    if (position) map.flyTo(position, zoom, { duration: 0.6 });
  }, [position, zoom, map]);
  return null;
}

function geometryStyle(feature, selectedId) {
  const type = feature.properties?.jurisdiction_type || 'ward';
  const colors = JURISDICTION_COLORS[type] || JURISDICTION_COLORS.ward;
  const selected = feature.properties?.id === selectedId;
  const overlap = Boolean(feature.properties?.overlap_notes);
  return {
    color: overlap ? '#ca8a04' : colors.color,
    weight: selected ? 3.5 : overlap ? 2.5 : 1.5,
    dashArray: overlap ? '6 4' : null,
    fillColor: colors.fill,
    fillOpacity: selected ? 0.45 : 0.22,
  };
}

export default function JurisdictionMap({
  jurisdictions = [],
  highways = [],
  issues = [],
  layers = { wards: true, other: true, highways: true, issues: true },
  selectedId = null,
  flyTo = null,
  onSelectJurisdiction = null,
  onSelectIssue = null,
  heightClass = 'h-[480px] lg:h-[560px]',
}) {
  const wardFeatures = useMemo(() => {
    const list = jurisdictions.filter((j) => {
      if (!j.boundary_geojson) return false;
      if (j.jurisdiction_type === 'ward') return layers.wards;
      return layers.other;
    });
    return {
      type: 'FeatureCollection',
      features: list.map((j) => ({
        type: 'Feature',
        properties: {
          id: j.id,
          name: j.name,
          code: j.code,
          jurisdiction_type: j.jurisdiction_type,
          authority_name: j.authority_name,
          overlap_notes: j.overlap_notes,
          ward_number: j.ward_number,
        },
        geometry: j.boundary_geojson.type === 'Feature' ? j.boundary_geojson.geometry : j.boundary_geojson,
      })),
    };
  }, [jurisdictions, layers.wards, layers.other]);

  const highwayFeatures = useMemo(() => {
    if (!layers.highways) return { type: 'FeatureCollection', features: [] };
    return {
      type: 'FeatureCollection',
      features: highways
        .filter((h) => h.alignment_geojson)
        .map((h) => ({
          type: 'Feature',
          properties: {
            id: h.id,
            name: h.official_name,
            code: h.corridor_code,
            authority_name: h.maintaining_authority,
            ownership_certainty: h.ownership_certainty,
            kind: 'highway',
          },
          geometry: h.alignment_geojson.type === 'Feature' ? h.alignment_geojson.geometry : h.alignment_geojson,
        })),
    };
  }, [highways, layers.highways]);

  return (
    <div className="overflow-hidden rounded-xl border border-emerald-800/60 bg-[#071c12]">
      <div className={`w-full ${heightClass}`}>
        <MapContainer center={MANGALORE_CENTER} zoom={12} className="h-full w-full">
          <TileLayer
            attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>'
            url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"
          />
          {flyTo && <FlyTo position={flyTo} />}

          {wardFeatures.features.length > 0 && (
            <GeoJSON
              key={`j-${wardFeatures.features.length}-${selectedId}-${layers.wards}-${layers.other}`}
              data={wardFeatures}
              style={(f) => geometryStyle(f, selectedId)}
              onEachFeature={(feature, layer) => {
                layer.on('click', () => onSelectJurisdiction?.(feature.properties.id));
                layer.bindPopup(
                  `<strong>${feature.properties.name}</strong><br/>${feature.properties.code} · ${feature.properties.authority_name}`
                );
              }}
            />
          )}

          {highwayFeatures.features.length > 0 && (
            <GeoJSON
              key={`h-${highwayFeatures.features.length}`}
              data={highwayFeatures}
              style={(f) => ({
                color: f.properties.ownership_certainty === 'mapped' ? '#ea580c' : '#eab308',
                weight: 4,
                opacity: 0.9,
              })}
              onEachFeature={(feature, layer) => {
                layer.on('click', () => onSelectJurisdiction?.(feature.properties.id, 'highway'));
                layer.bindPopup(
                  `<strong>${feature.properties.name}</strong><br/>${feature.properties.authority_name}`
                );
              }}
            />
          )}

          {layers.issues &&
            issues.map((issue) => {
              if (issue.latitude == null || issue.longitude == null) return null;
              const color = issue.is_emergency
                ? PRIORITY_COLORS.emergency
                : PRIORITY_COLORS[issue.priority_level] || PRIORITY_COLORS.medium;
              return (
                <CircleMarker
                  key={issue.id}
                  center={[issue.latitude, issue.longitude]}
                  radius={issue.routing_requires_review ? 9 : 7}
                  pathOptions={{
                    color: issue.routing_requires_review ? '#eab308' : '#ffffff',
                    weight: 2,
                    fillColor: color,
                    fillOpacity: 0.9,
                  }}
                >
                  <Popup>
                    <div className="min-w-[180px] space-y-1 text-xs text-charcoal">
                      <p className="font-mono font-semibold">{issue.issue_code}</p>
                      <p className="font-semibold">{issue.title}</p>
                      <p>{issue.locality || issue.ward}</p>
                      {onSelectIssue && (
                        <button
                          type="button"
                          className="mt-1 w-full rounded bg-forest-800 px-2 py-1 text-white"
                          onClick={() => onSelectIssue(issue)}
                        >
                          Open issue
                        </button>
                      )}
                    </div>
                  </Popup>
                </CircleMarker>
              );
            })}
        </MapContainer>
      </div>
      <div className="flex flex-wrap items-center gap-3 border-t border-emerald-800/60 bg-[#071c12] px-4 py-2 text-[11px] text-emerald-100/80">
        <span className="font-semibold text-emerald-50">Layers:</span>
        <span className="inline-flex items-center gap-1.5">
          <span className="h-2.5 w-2.5 rounded-sm bg-emerald-400" /> MCC wards
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="h-2.5 w-2.5 rounded-sm bg-violet-400" /> PVS / other
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="h-2.5 w-2.5 rounded-sm bg-orange-500" /> NH / SH corridors
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="h-2 w-4 rounded-sm border border-dashed border-amber-400" /> Overlap / unclear
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="h-2.5 w-2.5 rounded-full bg-sky-600" /> Complaints
        </span>
      </div>
    </div>
  );
}

export function invalidateLeafletSize() {
  setTimeout(() => {
    window.dispatchEvent(new Event('resize'));
  }, 200);
}

void L;
