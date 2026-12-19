import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import {
  assembleClipmapHeightGrid,
  computeShadowClipmap,
  computeShadowClipmapBounds,
  patchLightsFragmentBeginForShadowClipmap,
  SHADOW_CLIPMAP_SIZE,
  SHADOW_CLIPMAP_TEXEL_M,
  shouldRecomputeShadowClipmap,
  sunAngleDeltaDeg,
} from './shadowClipmap';

function sunDirFromAzEl(azDeg: number, elDeg: number): [number, number, number] {
  const az = (azDeg * Math.PI) / 180;
  const el = (elDeg * Math.PI) / 180;
  const c = Math.cos(el);
  // X = East, Y = Up, Z = South (matching atmosphere.ts horizontal frame: az=0 -> North/-Z, az=90 -> East/+X)
  return [Math.sin(az) * c, Math.sin(el), -Math.cos(az) * c];
}

test('flat terrain gives no shadow', () => {
  const size = 128;
  const heights = new Float32Array(size * size);
  heights.fill(250);
  const vis = computeShadowClipmap({
    heights,
    size,
    texelM: 25,
    sunDir: sunDirFromAzEl(135, 20),
    softBlur: true,
  });
  for (let i = 0; i < vis.length; i++) {
    assert.equal(vis[i], 255, `expected sunlit 255 at index ${i}, got ${vis[i]}`);
  }
});

test('sun at 90 degrees elevation gives no shadow even with tall peaks', () => {
  const size = 128;
  const heights = new Float32Array(size * size);
  for (let i = 0; i < heights.length; i++) heights[i] = 0;
  heights[64 * size + 64] = 3000;
  const vis = computeShadowClipmap({
    heights,
    size,
    texelM: 25,
    sunDir: [0, 1, 0],
    softBlur: true,
  });
  for (let i = 0; i < vis.length; i++) {
    assert.equal(vis[i], 255, `expected sunlit 255 at index ${i}, got ${vis[i]}`);
  }
});

test('sun below horizon gives all shadow', () => {
  const size = 128;
  const heights = new Float32Array(size * size);
  heights.fill(400);
  for (const el of [0, -1, -15, -45]) {
    const vis = computeShadowClipmap({
      heights,
      size,
      texelM: 25,
      sunDir: sunDirFromAzEl(90, el),
      softBlur: true,
    });
    for (let i = 0; i < vis.length; i++) {
      assert.equal(vis[i], 0, `expected shadowed 0 for el=${el} at index ${i}, got ${vis[i]}`);
    }
  }
});

test('500 m ridge with 20 deg sun elevation casts ~1374 m shadow on the correct side across azimuths', () => {
  const size = 256;
  const texelM = 20;
  const ridgeH = 500;
  const elDeg = 20;
  const expectedLenM = ridgeH / Math.tan((elDeg * Math.PI) / 180); // ~1373.74 m
  const cx = 128;
  const cz = 128;

  // Test multiple azimuths spanning cardinal & oblique axes (X-major and Z-major)
  const azimuths = [0, 45, 90, 135, 200, 270];

  for (const azDeg of azimuths) {
    const sunDir = sunDirFromAzEl(azDeg, elDeg);
    const hLen = Math.hypot(sunDir[0], sunDir[2]);
    // Shadow points AWAY from the sun
    const sdx = -sunDir[0] / hLen;
    const sdz = -sunDir[2] / hLen;
    // Perpendicular ridge axis so the ridge blocks rays cleanly across the center
    const px = -sdz;
    const pz = sdx;

    const heights = new Float32Array(size * size);
    heights.fill(0);
    for (let z = 0; z < size; z++) {
      for (let x = 0; x < size; x++) {
        const dx = x - cx;
        const dz = z - cz;
        const along = dx * sdx + dz * sdz;
        const perp = dx * px + dz * pz;
        if (Math.abs(along) <= 1.2 && Math.abs(perp) <= 30) {
          heights[z * size + x] = ridgeH;
        }
      }
    }

    const vis = computeShadowClipmap({
      heights,
      size,
      texelM,
      sunDir,
      softBlur: false,
    });

    // Sunward side must remain fully lit
    for (const distM of [100, 400, 800, 1200]) {
      const ix = Math.round(cx - (sdx * distM) / texelM);
      const iz = Math.round(cz - (sdz * distM) / texelM);
      assert.equal(
        vis[iz * size + ix],
        255,
        `az=${azDeg}: expected sunward side at ${distM}m to be lit`
      );
    }

    // Measure farthest shadowed distance along the shadow vector from the leeward face
    let maxShadowDistM = 0;
    for (let d = 20; d <= 2000; d += 5) {
      const ix = Math.round(cx + (sdx * d) / texelM);
      const iz = Math.round(cz + (sdz * d) / texelM);
      if (vis[iz * size + ix] < 128) {
        maxShadowDistM = d;
      }
    }

    // Allow ±80 m tolerance for discrete 20 m texels + 1-texel ridge thickness
    assert.ok(
      Math.abs(maxShadowDistM - expectedLenM) <= 80,
      `az=${azDeg}: expected shadow ~${expectedLenM.toFixed(1)}m, measured ${maxShadowDistM.toFixed(1)}m`
    );

    // Well past the tip must be lit again
    const farIx = Math.round(cx + (sdx * (expectedLenM + 200)) / texelM);
    const farIz = Math.round(cz + (sdz * (expectedLenM + 200)) / texelM);
    assert.equal(
      vis[farIz * size + farIx],
      255,
      `az=${azDeg}: expected terrain past shadow tip to be lit`
    );
  }
});

test('computeShadowClipmap is strictly deterministic', () => {
  const size = 128;
  const heights = new Float32Array(size * size);
  for (let z = 0; z < size; z++) {
    for (let x = 0; x < size; x++) {
      heights[z * size + x] =
        Math.sin(x * 0.14) * Math.cos(z * 0.11) * 320 +
        Math.sin((x + z) * 0.05) * 180;
    }
  }
  const sunDir = sunDirFromAzEl(218, 17);
  const a = computeShadowClipmap({ heights, size, texelM: 23.4375, sunDir, softBlur: true });
  const b = computeShadowClipmap({ heights, size, texelM: 23.4375, sunDir, softBlur: true });
  assert.deepEqual(a, b);
});

test('computeShadowClipmapBounds snaps to exact texel grid without shimmering', () => {
  const b1 = computeShadowClipmapBounds(123.4, -456.7);
  const b2 = computeShadowClipmapBounds(125.1, -455.2);
  assert.equal(b1.texelM, SHADOW_CLIPMAP_TEXEL_M);
  assert.equal(Math.abs(b1.centerX % b1.texelM), 0);
  assert.equal(Math.abs(b1.centerZ % b1.texelM), 0);
  assert.equal(b1.centerX, b2.centerX);
  assert.equal(b1.centerZ, b2.centerZ);
});

test('shouldRecomputeShadowClipmap respects 3s cooldown, 400m move, 1.5deg sun, and chunk debounce', () => {
  const base = {
    nowMs: 10000,
    hasRunOnce: true,
    inFlight: false,
    lastReqMs: 6000,
    playerX: 0,
    playerZ: 0,
    lastCenterX: 0,
    lastCenterZ: 0,
    sunAzimuthDeg: 180,
    sunElevationDeg: 30,
    lastSunAzimuthDeg: 180,
    lastSunElevationDeg: 30,
    chunksDirty: false,
    lastChunkChangeMs: 0,
  };

  // No trigger -> false
  assert.equal(shouldRecomputeShadowClipmap(base), false);

  // Cooldown blocks even large move
  assert.equal(
    shouldRecomputeShadowClipmap({ ...base, nowMs: 8500, playerX: 1000 }),
    false
  );

  // Player move > 400m triggers after cooldown
  assert.equal(
    shouldRecomputeShadowClipmap({ ...base, playerX: 450 }),
    true
  );

  // Sun angle wrap across 0/360: 359.5 -> 0.5 is only 1.0 deg (no trigger)
  assert.equal(sunAngleDeltaDeg(359.5, 30, 0.5, 30).maxDeg, 1);
  assert.equal(
    shouldRecomputeShadowClipmap({ ...base, lastSunAzimuthDeg: 359.5, sunAzimuthDeg: 0.5 }),
    false
  );
  // 359 -> 1 is 2.0 deg (> 1.5 deg threshold -> triggers)
  assert.equal(
    shouldRecomputeShadowClipmap({ ...base, lastSunAzimuthDeg: 359, sunAzimuthDeg: 1 }),
    true
  );

  // Chunk debounce waits 600ms
  assert.equal(
    shouldRecomputeShadowClipmap({ ...base, chunksDirty: true, lastChunkChangeMs: 9700 }),
    false
  );
  assert.equal(
    shouldRecomputeShadowClipmap({ ...base, chunksDirty: true, lastChunkChangeMs: 9300 }),
    true
  );
});

test('assembleClipmapHeightGrid fills loaded chunk area and leaves unloaded cells at -Infinity', () => {
  const bounds = computeShadowClipmapBounds(0, 0, 16, 400);
  const chunkGrid = new Float32Array(16 * 16);
  chunkGrid.fill(321);
  const out = assembleClipmapHeightGrid(bounds, [{ x: 10, y: 20, grid: chunkGrid, res: 16 }], 10, 20, 200);
  let loadedCount = 0;
  let unloadedCount = 0;
  for (let i = 0; i < out.length; i++) {
    if (out[i] === 321) loadedCount++;
    else if (out[i] === -Infinity) unloadedCount++;
  }
  assert.ok(loadedCount > 0 && unloadedCount > 0);
});

test('patchLightsFragmentBeginForShadowClipmap injects smoothstep(0.65, 0.95) hand-off and shadow-off fallback', () => {
  const patched = patchLightsFragmentBeginForShadowClipmap(
    THREE.ShaderChunk.lights_fragment_begin,
    '_tClipVis'
  );
  assert.ok(patched.includes('smoothstep( 0.65, 0.95, _scEdge )'));
  assert.ok(patched.includes('mix( _scMap, _tClipVis, _scBlend )'));
  assert.ok(patched.includes('#elif ( UNROLLED_LOOP_INDEX == 0 )'));
  assert.ok(patched.includes('directLight.color *= _tClipVis;'));
});

test('512x512 clipmap sweep runs well within budget', () => {
  const size = SHADOW_CLIPMAP_SIZE;
  const heights = new Float32Array(size * size);
  for (let z = 0; z < size; z++) {
    for (let x = 0; x < size; x++) {
      heights[z * size + x] = Math.sin(x * 0.04) * Math.cos(z * 0.04) * 500;
    }
  }
  const t0 = performance.now();
  const vis = computeShadowClipmap({
    heights,
    size,
    texelM: SHADOW_CLIPMAP_TEXEL_M,
    sunDir: sunDirFromAzEl(120, 18),
    softBlur: true,
  });
  const elapsed = performance.now() - t0;
  assert.equal(vis.length, size * size);
  assert.ok(elapsed < 100, `expected fast 512x512 sweep, took ${elapsed.toFixed(1)} ms`);
});
