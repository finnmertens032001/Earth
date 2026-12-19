import { useEffect, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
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
  createBarkTexture,
  createCactusTexture,
  createFoliageMaterial,
  createGrassBladeTexture,
  createLeafClusterTexture,
  createPalmFrondTexture,
  createPineNeedleTexture,
  type FoliageUniforms,
} from '../terrain/vegetationMeshes';

interface PreviewEntry {
  label: string;
  x: number;
  z: number;
  scale?: number;
  tint?: string;
}

const PREVIEW_ITEMS: PreviewEntry[] = [
  // Back row: Broadleaf variants & Silver Birch
  { label: 'Broadleaf (Oak)', x: -19, z: -7.5 },
  { label: 'Broadleaf (Dark)', x: -9.5, z: -7.5, tint: '#769c6d' },
  { label: 'Broadleaf (Lime)', x: 0, z: -7.5, tint: '#d4f268' },
  { label: 'Broadleaf (Autumn)', x: 9.5, z: -7.5, tint: '#ee9a38' },
  { label: 'Silver Birch', x: 19, z: -7.5 },
  // Front row: Conifers, Cypress, Shrub, Grass, Boulder, Cactus, Palm
  { label: 'Conifer (Spruce)', x: -18, z: 7.5 },
  { label: 'Conifer (Frosty)', x: -11, z: 7.5, tint: '#c0e0fa' },
  { label: 'Cypress', x: -4.5, z: 7.5 },
  { label: 'Shrub', x: 0.5, z: 7.5, scale: 2.0 },
  { label: 'Grass Tuft', x: 4.8, z: 7.5, scale: 2.5 },
  { label: 'Boulder', x: 9, z: 7.5, scale: 1.45 },
  { label: 'Cactus', x: 13.5, z: 7.5, scale: 1.35 },
  { label: 'Palm', x: 18.8, z: 7.5 },
];

const REFERENCE_IMAGES = [
  { id: 'ref1', label: 'Ref 1 (Broadleaf)', src: '/assets/aistudio/bor_wB_04dcf1a1.png' },
  { id: 'ref2', label: 'Ref 2 (Conifers)', src: '/assets/aistudio/K_iBmL_50bd563a.png' },
  { id: 'ref3', label: 'Ref 3 (Mixed)', src: '/assets/aistudio/4DMgAV_14049c1b.png' },
  { id: 'ref4', label: 'Ref 4 (PS2/PC)', src: '/assets/aistudio/tonicvr-image-2025-01-18-122522893_921425a1.jpg' },
] as const;

export function VegetationPreview() {
  const mountRef = useRef<HTMLDivElement>(null);
  const [activeRef, setActiveRef] = useState<(typeof REFERENCE_IMAGES)[number]['id'] | 'none'>('ref4');
  const [triCounts, setTriCounts] = useState<number[]>([]);

  const selectedRef = useMemo(
    () => REFERENCE_IMAGES.find((r) => r.id === activeRef) ?? null,
    [activeRef]
  );

  useEffect(() => {
    const container = mountRef.current;
    if (!container) return;

    const isSoftwareGl = (() => {
      const gl = document.createElement('canvas').getContext('webgl2');
      if (!gl) return true;
      const ext = gl.getExtension('WEBGL_debug_renderer_info');
      const param = ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER;
      const gpu = String(gl.getParameter(param));
      gl.getExtension('WEBGL_lose_context')?.loseContext();
      return /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpu);
    })();

    const renderer = new THREE.WebGLRenderer({
      antialias: !isSoftwareGl,
      powerPreference: 'high-performance',
      preserveDrawingBuffer: true,
    });
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.12;
    renderer.setPixelRatio(isSoftwareGl ? 1 : Math.min(window.devicePixelRatio, 2));
    renderer.setSize(container.clientWidth, container.clientHeight);
    container.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    scene.background = new THREE.Color('#9ea9c7');

    const camera = new THREE.PerspectiveCamera(
      38,
      Math.max(1, container.clientWidth) / Math.max(1, container.clientHeight),
      0.2,
      300
    );
    const fitCamera = () => {
      const aspect = Math.max(0.6, container.clientWidth / Math.max(1, container.clientHeight));
      const halfSpanX = 24.5;
      const tanHalfV = Math.tan(THREE.MathUtils.degToRad(camera.fov * 0.5));
      const dist = Math.max(46, halfSpanX / (aspect * tanHalfV));
      camera.position.set(0, 14.5, dist);
      controls.target.set(0, 4.6, 0);
      controls.update();
    };

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = !isSoftwareGl;
    fitCamera();

    const sunDir = new THREE.Vector3(0.58, 0.72, 0.38).normalize();
    const sun = new THREE.DirectionalLight('#fff6e5', 2.0);
    sun.position.copy(sunDir).multiplyScalar(60);
    scene.add(sun);

    const hemi = new THREE.HemisphereLight('#d4dff8', '#687082', 1.4);
    scene.add(hemi);

    const uniforms: FoliageUniforms = {
      uTime: { value: 0 },
      uWind: { value: 0 },
      uSunDir: { value: sunDir },
      uSunGlow: { value: new THREE.Color('#ffdca8') },
      uShaderQuality: { value: 1 },
      uCloudShadowMap: { value: null },
      uShadowCenterXZ: { value: new THREE.Vector2(0, 0) },
      uShadowSpanM: { value: 1000 },
      uCloudBaseY: { value: 1400 },
      uCloudTopY: { value: 2600 },
      uCloudCover: { value: 0 },
      uCloudShadowStrength: { value: 0 },
      uShadowClipmap: { value: null },
      uShadowClipmapBounds: { value: new THREE.Vector4(0, 0, 1000, 0) },
    };

    const textures = [
      createBarkTexture(),
      createPineNeedleTexture(),
      createLeafClusterTexture(),
      createGrassBladeTexture(),
      createCactusTexture(),
      createPalmFrondTexture(),
    ];
    const [barkTex, pineTex, leafTex, grassTex, cactusTex, palmTex] = textures;

    const barkMat = createFoliageMaterial({
      map: barkTex,
      windAmplitude: 0,
      fadeStart: 700,
      fadeEnd: 840,
      uniforms,
    });
    const leafMat = createFoliageMaterial({
      map: leafTex,
      alphaTest: 0.5,
      doubleSided: true,
      windAmplitude: 0,
      fadeStart: 700,
      fadeEnd: 840,
      translucency: 0.25,
      uniforms,
    });
    const pineMat = createFoliageMaterial({
      map: pineTex,
      alphaTest: 0.5,
      doubleSided: true,
      windAmplitude: 0,
      fadeStart: 700,
      fadeEnd: 840,
      translucency: 0.2,
      uniforms,
    });
    const grassMat = createFoliageMaterial({
      map: grassTex,
      alphaTest: 0.5,
      doubleSided: true,
      windAmplitude: 0,
      fadeStart: 70,
      fadeEnd: 95,
      translucency: 0.3,
      uniforms,
    });
    const cactusMat = createFoliageMaterial({
      map: cactusTex,
      windAmplitude: 0,
      fadeStart: 420,
      fadeEnd: 520,
      uniforms,
    });
    const palmMat = createFoliageMaterial({
      map: palmTex,
      alphaTest: 0.5,
      doubleSided: true,
      windAmplitude: 0,
      fadeStart: 700,
      fadeEnd: 840,
      translucency: 0.3,
      uniforms,
    });
    const rockMat = createFoliageMaterial({
      windAmplitude: 0,
      fadeStart: 320,
      fadeEnd: 400,
      uniforms,
    });

    const geometries = [
      buildBroadleafGeometry(),
      buildBroadleafGeometry(),
      buildBroadleafGeometry(),
      buildBroadleafGeometry(),
      buildBirchGeometry(),
      buildConiferGeometry(),
      buildConiferGeometry(),
      buildCypressGeometry(),
      buildShrubGeometry(),
      buildGrassTuftGeometry(),
      buildBoulderGeometry(),
      buildCactusGeometry(),
      buildPalmGeometry(),
    ];

    setTriCounts(geometries.map((g) => Math.round(g.attributes.position.count / 3)));

    const materials: Array<THREE.Material | THREE.Material[]> = [
      [barkMat, leafMat],
      [barkMat, leafMat],
      [barkMat, leafMat],
      [barkMat, leafMat],
      [barkMat, leafMat],
      [barkMat, pineMat],
      [barkMat, pineMat],
      [barkMat, pineMat],
      [barkMat, leafMat],
      grassMat,
      rockMat,
      cactusMat,
      [barkMat, palmMat],
    ];

    const shadowDiscGeo = new THREE.CircleGeometry(1.4, 16);
    shadowDiscGeo.rotateX(-Math.PI / 2);
    const shadowDiscMat = new THREE.MeshBasicMaterial({
      color: '#4e5872',
      transparent: true,
      opacity: 0.28,
      depthWrite: false,
    });

    const meshes: THREE.InstancedMesh[] = [];
    const dummy = new THREE.Object3D();
    const tintColor = new THREE.Color();

    PREVIEW_ITEMS.forEach((item, idx) => {
      const geo = geometries[idx];
      const mat = materials[idx];
      const inst = new THREE.InstancedMesh(geo, mat, 1);
      dummy.position.set(item.x, 0, item.z);
      dummy.rotation.set(0, idx * 0.45, 0);
      dummy.scale.setScalar(item.scale ?? 1);
      dummy.updateMatrix();
      inst.setMatrixAt(0, dummy.matrix);
      if (item.tint) {
        tintColor.set(item.tint);
        inst.setColorAt(0, tintColor);
        if (inst.instanceColor) inst.instanceColor.needsUpdate = true;
      }
      inst.instanceMatrix.needsUpdate = true;
      inst.frustumCulled = false;
      scene.add(inst);
      meshes.push(inst);

      const disc = new THREE.Mesh(shadowDiscGeo, shadowDiscMat);
      disc.position.set(item.x, 0.01, item.z);
      disc.scale.setScalar(item.scale ? item.scale * 0.75 : 1.15);
      scene.add(disc);
    });

    let frameId = 0;
    let renderBusy = false;
    let renderDirty = false;
    let disposed = false;

    const afterDraw = (cb: () => void) => {
      const gl = renderer.getContext() as WebGL2RenderingContext;
      const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
      gl.flush();
      const poll = () => {
        if (disposed) return;
        const state = sync && gl.getSyncParameter(sync, gl.SYNC_STATUS);
        if (state === gl.UNSIGNALED) {
          frameId = window.setTimeout(poll, 5);
        } else {
          if (sync) gl.deleteSync(sync);
          frameId = window.setTimeout(cb, 80);
        }
      };
      frameId = window.setTimeout(poll, 5);
    };

    const requestRender = () => {
      if (disposed) return;
      if (renderBusy) {
        renderDirty = true;
        return;
      }
      renderBusy = true;
      frameId = requestAnimationFrame(() => {
        if (disposed) return;
        renderDirty = false;
        controls.update();
        renderer.render(scene, camera);
        const done = () => {
          renderBusy = false;
          if (renderDirty && !disposed) requestRender();
        };
        if (isSoftwareGl) afterDraw(done);
        else done();
      });
    };

    const onResize = () => {
      if (!container || disposed) return;
      const w = Math.max(1, container.clientWidth);
      const h = Math.max(1, container.clientHeight);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h);
      fitCamera();
      requestRender();
    };

    const resizeObserver = new ResizeObserver(onResize);
    resizeObserver.observe(container);
    controls.addEventListener('change', requestRender);
    window.addEventListener('resize', onResize);
    requestRender();

    return () => {
      disposed = true;
      cancelAnimationFrame(frameId);
      clearTimeout(frameId);
      resizeObserver.disconnect();
      controls.removeEventListener('change', requestRender);
      window.removeEventListener('resize', onResize);
      controls.dispose();
      meshes.forEach((m) => m.dispose());
      geometries.forEach((g) => g.dispose());
      shadowDiscGeo.dispose();
      shadowDiscMat.dispose();
      [barkMat, leafMat, pineMat, grassMat, cactusMat, palmMat, rockMat].forEach((m) => m.dispose());
      textures.forEach((t) => t.dispose());
      renderer.dispose();
      if (renderer.domElement.parentNode === container) {
        container.removeChild(renderer.domElement);
      }
    };
  }, []);

  return (
    <main className="relative flex h-screen w-screen overflow-hidden bg-[#9ea9c7] text-slate-900">
      <section className="relative flex-1 overflow-hidden">
        <div ref={mountRef} className="absolute inset-0 h-full w-full" data-testid="veg-preview-canvas" />
        <header className="pointer-events-none absolute top-3 left-3 right-3 flex flex-wrap items-center justify-between gap-2">
          <div className="rounded-lg bg-slate-950/85 px-3 py-1.5 text-xs text-slate-100 shadow-lg">
            <span className="font-semibold">2-Card PSX Vegetation Lineup</span>
            <span className="ml-2 text-slate-300">Drag to orbit · Scroll to zoom</span>
          </div>
          <div className="pointer-events-auto flex items-center gap-1.5">
            {REFERENCE_IMAGES.map((ref) => (
              <button
                key={ref.id}
                type="button"
                onClick={() => setActiveRef(ref.id)}
                className={`rounded-md px-2.5 py-1.5 text-xs font-medium shadow ${
                  activeRef === ref.id
                    ? 'bg-emerald-500 text-slate-950'
                    : 'bg-slate-950/80 text-slate-100 hover:bg-slate-900'
                }`}
              >
                {ref.label}
              </button>
            ))}
            <button
              type="button"
              onClick={() => setActiveRef('none')}
              className={`rounded-md px-2.5 py-1.5 text-xs font-medium shadow ${
                activeRef === 'none'
                  ? 'bg-emerald-500 text-slate-950'
                  : 'bg-slate-950/80 text-slate-100 hover:bg-slate-900'
              }`}
            >
              Full Width
            </button>
            <a
              href="?"
              className="rounded-md bg-slate-950/85 px-3 py-1.5 text-xs font-medium text-slate-100 shadow hover:bg-slate-900"
            >
              Terrain Explorer
            </a>
          </div>
        </header>
        <footer className="pointer-events-none absolute bottom-3 left-3 right-3 flex flex-wrap justify-center gap-1.5">
          {PREVIEW_ITEMS.map((item, idx) => (
            <div
              key={item.label}
              className="rounded bg-slate-950/80 px-2 py-1 font-mono text-[11px] text-slate-100"
            >
              {item.label} ({triCounts[idx] ?? '…'}t)
            </div>
          ))}
        </footer>
      </section>

      {selectedRef && (
        <aside
          aria-label="Reference Comparison"
          className="flex w-[36%] min-w-[320px] flex-col border-l border-slate-900/20 bg-[#9ea9c7] p-3"
        >
          <div className="mb-2 flex items-center justify-between">
            <span className="rounded bg-slate-950/85 px-2.5 py-1 text-xs font-semibold text-slate-100">
              {selectedRef.label}
            </span>
          </div>
          <div className="flex flex-1 items-center justify-center overflow-hidden rounded-lg bg-[#9ea9c7]">
            <img
              src={selectedRef.src}
              alt={selectedRef.label}
              className="max-h-full max-w-full rounded-xl object-contain shadow-md"
            />
          </div>
        </aside>
      )}
    </main>
  );
}
