import test from 'node:test';
import assert from 'node:assert/strict';
import {
  AUTO_QUALITY_LEVELS,
  computeMemoryBudget,
  createAutoQualityState,
  formatAutoQualityLabel,
  selectFarthestKeysToEvict,
  stepAutoQualityGovernor,
} from './qualityGovernor';

function feedConstantFrames(
  startState: ReturnType<typeof createAutoQualityState>,
  startMs: number,
  durationMs: number,
  frameMs: number,
  isLoadingChunks = false
) {
  let state = startState;
  let nowMs = startMs;
  const changes: Array<{ nowMs: number; direction: 'up' | 'down'; level: number }> = [];
  const endMs = startMs + durationMs;
  while (nowMs < endMs) {
    nowMs += frameMs;
    const res = stepAutoQualityGovernor(state, {
      nowMs,
      frameMs,
      isLoadingChunks,
      enabled: true,
    });
    state = res.state;
    if (res.changed && res.direction) {
      changes.push({ nowMs, direction: res.direction, level: state.level });
    }
  }
  return { state, nowMs, changes };
}

test('AUTO_QUALITY_LEVELS step down in the exact required order', () => {
  const l0 = AUTO_QUALITY_LEVELS[0];
  assert.equal(l0.renderScale, 1.0);
  assert.equal(l0.cloudQuality, 'balanced');
  assert.equal(l0.shadowMapSize, 1024);
  assert.equal(l0.softShadows, true);
  assert.equal(l0.shadowsEnabled, true);
  assert.equal(l0.drawDist, 4);
  assert.equal(l0.vegDensity, 1.2);

  // Levels 1..3 reduce render scale down to 0.6 before touching anything else
  assert.equal(AUTO_QUALITY_LEVELS[1].renderScale, 0.85);
  assert.equal(AUTO_QUALITY_LEVELS[2].renderScale, 0.72);
  assert.equal(AUTO_QUALITY_LEVELS[3].renderScale, 0.6);
  assert.equal(AUTO_QUALITY_LEVELS[3].cloudQuality, 'balanced');

  // Level 4 drops cloud quality to Low
  assert.equal(AUTO_QUALITY_LEVELS[4].cloudQuality, 'low');
  assert.equal(AUTO_QUALITY_LEVELS[4].shadowMapSize, 1024);

  // Level 5 reduces shadow map size
  assert.equal(AUTO_QUALITY_LEVELS[5].shadowMapSize, 512);
  assert.equal(AUTO_QUALITY_LEVELS[5].softShadows, true);

  // Level 6 turns soft shadows off
  assert.equal(AUTO_QUALITY_LEVELS[6].softShadows, false);
  assert.equal(AUTO_QUALITY_LEVELS[6].shadowsEnabled, true);

  // Level 7 turns shadows off
  assert.equal(AUTO_QUALITY_LEVELS[7].shadowsEnabled, false);
  assert.equal(AUTO_QUALITY_LEVELS[7].drawDist, 4);

  // Levels 8..9 reduce draw distance and vegetation density
  assert.ok(AUTO_QUALITY_LEVELS[8].drawDist < l0.drawDist);
  assert.ok(AUTO_QUALITY_LEVELS[8].vegDensity < l0.vegDensity);
  assert.ok(AUTO_QUALITY_LEVELS[9].drawDist < AUTO_QUALITY_LEVELS[8].drawDist);
  assert.ok(AUTO_QUALITY_LEVELS[9].vegDensity < AUTO_QUALITY_LEVELS[8].vegDensity);
});

test('stepAutoQualityGovernor steps down after 2s rolling average > 22ms and respects 4s cooldown', () => {
  let state = createAutoQualityState(0);
  // 1.5s of slow frames (< 2s window) must NOT step down yet
  let run = feedConstantFrames(state, 0, 1500, 30);
  assert.equal(run.state.level, 0);
  assert.equal(run.changes.length, 0);

  // Next 1s pushes past the 2s rolling window -> steps DOWN once to L1
  run = feedConstantFrames(run.state, run.nowMs, 1000, 30);
  assert.equal(run.state.level, 1);
  assert.equal(run.changes.length, 1);
  assert.equal(run.changes[0].direction, 'down');
  const firstChangeMs = run.changes[0].nowMs;

  // Immediately continuing slow frames must wait at least 4s before stepping down again
  run = feedConstantFrames(run.state, run.nowMs, 2500, 30);
  assert.equal(run.state.level, 1, 'Should still be in 4s cooldown');

  // After cooldown passes (>= 4s after first change), steps DOWN to L2
  run = feedConstantFrames(run.state, run.nowMs, 2500, 30);
  assert.equal(run.state.level, 2);
  assert.ok(run.changes[0].nowMs - firstChangeMs >= 4000);
});

test('stepAutoQualityGovernor steps up only after staying under 13ms for 10 seconds', () => {
  const start = createAutoQualityState(3);
  // 8s of fast 10ms frames (2s warmup window + 6s streak) -> not yet 10s fast streak
  let run = feedConstantFrames(start, 0, 8000, 10);
  assert.equal(run.state.level, 3);

  // 2s of deadband (16ms) resets the fast streak
  run = feedConstantFrames(run.state, run.nowMs, 2000, 16);
  assert.equal(run.state.level, 3);
  assert.equal(run.state.fastStreakMs, 0);

  // Full 13s of fast 10ms frames (2s window + 10s+ hold) steps UP exactly once to L2
  run = feedConstantFrames(run.state, run.nowMs, 13000, 10);
  assert.equal(run.state.level, 2);
  assert.equal(run.changes.length, 1);
  assert.equal(run.changes[0].direction, 'up');
});

test('stepAutoQualityGovernor pauses during heavy chunk loading, spikes, or manual mode', () => {
  const start = createAutoQualityState(0);
  // Slow frames while loading chunks never trigger downgrade
  const loadingRun = feedConstantFrames(start, 0, 6000, 40, true);
  assert.equal(loadingRun.state.level, 0);
  assert.equal(loadingRun.changes.length, 0);

  // Manual mode (enabled: false) never changes level
  const manualRes = stepAutoQualityGovernor(start, {
    nowMs: 5000,
    frameMs: 50,
    isLoadingChunks: false,
    enabled: false,
  });
  assert.equal(manualRes.changed, false);
  assert.equal(manualRes.state.level, 0);

  // Huge tab-switch spike (> 250ms) is ignored
  const spikeRes = stepAutoQualityGovernor(start, {
    nowMs: 5000,
    frameMs: 1200,
    isLoadingChunks: false,
    enabled: true,
  });
  assert.equal(spikeRes.changed, false);
  assert.equal(spikeRes.state.samples.length, 0);
});

test('computeMemoryBudget adapts caps for low, mid, high, and heap-pressured systems', () => {
  const low = computeMemoryBudget({ deviceMemoryGb: 4, jsHeapUsedMb: null, jsHeapLimitMb: null });
  const mid = computeMemoryBudget({ deviceMemoryGb: null, jsHeapUsedMb: null, jsHeapLimitMb: null });
  const high = computeMemoryBudget({ deviceMemoryGb: 16, jsHeapUsedMb: 300, jsHeapLimitMb: 4000 });
  const heapPressured = computeMemoryBudget({
    deviceMemoryGb: 16,
    jsHeapUsedMb: 3400,
    jsHeapLimitMb: 4000,
  });

  assert.equal(low.isLowMemory, true);
  assert.equal(mid.isLowMemory, false);
  assert.equal(high.isLowMemory, false);
  assert.equal(heapPressured.isLowMemory, true);
  assert.equal(heapPressured.isPressure, true);

  assert.ok(low.maxChunkTextures < mid.maxChunkTextures);
  assert.ok(mid.maxChunkTextures < high.maxChunkTextures);
  assert.ok(low.maxResidentChunks < mid.maxResidentChunks);
  assert.ok(low.maxVegPatches < high.maxVegPatches);
});

test('selectFarthestKeysToEvict evicts farthest entries first and protects nearby chunks', () => {
  const evicted = selectFarthestKeysToEvict(
    [
      { key: 'center', dist: 0 },
      { key: 'near', dist: 1 },
      { key: 'mid', dist: 2 },
      { key: 'far1', dist: 4 },
      { key: 'far2', dist: 3 },
    ],
    3,
    1
  );
  assert.deepEqual(evicted, ['far1', 'far2']);

  // Never evicts entries at or within minProtectedDist
  const protectedOnly = selectFarthestKeysToEvict(
    [
      { key: 'c0', dist: 0 },
      { key: 'c1', dist: 1 },
    ],
    1,
    1
  );
  assert.deepEqual(protectedOnly, []);
});

test('formatAutoQualityLabel formats auto and manual modes cleanly', () => {
  assert.match(formatAutoQualityLabel('auto', 0), /^Auto L0/);
  assert.match(formatAutoQualityLabel('auto', 4), /Clouds Low/);
  assert.equal(formatAutoQualityLabel('high', 3), 'Manual (High)');
  assert.equal(formatAutoQualityLabel('balanced', 0), 'Manual (Balanced)');
  assert.equal(formatAutoQualityLabel('potato', 0), 'Manual (Potato)');
});
