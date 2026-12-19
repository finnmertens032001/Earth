import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import {
  buildBirchGeometry,
  buildBoulderGeometry,
  buildBroadleafGeometry,
  buildCactusGeometry,
  buildConiferGeometry,
  buildCypressGeometry,
  buildGrassTuftGeometry,
  buildPalmGeometry,
  buildShrubGeometry,
  createFoliageMaterial,
  type FoliageUniforms,
} from './vegetationMeshes';

function measureGeo(geo: THREE.BufferGeometry) {
  geo.computeBoundingBox();
  const box = geo.boundingBox!;
  const tris = geo.attributes.position.count / 3;
  const size = new THREE.Vector3();
  box.getSize(size);
  return { tris, box, size };
}

function measureGroupYRange(geo: THREE.BufferGeometry, groupIdx: number) {
  const g = geo.groups[groupIdx];
  const pos = geo.attributes.position;
  let minY = Infinity;
  let maxY = -Infinity;
  for (let i = g.start; i < g.start + g.count; i++) {
    const y = pos.getY(i);
    if (y < minY) minY = y;
    if (y > maxY) maxY = y;
  }
  return { minY, maxY, tris: g.count / 3 };
}

function assertValidAttributes(geo: THREE.BufferGeometry, name: string) {
  for (const attr of ['position', 'normal', 'uv', 'color'] as const) {
    const a = geo.attributes[attr];
    assert.ok(a, `${name} missing attribute ${attr}`);
    assert.ok(a.count > 0, `${name} attribute ${attr} is empty`);
    for (let i = 0; i < a.array.length; i++) {
      assert.ok(Number.isFinite(a.array[i]), `${name}.${attr}[${i}] is not finite`);
    }
  }
}

test('PSX 2-card vegetation geometries satisfy strict triangle budgets, trunk penetration, and groups', () => {
  const twoCardSpecies: Array<{
    name: string;
    geo: THREE.BufferGeometry;
    maxTris: number;
    minH: number;
    maxH: number;
    checkTrunkInCrown: boolean;
  }> = [
    { name: 'conifer', geo: buildConiferGeometry(), maxTris: 23, minH: 10.2, maxH: 12.6, checkTrunkInCrown: true },
    { name: 'broadleaf', geo: buildBroadleafGeometry(), maxTris: 43, minH: 9.8, maxH: 11.6, checkTrunkInCrown: true },
    { name: 'birch', geo: buildBirchGeometry(), maxTris: 89, minH: 9.2, maxH: 10.8, checkTrunkInCrown: true },
    { name: 'cypress', geo: buildCypressGeometry(), maxTris: 23, minH: 8.8, maxH: 10.4, checkTrunkInCrown: true },
    { name: 'shrub', geo: buildShrubGeometry(), maxTris: 36, minH: 1.25, maxH: 1.75, checkTrunkInCrown: false },
  ];

  for (const item of twoCardSpecies) {
    assertValidAttributes(item.geo, item.name);
    const { tris, size } = measureGeo(item.geo);
    assert.ok(tris <= item.maxTris, `${item.name} tris=${tris} exceeds budget ${item.maxTris}`);
    assert.ok(size.y >= item.minH && size.y <= item.maxH, `${item.name} height=${size.y} out of [${item.minH}, ${item.maxH}]`);
    assert.equal(item.geo.groups.length, 2, `${item.name} must have 2 material groups`);
    assert.equal(item.geo.groups[0].materialIndex, 0);
    assert.equal(item.geo.groups[1].materialIndex, 1);

    const bark = measureGroupYRange(item.geo, 0);
    const foliage = measureGroupYRange(item.geo, 1);
    assert.ok(bark.tris > 0, `${item.name} bark/stems must have triangles`);
    assert.equal(foliage.tris, 4, `${item.name} crown/bush must have exactly 2 crossing cards (4 tris), got ${foliage.tris}`);

    if (item.checkTrunkInCrown) {
      const crownH = foliage.maxY - foliage.minY;
      const penetration = (bark.maxY - foliage.minY) / crownH;
      assert.ok(
        penetration >= 0.55 && penetration <= 0.78,
        `${item.name} trunk crown penetration=${penetration.toFixed(2)} expected ~0.60`
      );
    }

    item.geo.dispose();
  }

  const palm = buildPalmGeometry();
  assertValidAttributes(palm, 'palm');
  assert.equal(palm.groups.length, 2);
  palm.dispose();

  const grass = buildGrassTuftGeometry();
  assertValidAttributes(grass, 'grass');
  const gm = measureGeo(grass);
  assert.equal(gm.tris, 4, `grass must be exactly 4 tris (2 crossing cards), got ${gm.tris}`);
  assert.ok(gm.size.y >= 0.75 && gm.size.y <= 1.2, `grass height=${gm.size.y}`);
  assert.equal(grass.groups.length, 0);
  grass.dispose();

  const boulder = buildBoulderGeometry();
  assertValidAttributes(boulder, 'rock');
  assert.equal(boulder.groups.length, 0);
  boulder.dispose();

  const cactus = buildCactusGeometry();
  assertValidAttributes(cactus, 'cactus');
  assert.equal(cactus.groups.length, 0);
  cactus.dispose();
});

test('createFoliageMaterial preserves API and compiles wind hooks cleanly', () => {
  const uniforms: FoliageUniforms = {
    uTime: { value: 0 },
    uWind: { value: 1 },
    uSunDir: { value: new THREE.Vector3(0, 1, 0) },
    uSunGlow: { value: new THREE.Color(0xffffff) },
    uShaderQuality: { value: 1 },
    uCloudShadowMap: { value: null },
    uShadowCenterXZ: { value: new THREE.Vector2() },
    uShadowSpanM: { value: 500 },
    uCloudBaseY: { value: 1400 },
    uCloudTopY: { value: 2600 },
    uCloudCover: { value: 0 },
    uCloudShadowStrength: { value: 0 },
    uShadowClipmap: { value: null },
    uShadowClipmapBounds: { value: new THREE.Vector4(0, 0, 1000, 0) },
  };
  const mat = createFoliageMaterial({
    alphaTest: 0.42,
    doubleSided: true,
    windAmplitude: 0.24,
    fadeStart: 700,
    fadeEnd: 840,
    uniforms,
  });
  assert.equal(mat.alphaTest, 0.42);
  assert.equal(mat.side, THREE.DoubleSide);
  assert.equal(mat.customProgramCacheKey(), 'foliage-shader-v5');
  mat.dispose();
});
