import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildLakeGeometry,
  buildWaterPolygonsFromOsmElement,
  computeFlatLakeElevation,
  computeMonotonicRiverProfile,
  DemWaterType,
  detectDemWaterGrid,
  distanceToPolyline,
  getWaterwayExclusionHalfWidth,
  parseOsmWidthTag,
  pointInPolygonWithHoles,
  resolveWaterwayWidth,
  stitchWaySegments,
  WATER_WIDTH_CONFIG,
} from './water';

test('parseOsmWidthTag and resolveWaterwayWidth handle OSM width tags and realistic defaults', () => {
  assert.equal(parseOsmWidthTag('12'), 12);
  assert.equal(parseOsmWidthTag('12 m'), 12);
  assert.equal(parseOsmWidthTag('3.5'), 3.5);
  assert.equal(parseOsmWidthTag('4,25m'), 4.25);
  assert.ok(Math.abs((parseOsmWidthTag('10 ft') ?? 0) - 3.048) < 0.01);
  assert.equal(parseOsmWidthTag('invalid'), null);
  assert.equal(parseOsmWidthTag('-5'), null);

  assert.equal(resolveWaterwayWidth({ waterway: 'stream' }), WATER_WIDTH_CONFIG.defaults.stream);
  assert.equal(resolveWaterwayWidth({ waterway: 'ditch' }), 1.5);
  assert.equal(resolveWaterwayWidth({ waterway: 'drain' }), 1.5);
  assert.equal(resolveWaterwayWidth({ waterway: 'canal' }), 12);
  assert.equal(resolveWaterwayWidth({ waterway: 'river' }), 25);
  assert.equal(resolveWaterwayWidth({ waterway: 'stream', width: '4.5 m' }), 4.5);

  // Exclusion radius remains >= channel floor half-width + safety margin even if a tag is narrow
  const streamExcl = getWaterwayExclusionHalfWidth(1.0, 'stream');
  assert.ok(streamExcl >= WATER_WIDTH_CONFIG.exclusionMinHalfWidths.stream + WATER_WIDTH_CONFIG.exclusionSafetyMarginM);
  const wideRiverExcl = getWaterwayExclusionHalfWidth(40, 'river');
  assert.equal(wideRiverExcl, 20 + WATER_WIDTH_CONFIG.exclusionSafetyMarginM);
});

test('stitchWaySegments assembles unordered and reversed open segments into closed rings', () => {
  const rings = stitchWaySegments(
    [
      [
        [0, 0],
        [100, 0],
      ],
      // Reversed top edge
      [
        [100, 100],
        [0, 100],
      ],
      // Right edge
      [
        [100, 0],
        [100, 100],
      ],
      // Reversed left edge
      [
        [0, 0],
        [0, 100],
      ],
    ],
    0.5
  );

  assert.equal(rings.length, 1);
  assert.equal(rings[0].length, 4);
});

test('buildWaterPolygonsFromOsmElement builds multipolygon relations with island holes and pointInPolygonWithHoles respects islands', () => {
  const project = (lat: number, lon: number): [number, number] => [lon * 1000, lat * 1000];
  const polys = buildWaterPolygonsFromOsmElement(
    {
      id: 9001,
      type: 'relation',
      tags: { natural: 'water', type: 'multipolygon' },
      members: [
        // Outer square [0..100] x [0..100] split into two ways (second reversed)
        {
          type: 'way',
          ref: 1,
          role: 'outer',
          geometry: [
            { lat: 0, lon: 0 },
            { lat: 0, lon: 0.1 },
            { lat: 0.1, lon: 0.1 },
          ],
        },
        {
          type: 'way',
          ref: 2,
          role: 'outer',
          geometry: [
            { lat: 0, lon: 0 },
            { lat: 0.1, lon: 0 },
            { lat: 0.1, lon: 0.1 },
          ],
        },
        // Inner island [30..70] x [30..70]
        {
          type: 'way',
          ref: 3,
          role: 'inner',
          geometry: [
            { lat: 0.03, lon: 0.03 },
            { lat: 0.03, lon: 0.07 },
            { lat: 0.07, lon: 0.07 },
            { lat: 0.07, lon: 0.03 },
            { lat: 0.03, lon: 0.03 },
          ],
        },
      ],
    },
    project
  );

  assert.equal(polys.length, 1);
  const lake = polys[0];
  assert.equal(lake.holes.length, 1);

  assert.equal(pointInPolygonWithHoles(15, 15, lake), true);   // In lake water
  assert.equal(pointInPolygonWithHoles(50, 50, lake), false);  // On dry island hole
  assert.equal(pointInPolygonWithHoles(120, 50, lake), false); // Outside lake
});

test('distanceToPolyline excludes waterway corridor accurately', () => {
  const centerline: Array<[number, number]> = [
    [0, 0],
    [100, 0],
    [100, 100],
  ];
  assert.ok(Math.abs(distanceToPolyline(50, 2.5, centerline) - 2.5) < 1e-6);
  assert.ok(Math.abs(distanceToPolyline(103, 50, centerline) - 3.0) < 1e-6);
  const exclHalfW = getWaterwayExclusionHalfWidth(3, 'stream');
  assert.ok(distanceToPolyline(50, 2.5, centerline) <= exclHalfW);
  assert.ok(distanceToPolyline(50, 6.0, centerline) > exclHalfW);
});

test('detectDemWaterGrid finds flat inland DEM lakes and coastal sea without flagging mountain slopes', () => {
  const size = 32;
  const H = new Float32Array(size * size);

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const k = y * size + x;
      if (x <= 5) {
        // Coastal flat sea level (~0m)
        H[k] = 0;
      } else if (x >= 16 && x <= 23 && y >= 10 && y <= 18) {
        // Flat inland Terrarium lake at 420m
        H[k] = 420.0;
      } else {
        // Sloped surrounding mountain terrain rising from coast to >440m around the 420m lake basin
        const dxLake = Math.max(0, 16 - x, x - 23);
        const dyLake = Math.max(0, 10 - y, y - 18);
        const dCoast = Math.max(0, x - 5);
        const lakeRim = 420.8 + Math.hypot(dxLake, dyLake) * 10;
        H[k] = x < 12 ? dCoast * 65 : lakeRim;
      }
    }
  }

  const res = detectDemWaterGrid(H, size);
  assert.ok(res.coastalCount > 0, 'Should detect coastal flat sea pixels');
  assert.ok(res.lakeCount > 0, 'Should detect flat inland mountain lake pixels');
  assert.equal(res.grid[15 * size + 2], DemWaterType.CoastalSea);
  assert.equal(res.grid[14 * size + 19], DemWaterType.InlandLake);
  assert.equal(res.grid[28 * size + 28], DemWaterType.None);
});

test('computeMonotonicRiverProfile enforces downhill non-increasing elevation even with noisy bumps or reversed flow', () => {
  // Stream flows from 500m down to 480m with an artificial DEM hill bump (505m) in the middle
  const forwardRaw = [500, 498, 505, 495, 492, 488, 484, 480];
  const fwd = computeMonotonicRiverProfile(forwardRaw, 0.25);
  assert.equal(fwd.reversed, false);
  for (let i = 1; i < fwd.elevations.length; i++) {
    assert.ok(
      fwd.elevations[i] <= fwd.elevations[i - 1] + 1e-6,
      `Expected monotonic non-increasing at ${i}: ${fwd.elevations[i]} <= ${fwd.elevations[i - 1]}`
    );
  }
  assert.ok(fwd.elevations[2] < 500, 'Middle DEM bump must be smoothed/clamped downhill');

  // Reversed OSM digitization (480m -> 500m) must detect uphill direction and still flow downhill (increasing along reversed array)
  const revRaw = forwardRaw.slice().reverse();
  const rev = computeMonotonicRiverProfile(revRaw, 0.25);
  assert.equal(rev.reversed, true);
  for (let i = 1; i < rev.elevations.length; i++) {
    assert.ok(rev.elevations[i] >= rev.elevations[i - 1] - 1e-6);
  }
});

test('computeFlatLakeElevation and buildLakeGeometry triangulate lakes with island holes and interior edge gradients', () => {
  const project = (lat: number, lon: number): [number, number] => [lon, lat];
  const polys = buildWaterPolygonsFromOsmElement(
    {
      id: 42,
      type: 'relation',
      tags: { natural: 'water' },
      members: [
        {
          type: 'way',
          ref: 1,
          role: 'outer',
          geometry: [
            { lat: 0, lon: 0 },
            { lat: 0, lon: 100 },
            { lat: 100, lon: 100 },
            { lat: 100, lon: 0 },
            { lat: 0, lon: 0 },
          ],
        },
        {
          type: 'way',
          ref: 2,
          role: 'inner',
          geometry: [
            { lat: 35, lon: 35 },
            { lat: 35, lon: 65 },
            { lat: 65, lon: 65 },
            { lat: 65, lon: 35 },
            { lat: 35, lon: 35 },
          ],
        },
      ],
    },
    project
  );

  const lake = polys[0];
  const level = computeFlatLakeElevation(lake, (x, z) => 250 + (x + z) * 0.02);
  assert.ok(level !== null && level < 252 && level > 249);

  const geo = buildLakeGeometry(lake, level!);
  assert.ok(geo !== null);
  const pos = geo.getAttribute('position');
  const info = geo.getAttribute('aWaterInfo');
  assert.ok(pos.count >= 24);

  // All vertices sit at flat lake elevation and have isLake = 1.0
  let maxEdgeDist = 0;
  for (let i = 0; i < pos.count; i++) {
    assert.ok(Math.abs(pos.getY(i) - level!) < 1e-5);
    assert.equal(info.getY(i), 1.0);
    if (info.getX(i) > maxEdgeDist) maxEdgeDist = info.getX(i);
  }
  assert.ok(maxEdgeDist > 0.2, 'Subdivision should give interior vertices positive shore distance');
  geo.dispose();
});
