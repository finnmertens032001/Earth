import test from 'node:test';
import assert from 'node:assert/strict';
import {
  applyReliefBoost,
  bicubicH,
  buildWatertightTerrainIndices,
  computeZoomFactor,
  DEFAULT_FOV_DEG,
  fbm2,
  hash2,
  horizontalViewConeMetrics,
  isPointInHorizontalViewCone,
  latLonToTileFloat,
  parseCoords,
  sanitizeElevationGrid,
  TILE_RES,
  toLL,
  toXZ,
  triH,
} from './math';

test('parseCoords handles decimal, Google Maps URL, and DMS formats', () => {
  assert.deepEqual(parseCoords('46.6535098, 25.0293113'), [46.6535098, 25.0293113]);
  assert.deepEqual(
    parseCoords('https://www.google.com/maps/@37.7459,-119.5332,14z'),
    [37.7459, -119.5332]
  );
  const dms = parseCoords(`46°39'12.6"N 25°01'45.5"E`);
  assert.ok(dms);
  assert.ok(Math.abs(dms[0] - 46.6535) < 0.001);
  assert.ok(Math.abs(dms[1] - 25.0293) < 0.001);
  assert.equal(parseCoords('invalid text'), null);
  assert.equal(parseCoords('95.0, 200.0'), null);
});

test('toXZ and toLL round-trip accurately near world origin', () => {
  const lat = 46.6535098;
  const lon = 25.0293113;
  const { fx, fy, cs } = latLonToTileFloat(lat, lon);
  const origin = { tx0: Math.floor(fx), ty0: Math.floor(fy), cs };
  const [x, z] = toXZ(lat, lon, origin);
  const [lat2, lon2] = toLL(x, z, origin);
  assert.ok(Math.abs(lat2 - lat) < 1e-6);
  assert.ok(Math.abs(lon2 - lon) < 1e-6);
});

test('triH interpolates mesh triangles consistently', () => {
  const H = new Float32Array(TILE_RES * TILE_RES);
  H[0] = 10;
  H[1] = 20;
  H[TILE_RES] = 30;
  H[TILE_RES + 1] = 40;
  assert.equal(triH(H, 0, 0), 10);
  assert.ok(Math.abs(triH(H, 0.5, 0) - 15) < 1e-5);
  assert.ok(Math.abs(triH(H, 0, 0.5) - 20) < 1e-5);
  assert.ok(Math.abs(triH(H, 0.5, 0.5) - 25) < 1e-5);
});

test('applyReliefBoost preserves tile border continuity', () => {
  const H = new Float32Array(TILE_RES * TILE_RES);
  for (let y = 0; y < TILE_RES; y++) {
    for (let x = 0; x < TILE_RES; x++) {
      H[y * TILE_RES + x] = 100 + Math.sin(x * 0.2) * 20;
    }
  }
  const { H2 } = applyReliefBoost(H, 1.5);
  // Edges (x=0 or y=0) must equal original H so neighbor chunks align seamlessly
  assert.equal(H2[0], H[0]);
  assert.equal(H2[TILE_RES - 1], H[TILE_RES - 1]);
  assert.equal(H2[(TILE_RES - 1) * TILE_RES + 128], H[(TILE_RES - 1) * TILE_RES + 128]);
});

test('sanitizeElevationGrid heals coastal void trenches while preserving basins and cliffs', () => {
  const S = 16;
  const H = new Float32Array(S * S);
  for (let y = 0; y < S; y++) {
    for (let x = 0; x < S; x++) {
      // Smooth coastal transition (-3m ocean -> +40m cliff -> -86m inland basin)
      H[y * S + x] = x < 6 ? -3 : x < 10 ? (x - 5) * 15 : -86;
    }
  }
  // Inject Catalina-style coastal seam void trench (-4680m, -596m) at x=6,7 row 8
  H[8 * S + 6] = -4680;
  H[8 * S + 7] = -596;

  const clean = sanitizeElevationGrid(H, S);
  assert.ok(clean[8 * S + 6] > -20, 'Coastal void spike should be interpolated smoothly');
  assert.ok(clean[8 * S + 7] > -20, 'Adjacent seam outlier should be interpolated smoothly');
  assert.equal(clean[2 * S + 14], -86, 'Inland depression like Death Valley (-86m) must stay intact');
  assert.equal(clean[2 * S + 8], 45, 'Valid steep coastal cliff must stay intact');
});

test('hash2 and fbm2 are deterministic and bounded in [0, 1]', () => {
  const v1 = hash2(42, -17);
  const v2 = hash2(42, -17);
  assert.equal(v1, v2);
  assert.ok(v1 >= 0 && v1 < 1);
  const n = fbm2(12.34, -56.78);
  assert.ok(n >= 0 && n <= 1);
});

test('buildWatertightTerrainIndices produces full area, upward winding, and zero T-junction references', () => {
  const K = 193;
  const cases: Array<[number, number, number, number]> = [
    [1, 1, 1, 1],
    [3, 1, 1, 1],
    [1, 3, 6, 1],
    [3, 3, 3, 3],
    [6, 3, 2, 6],
  ];

  for (const [sN, sE, sS, sW] of cases) {
    const indices = buildWatertightTerrainIndices(K, sN, sE, sS, sW);
    assert.equal(indices.length % 3, 0);
    let area2 = 0;
    const used = new Uint8Array(K * K);

    for (let k = 0; k < indices.length; k += 3) {
      const a = indices[k];
      const b = indices[k + 1];
      const c = indices[k + 2];
      used[a] = used[b] = used[c] = 1;

      const ax = a % K, az = (a / K) | 0;
      const bx = b % K, bz = (b / K) | 0;
      const cx = c % K, cz = (c / K) | 0;
      // Right-hand Y-up cross product in XZ: (b.z - a.z)*(c.x - a.x) - (b.x - a.x)*(c.z - a.z) > 0
      const crossY = (bz - az) * (cx - ax) - (bx - ax) * (cz - az);
      assert.ok(crossY > 0, `Triangle wound downward or degenerate (${sN},${sE},${sS},${sW}): crossY=${crossY}`);
      area2 += crossY;
    }

    assert.equal(area2, 2 * (K - 1) * (K - 1), `Area mismatch for strides (${sN},${sE},${sS},${sW})`);

    for (let t = 0; t < K; t++) {
      if (sN > 1 && t % sN !== 0) assert.equal(used[t], 0, 'Skipped North T-junction vertex must be unused');
      if (sS > 1 && t % sS !== 0) assert.equal(used[(K - 1) * K + t], 0, 'Skipped South T-junction vertex must be unused');
      if (sW > 1 && t % sW !== 0) assert.equal(used[t * K], 0, 'Skipped West T-junction vertex must be unused');
      if (sE > 1 && t % sE !== 0) assert.equal(used[t * K + K - 1], 0, 'Skipped East T-junction vertex must be unused');
    }
  }
});

test('bicubicH curves smoothly across step edges without ringing past overshoot clamp', () => {
  const H = new Float32Array(TILE_RES * TILE_RES);
  for (let y = 0; y < TILE_RES; y++) {
    for (let x = 0; x < TILE_RES; x++) {
      H[y * TILE_RES + x] = x < 8 ? 0 : (x - 7) * 4;
    }
  }
  assert.equal(bicubicH(H, 7, 10), 0);
  assert.equal(bicubicH(H, 8, 10), 4);
  const mid = bicubicH(H, 7.5, 10);
  assert.ok(mid > 1.2 && mid < 2.8, `Expected smooth midpoint between 0 and 4, got ${mid}`);
  const flatZero = bicubicH(H, 3.5, 10);
  assert.ok(Math.abs(flatZero) < 1e-5);
});

test('computeZoomFactor scales angular magnification monotonically across FOV range', () => {
  assert.ok(Math.abs(computeZoomFactor(DEFAULT_FOV_DEG) - 1.0) < 1e-6);
  const wide = computeZoomFactor(105);
  const teleMid = computeZoomFactor(24);
  const teleMax = computeZoomFactor(6);
  assert.ok(wide < 1.0 && wide > 0.4);
  assert.ok(teleMid > 2.8 && teleMid < 3.5);
  assert.ok(teleMax > 10.0);
});

test('isPointInHorizontalViewCone narrows with telephoto FOV and keeps center targets aligned', () => {
  // yaw = 0 faces -Z: target straight ahead at (0, -2000)
  assert.equal(isPointInHorizontalViewCone(0, 0, 0, 12, 16 / 9, 0, -2000, 160), true);
  // target far off to the side at (1800, -500) is outside a narrow 12° cone
  assert.equal(isPointInHorizontalViewCone(0, 0, 0, 12, 16 / 9, 1800, -500, 160), false);
  // target behind camera at (0, +2000) is outside cone
  assert.equal(isPointInHorizontalViewCone(0, 0, 0, 68, 16 / 9, 0, 2000, 160), false);
  // target overlapping camera radius pad is always inside cone
  const close = horizontalViewConeMetrics(0, 0, 0, 12, 16 / 9, 0, 100, 160);
  assert.equal(close.inCone, true);
  assert.equal(close.alignPenalty, 0);
});

