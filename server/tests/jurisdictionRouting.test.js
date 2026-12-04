import test from 'node:test';
import assert from 'node:assert/strict';
import { pointInGeoJSON, distanceToLineGeoJSONMeters } from '../src/utils/geo.js';
import { suggestResponsibleAuthority } from '../src/services/jurisdictionRoutingService.js';

function box(lat, lng, dlat = 0.006, dlng = 0.007) {
  return {
    type: 'Polygon',
    coordinates: [[
      [lng - dlng, lat - dlat],
      [lng + dlng, lat - dlat],
      [lng + dlng, lat + dlat],
      [lng - dlng, lat + dlat],
      [lng - dlng, lat - dlat],
    ]],
  };
}

const departments = [
  {
    id: 'dept-roads',
    code: 'DEPT-ROADS',
    name: 'Roads & Public Works',
    is_active: true,
    infrastructure_categories: ['roads-potholes'],
  },
  {
    id: 'dept-elec',
    code: 'DEPT-ELEC',
    name: 'Electrical & Streetlight Maintenance',
    is_active: true,
    infrastructure_categories: ['streetlight-failures'],
  },
  {
    id: 'dept-nhai',
    code: 'DEPT-NHAI',
    name: 'NHAI PIU Mangaluru',
    is_active: true,
    infrastructure_categories: ['roads-potholes'],
  },
  {
    id: 'dept-other',
    code: 'DEPT-OTHER',
    name: 'Inter-Agency',
    is_active: true,
    infrastructure_categories: [],
  },
];

const jurisdictions = [
  {
    id: 'ward-39',
    name: 'Hampankatta Central Ward',
    code: 'WARD-39',
    jurisdiction_type: 'ward',
    authority_name: 'Mangaluru City Corporation',
    center_lat: 12.8698,
    center_lng: 74.843,
    boundary_geojson: box(12.8698, 74.843),
    responsible_department_id: 'dept-roads',
    is_active: true,
    official_verification_status: 'pending_official_records',
  },
  {
    id: 'ward-24',
    name: 'Derebail & Kottara',
    code: 'WARD-24',
    jurisdiction_type: 'ward',
    authority_name: 'Mangaluru City Corporation',
    center_lat: 12.9052,
    center_lng: 74.8355,
    boundary_geojson: box(12.9052, 74.8355, 0.007, 0.008),
    responsible_department_id: 'dept-roads',
    is_active: true,
    official_verification_status: 'pending_official_records',
  },
  {
    id: 'pvs-ullal',
    name: 'Ullal & Thokkottu',
    code: 'PVS-ULLAL',
    jurisdiction_type: 'other_authority',
    authority_name: 'Ullal City Municipal Council',
    center_lat: 12.8155,
    center_lng: 74.8572,
    boundary_geojson: box(12.8155, 74.8572, 0.012, 0.01),
    responsible_department_id: 'dept-other',
    is_active: true,
    official_verification_status: 'pvs_expansion_unverified',
  },
];

const highways = [
  {
    id: 'nh66',
    corridor_code: 'NH-66-MNG-N',
    highway_number: 'NH-66',
    official_name: 'NH-66 Kottara stretch',
    maintaining_authority: 'National Highways Authority of India',
    department_id: 'dept-nhai',
    buffer_meters: 90,
    ownership_certainty: 'mapped',
    is_active: true,
    alignment_geojson: {
      type: 'LineString',
      coordinates: [
        [74.7938, 12.9912],
        [74.8355, 12.9052],
        [74.8675, 12.8648],
      ],
    },
  },
];

test('pointInGeoJSON contains Hampankatta ward centre', () => {
  assert.equal(pointInGeoJSON(12.8698, 74.843, jurisdictions[0].boundary_geojson), true);
  assert.equal(pointInGeoJSON(12.99, 74.79, jurisdictions[0].boundary_geojson), false);
});

test('distanceToLineGeoJSONMeters is near zero on Kottara NH vertex', () => {
  const d = distanceToLineGeoJSONMeters(12.9052, 74.8355, highways[0].alignment_geojson);
  assert.ok(d < 5, `expected ~0m, got ${d}`);
});

test('municipal pothole in Hampankatta routes to MCC Roads, not NHAI', () => {
  const suggestion = suggestResponsibleAuthority({
    latitude: 12.8698,
    longitude: 74.843,
    category: { id: 'c1', slug: 'roads-potholes', name: 'Roads and potholes', default_department_id: 'dept-roads' },
    jurisdictions,
    highways,
    departments,
  });
  assert.equal(suggestion.jurisdiction.code, 'WARD-39');
  assert.equal(suggestion.department.code, 'DEPT-ROADS');
  assert.equal(suggestion.highway, null);
  assert.equal(suggestion.match_method, 'mcc_ward_polygon');
});

test('pothole on NH-66 inside an MCC ward routes to NHAI, not MCC', () => {
  const suggestion = suggestResponsibleAuthority({
    latitude: 12.9052,
    longitude: 74.8355,
    category: { id: 'c1', slug: 'roads-potholes', name: 'Roads and potholes', default_department_id: 'dept-roads' },
    jurisdictions,
    highways,
    departments,
  });
  assert.equal(suggestion.jurisdiction.code, 'WARD-24');
  assert.equal(suggestion.department.code, 'DEPT-NHAI');
  assert.equal(suggestion.highway.highway_number, 'NH-66');
  assert.equal(suggestion.overlap_detected, true);
  assert.equal(suggestion.requires_review, true);
});

test('streetlight near NH-66 stays with municipal electrical, not NHAI', () => {
  const suggestion = suggestResponsibleAuthority({
    latitude: 12.9052,
    longitude: 74.8355,
    category: {
      id: 'c2',
      slug: 'streetlight-failures',
      name: 'Streetlight failures',
      default_department_id: 'dept-elec',
    },
    jurisdictions,
    highways,
    departments,
  });
  assert.equal(suggestion.department.code, 'DEPT-ELEC');
  assert.equal(suggestion.highway, null);
});

test('Ullal point flags unverified other-authority routing', () => {
  const suggestion = suggestResponsibleAuthority({
    latitude: 12.8155,
    longitude: 74.8572,
    category: { id: 'c1', slug: 'roads-potholes', name: 'Roads and potholes', default_department_id: 'dept-roads' },
    jurisdictions,
    highways,
    departments,
  });
  assert.equal(suggestion.jurisdiction.code, 'PVS-ULLAL');
  assert.equal(suggestion.requires_review, true);
  assert.ok(suggestion.reasons.some((r) => /PVS|gazette/i.test(r)));
});
