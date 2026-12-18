import test from 'node:test';
import assert from 'node:assert/strict';
import {
  computeDynamicShadowFrustum,
  computeDynamicVegDistances,
  createDynamicPerfState,
  isPatchInShadowBounds,
  stepDynamicPerfGovernor,
} from './drawDistance';

test('stepDynamicPerfGovernor expands on smooth FPS, holds in hysteresis band, and pulls back on drops', () => {
  let state = createDynamicPerfState();
  assert.equal(state.perfScale, 1.0);

  // Software WebGL or unready engine never drifts governor
  const sw = stepDynamicPerfGovernor(state, {
    frameMs: 95,
    dtSec: 0.05,
    isSoftwareGl: true,
    ready: true,
  });
  assert.equal(sw.perfScale, 1.0);

  // Settle past warmup with healthy 60fps frames (16.6ms)
  for (let i = 0; i < 90; i++) {
    state = stepDynamicPerfGovernor(state, {
      frameMs: 16.6,
      workMs: 6,
      dtSec: 0.0167,
      ready: true,
    });
  }
  assert.ok(state.perfScale > 1.05, `Expected perfScale > 1.05 at 60fps, got ${state.perfScale}`);
  assert.ok(state.shadowScale > 1.05 && state.vegScale > 1.05);

  // Hysteresis band (~45fps / 22ms) holds steady without oscillation
  const beforeBand = state.perfScale;
  state.emaFrameMs = 22.0;
  for (let i = 0; i < 20; i++) {
    state = stepDynamicPerfGovernor(state, {
      frameMs: 22.0,
      workMs: 10,
      dtSec: 0.022,
      ready: true,
    });
  }
  assert.equal(state.perfScale, beforeBand);

  // Tab switch / GC spike (>250ms) is ignored cleanly
  const afterSpike = stepDynamicPerfGovernor(state, {
    frameMs: 900,
    dtSec: 0.08,
    ready: true,
  });
  assert.equal(afterSpike.perfScale, beforeBand);

  // Sustained heavy frames (~22fps / 45ms) smoothly scale distances down
  for (let i = 0; i < 60; i++) {
    state = stepDynamicPerfGovernor(state, {
      frameMs: 45,
      workMs: 38,
      dtSec: 0.045,
      ready: true,
    });
  }
  assert.ok(state.perfScale < beforeBand - 0.15, `Expected scale pullback under 45ms load, got ${state.perfScale}`);
  assert.ok(state.shadowScale >= 0.52 && state.vegScale >= 0.54);
});

test('computeDynamicShadowFrustum extends reach far ahead with forward bias, texel snap, and altitude scaling', () => {
  const balancedGround = computeDynamicShadowFrustum({
    preset: 'balanced',
    shadowsEnabled: true,
    mapSize: 1024,
    shadowScale: 1.0,
    playerX: 100,
    playerY: 500,
    playerZ: 200,
    yaw: 0, // facing -Z
    pitch: -0.08,
    aglMeters: 2,
    zoomFactor: 1,
  });
  assert.ok(balancedGround.radius >= 320, `Expected balanced radius >= 320m, got ${balancedGround.radius}`);
  assert.ok(
    balancedGround.forwardReachMeters >= 480,
    `Expected balanced forward reach >= 480m, got ${balancedGround.forwardReachMeters}`
  );
  // Facing -Z shifts target Z negative relative to playerZ
  assert.ok(balancedGround.targetZ < 200 - 100);
  // Behind-camera coverage still exists (>= 100m behind player)
  const rearReach = balancedGround.radius - balancedGround.forwardOffsetMeters;
  assert.ok(rearReach >= 100, `Expected rear coverage >= 100m, got ${rearReach}`);

  const highExpanded = computeDynamicShadowFrustum({
    preset: 'high',
    shadowsEnabled: true,
    mapSize: 2048,
    shadowScale: 1.25,
    playerX: 0,
    playerY: 1200,
    playerZ: 0,
    yaw: Math.PI * 0.5, // facing -X
    pitch: -0.1,
    aglMeters: 350,
    zoomFactor: 1,
  });
  assert.ok(
    highExpanded.forwardReachMeters >= 1000,
    `Expected high-altitude High preset forward reach >= 1000m, got ${highExpanded.forwardReachMeters}`
  );
  assert.ok(highExpanded.cameraFar > highExpanded.lightDistance * 2);
  assert.ok(highExpanded.normalBias > 0.08 && highExpanded.normalBias <= 0.45);
  assert.ok(highExpanded.bias < 0 && highExpanded.bias >= -0.0013);
});

test('computeDynamicVegDistances extends tree/shrub/grass draw distances and adapts to FPS, altitude, and zoom', () => {
  const nominal = computeDynamicVegDistances({
    preset: 'balanced',
    vegScale: 1.0,
    zoomFactor: 1.0,
    aglMeters: 2,
  });
  assert.ok(nominal.treeCone >= 1700, `Expected balanced treeCone >= 1700m, got ${nominal.treeCone}`);
  assert.ok(nominal.tree360 >= 950, `Expected balanced tree360 >= 950m, got ${nominal.tree360}`);
  assert.ok(nominal.shrubCone >= 800);
  assert.ok(nominal.grassFadeEnd >= 220, `Expected grassFadeEnd >= 220m, got ${nominal.grassFadeEnd}`);
  assert.ok(nominal.treeFadeStart < nominal.treeFadeEnd);
  assert.ok(nominal.grassFadeStart < nominal.grassFadeEnd);

  const highHealthy = computeDynamicVegDistances({
    preset: 'high',
    vegScale: 1.28,
    zoomFactor: 1.0,
    aglMeters: 2,
  });
  assert.ok(highHealthy.treeCone > nominal.treeCone);

  const fpsDrop = computeDynamicVegDistances({
    preset: 'balanced',
    vegScale: 0.6,
    zoomFactor: 1.0,
    aglMeters: 2,
  });
  assert.ok(fpsDrop.treeCone < nominal.treeCone);
  assert.ok(fpsDrop.grassFadeEnd < nominal.grassFadeEnd);
  assert.ok(fpsDrop.maxPatchesPerFrame <= nominal.maxPatchesPerFrame);
  assert.ok(fpsDrop.nearDensityScale < 1.0);

  const highFly = computeDynamicVegDistances({
    preset: 'balanced',
    vegScale: 1.0,
    zoomFactor: 1.0,
    aglMeters: 420,
  });
  assert.ok(highFly.treeCone > nominal.treeCone, 'High altitude should expand distant tree horizon');
  assert.ok(highFly.grassCone < nominal.grassCone, 'High altitude should trim ground-hugging grass tufts');

  const zoomed = computeDynamicVegDistances({
    preset: 'high',
    vegScale: 1.0,
    zoomFactor: 3.5,
    aglMeters: 5,
  });
  assert.ok(zoomed.treeCone >= 2800);
});

test('isPatchInShadowBounds culls distant vegetation patches from shadow depth pass', () => {
  assert.equal(isPatchInShadowBounds(160, -200, 230, 0, -260, 480), true);
  assert.equal(isPatchInShadowBounds(160, -1800, 230, 0, -260, 480), false);
});
