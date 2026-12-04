/**
 * Haversine distance in meters between two WGS84 coordinates.
 */
export function haversineDistanceMeters(lat1, lon1, lat2, lon2) {
  const R = 6371000;
  const toRad = (deg) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) * Math.sin(dLon / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return R * c;
}

/**
 * Token-based Jaccard similarity (0 to 1) for comparing issue descriptions.
 */
export function textSimilarity(textA = '', textB = '') {
  const tokenize = (str) =>
    new Set(
      str
        .toLowerCase()
        .replace(/[^a-z0-9\s]/g, ' ')
        .split(/\s+/)
        .filter((w) => w.length > 2)
    );

  const setA = tokenize(textA);
  const setB = tokenize(textB);
  if (setA.size === 0 || setB.size === 0) return 0;

  let intersection = 0;
  for (const token of setA) {
    if (setB.has(token)) intersection += 1;
  }
  const union = setA.size + setB.size - intersection;
  return union === 0 ? 0 : intersection / union;
}

function ringContains(lat, lng, ring) {
  if (!Array.isArray(ring) || ring.length < 4) return false;
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i];
    const [xj, yj] = ring[j];
    const intersect = yi > lat !== yj > lat && lng < ((xj - xi) * (lat - yi)) / (yj - yi + 1e-12) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

/**
 * Point-in-polygon for GeoJSON Polygon / MultiPolygon (coordinates are [lng, lat]).
 */
export function pointInGeoJSON(lat, lng, geometry) {
  if (!geometry) return false;
  const geom = geometry.type === 'Feature' ? geometry.geometry : geometry;
  if (!geom?.type) return false;

  if (geom.type === 'Polygon') {
    const [outer, ...holes] = geom.coordinates || [];
    if (!ringContains(lat, lng, outer)) return false;
    return !holes.some((hole) => ringContains(lat, lng, hole));
  }

  if (geom.type === 'MultiPolygon') {
    return (geom.coordinates || []).some((poly) => {
      const [outer, ...holes] = poly;
      if (!ringContains(lat, lng, outer)) return false;
      return !holes.some((hole) => ringContains(lat, lng, hole));
    });
  }

  return false;
}

function distToSegmentMeters(lat, lng, lat1, lng1, lat2, lng2) {
  const toXY = (la, lo) => {
    const x = lo * 111320 * Math.cos((la * Math.PI) / 180);
    const y = la * 110540;
    return { x, y };
  };
  const p = toXY(lat, lng);
  const a = toXY(lat1, lng1);
  const b = toXY(lat2, lng2);
  const abx = b.x - a.x;
  const aby = b.y - a.y;
  const apx = p.x - a.x;
  const apy = p.y - a.y;
  const ab2 = abx * abx + aby * aby;
  const t = ab2 === 0 ? 0 : Math.max(0, Math.min(1, (apx * abx + apy * aby) / ab2));
  const qx = a.x + t * abx;
  const qy = a.y + t * aby;
  const dx = p.x - qx;
  const dy = p.y - qy;
  return Math.sqrt(dx * dx + dy * dy);
}

/**
 * Minimum distance from a WGS84 point to a GeoJSON LineString / MultiLineString.
 */
export function distanceToLineGeoJSONMeters(lat, lng, geometry) {
  if (!geometry) return Infinity;
  const geom = geometry.type === 'Feature' ? geometry.geometry : geometry;
  const lines =
    geom?.type === 'LineString'
      ? [geom.coordinates]
      : geom?.type === 'MultiLineString'
        ? geom.coordinates
        : [];
  let min = Infinity;
  for (const coords of lines) {
    if (!Array.isArray(coords) || coords.length < 2) continue;
    for (let i = 1; i < coords.length; i += 1) {
      const [lng1, lat1] = coords[i - 1];
      const [lng2, lat2] = coords[i];
      const d = distToSegmentMeters(lat, lng, lat1, lng1, lat2, lng2);
      if (d < min) min = d;
    }
  }
  return min;
}

/**
 * Distance from a point to polygon outer ring (approx), used for near-boundary flags.
 */
export function distanceToPolygonEdgeMeters(lat, lng, geometry) {
  if (!geometry) return Infinity;
  const geom = geometry.type === 'Feature' ? geometry.geometry : geometry;
  const rings =
    geom?.type === 'Polygon'
      ? [geom.coordinates?.[0]]
      : geom?.type === 'MultiPolygon'
        ? (geom.coordinates || []).map((p) => p[0])
        : [];
  let min = Infinity;
  for (const ring of rings) {
    if (!ring || ring.length < 2) continue;
    for (let i = 1; i < ring.length; i += 1) {
      const [lng1, lat1] = ring[i - 1];
      const [lng2, lat2] = ring[i];
      const d = distToSegmentMeters(lat, lng, lat1, lng1, lat2, lng2);
      if (d < min) min = d;
    }
  }
  return min;
}
