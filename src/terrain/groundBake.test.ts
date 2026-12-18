import test from 'node:test';
import assert from 'node:assert/strict';
import {
  bakeNaturalGround,
  bakeNaturalGroundAsync,
  bakeNaturalGroundWithMask,
  computeSlopeAndAltitude,
  HEIGHT_DEFAULT_PAD,
  isCloudPixel,
  MACRO_DEFAULT_PAD,
  MACRO_TEXELS_PER_CHUNK,
  MASK_DEFAULT_PAD,
  pushPullInpaint,
  sampleBicubicRgb,
  shiftInvariantBoxInpaint,
} from './groundBake';
import { BiomeCell, chooseVegetationAt } from './vegetationRules';

function makeSolidRgba(size: number, r: number, g: number, b: number, a = 255): Uint8ClampedArray {
  const rgba = new Uint8ClampedArray(size * size * 4);
  for (let i = 0; i < size * size; i++) {
    rgba[i * 4] = r;
    rgba[i * 4 + 1] = g;
    rgba[i * 4 + 2] = b;
    rgba[i * 4 + 3] = a;
  }
  return rgba;
}

test('isCloudPixel detects bright low-saturation clouds while sparing forest, sand, and water', () => {
  assert.equal(isCloudPixel(242, 245, 248), true);
  assert.equal(isCloudPixel(196, 198, 200), true);
  assert.equal(isCloudPixel(38, 72, 34), false);   // Forest
  assert.equal(isCloudPixel(175, 130, 88), false); // Warm desert sand/soil
  assert.equal(isCloudPixel(25, 65, 120), false);  // Ocean water
});

test('computeSlopeAndAltitude returns zero slope on flat ground and positive slope on ramps', () => {
  const size = 16;
  const flat = new Float32Array(size * size).fill(420);
  const flatRes = computeSlopeAndAltitude(flat, size, 1500);
  for (let i = 0; i < size * size; i++) {
    assert.equal(flatRes.altitude[i], 420);
    assert.ok(flatRes.slope[i] < 1e-6);
  }

  // 45-degree slope (100m rise per 100m)
  const ramp = new Float32Array(size * size);
  const cellM = 1500 / (size - 1);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      ramp[y * size + x] = x * cellM;
    }
  }
  const rampRes = computeSlopeAndAltitude(ramp, size, 1500);
  const centerSlope = rampRes.slope[8 * size + 8];
  // normalY for 45 deg is 1/sqrt(2) ~= 0.7071 => slope = 1 - 0.7071 ~= 0.2929
  assert.ok(Math.abs(centerSlope - (1 - Math.SQRT1_2)) < 0.01);
});

test('bakeNaturalGround removes cloud patches and Excluded road/urban pixels via inpainting', () => {
  const size = 64;
  const rgba = makeSolidRgba(size, 40, 74, 34); // Natural forest green
  const mask = new Uint8Array(size * size).fill(BiomeCell.Forest);

  // Paint a bright white cloud patch + grey road strip marked Excluded
  for (let y = 20; y < 34; y++) {
    for (let x = 20; x < 34; x++) {
      const k = (y * size + x) * 4;
      rgba[k] = 248;
      rgba[k + 1] = 250;
      rgba[k + 2] = 252;
    }
  }
  for (let y = 0; y < size; y++) {
    for (let x = 46; x < 51; x++) {
      mask[y * size + x] = BiomeCell.Excluded;
      const k = (y * size + x) * 4;
      rgba[k] = 155;
      rgba[k + 1] = 155;
      rgba[k + 2] = 155;
    }
  }

  const out = bakeNaturalGround({
    rgba,
    size,
    mask,
    heights: new Float32Array(16 * 16).fill(600),
    heightSize: 16,
    lat: 46.65,
    lon: 25.03,
    worldX: 0,
    worldZ: 0,
    chunkSizeM: 3300,
  });

  assert.equal(out.length, rgba.length);

  // Former cloud center must no longer be bright white
  const cloudCenter = (27 * size + 27) * 4;
  const cloudLum = 0.299 * out[cloudCenter] + 0.587 * out[cloudCenter + 1] + 0.114 * out[cloudCenter + 2];
  assert.ok(cloudLum < 120, `Cloud center should be inpainted to natural forest, got lum=${cloudLum}`);
  assert.ok(out[cloudCenter + 1] > out[cloudCenter], 'Inpainted cloud should retain forest green dominance');

  // Former road pixel must be repainted with forest-green tones instead of grey asphalt
  const roadPx = (32 * size + 48) * 4;
  assert.ok(out[roadPx + 1] > out[roadPx] && out[roadPx + 1] > out[roadPx + 2]);
});

test('bakeNaturalGround leaves BiomeCell.Water pixels untouched', () => {
  const size = 32;
  const rgba = makeSolidRgba(size, 62, 110, 50);
  const mask = new Uint8Array(size * size).fill(BiomeCell.Meadow);

  for (let y = 10; y < 22; y++) {
    for (let x = 10; x < 22; x++) {
      mask[y * size + x] = BiomeCell.Water;
      const k = (y * size + x) * 4;
      rgba[k] = 21;
      rgba[k + 1] = 63;
      rgba[k + 2] = 117;
      rgba[k + 3] = 240;
    }
  }

  const out = bakeNaturalGround({
    rgba,
    size,
    mask,
    lat: 46.65,
    lon: 25.03,
    worldX: 1000,
    worldZ: 2000,
    chunkSizeM: 3300,
  });

  for (let y = 10; y < 22; y++) {
    for (let x = 10; x < 22; x++) {
      const k = (y * size + x) * 4;
      assert.equal(out[k], 21);
      assert.equal(out[k + 1], 63);
      assert.equal(out[k + 2], 117);
      assert.equal(out[k + 3], 240);
    }
  }
});

test('bakeNaturalGround preserves oceanMask and connected <=0.5m water pixels with a soft shoreline edge blend', () => {
  const size = 32;
  const rgba = makeSolidRgba(size, 96, 130, 62); // Green land
  const mask = new Uint8Array(size * size).fill(BiomeCell.Meadow);
  const oceanMask = new Uint8Array(size * size);
  const heights = new Float32Array(size * size).fill(18); // Elevated inland by default

  // Mark x < 8 as oceanMask and set x < 14 to height 0.2m (connected harbor water),
  // separated from an isolated inland depression at x >= 24 (height 0.1m behind a 18m ridge)
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const idx = y * size + x;
      if (x < 8) {
        oceanMask[idx] = 1;
      }
      if (x < 14 || x >= 26) {
        heights[idx] = 0.2;
      }
      if (x < 14) {
        const k = idx * 4;
        rgba[k] = 18;
        rgba[k + 1] = 54;
        rgba[k + 2] = 98;
      }
    }
  }

  const out = bakeNaturalGround({
    rgba,
    size,
    mask,
    oceanMask,
    heights,
    heightSize: size,
    lat: 43.5,
    lon: 16.4,
    worldX: 0,
    worldZ: 0,
    chunkSizeM: 3200,
  });

  // Ocean mask pixel and connected <=0.5m harbor pixel must stay exact satellite RGB(18, 54, 98)
  for (const x of [3, 12]) {
    const k = (16 * size + x) * 4;
    assert.equal(out[k], 18);
    assert.equal(out[k + 1], 54);
    assert.equal(out[k + 2], 98);
  }

  // Immediate shoreline land pixel (x = 14) should be a soft blend between water blue and natural land
  const edgeK = (16 * size + 14) * 4;
  const inlandK = (16 * size + 20) * 4;
  assert.ok(out[edgeK + 2] > out[inlandK + 2], 'Shoreline edge should softly blend toward water color');
  assert.ok(out[edgeK] > 18 || out[edgeK + 1] > 54, 'Shoreline edge should not be pure unblended water');

  // Disconnected inland low spot (x = 28) must NOT be treated as water
  const dryLowK = (16 * size + 28) * 4;
  assert.ok(out[dryLowK + 1] > out[dryLowK + 2], 'Disconnected low land should bake as natural ground');
});

test('bakeNaturalGround preserves regional hue and responds to steep slopes and high-altitude snow', () => {
  const size = 32;
  // Red desert mesa
  const desertOut = bakeNaturalGround({
    rgba: makeSolidRgba(size, 178, 96, 60),
    size,
    mask: new Uint8Array(size * size).fill(BiomeCell.AridScrub),
    heights: new Float32Array(16 * 16).fill(1100),
    heightSize: 16,
    lat: 36.1,
    lon: -112.1,
    worldX: 0,
    worldZ: 0,
    chunkSizeM: 3300,
  });
  const dIdx = (16 * size + 16) * 4;
  assert.ok(desertOut[dIdx] > desertOut[dIdx + 2] + 35, 'Desert soil should preserve warm reddish hue');

  // Alpine high peak snow (4000m at 46°N, gentle slope) vs steep cliff rock
  const snowOut = bakeNaturalGround({
    rgba: makeSolidRgba(size, 95, 98, 102),
    size,
    mask: new Uint8Array(size * size).fill(BiomeCell.Rock),
    slope: new Float32Array(size * size).fill(0.05),
    altitude: new Float32Array(size * size).fill(3900),
    slopeAltSize: size,
    lat: 45.97,
    lon: 7.65,
    worldX: 0,
    worldZ: 0,
    chunkSizeM: 3300,
  });
  const cliffOut = bakeNaturalGround({
    rgba: makeSolidRgba(size, 95, 98, 102),
    size,
    mask: new Uint8Array(size * size).fill(BiomeCell.Rock),
    slope: new Float32Array(size * size).fill(0.55),
    altitude: new Float32Array(size * size).fill(3900),
    slopeAltSize: size,
    lat: 45.97,
    lon: 7.65,
    worldX: 0,
    worldZ: 0,
    chunkSizeM: 3300,
  });

  const sIdx = (16 * size + 16) * 4;
  const snowLum = 0.299 * snowOut[sIdx] + 0.587 * snowOut[sIdx + 1] + 0.114 * snowOut[sIdx + 2];
  const cliffLum = 0.299 * cliffOut[sIdx] + 0.587 * cliffOut[sIdx + 1] + 0.114 * cliffOut[sIdx + 2];
  assert.ok(snowLum > 180, `High-altitude gentle slope should receive snow, got lum=${snowLum}`);
  assert.ok(cliffLum < snowLum - 40, `Steep cliff should shed snow and expose rock, got cliffLum=${cliffLum}`);
});

test('bakeNaturalGround produces seamless noise transitions across adjacent world chunk borders', async () => {
  const size = 64;
  const chunkSizeM = 3200;
  const rgba = makeSolidRgba(size, 82, 114, 58);
  const mask = new Uint8Array(size * size).fill(BiomeCell.Meadow);
  const heights = new Float32Array(16 * 16).fill(450);

  const westChunk = bakeNaturalGround({
    rgba,
    size,
    mask,
    heights,
    heightSize: 16,
    lat: 46.65,
    lon: 25.03,
    worldX: 0,
    worldZ: 0,
    chunkSizeM,
  });

  const eastChunk = await bakeNaturalGroundAsync({
    rgba,
    size,
    mask,
    heights,
    heightSize: 16,
    lat: 46.65,
    lon: 25.03,
    worldX: chunkSizeM,
    worldZ: 0,
    chunkSizeM,
  });

  assert.equal(eastChunk.length, rgba.length);

  // Measure average channel jump across the shared border (west x=size-1 vs east x=0)
  // vs natural 1-texel step inside west chunk (x=size-2 vs x=size-1)
  let borderDiff = 0;
  let interiorDiff = 0;
  for (let y = 0; y < size; y++) {
    const wLast = (y * size + (size - 1)) * 4;
    const wPrev = (y * size + (size - 2)) * 4;
    const eFirst = (y * size + 0) * 4;
    for (let c = 0; c < 3; c++) {
      borderDiff += Math.abs(westChunk[wLast + c] - eastChunk[eFirst + c]);
      interiorDiff += Math.abs(westChunk[wLast + c] - westChunk[wPrev + c]);
    }
  }
  const avgBorderDiff = borderDiff / (size * 3);
  const avgInteriorDiff = interiorDiff / (size * 3);

  assert.ok(
    Math.abs(avgBorderDiff - avgInteriorDiff) < 4.5,
    `Chunk border difference (${avgBorderDiff.toFixed(2)}) should match 1-texel interior step (${avgInteriorDiff.toFixed(2)})`
  );
});

test('pushPullInpaint smoothly bridges holes across scales without nearest-neighbor jumps', () => {
  const size = 32;
  const channels = 1;
  const values = new Float32Array(size * size);
  const weights = new Float32Array(size * size);

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const k = y * size + x;
      if (x < 8) {
        values[k] = 20;
        weights[k] = 1;
      } else if (x >= 24) {
        values[k] = 200;
        weights[k] = 1;
      }
    }
  }

  const filled = pushPullInpaint(values, weights, size, channels);

  // Known pixels remain anchored
  assert.ok(Math.abs(filled[16 * size + 3] - 20) < 1e-4);
  assert.ok(Math.abs(filled[16 * size + 28] - 200) < 1e-4);

  // Interior gap increases smoothly from left to right with no sharp step at midpoint
  let maxStep = 0;
  for (let x = 8; x < 24; x++) {
    const prev = filled[16 * size + (x - 1)];
    const curr = filled[16 * size + x];
    assert.ok(curr >= prev - 1e-3, `Expected monotonic bridge at x=${x}, got ${prev} -> ${curr}`);
    maxStep = Math.max(maxStep, Math.abs(curr - prev));
  }
  assert.ok(maxStep < 40, `Expected smooth transition across hole without flat Voronoi jump, maxStep=${maxStep}`);
});

test('bakeNaturalGroundWithMask removes checkerboard city grid blocks and reclassifies naturalMask while sparing alpine cliffs', () => {
  const size = 64;
  const rgba = makeSolidRgba(size, 42, 76, 36); // Forest surround
  const mask = new Uint8Array(size * size).fill(BiomeCell.Forest);

  // Paint an unmasked 24x24 urban city grid (alternating dark roofs, grey streets, pale blocks)
  // in the center (x=20..43, y=20..43), plus mark only narrow street spines Excluded
  for (let y = 20; y < 44; y++) {
    for (let x = 20; x < 44; x++) {
      const k = (y * size + x) * 4;
      const isStreet = (x - 20) % 4 === 0 || (y - 20) % 4 === 0;
      const isRoof = !isStreet && ((x + y) % 2 === 0);
      if (isStreet) {
        rgba[k] = 128;
        rgba[k + 1] = 128;
        rgba[k + 2] = 130;
        mask[y * size + x] = BiomeCell.Excluded;
      } else if (isRoof) {
        rgba[k] = 74;
        rgba[k + 1] = 72;
        rgba[k + 2] = 70;
      } else {
        // Low-saturation courtyard concrete NOT marked Excluded in mask
        rgba[k] = 162;
        rgba[k + 1] = 160;
        rgba[k + 2] = 156;
      }
    }
  }

  const res = bakeNaturalGroundWithMask({
    rgba,
    size,
    mask,
    heights: new Float32Array(16 * 16).fill(320),
    heightSize: 16,
    lat: 47.5,
    lon: 19.0,
    worldX: 0,
    worldZ: 0,
    chunkSizeM: 3200,
  });

  // Check center courtyard/street pixels: must no longer retain grey asphalt/roof grid contrast or neutrality
  for (let y = 25; y < 39; y++) {
    for (let x = 25; x < 39; x++) {
      const k = (y * size + x) * 4;
      const greenDom = res.rgba[k + 1] - Math.max(res.rgba[k], res.rgba[k + 2]);
      assert.ok(greenDom > 2, `Former city grid pixel (${x},${y}) should be natural forest green, rgb=(${res.rgba[k]},${res.rgba[k+1]},${res.rgba[k+2]})`);
      const mCell = res.naturalMask[y * size + x];
      assert.notEqual(mCell, BiomeCell.Excluded, `naturalMask at (${x},${y}) must not stay Excluded`);
      assert.equal(mCell, BiomeCell.Forest, `naturalMask at (${x},${y}) should reclassify to surrounding Forest`);
    }
  }

  // Steep alpine rock cliff with high neutral contrast must NOT be erased/reclassified as meadow/urban
  const cliffRgba = makeSolidRgba(size, 98, 99, 102);
  for (let y = 20; y < 44; y++) {
    for (let x = 20; x < 44; x++) {
      const k = (y * size + x) * 4;
      const shade = (x + y) % 2 === 0 ? 70 : 145;
      cliffRgba[k] = shade;
      cliffRgba[k + 1] = shade;
      cliffRgba[k + 2] = shade + 2;
    }
  }
  const cliffRes = bakeNaturalGroundWithMask({
    rgba: cliffRgba,
    size,
    mask: new Uint8Array(size * size).fill(BiomeCell.Rock),
    slope: new Float32Array(size * size).fill(0.42),
    altitude: new Float32Array(size * size).fill(2900),
    slopeAltSize: size,
    lat: 46.5,
    lon: 8.0,
    worldX: 0,
    worldZ: 0,
    chunkSizeM: 3200,
  });
  assert.equal(cliffRes.naturalMask[32 * size + 32], BiomeCell.Rock, 'Steep alpine rock should stay Rock');
});

test('Problem C: naturalMask lets vegetation grow in formerly Excluded city blocks while keeping water excluded', () => {
  const size = 64;
  const rgba = makeSolidRgba(size, 45, 82, 38); // Forest surround
  const mask = new Uint8Array(size * size).fill(BiomeCell.Forest);

  // Water lake band on top-left corner (must remain Water)
  for (let y = 0; y < 12; y++) {
    for (let x = 0; x < 12; x++) {
      mask[y * size + x] = BiomeCell.Water;
      const k = (y * size + x) * 4;
      rgba[k] = 20;
      rgba[k + 1] = 60;
      rgba[k + 2] = 110;
    }
  }

  // City block completely marked Excluded in the lower-right interior
  for (let y = 26; y < 50; y++) {
    for (let x = 26; x < 50; x++) {
      mask[y * size + x] = BiomeCell.Excluded;
      const k = (y * size + x) * 4;
      rgba[k] = 148;
      rgba[k + 1] = 146;
      rgba[k + 2] = 145;
    }
  }

  const { naturalMask } = bakeNaturalGroundWithMask({
    rgba,
    size,
    mask,
    heights: new Float32Array(16 * 16).fill(350),
    heightSize: 16,
    lat: 46.65,
    lon: 25.03,
    worldX: 0,
    worldZ: 0,
    chunkSizeM: 3200,
  });

  // Water stays Water and spawns zero vegetation
  for (let y = 0; y < 12; y++) {
    for (let x = 0; x < 12; x++) {
      assert.equal(naturalMask[y * size + x], BiomeCell.Water);
    }
  }
  assert.equal(chooseVegetationAt(5, 5, 250, 250, naturalMask[5 * size + 5], 350, 1, 46.65, true, 25.03), null);

  // Zero Excluded cells remain on land; former city block grows trees/grass via chooseVegetationAt
  let excludedLandCount = 0;
  let spawnedInFormerCity = 0;
  for (let y = 26; y < 50; y++) {
    for (let x = 26; x < 50; x++) {
      const b = naturalMask[y * size + x];
      if (b === BiomeCell.Excluded) excludedLandCount++;
      const decision = chooseVegetationAt(x, y, x * 50, y * 50, b, 350, 0.99, 46.65, true, 25.03);
      if (decision) spawnedInFormerCity++;
    }
  }
  assert.equal(excludedLandCount, 0, 'No land cell in naturalMask should remain Excluded');
  assert.ok(
    spawnedInFormerCity > 50,
    `Expected lush vegetation across formerly Excluded city cells, got ${spawnedInFormerCity}`
  );
});

test('sampleBicubicRgb smoothly interpolates without overshoot ringing', () => {
  const g = 8;
  const grid = new Float32Array(g * g * 3);
  for (let y = 0; y < g; y++) {
    for (let x = 0; x < g; x++) {
      const k = (y * g + x) * 3;
      const val = x < 4 ? 40 : 180;
      grid[k] = val;
      grid[k + 1] = val * 0.8;
      grid[k + 2] = 20;
    }
  }
  const mid = sampleBicubicRgb(grid, g, 3.5, 3.5);
  assert.ok(mid[0] > 95 && mid[0] < 125, `Expected smooth midpoint around 110, got ${mid[0]}`);
  const flatLeft = sampleBicubicRgb(grid, g, 1.5, 3.5);
  assert.ok(Math.abs(flatLeft[0] - 40) < 0.01, `Expected bounded plateau without ringing, got ${flatLeft[0]}`);
});

test('shiftInvariantBoxInpaint produces identical values across shifted overlapping windows', () => {
  const worldSize = 96;
  const winSize = 64;
  const worldVal = new Float32Array(worldSize * worldSize * 3);
  const worldValid = new Uint8Array(worldSize * worldSize).fill(1);

  for (let y = 0; y < worldSize; y++) {
    for (let x = 0; x < worldSize; x++) {
      const k = y * worldSize + x;
      const k3 = k * 3;
      worldVal[k3] = 50 + x * 1.5;
      worldVal[k3 + 1] = 80 + y * 1.1;
      worldVal[k3 + 2] = 60;
      // Cloud/urban hole straddling center overlap [40..54, 40..54]
      if (x >= 42 && x < 52 && y >= 42 && y < 52) {
        worldValid[k] = 0;
        worldVal[k3] = 250;
        worldVal[k3 + 1] = 250;
        worldVal[k3 + 2] = 250;
      }
    }
  }

  const extractWindow = (ox: number, oy: number) => {
    const vals = new Float32Array(winSize * winSize * 3);
    const valid = new Uint8Array(winSize * winSize);
    for (let y = 0; y < winSize; y++) {
      for (let x = 0; x < winSize; x++) {
        const wk = (oy + y) * worldSize + (ox + x);
        const k = y * winSize + x;
        valid[k] = worldValid[wk];
        vals[k * 3] = worldVal[wk * 3];
        vals[k * 3 + 1] = worldVal[wk * 3 + 1];
        vals[k * 3 + 2] = worldVal[wk * 3 + 2];
      }
    }
    return shiftInvariantBoxInpaint(vals, valid, winSize, 3, [8, 4, 2, 1]);
  };

  // Window A starts at (8, 8); Window B is shifted by (+16, +4) to (24, 12)
  const outA = extractWindow(8, 8);
  const outB = extractWindow(24, 12);

  // Compare shared interior world point (46, 47) well inside the radii reach margin of both windows
  const idxA = ((47 - 8) * winSize + (46 - 8)) * 3;
  const idxB = ((47 - 12) * winSize + (46 - 24)) * 3;
  for (let c = 0; c < 3; c++) {
    assert.ok(
      Math.abs(outA[idxA + c] - outB[idxB + c]) < 1e-4,
      `Shifted windows should match bit-closely at shared hole coord, ch=${c}: ${outA[idxA + c]} vs ${outB[idxB + c]}`
    );
  }
});

test('shared low-zoom macro field + neighbor padding prevents seams across chunks with mismatched high-zoom rgba and biomes', () => {
  const macroGridSize = MACRO_TEXELS_PER_CHUNK + 2 * MACRO_DEFAULT_PAD; // 76
  // Build one continuous global z9-like world strip covering West chunk [0..16) and East chunk [16..32) plus padding
  const worldMacroW = MACRO_TEXELS_PER_CHUNK * 2 + 2 * MACRO_DEFAULT_PAD;
  const worldMacroH = macroGridSize;
  const worldMacro = new Uint8ClampedArray(worldMacroW * worldMacroH * 4);
  for (let y = 0; y < worldMacroH; y++) {
    for (let x = 0; x < worldMacroW; x++) {
      const k = (y * worldMacroW + x) * 4;
      // Smooth continuous gradient across land & water
      worldMacro[k] = 75 + Math.round(x * 0.9);
      worldMacro[k + 1] = 108 + Math.round(y * 0.3);
      worldMacro[k + 2] = y < worldMacroH / 3 ? 132 : 52; // top third is lake water hue
      worldMacro[k + 3] = 255;
    }
  }
  const sliceMacro = (xOffset: number): Uint8ClampedArray => {
    const patch = new Uint8ClampedArray(macroGridSize * macroGridSize * 4);
    for (let y = 0; y < macroGridSize; y++) {
      for (let x = 0; x < macroGridSize; x++) {
        const s = (y * worldMacroW + (x + xOffset)) * 4;
        const d = (y * macroGridSize + x) * 4;
        patch[d] = worldMacro[s];
        patch[d + 1] = worldMacro[s + 1];
        patch[d + 2] = worldMacro[s + 2];
        patch[d + 3] = 255;
      }
    }
    return patch;
  };

  // Global padded masks & heights spanning West chunk [0..64) and East chunk [64..128)
  const maskSize = 64;
  const mPad = MASK_DEFAULT_PAD; // 24
  const worldMaskW = maskSize * 2 + 2 * mPad;
  const worldMaskH = maskSize + 2 * mPad;
  const worldMask = new Uint8Array(worldMaskW * worldMaskH);
  for (let y = 0; y < worldMaskH; y++) {
    for (let x = 0; x < worldMaskW; x++) {
      if (y < mPad + maskSize / 3) {
        worldMask[y * worldMaskW + x] = BiomeCell.Water;
      } else {
        // West chunk is mostly Forest, transitioning to Meadow across West/East border
        worldMask[y * worldMaskW + x] = x < mPad + maskSize ? BiomeCell.Forest : BiomeCell.Meadow;
      }
    }
  }
  const sliceMask = (xOff: number): { mask: Uint8Array; paddedMask: Uint8Array } => {
    const pmSize = maskSize + 2 * mPad;
    const paddedMask = new Uint8Array(pmSize * pmSize);
    const mask = new Uint8Array(maskSize * maskSize);
    for (let y = 0; y < pmSize; y++) {
      for (let x = 0; x < pmSize; x++) {
        paddedMask[y * pmSize + x] = worldMask[y * worldMaskW + (x + xOff)];
      }
    }
    for (let y = 0; y < maskSize; y++) {
      for (let x = 0; x < maskSize; x++) {
        mask[y * maskSize + x] = paddedMask[(y + mPad) * pmSize + (x + mPad)];
      }
    }
    return { mask, paddedMask };
  };

  const hSize = 32;
  const hPad = HEIGHT_DEFAULT_PAD;
  const phSize = hSize + 2 * hPad;
  const flatH = new Float32Array(phSize * phSize).fill(350);

  const westMaskSlice = sliceMask(0);
  const eastMaskSlice = sliceMask(maskSize);

  // Give West chunk (size 64, simulating LOD 0) bright warm per-chunk rgba,
  // and East chunk (size 128, simulating LOD 2) dark bluish per-chunk rgba
  const chunkSizeM = 3200;
  const westOut = bakeNaturalGround({
    rgba: makeSolidRgba(64, 210, 140, 60),
    size: 64,
    mask: westMaskSlice.mask,
    maskSize,
    paddedMask: westMaskSlice.paddedMask,
    maskPad: mPad,
    heightSize: hSize,
    paddedHeights: flatH,
    heightPad: hPad,
    macroRgba: sliceMacro(0),
    macroGridSize,
    macroChunkTexels: MACRO_TEXELS_PER_CHUNK,
    macroPad: MACRO_DEFAULT_PAD,
    lat: 46.65,
    lon: 25.03,
    worldX: 0,
    worldZ: 0,
    chunkSizeM,
  });

  const eastOut = bakeNaturalGround({
    rgba: makeSolidRgba(128, 35, 90, 175),
    size: 128,
    mask: eastMaskSlice.mask,
    maskSize,
    paddedMask: eastMaskSlice.paddedMask,
    maskPad: mPad,
    heightSize: hSize,
    paddedHeights: flatH,
    heightPad: hPad,
    macroRgba: sliceMacro(MACRO_TEXELS_PER_CHUNK),
    macroGridSize,
    macroChunkTexels: MACRO_TEXELS_PER_CHUNK,
    macroPad: MACRO_DEFAULT_PAD,
    lat: 46.65,
    lon: 25.03,
    worldX: chunkSizeM,
    worldZ: 0,
    chunkSizeM,
  });

  // Check both water border pixels (y=8 in West / y=16 in East) AND land border pixels (Forest->Meadow seam)
  let maxWaterJump = 0;
  for (let wy = 2; wy < 18; wy++) {
    const ey = wy * 2;
    const wK = (wy * 64 + 63) * 4;
    const eK = (ey * 128 + 0) * 4;
    for (let c = 0; c < 3; c++) {
      maxWaterJump = Math.max(maxWaterJump, Math.abs(westOut[wK + c] - eastOut[eK + c]));
    }
  }
  assert.ok(maxWaterJump <= 3, `Water color across mismatched-LOD border should be seamless, got jump=${maxWaterJump}`);

  let landBorderDiff = 0;
  let landSamples = 0;
  for (let wy = 26; wy < 62; wy++) {
    const ey = wy * 2;
    const wK = (wy * 64 + 63) * 4;
    const eK = (ey * 128 + 0) * 4;
    for (let c = 0; c < 3; c++) {
      landBorderDiff += Math.abs(westOut[wK + c] - eastOut[eK + c]);
      landSamples++;
    }
  }
  const avgLandDiff = landBorderDiff / landSamples;
  assert.ok(
    avgLandDiff < 8,
    `Land color across mismatched-LOD & Forest/Meadow border should transition smoothly, got avgDiff=${avgLandDiff.toFixed(2)}`
  );
});
