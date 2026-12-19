import test from 'node:test';
import assert from 'node:assert/strict';
import { BiomeCell } from './vegetationRules';
import { validateFallbackWaterMask, WaterOrigin } from './waterValidator';

function makeRotatedStreetGrid(size: number, angleDeg: number, spacing = 22, width = 2): Uint8Array {
  const mask = new Uint8Array(size * size);
  const rad = (angleDeg * Math.PI) / 180;
  const c = Math.cos(rad);
  const s = Math.sin(rad);
  const half = size * 0.5;
  for (let y = 0; y < size; y++) {
    const dy = y - half;
    for (let x = 0; x < size; x++) {
      const dx = x - half;
      // Rotate into grid-aligned coordinates
      const u = dx * c + dy * s + 10000;
      const v = -dx * s + dy * c + 10000;
      const onU = (u % spacing) < width;
      const onV = (v % spacing) < width;
      if (onU || onV) {
        mask[y * size + x] = 1;
      }
    }
  }
  return mask;
}

test('(a) rotated 2px dark street grids at 0, 20, and 45 degrees on flat terrain are fully rejected', () => {
  const size = 192;
  const heights = new Float32Array(size * size).fill(82.0);
  const trusted = new Uint8Array(size * size);

  for (const angle of [0, 20, 45]) {
    const streets = makeRotatedStreetGrid(size, angle, 24, 2);
    const res = validateFallbackWaterMask({
      waterMask: streets,
      trustedMask: trusted,
      heights,
      heightSize: size,
      size,
    });

    assert.equal(
      res.counts.kept,
      0,
      `Expected 0 kept street pixels at ${angle}°, got ${res.counts.kept} (scores=${res.components.map((c) => c.score.toFixed(2)).join(',')})`
    );
    assert.ok(res.counts.rejected > 0, `Expected street pixels rejected at ${angle}°`);
    for (let k = 0; k < size * size; k++) {
      assert.equal(res.waterMask[k], 0, `Expected waterMask[${k}] === 0 at ${angle}°`);
    }
  }
});

test('(b) standalone 14x14 pond with no seed water is kept', () => {
  const size = 64;
  const waterMask = new Uint8Array(size * size);
  const trustedMask = new Uint8Array(size * size);
  const heights = new Float32Array(size * size).fill(110.0);
  const biomeMask = new Uint8Array(size * size).fill(BiomeCell.Meadow);

  for (let y = 24; y < 38; y++) {
    for (let x = 24; x < 38; x++) {
      waterMask[y * size + x] = 1;
      biomeMask[y * size + x] = BiomeCell.Excluded;
    }
  }

  const res = validateFallbackWaterMask({
    waterMask,
    trustedMask,
    biomeMask,
    heights,
    heightSize: size,
    size,
  });

  assert.equal(res.counts.kept, 196, 'All 14x14 pond pixels should be kept');
  assert.equal(res.counts.rejected, 0);
  assert.equal(res.originMask[30 * size + 30], WaterOrigin.ValidatedKept);
  assert.equal(res.waterMask[30 * size + 30], 1);
});

test('(c) 3-pixel meandering stream touching seed water is kept in full', () => {
  const size = 96;
  const waterMask = new Uint8Array(size * size);
  const trustedMask = new Uint8Array(size * size);
  const heights = new Float32Array(size * size).fill(12.0);

  // Seed lake on left
  for (let y = 36; y < 60; y++) {
    for (let x = 4; x < 18; x++) {
      waterMask[y * size + x] = 1;
      trustedMask[y * size + x] = 1;
    }
  }

  // 3-pixel-wide meandering stream starting right at x=18 (touching seed water)
  let streamCount = 0;
  for (let x = 18; x < 84; x++) {
    const cy = Math.round(48 + Math.sin(x * 0.16) * 8);
    for (let dy = -1; dy <= 1; dy++) {
      const k = (cy + dy) * size + x;
      if (!waterMask[k]) {
        waterMask[k] = 1;
        streamCount++;
      }
    }
  }

  const res = validateFallbackWaterMask({
    waterMask,
    trustedMask,
    heights,
    heightSize: size,
    size,
  });

  assert.equal(res.counts.connected, streamCount, 'Entire meandering stream must be kept as ConnectedFallback');
  assert.equal(res.counts.rejected, 0);
  assert.equal(res.originMask[48 * size + 10], WaterOrigin.Trusted);
  assert.equal(res.originMask[Math.round(48 + Math.sin(60 * 0.16) * 8) * size + 60], WaterOrigin.ConnectedFallback);
});

test('(d) vector-backed river matching a street grid is kept in full because trusted pixels are never reviewed', () => {
  const size = 128;
  const grid = makeRotatedStreetGrid(size, 0, 20, 2);
  const res = validateFallbackWaterMask({
    waterMask: grid,
    trustedMask: grid, // All vector-backed / trusted
    size,
  });

  assert.equal(res.counts.reviewedComponents, 0);
  assert.equal(res.counts.rejected, 0);
  for (let k = 0; k < size * size; k++) {
    assert.equal(res.waterMask[k], grid[k]);
    if (grid[k]) {
      assert.equal(res.originMask[k], WaterOrigin.Trusted);
    }
  }
});

test('(e) wide 30-pixel river passing through an urban area is kept', () => {
  const size = 160;
  const waterMask = new Uint8Array(size * size);
  const trustedMask = new Uint8Array(size * size);
  const biomeMask = new Uint8Array(size * size).fill(BiomeCell.Excluded); // Entirely urban around river
  const heights = new Float32Array(size * size);

  // Gentle downhill slope along x from 14m down to 12m
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      heights[y * size + x] = 14.0 - (x / size) * 2.0;
      if (y >= 65 && y < 95) {
        // 30-pixel-wide river crossing full urban chunk
        waterMask[y * size + x] = 1;
      }
    }
  }

  const res = validateFallbackWaterMask({
    waterMask,
    trustedMask,
    biomeMask,
    heights,
    heightSize: size,
    size,
  });

  assert.equal(res.counts.kept, 30 * size, 'Wide 30px urban river must be kept');
  assert.equal(res.counts.rejected, 0);
  assert.equal(res.originMask[80 * size + 80], WaterOrigin.ValidatedKept);
});
