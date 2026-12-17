import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { BiomeCell } from './vegetationRules';
import {
  buildWaterBandMask,
  isFlatPlateauAdjacentToWater,
  rasterizeVectorWaterTiles,
  WaterBandCell,
} from './waterMask';
import { TILE_RES } from './math';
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
