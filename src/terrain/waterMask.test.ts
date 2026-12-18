import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { BiomeCell } from './vegetationRules';
import {
  buildSmoothWaterTextureData,
  buildWaterBandMask,
  computeExactEuclideanDistanceSq,
  detectWaterFallbackMask,
  isFlatPlateauAdjacentToWater,
  rasterizeVectorWaterTiles,
  WaterBandCell,
} from './waterMask';
import { TILE_RES } from './math';
import { computeOceanDataBuffer, DEM_WATER_COASTAL_SEA } from './oceanAtlas';
import { updateOceanDataTexture } from './water';

test('rasterizeVectorWaterTiles stamps z14 water polygons with island holes and waterway lines', () => {
  const size = 64;
  const biomeMask = new Uint8Array(size * size).fill(BiomeCell.Forest);
  const oceanMask = new Uint8Array(size * size);

  const res = rasterizeVectorWaterTiles(
    [
      {
        dx: 0,
        dy: 0,
        tile: {
          polygons: [
            {
              waterClass: 'lake',
              intermittent: false,
              rings: [
                // Lake spanning [0.1..0.9] x [0.1..0.9] in quadrant (0,0) -> px [3.2..28.8]
                [
                  [0.1, 0.1],
                  [0.9, 0.1],
                  [0.9, 0.9],
                  [0.1, 0.9],
                ],
                // Dry island hole in center [0.35..0.65] x [0.35..0.65] -> px [11.2..20.8]
                [
                  [0.35, 0.35],
                  [0.65, 0.35],
                  [0.65, 0.65],
                  [0.35, 0.65],
                ],
              ],
            },
          ],
          waterways: [],
        },
      },
      {
        dx: 1,
        dy: 1,
        tile: {
          polygons: [
            {
              waterClass: 'ocean',
              intermittent: false,
              rings: [
                [
                  [0.2, 0.2],
                  [0.8, 0.2],
                  [0.8, 0.8],
                  [0.2, 0.8],
                ],
              ],
            },
          ],
          waterways: [
            {
              waterwayClass: 'river',
              widthM: 40,
              lines: [
                [
                  [0.1, 0.1],
                  [0.9, 0.1],
                ],
              ],
            },
          ],
        },
      },
    ],
    2000,
    biomeMask,
    oceanMask,
    size
  );

  assert.ok(res.waterPixelCount > 0);
  assert.ok(res.oceanPixelCount > 0);

  // Quadrant (0,0): lake ring is Water, island hole remains Forest
  assert.equal(biomeMask[6 * size + 16], BiomeCell.Water, 'Lake outer ring must be BiomeCell.Water');
  assert.equal(biomeMask[16 * size + 16], BiomeCell.Forest, 'Island hole inside vector lake must stay Forest');
  assert.equal(oceanMask[6 * size + 16], 0, 'Inland lake must not mark oceanMask');

  // Quadrant (1,1): ocean polygon marks both biomeMask and oceanMask, river line stamps Water
  assert.equal(biomeMask[48 * size + 48], BiomeCell.Water);
  assert.equal(oceanMask[48 * size + 48], 1);
  assert.equal(biomeMask[35 * size + 48], BiomeCell.Water);
});

test('buildWaterBandMask dilates water by 1px for tree-only exclusion band', () => {
  const size = 16;
  const mask = new Uint8Array(size * size).fill(BiomeCell.Forest);
  mask[8 * size + 8] = BiomeCell.Water;

  const band = buildWaterBandMask(mask, size, true, 1);
  assert.equal(band[8 * size + 8], WaterBandCell.Water);
  assert.equal(band[8 * size + 7], WaterBandCell.BankBand);
  assert.equal(band[7 * size + 7], WaterBandCell.BankBand);
  assert.equal(band[8 * size + 6], WaterBandCell.Dry);
});

test('isFlatPlateauAdjacentToWater rejects flat water-level terraces while preserving slopes and higher land', () => {
  const H = new Float32Array(TILE_RES * TILE_RES);
  const waterBand = new Uint8Array(64 * 64);

  // Flat 104m lake on left (x <= 20), flat unmapped oxbow terrace at 104.1m (x 21..23), sloped bank (x >= 25), high plateau at 108m (x 40)
  for (let z = 0; z < TILE_RES; z++) {
    for (let x = 0; x < TILE_RES; x++) {
      if (x <= 20) H[z * TILE_RES + x] = 104.0;
      else if (x <= 23) H[z * TILE_RES + x] = 104.1;
      else if (x < 35) H[z * TILE_RES + x] = 104.1 + (x - 23) * 1.5;
      else H[z * TILE_RES + x] = 122.0;
    }
  }
  for (let z = 0; z < 64; z++) {
    for (let x = 0; x <= 5; x++) {
      waterBand[z * 64 + x] = WaterBandCell.Water;
    }
  }

  // Unmapped flat terrace at x=22 (3 DEM px from water) at 104.1m -> rejected
  assert.equal(
    isFlatPlateauAdjacentToWater(H, 22 / (TILE_RES - 1), 0.5, null, waterBand, TILE_RES, 64),
    true
  );

  // Sloped bank at x=28 (steep) -> allowed
  assert.equal(
    isFlatPlateauAdjacentToWater(H, 28 / (TILE_RES - 1), 0.5, null, waterBand, TILE_RES, 64),
    false
  );

  // Higher flat terrace at x=45 (far & higher) -> allowed
  assert.equal(
    isFlatPlateauAdjacentToWater(H, 45 / (TILE_RES - 1), 0.5, null, waterBand, TILE_RES, 64),
    false
  );
});

test('updateOceanDataTexture populates Float32 RGBA texels with vector ocean 0m guidance and shore proximity', () => {
  const TEX_SIZE = 32;
  const buf = new Float32Array(TEX_SIZE * TEX_SIZE * 4);
  const tex = new THREE.DataTexture(buf, TEX_SIZE, TEX_SIZE, THREE.RGBAFormat, THREE.FloatType);

  const H = new Float32Array(TILE_RES * TILE_RES);
  const oceanMask = new Uint8Array(512 * 512);
  // Left half: flat clipped 0.0m ocean; right half: rising headland up to +40m
  for (let z = 0; z < TILE_RES; z++) {
    for (let x = 0; x < TILE_RES; x++) {
      H[z * TILE_RES + x] = x < 128 ? 0.0 : (x - 128) * 0.4;
    }
  }
  for (let z = 0; z < 512; z++) {
    for (let x = 0; x < 256; x++) {
      oceanMask[z * 512 + x] = 1;
    }
  }

  updateOceanDataTexture(
    tex,
    { minX: 0, minZ: 0, maxX: 1000, maxZ: 1000 },
    [{ x: 0, y: 0, H, oceanMask }],
    0,
    0,
    1000
  );

  // Offshore left texel (x=4, y=16): vector ocean guides clipped 0.0m down to realistic deep bathymetry (< -5m)
  const seaIdx = (16 * TEX_SIZE + 4) * 4;
  assert.ok(buf[seaIdx] < -5.0, `Expected deep offshore bathymetry (< -5m) for open sea, got ${buf[seaIdx]}`);
  assert.equal(buf[seaIdx + 2], 1);
  assert.equal(buf[seaIdx + 3], 1);

  // Nearshore texel (x=15, y=16): shallow coastal depth (< 0m and > deep offshore)
  const nearIdx = (16 * TEX_SIZE + 15) * 4;
  assert.ok(buf[nearIdx] < 0 && buf[nearIdx] > buf[seaIdx], `Expected shallower nearshore depth than offshore`);

  // Dry land right texel (x=28, y=16): positive elevation, oceanPoly=0, hasData=1
  const landIdx = (16 * TEX_SIZE + 28) * 4;
  assert.ok(buf[landIdx] > 10);
  assert.equal(buf[landIdx + 2], 0);
  assert.equal(buf[landIdx + 3], 1);

  tex.dispose();
});

test('updateOceanDataTexture treats sea-level harbor waterMask as ocean while keeping elevated inland lakes separate', () => {
  const TEX_SIZE = 32;
  const buf = new Float32Array(TEX_SIZE * TEX_SIZE * 4);
  const tex = new THREE.DataTexture(buf, TEX_SIZE, TEX_SIZE, THREE.RGBAFormat, THREE.FloatType);

  const H = new Float32Array(TILE_RES * TILE_RES);
  const waterMask = new Uint8Array(512 * 512);
  // Left quarter: sea-level harbor (h = 0.2m, waterMask=1); right quarter: flat elevated mountain lake (h = 120m, waterMask=1)
  for (let z = 0; z < TILE_RES; z++) {
    for (let x = 0; x < TILE_RES; x++) {
      if (x < 96) H[z * TILE_RES + x] = 0.2;
      else if (x < 176) H[z * TILE_RES + x] = 25 + (x - 96) * 1.2;
      else H[z * TILE_RES + x] = 120.0;
    }
  }
  for (let z = 0; z < 512; z++) {
    for (let x = 0; x < 512; x++) {
      if (x < 180 || x > 360) waterMask[z * 512 + x] = 1;
    }
  }

  updateOceanDataTexture(
    tex,
    { minX: 0, minZ: 0, maxX: 1000, maxZ: 1000 },
    [{ x: 0, y: 0, H, waterMask }],
    0,
    0,
    1000
  );

  // Sea-level harbor texel becomes carved sea-level ocean
  const harborIdx = (16 * TEX_SIZE + 4) * 4;
  assert.ok(buf[harborIdx] < -1.0, `Expected negative ocean depth in sea-level harbor, got ${buf[harborIdx]}`);
  assert.equal(buf[harborIdx + 2], 1, 'Expected oceanPoly=1 in sea-level harbor');

  // Elevated 120m inland lake stays dry to the ocean clipmap (rendered by lake mesh + terrain water shader)
  const lakeIdx = (16 * TEX_SIZE + 28) * 4;
  assert.ok(buf[lakeIdx] > 100, `Expected 120m elevation preserved for inland lake, got ${buf[lakeIdx]}`);
  assert.equal(buf[lakeIdx + 2], 0, 'Elevated inland lake must not be marked oceanPoly=1');

  tex.dispose();
});

test('detectWaterFallbackMask combines seed water, shore-gap flood fill, and flat color/murky fallback while rejecting hills and clouds', () => {
  const size = 64;
  const hSize = 64;
  const rgba = new Uint8ClampedArray(size * size * 4);
  const heights = new Float32Array(hSize * hSize);
  const seedWater = new Uint8Array(size * size);

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const k = y * size + x;
      const k4 = k * 4;

      // Default: textured green hillside with > 3m slope variation
      heights[k] = 20 + x * 0.4 + y * 0.25;
      rgba[k4] = 70 + ((x * 17 + y * 13) % 24);
      rgba[k4 + 1] = 115 + ((x * 11 + y * 19) % 26);
      rgba[k4 + 2] = 52;
      rgba[k4 + 3] = 255;

      // Region 1 (x=2..13, y=4..18): seeded harbor water (x<=10) + unseeded 2px water offset seam (x=11..12) + flat shore edge (x=13)
      if (x >= 2 && x <= 13 && y >= 4 && y <= 18) {
        heights[k] = 0.0;
        if (x <= 12) {
          rgba[k4] = 24;
          rgba[k4 + 1] = 68;
          rgba[k4 + 2] = 96;
          if (x <= 10) seedWater[k] = 1;
        }
      }

      // Region 2 (x=24..36, y=10..24): unmapped flat murky inland pond at h=140m
      if (x >= 24 && x <= 36 && y >= 10 && y <= 24) {
        heights[k] = 140.0;
        rgba[k4] = 42;
        rgba[k4 + 1] = 54;
        rgba[k4 + 2] = 56;
      }

      // Region 3 (x=42..54, y=36..48): bright white cloud on flat plateau at 250m (must NOT become water)
      if (x >= 42 && x <= 54 && y >= 36 && y <= 48) {
        heights[k] = 250.0;
        rgba[k4] = 238;
        rgba[k4 + 1] = 240;
        rgba[k4 + 2] = 244;
      }

      // Region 4 (x=40..50, y=6..14): blue painted roof on steep sloped hill (must NOT become water)
      if (x >= 40 && x <= 50 && y >= 6 && y <= 14) {
        heights[k] = 50 + (x - 40) * 3.0;
        rgba[k4] = 40;
        rgba[k4 + 1] = 75;
        rgba[k4 + 2] = 145;
      }
    }
  }

  const res = detectWaterFallbackMask({
    rgba,
    rgbaSize: size,
    size,
    heights,
    heightSize: hSize,
    chunkSizeM: 1280,
    seedWater,
  });

  assert.equal(res.waterMask[10 * size + 6], 1, 'Seeded harbor water must stay water');
  assert.equal(res.waterMask[10 * size + 12], 1, 'Flat adjacent shore-gap water must be sealed by flood fill');
  assert.equal(res.waterMask[16 * size + 30], 1, 'Flat unmapped murky pond must be caught by fallback');
  assert.equal(res.waterMask[42 * size + 48], 0, 'Bright white cloud must not be flagged as water');
  assert.equal(res.waterMask[10 * size + 45], 0, 'Sloped hillside blue feature must not be flagged as water');
  assert.equal(res.waterMask[56 * size + 10], 0, 'Sloped green forest must stay land');
  assert.ok(res.fallbackPixelCount > 0);
});

test('computeExactEuclideanDistanceSq computes exact 2D squared distances', () => {
  const size = 9;
  const isZero = new Uint8Array(size * size);
  isZero[4 * size + 4] = 1; // Center zero cell at (4,4)

  const dSq = computeExactEuclideanDistanceSq(isZero, size);
  assert.equal(dSq[4 * size + 4], 0);
  assert.equal(dSq[4 * size + 7], 9); // |7-4|^2 = 9
  assert.equal(dSq[1 * size + 0], 3 * 3 + 4 * 4); // (0,1) -> (4,4) = 25
});

test('buildSmoothWaterTextureData handles fast paths, shoreline SDF/depth ramp, and seamless neighbor padding', () => {
  const size = 32;
  const dryRes = buildSmoothWaterTextureData({
    waterMask: new Uint8Array(size * size),
    size,
    chunkSizeM: 640,
  });
  assert.equal(dryRes.hasWater, false);
  assert.equal(dryRes.allWater, false);
  assert.equal(dryRes.rgba[0], 0);

  const fullRes = buildSmoothWaterTextureData({
    waterMask: new Uint8Array(size * size).fill(1),
    size,
    chunkSizeM: 640,
  });
  assert.equal(fullRes.hasWater, true);
  assert.equal(fullRes.allWater, true);
  assert.equal(fullRes.rgba[0], 255);
  assert.equal(fullRes.rgba[1], 255);

  // Neighbor-padded lake crossing boundary between Left chunk (water on right half) and Right chunk (water on left half)
  const pad = 16;
  const pSize = size + 2 * pad;
  const fullWorld = (wx: number) => (wx >= 16 && wx < 48 ? 1 : 0);

  const buildPaddedForOffset = (x0: number) => {
    const mask = new Uint8Array(size * size);
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) mask[y * size + x] = fullWorld(x0 + x);
    }
    const padded = new Uint8Array(pSize * pSize);
    for (let py = 0; py < pSize; py++) {
      for (let px = 0; px < pSize; px++) padded[py * pSize + px] = fullWorld(x0 + px - pad);
    }
    return buildSmoothWaterTextureData({
      waterMask: mask,
      size,
      paddedWater: padded,
      pad,
      chunkSizeM: 640,
    });
  };

  const leftTex = buildPaddedForOffset(0);
  const rightTex = buildPaddedForOffset(size);

  // Deep interior of lake at shared seam (left edge x=31, right edge x=0): both are equally deep inside water (no chunk edge artifact)
  const leftSeamIdx = (16 * size + (size - 1)) * 4;
  const rightSeamIdx = (16 * size + 0) * 4;
  assert.ok(leftTex.rgba[leftSeamIdx] >= 245 && rightTex.rgba[rightSeamIdx] >= 245);
  assert.ok(
    Math.abs(leftTex.rgba[leftSeamIdx + 1] - rightTex.rgba[rightSeamIdx + 1]) <= 6,
    `Expected seamless depth gradient across boundary: left=${leftTex.rgba[leftSeamIdx + 1]}, right=${rightTex.rgba[rightSeamIdx + 1]}`
  );

  // Monotonically increases from shoreline into lake center (x=15 land < x=16 water < x=24 center)
  const landR = leftTex.rgba[(16 * size + 14) * 4];
  const shoreR = leftTex.rgba[(16 * size + 16) * 4];
  const deepG = leftTex.rgba[(16 * size + 30) * 4 + 1];
  const shallowG = leftTex.rgba[(16 * size + 16) * 4 + 1];
  assert.ok(landR < 128 && shoreR >= 128);
  assert.ok(deepG > shallowG, 'Offshore depth G channel must increase away from shore');
});

test('computeOceanDataBuffer produces smooth diagonal shoreline coverage and isotropic shoreProx without stair-steps', () => {
  const TEX_SIZE = 64;
  const H = new Float32Array(TILE_RES * TILE_RES);
  const demWater = new Uint8Array(TILE_RES * TILE_RES);

  // Diagonal coastline across chunk (bottom-right sea at h=0, upper-left rising slope)
  for (let z = 0; z < TILE_RES; z++) {
    for (let x = 0; x < TILE_RES; x++) {
      const k = z * TILE_RES + x;
      const d = x + z - 255;
      if (d >= 0) {
        H[k] = 0.0;
        demWater[k] = DEM_WATER_COASTAL_SEA;
      } else {
        H[k] = Math.min(35, -d * 0.25);
      }
    }
  }

  const out = computeOceanDataBuffer(
    { minX: 0, minZ: 0, maxX: 1280, maxZ: 1280 },
    [{ x: 0, y: 0, H, demWater }],
    0,
    0,
    1280,
    TEX_SIZE
  );

  // Sample strictly along main anti-diagonal normal (x === y -> step away from diagonal x+y=63)
  let prevCov = -1;
  let prevProx = 2;
  for (let step = 0; step < 6; step++) {
    const p = 32 + step * 3;
    const idx = (p * TEX_SIZE + p) * 4;
    const cov = out[idx + 2];
    const prox = out[idx + 1];
    assert.ok(cov >= prevCov - 1e-4, `Expected monotonic shoreline coverage offshore at step ${step}: ${cov} >= ${prevCov}`);
    assert.ok(prox <= prevProx + 1e-4, `Expected monotonic isotropic shoreProx decay offshore at step ${step}: ${prox} <= ${prevProx}`);
    prevCov = cov;
    prevProx = prox;
  }

  // Deep dry upper-left is dry (cov ~ 0), deep offshore bottom-right is open ocean (cov ~ 1, negative depth)
  const dryIdx = (8 * TEX_SIZE + 8) * 4;
  const seaIdx = (56 * TEX_SIZE + 56) * 4;
  assert.ok(out[dryIdx + 2] < 0.05, `Expected dry corner cov near 0, got ${out[dryIdx + 2]}`);
  assert.ok(out[seaIdx + 2] > 0.95, `Expected open sea corner cov near 1, got ${out[seaIdx + 2]}`);
  assert.ok(out[seaIdx] < -5.0, `Expected deep bathymetry offshore, got ${out[seaIdx]}`);
});

test('computeOceanDataBuffer aligns pier/island contours with shared smoothWaterRgba while isolating elevated inland water', () => {
  const TEX_SIZE = 64;
  const MASK = 512;
  const H = new Float32Array(TILE_RES * TILE_RES);
  const waterMask = new Uint8Array(MASK * MASK);

  // Terrain layout (chunk 1280m):
  // Left half (u < 0.65): 0m harbor water EXCEPT dry pier/island at u in [0.18..0.34], v in [0.35..0.65] (elevated slightly +1.8m)
  // Right edge (u > 0.80): elevated plateau (h=120m) with a mountain pond at u in [0.84..0.94], v in [0.35..0.65]
  for (let z = 0; z < TILE_RES; z++) {
    const v = z / (TILE_RES - 1);
    for (let x = 0; x < TILE_RES; x++) {
      const u = x / (TILE_RES - 1);
      const inPier = u >= 0.18 && u <= 0.34 && v >= 0.35 && v <= 0.65;
      if (u <= 0.62) {
        H[z * TILE_RES + x] = inPier ? 2.2 : 0.0;
      } else if (u < 0.74) {
        H[z * TILE_RES + x] = ((u - 0.62) / 0.12) * 120.0;
      } else {
        H[z * TILE_RES + x] = 120.0;
      }
    }
  }

  for (let my = 0; my < MASK; my++) {
    const v = my / (MASK - 1);
    for (let mx = 0; mx < MASK; mx++) {
      const u = mx / (MASK - 1);
      const inPier = u >= 0.18 && u <= 0.34 && v >= 0.35 && v <= 0.65;
      const inMountainPond = u >= 0.84 && u <= 0.94 && v >= 0.35 && v <= 0.65;
      if ((u <= 0.62 && !inPier) || inMountainPond) {
        waterMask[my * MASK + mx] = 1;
      }
    }
  }

  const smoothWater = buildSmoothWaterTextureData({
    waterMask,
    size: MASK,
    chunkSizeM: 1280,
  });

  const out = computeOceanDataBuffer(
    { minX: 0, minZ: 0, maxX: 1280, maxZ: 1280 },
    [{ x: 0, y: 0, H, waterMask, smoothWaterRgba: smoothWater.rgba }],
    0,
    0,
    1280,
    TEX_SIZE
  );

  // Pier/island center (u=0.26, v=0.50 -> texel 16, 32): stays dry (cov < 0.3, elevation > 0) -> no ghost outline
  const pierIdx = (32 * TEX_SIZE + 16) * 4;
  assert.ok(out[pierIdx + 2] < 0.3, `Expected dry pier center cov < 0.3, got ${out[pierIdx + 2]}`);
  assert.ok(out[pierIdx] > 0.5, `Expected positive elevation on pier/island, got ${out[pierIdx]}`);

  // Harbor water beside pier (u=0.45, v=0.50 -> texel 29, 32): continuous sea water with negative depth
  const harborIdx = (32 * TEX_SIZE + 29) * 4;
  assert.ok(out[harborIdx + 2] > 0.85, `Expected harbor water cov > 0.85, got ${out[harborIdx + 2]}`);
  assert.ok(out[harborIdx] < -0.5, `Expected negative depth in harbor water, got ${out[harborIdx]}`);

  // Elevated 120m mountain pond (u=0.89, v=0.50 -> texel 57, 32): gated out cleanly (cov === 0, elevation > 100)
  const pondIdx = (32 * TEX_SIZE + 57) * 4;
  assert.equal(out[pondIdx + 2], 0, 'Elevated mountain pond must not leak into sea-level ocean atlas');
  assert.ok(out[pondIdx] > 100, `Expected 120m elevation preserved at mountain pond, got ${out[pondIdx]}`);
});
