import {
  haversineDistanceMeters,
  pointInGeoJSON,
  distanceToLineGeoJSONMeters,
  distanceToPolygonEdgeMeters,
} from '../utils/geo.js';

const HIGHWAY_CATEGORY_SLUGS = new Set([
  'roads-potholes',
  'damaged-footpaths',
  'damaged-bridges',
  'fallen-trees',
  'other-infrastructure',
]);

const NEAR_BOUNDARY_METERS = 80;

function active(rows = []) {
  return rows.filter((r) => r.is_active !== false);
}

function containingJurisdictions(lat, lng, jurisdictions) {
  const hits = [];
  for (const j of active(jurisdictions)) {
    if (j.boundary_geojson && pointInGeoJSON(lat, lng, j.boundary_geojson)) {
      const edge = distanceToPolygonEdgeMeters(lat, lng, j.boundary_geojson);
      hits.push({ jurisdiction: j, edgeMeters: edge, method: 'polygon' });
    }
  }
  return hits;
}

function nearestJurisdiction(lat, lng, jurisdictions) {
  let best = null;
  let min = Infinity;
  for (const j of active(jurisdictions)) {
    if (j.center_lat == null || j.center_lng == null) continue;
    const d = haversineDistanceMeters(lat, lng, j.center_lat, j.center_lng);
    if (d < min) {
      min = d;
      best = { jurisdiction: j, distanceMeters: d, method: 'nearest_center' };
    }
  }
  return best;
}

function nearbyHighways(lat, lng, highways) {
  const hits = [];
  for (const h of active(highways)) {
    const d = distanceToLineGeoJSONMeters(lat, lng, h.alignment_geojson);
    const buffer = Number(h.buffer_meters) || 80;
    if (d <= buffer) {
      hits.push({ highway: h, distanceMeters: Math.round(d), withinBuffer: true });
    }
  }
  hits.sort((a, b) => a.distanceMeters - b.distanceMeters);
  return hits;
}

function departmentHandlesCategory(dept, categorySlug) {
  const cats = dept?.infrastructure_categories || [];
  return cats.includes(categorySlug);
}

function pickDepartment({ category, departments, highway, jurisdiction }) {
  if (highway?.department_id) {
    const hwyDept = departments.find((d) => d.id === highway.department_id && d.is_active !== false);
    if (hwyDept) {
      return {
        department: hwyDept,
        reason: `Maintaining authority for ${highway.highway_number} is ${highway.maintaining_authority}. Ward presence does not transfer NH/SH ownership to MCC.`,
      };
    }
  }

  if (category?.default_department_id) {
    const byCategory = departments.find((d) => d.id === category.default_department_id && d.is_active !== false);
    if (byCategory) {
      if (jurisdiction?.jurisdiction_type === 'ward' || !jurisdiction) {
        return {
          department: byCategory,
          reason: `Issue category “${category.name}” maps to ${byCategory.name}.`,
        };
      }
      if (departmentHandlesCategory(byCategory, category.slug) && jurisdiction.jurisdiction_type !== 'port') {
        return {
          department: byCategory,
          reason: `Category default department ${byCategory.name} for ${jurisdiction.authority_name}.`,
        };
      }
    }
  }

  if (jurisdiction?.responsible_department_id) {
    const byJ = departments.find((d) => d.id === jurisdiction.responsible_department_id && d.is_active !== false);
    if (byJ) {
      return {
        department: byJ,
        reason: `Default responsible department for ${jurisdiction.name}.`,
      };
    }
  }

  const nodal = departments.find((d) => d.code === 'DEPT-OTHER');
  return {
    department: nodal || null,
    reason: 'No confident ownership match — routed to nodal / inter-agency cell for review.',
  };
}

/**
 * Suggest authority + department from GPS, category and infrastructure ownership.
 * Highway corridors are evaluated independently of MCC ward polygons.
 */
export function suggestResponsibleAuthority({
  latitude,
  longitude,
  category = null,
  jurisdictions = [],
  highways = [],
  departments = [],
}) {
  const reasons = [];
  const lat = Number(latitude);
  const lng = Number(longitude);
  const slug = category?.slug;

  const polygonHits = containingJurisdictions(lat, lng, jurisdictions);
  const highwayHits = nearbyHighways(lat, lng, highways);
  const nearest = polygonHits.length ? null : nearestJurisdiction(lat, lng, jurisdictions);

  const wardHits = polygonHits.filter((h) => h.jurisdiction.jurisdiction_type === 'ward');
  const otherHits = polygonHits.filter((h) => h.jurisdiction.jurisdiction_type !== 'ward');

  let primaryJurisdiction = null;
  let matchMethod = 'unmatched';

  if (otherHits.length) {
    primaryJurisdiction = otherHits.sort((a, b) => a.edgeMeters - b.edgeMeters)[0].jurisdiction;
    matchMethod = 'authority_polygon';
    reasons.push(`Location falls inside ${primaryJurisdiction.authority_name} (${primaryJurisdiction.name}).`);
  } else if (wardHits.length) {
    primaryJurisdiction = wardHits.sort((a, b) => a.edgeMeters - b.edgeMeters)[0].jurisdiction;
    matchMethod = 'mcc_ward_polygon';
    reasons.push(`Location is inside MCC ${primaryJurisdiction.name} (${primaryJurisdiction.code}).`);
  } else if (nearest && nearest.distanceMeters < 2500) {
    primaryJurisdiction = nearest.jurisdiction;
    matchMethod = 'nearest_center_fallback';
    reasons.push(
      `No polygon containment. Nearest mapped jurisdiction is ${primaryJurisdiction.name} (${Math.round(nearest.distanceMeters)} m from centre).`
    );
  } else {
    reasons.push('Location is outside mapped MCC / PVS / port polygons.');
  }

  const highwayHit = highwayHits[0] || null;
  const categoryOnHighway = Boolean(slug && HIGHWAY_CATEGORY_SLUGS.has(slug) && highwayHit);

  let chosenHighway = null;
  if (categoryOnHighway) {
    chosenHighway = highwayHit.highway;
    reasons.push(
      `Point is ${highwayHit.distanceMeters} m from ${chosenHighway.highway_number} (${chosenHighway.official_name}), within ${chosenHighway.buffer_meters} m maintenance buffer.`
    );
    if (chosenHighway.ownership_certainty !== 'mapped') {
      reasons.push(`Road ownership is marked ${chosenHighway.ownership_certainty} and requires official confirmation.`);
    }
  } else if (highwayHit && slug && !HIGHWAY_CATEGORY_SLUGS.has(slug)) {
    reasons.push(
      `Near ${highwayHit.highway.highway_number}, but category “${category?.name}” is typically municipal (streetlight/water/SWM) unless the asset is highway-owned.`
    );
  }

  const { department, reason: deptReason } = pickDepartment({
    category,
    departments,
    highway: chosenHighway,
    jurisdiction: primaryJurisdiction,
  });
  if (deptReason) reasons.push(deptReason);

  const overlapDetected = Boolean(
    (wardHits.length && otherHits.length) || (chosenHighway && primaryJurisdiction?.jurisdiction_type === 'ward')
  );
  if (overlapDetected) {
    reasons.push('Overlapping jurisdictions: municipal boundary and highway (or other authority) both apply. Manual review recommended.');
  }

  const nearBoundary = polygonHits.some((h) => h.edgeMeters <= NEAR_BOUNDARY_METERS);
  if (nearBoundary) {
    reasons.push(`Complaint is within ${NEAR_BOUNDARY_METERS} m of a jurisdiction edge.`);
  }

  if (primaryJurisdiction?.official_verification_status === 'pvs_expansion_unverified') {
    reasons.push('PVS / other local authority record is not yet verified against official gazette.');
  }

  let confidence = 40;
  if (matchMethod === 'mcc_ward_polygon' || matchMethod === 'authority_polygon') confidence += 25;
  if (chosenHighway && chosenHighway.ownership_certainty === 'mapped') confidence += 20;
  if (chosenHighway && chosenHighway.ownership_certainty !== 'mapped') confidence -= 10;
  if (department && category?.default_department_id === department.id && !chosenHighway) confidence += 15;
  if (chosenHighway && department?.id === chosenHighway.department_id) confidence += 10;
  if (overlapDetected) confidence -= 15;
  if (nearBoundary) confidence -= 8;
  if (matchMethod === 'nearest_center_fallback') confidence -= 12;
  if (matchMethod === 'unmatched') confidence = Math.min(confidence, 35);
  confidence = Math.max(15, Math.min(98, confidence));

  const requiresReview =
    overlapDetected ||
    nearBoundary ||
    !department ||
    matchMethod === 'unmatched' ||
    matchMethod === 'nearest_center_fallback' ||
    chosenHighway?.ownership_certainty === 'uncertain' ||
    chosenHighway?.ownership_certainty === 'disputed' ||
    primaryJurisdiction?.official_verification_status === 'pvs_expansion_unverified' ||
    confidence < 60;

  const alternatives = [];
  for (const hit of polygonHits) {
    if (hit.jurisdiction.id === primaryJurisdiction?.id) continue;
    alternatives.push({
      type: 'jurisdiction',
      id: hit.jurisdiction.id,
      name: hit.jurisdiction.name,
      authority_name: hit.jurisdiction.authority_name,
    });
  }
  for (const hit of highwayHits.slice(chosenHighway ? 1 : 0)) {
    if (hit.highway.id === chosenHighway?.id) continue;
    alternatives.push({
      type: 'highway',
      id: hit.highway.id,
      name: hit.highway.official_name,
      authority_name: hit.highway.maintaining_authority,
    });
  }

  return {
    latitude: lat,
    longitude: lng,
    match_method: matchMethod,
    jurisdiction: primaryJurisdiction,
    highway: chosenHighway,
    department,
    confidence,
    requires_review: requiresReview,
    overlap_detected: overlapDetected,
    near_boundary: nearBoundary,
    reasons,
    alternatives,
    containing_jurisdictions: polygonHits.map((h) => ({
      id: h.jurisdiction.id,
      name: h.jurisdiction.name,
      code: h.jurisdiction.code,
      type: h.jurisdiction.jurisdiction_type,
      authority_name: h.jurisdiction.authority_name,
      edge_meters: Math.round(h.edgeMeters),
    })),
    nearby_highways: highwayHits.map((h) => ({
      id: h.highway.id,
      corridor_code: h.highway.corridor_code,
      highway_number: h.highway.highway_number,
      official_name: h.highway.official_name,
      maintaining_authority: h.highway.maintaining_authority,
      ownership_certainty: h.highway.ownership_certainty,
      distance_meters: h.distanceMeters,
    })),
  };
}

export async function loadRoutingContext(supabaseAdmin) {
  const [{ data: jurisdictions }, { data: highways }, { data: departments }] = await Promise.all([
    supabaseAdmin.from('jurisdictions').select('*'),
    supabaseAdmin.from('highway_corridors').select('*'),
    supabaseAdmin.from('departments').select('*'),
  ]);
  return {
    jurisdictions: jurisdictions || [],
    highways: highways || [],
    departments: departments || [],
  };
}

export async function persistRoutingRecord(supabaseAdmin, { suggestion, categoryId, masterIssueId = null, reportId = null }) {
  const row = {
    master_issue_id: masterIssueId,
    report_id: reportId,
    category_id: categoryId || null,
    latitude: suggestion.latitude,
    longitude: suggestion.longitude,
    suggested_jurisdiction_id: suggestion.jurisdiction?.id || null,
    suggested_department_id: suggestion.department?.id || null,
    suggested_highway_id: suggestion.highway?.id || null,
    assigned_jurisdiction_id: suggestion.jurisdiction?.id || null,
    assigned_department_id: suggestion.department?.id || null,
    assigned_highway_id: suggestion.highway?.id || null,
    confidence: suggestion.confidence,
    requires_review: suggestion.requires_review,
    overlap_detected: suggestion.overlap_detected,
    near_boundary: suggestion.near_boundary,
    reasons: suggestion.reasons,
    alternatives: suggestion.alternatives,
  };
  const { data, error } = await supabaseAdmin.from('routing_records').insert(row).select('*').single();
  if (error) return { record: null, error };
  return { record: data, error: null };
}
