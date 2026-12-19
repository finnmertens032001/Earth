import test from 'node:test';
import assert from 'node:assert/strict';
import {
  computeChunkTexConfig,
  computeUpgradePriority,
  getMaxTextureUpgrades,
  shouldDowngradeChunkTextures,
  shouldPauseTextureUpgrades,
  TextureUpgradeQueue,
} from './textureLod';

test('getMaxTextureUpgrades caps potato to 1 and balanced/high to 2', () => {
  assert.equal(getMaxTextureUpgrades('potato'), 1);
  assert.equal(getMaxTextureUpgrades('balanced'), 2);
  assert.equal(getMaxTextureUpgrades('high'), 2);
});

test('computeChunkTexConfig caps naturalGround to tier 1 (1 tile, 256px) and bake 512px max', () => {
  const cases = [
    { chunkDist: 0, meshLod: 2, inViewCone: true, zoomFactor: 1 },
    { chunkDist: 1, meshLod: 2, inViewCone: true, zoomFactor: 4 },
    { chunkDist: 2, meshLod: 2, inViewCone: false, zoomFactor: 1 },
    { chunkDist: 3, meshLod: 1, inViewCone: true, zoomFactor: 1 },
    { chunkDist: 5, meshLod: 0, inViewCone: false, zoomFactor: 1 },
  ];

  for (const c of cases) {
    const cfg = computeChunkTexConfig({ ...c, naturalGround: true });
    assert.ok(cfg.satTier <= 1, `Expected satTier <= 1, got ${cfg.satTier}`);
    assert.equal(cfg.tilesPerAxis, 1);
    assert.equal(cfg.zoomOffset, 0);
    assert.ok(cfg.satSize <= 256, `Expected satSize <= 256, got ${cfg.satSize}`);
    assert.ok(cfg.bakeSize <= 512, `Expected bakeSize <= 512, got ${cfg.bakeSize}`);
  }

  // Nearest chunks get 512px bake from 256px single tile
  const near = computeChunkTexConfig({
    chunkDist: 0,
    meshLod: 2,
    naturalGround: true,
    inViewCone: true,
    zoomFactor: 1,
  });
  assert.equal(near.satTier, 1);
  assert.equal(near.satSize, 256);
  assert.equal(near.bakeSize, 512);

  // Far chunks step down to 128px
  const far = computeChunkTexConfig({
    chunkDist: 4,
    meshLod: 0,
    naturalGround: true,
    inViewCone: false,
    zoomFactor: 1,
  });
  assert.equal(far.satTier, 0);
  assert.equal(far.satSize, 128);
  assert.equal(far.bakeSize, 128);
});

test('computeChunkTexConfig preserves higher satellite tiers when naturalGround is OFF', () => {
  const nearest = computeChunkTexConfig({
    chunkDist: 1,
    meshLod: 2,
    naturalGround: false,
    inViewCone: true,
    zoomFactor: 1,
  });
  assert.equal(nearest.satTier, 3);
  assert.equal(nearest.tilesPerAxis, 4);
  assert.equal(nearest.zoomOffset, 2);
  assert.equal(nearest.satSize, 1024);
  assert.equal(nearest.bakeSize, 1024);

  const mid = computeChunkTexConfig({
    chunkDist: 2,
    meshLod: 1,
    naturalGround: false,
    inViewCone: false,
    zoomFactor: 1,
  });
  assert.equal(mid.satTier, 2);
  assert.equal(mid.tilesPerAxis, 2);
  assert.equal(mid.zoomOffset, 1);
  assert.equal(mid.satSize, 512);
  assert.equal(mid.bakeSize, 512);
});

test('computeUpgradePriority orders nearest first and prefers chunks inside the view cone', () => {
  const nearOut = computeUpgradePriority(1, false);
  const nearIn = computeUpgradePriority(1, true);
  const farIn = computeUpgradePriority(2, true);
  assert.ok(nearIn < nearOut, 'Equidistant in-cone chunk must beat out-of-cone chunk');
  assert.ok(nearOut < farIn, 'Closer chunk must beat farther chunk');
});

test('shouldPauseTextureUpgrades pauses on fast movement or unsettled chunk boundaries', () => {
  assert.equal(shouldPauseTextureUpgrades({ speedMps: 50, msSinceChunkChange: 2000 }), true);
  assert.equal(shouldPauseTextureUpgrades({ speedMps: 5, msSinceChunkChange: 200 }), true);
  assert.equal(shouldPauseTextureUpgrades({ speedMps: 35, msSinceChunkChange: 600 }), false);
  assert.equal(shouldPauseTextureUpgrades({ speedMps: 0, msSinceChunkChange: 1500 }), false);
});

test('shouldDowngradeChunkTextures releases far chunks unless zoomed into the view cone', () => {
  assert.equal(
    shouldDowngradeChunkTextures({ chunkDist: 4, drawDist: 4, inViewCone: false, zoomFactor: 1 }),
    true
  );
  assert.equal(
    shouldDowngradeChunkTextures({ chunkDist: 2, drawDist: 4, inViewCone: false, zoomFactor: 1 }),
    false
  );
  assert.equal(
    shouldDowngradeChunkTextures({ chunkDist: 4, drawDist: 4, inViewCone: true, zoomFactor: 3 }),
    false
  );
  // Respects minimum downgrade threshold of 3 even with tiny drawDist
  assert.equal(
    shouldDowngradeChunkTextures({ chunkDist: 2, drawDist: 1, inViewCone: false, zoomFactor: 1 }),
    false
  );
  assert.equal(
    shouldDowngradeChunkTextures({ chunkDist: 3, drawDist: 1, inViewCone: false, zoomFactor: 1 }),
    true
  );
});

test('TextureUpgradeQueue enforces concurrency cap, priority ordering, deduplication, and pruning', () => {
  const q = new TextureUpgradeQueue();
  const alwaysWanted = () => true;

  q.enqueue({ key: 'far-out', targetTier: 1, targetBakeSize: 256, dist: 3, inCone: false });
  q.enqueue({ key: 'near-out', targetTier: 1, targetBakeSize: 512, dist: 1, inCone: false });
  q.enqueue({ key: 'near-in', targetTier: 1, targetBakeSize: 512, dist: 1, inCone: true });
  q.enqueue({ key: 'mid-in', targetTier: 1, targetBakeSize: 512, dist: 2, inCone: true });
  assert.equal(q.queuedCount, 4);

  // Deduplicating an existing queued entry updates priority rather than duplicating
  const inserted = q.enqueue({
    key: 'far-out',
    targetTier: 1,
    targetBakeSize: 512,
    dist: 0.5,
    inCone: true,
  });
  assert.equal(inserted, false);
  assert.equal(q.queuedCount, 4);

  // Cap of 2: first two pop in priority order, third returns null
  const p1 = q.popNext(2, alwaysWanted);
  const p2 = q.popNext(2, alwaysWanted);
  const p3 = q.popNext(2, alwaysWanted);
  assert.equal(p1?.key, 'far-out');
  assert.equal(p2?.key, 'near-in');
  assert.equal(p3, null);
  assert.equal(q.inFlightCount, 2);
  assert.equal(q.queuedCount, 2);

  // Re-enqueuing an in-flight chunk is ignored
  assert.equal(
    q.enqueue({ key: 'near-in', targetTier: 1, targetBakeSize: 512, dist: 0, inCone: true }),
    false
  );
  assert.equal(q.hasQueued('near-in'), false);

  // Completing frees a slot; cap of 1 still blocks while 1 is in flight
  q.complete('far-out');
  assert.equal(q.inFlightCount, 1);
  assert.equal(q.popNext(1, alwaysWanted), null);

  // Unwanted/disposed chunks are skipped when popping
  const p4 = q.popNext(2, (e) => e.key !== 'near-out');
  assert.equal(p4?.key, 'mid-in');
  assert.equal(q.queuedCount, 0);

  // prune removes unwanted queued entries
  q.enqueue({ key: 'drop-me', targetTier: 1, targetBakeSize: 256, dist: 2, inCone: false });
  q.enqueue({ key: 'keep-me', targetTier: 1, targetBakeSize: 256, dist: 2, inCone: true });
  assert.equal(q.prune((e) => e.key !== 'drop-me'), 1);
  assert.equal(q.hasQueued('drop-me'), false);
  assert.equal(q.hasQueued('keep-me'), true);

  // clear drops queued entries while preserving in-flight tracking until completed
  q.clear();
  assert.equal(q.queuedCount, 0);
  assert.equal(q.inFlightCount, 2);

  q.reset();
  assert.equal(q.queuedCount, 0);
  assert.equal(q.inFlightCount, 0);
});
