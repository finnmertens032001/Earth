import * as THREE from 'three';
import {
  applyReliefBoost,
  buildWatertightTerrainIndices,
  clamp,
  hash2,
  latLonToTileFloat,
  parseCoords,
  sanitizeElevationGrid,
  TILE_RES,
  tileLat,
  tileLon,
  toLL,
  toXZ,
  triH,
  triK,
  EYE_HEIGHT,
  ZOOM,
} from './math';
import {
  BiomeCell,
  chooseVegetationAt,
  computeBiomeMaskFromImageData,
  excludePolygonOnMask,
  excludeSegmentOnMask,
  MASK_SIZE,
  VegetationSpecies,
} from './vegetationRules';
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
  FoliageUniforms,
} from './vegetationMeshes';

import {
  computeAtmosphereState,
  createEmptyAtmosphereState,
  formatIsoDateUtc,
  localDateAndSolarHoursToUtcMs,
  QUALITY_PRESETS,
  TIME_PRESET_HOURS,
  utcMsToLocalSolarHours,
  type AtmosphereState,
  type QualityPresetId,
  type SkyClockMode,
  type TimePresetId,
  type WeatherType,
} from './atmosphere';
import {
  buildStarCatalogBuffers,
  type BuiltConstellationLabel,
} from './starCatalog';

export type { QualityPresetId, SkyClockMode, TimePresetId, WeatherType };

export interface HudSnapshot {
  lat: number;
  lon: number;
  alt: number;
  mode: 'WALK' | 'FLY';
  chunks: number;
  loading: number;
  osmQueue: number;
  vegCount: number;
  timeHours: number;
  dateIso: string;
  clockMode: SkyClockMode;
  moonPhaseName: string;
  moonIllumination: number;
  moonAltitudeDeg: number;
  lstHours: number;
  status: string;
  ready: boolean;
  pointerLocked: boolean;
}

export interface EngineInitialConfig {
  coords: string;
  drawDist: number;
  osmEnabled: boolean;
  renderScale: number;
  reliefBoost: number;
  canyonCarve: number;
  vegDensity: number;
  qualityPreset: QualityPresetId;
  shadowsEnabled: boolean;
  timeHours: number;
  dateIso: string;
  clockMode: SkyClockMode;
  timeSpeed: number;
  constellationsEnabled: boolean;
  weather: WeatherType;
  audioEnabled: boolean;
}

interface ChunkData {
  x: number;
  y: number;
  lod: number;
  H: Float32Array | null;
  B?: Float32Array;
  H2?: Float32Array;
  Hm?: Float32Array;
  K?: number;
  carved?: boolean;
  mesh?: THREE.Mesh;
  roads?: THREE.Mesh | null;
  bld?: THREE.Mesh | null;
  mask?: Uint8Array | null;
  osm?: number;
  fails?: number;
  pending?: boolean;
  dead?: boolean;
}

const ROAD_WIDTHS: Record<string, number> = {
  motorway: 12,
  trunk: 11,
  primary: 9,
  secondary: 8,
  tertiary: 7,
  unclassified: 5,
  residential: 5,
  living_street: 4,
  service: 3,
  track: 3,
};

const WATER_WIDTHS: Record<string, number> = {
  river: 14,
  canal: 8,
  stream: 3,
};

function detectSoftwareWebGL(): boolean {
  try {
    const canvas = document.createElement('canvas');
    const gl = canvas.getContext('webgl2') || canvas.getContext('webgl');
    if (!gl) return true;
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    const param = ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER;
    const gpu = String(gl.getParameter(param) || '');
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    return /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpu);
  } catch {
    return true;
  }
}

export class TerrainEngine {
  private container: HTMLElement;
  private onHudUpdate: (hud: HudSnapshot) => void;
  private renderer: THREE.WebGLRenderer;
  private scene: THREE.Scene;
  private camera: THREE.PerspectiveCamera;
  private world: THREE.Group;
  private hemiLight: THREE.HemisphereLight;
  private sunLight: THREE.DirectionalLight;
  private fillLight: THREE.DirectionalLight;
  private fog: THREE.FogExp2;
  private skyMesh: THREE.Mesh;
  private celestialGroup: THREE.Group;
  private equatorialFrameGroup: THREE.Group;
  private moonMesh: THREE.Mesh;
  private starPoints: THREE.Points;
  private constellationGroup: THREE.Group;
  private constellationLines: THREE.LineSegments;
  private constellationSprites: Array<{
    sprite: THREE.Sprite;
    eqjDir: [number, number, number];
  }> = [];
  private skyUniforms: {
    uSunDir: { value: THREE.Vector3 };
    uMoonDir: { value: THREE.Vector3 };
    uMoonGlow: { value: number };
    uSkyZenith: { value: THREE.Color };
    uSkyHorizon: { value: THREE.Color };
    uSunGlow: { value: THREE.Color };
    uSunDisc: { value: number };
    uShaderQuality: { value: number };
    uWorldToGalMat: { value: THREE.Matrix3 };
    uMilkyWayVis: { value: number };
  };
  private moonUniforms: {
    uSunDir: { value: THREE.Vector3 };
    uMoonDir: { value: THREE.Vector3 };
    uMoonSize: { value: number };
    uMoonExtinction: { value: number };
    uMoonIllum: { value: number };
    uMoonVis: { value: number };
  };
  private starUniforms: {
    uTime: { value: number };
    uStarVis: { value: number };
    uPixelRatio: { value: number };
    uShaderQuality: { value: number };
  };
  private constellationUniforms: {
    uStarVis: { value: number };
    uLineColor: { value: THREE.Color };
  };
  private isSoftwareGl: boolean;

  // Terrain & streaming state
  private mpp = 1;
  private cs = 1;
  private tx0 = 0;
  private ty0 = 0;
  private centerLat = 46.6535;
  private centerLon = 25.0293;
  private ready = false;
  private gen = 0;
  private lastPK = '';
  private lastChunkUpd = 0;
  private chunks = new Map<string, ChunkData>();
  private queue: ChunkData[] = [];
  private osmQ: ChunkData[] = [];
  private activeDownloads = 0;
  private osmBusy = false;
  private inflightImgs = 0;
  private imgWaiters: Array<() => void> = [];

  // Configurable parameters
  private drawDist: number;
  private osmEnabled: boolean;
  private renderScale: number;
  private reliefBoost: number;
  private canyonCarve: number;
  private vegDensity: number;
  private qualityPreset: QualityPresetId;
  private shadowsEnabled: boolean;
  private shadowFrustumRadius = 145;
  private shadowMapSize = 1024;
  private castShrubShadows = false;
  private texAnisotropy = 2;
  private timeHours: number;
  private dateIso: string;
  private dateMs: number;
  private clockMode: SkyClockMode;
  private timeSpeed: number;
  private constellationsEnabled: boolean;
  private weather: WeatherType;
  private statusText = 'Initializing terrain...';
  private readonly atmState: AtmosphereState = createEmptyAtmosphereState();

  // Player state
  private player = {
    pos: new THREE.Vector3(),
    vy: 0,
    yaw: 0,
    pitch: -0.08,
    fly: false,
  };
  private keys: Record<string, boolean> = {};
  private pointerLocked = false;
  private isDraggingLook = false;
  private dragMoved = false;
  private lastPointerX = 0;
  private lastPointerY = 0;

  // Procedural terrain micro-detail noise texture & shared shader uniforms
  private noiseTex: THREE.CanvasTexture;
  private noiseUniform: { value: THREE.CanvasTexture };
  private terrainUniforms: {
    noiseTex: { value: THREE.CanvasTexture };
    uShaderQuality: { value: number };
    uSunDir: { value: THREE.Vector3 };
    uSunGlow: { value: THREE.Color };
  };

  // Realistic multi-species spatial-patch vegetation system (frustum-culled & incremental)
  private vegGroup: THREE.Group;
  private vegPatches = new Map<string, {
    px: number;
    pz: number;
    centerX: number;
    centerZ: number;
    built: boolean;
    hasGrass: boolean;
    meshes: Partial<Record<VegetationSpecies, { mesh: THREE.InstancedMesh; maxCount: number }>>;
  }>();
  private vegGeos: Record<VegetationSpecies, THREE.BufferGeometry>;
  private vegMats: Record<VegetationSpecies, THREE.MeshLambertMaterial | THREE.MeshLambertMaterial[]>;
  private vegTextures: THREE.CanvasTexture[] = [];
  private foliageUniforms: FoliageUniforms = {
    uTime: { value: 0 },
    uWind: { value: 0.7 },
    uSunDir: { value: new THREE.Vector3(0.4, 0.8, 0.3).normalize() },
    uSunGlow: { value: new THREE.Color(0xfff1d6) },
    uShaderQuality: { value: 1 },
  };
  private totalVegCount = 0;
  private lastVegScanPos: [number, number] = [1e9, 1e9];
  private vegScanPending = true;

  // Weather particles
  private particleSystem: THREE.Points | null = null;

  // Audio ambience
  private audioCtx: AudioContext | null = null;
  private audioGain: GainNode | null = null;
  private audioEnabled = false;

  // Loop & scratch objects (zero-GC in render loop)
  private disposed = false;
  private animId = 0;
  private lastTime = performance.now();
  private lastHudEmit = 0;
  private readonly _mat4 = new THREE.Matrix4();
  private readonly _pos = new THREE.Vector3();
  private readonly _quat = new THREE.Quaternion();
  private readonly _euler = new THREE.Euler();
  private readonly _scale = new THREE.Vector3();
  private readonly _color = new THREE.Color();
  private readonly _lightDir = new THREE.Vector3(0.4, 0.8, 0.3).normalize();

  constructor(container: HTMLElement, config: EngineInitialConfig, onHudUpdate: (hud: HudSnapshot) => void) {
    this.container = container;
    this.onHudUpdate = onHudUpdate;
    this.drawDist = config.drawDist;
    this.osmEnabled = config.osmEnabled;
    this.renderScale = config.renderScale;
    this.reliefBoost = config.reliefBoost;
    this.canyonCarve = config.canyonCarve;
    this.vegDensity = config.vegDensity;
    this.qualityPreset = config.qualityPreset;
    this.shadowsEnabled = config.shadowsEnabled;
    const initialParsed = parseCoords(config.coords) || [46.6535098, 25.0293113];
    this.centerLat = initialParsed[0];
    this.centerLon = initialParsed[1];
    this.timeHours = config.timeHours;
    this.dateIso = config.dateIso;
    this.clockMode = config.clockMode;
    this.dateMs =
      this.clockMode === 'realtime'
        ? Date.now()
        : localDateAndSolarHoursToUtcMs(this.dateIso, this.timeHours, this.centerLon);
    this.timeSpeed = config.timeSpeed;
    this.constellationsEnabled = config.constellationsEnabled;
    this.weather = config.weather;

    const preset = QUALITY_PRESETS[this.qualityPreset];
    this.shadowFrustumRadius = preset.shadowFrustumRadius;
    this.shadowMapSize = preset.shadowMapSize;
    this.castShrubShadows = preset.castShrubShadows;
    this.texAnisotropy = preset.anisotropy;
    this.foliageUniforms.uShaderQuality.value = preset.shaderQuality;

    this.isSoftwareGl = detectSoftwareWebGL();

    this.renderer = new THREE.WebGLRenderer({
      antialias: !this.isSoftwareGl && this.qualityPreset === 'high',
      powerPreference: 'high-performance',
    });
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.08;
    this.renderer.shadowMap.enabled = !this.isSoftwareGl && this.shadowsEnabled;
    this.renderer.shadowMap.type = preset.softShadows ? THREE.PCFSoftShadowMap : THREE.PCFShadowMap;
    this.renderer.domElement.className = 'w-full h-full block cursor-crosshair outline-none';
    this.renderer.domElement.setAttribute('data-testid', 'terrain-canvas');
    this.container.appendChild(this.renderer.domElement);

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0x9bb8d0);
    this.fog = new THREE.FogExp2(0x9bb8d0, 0.00018);
    this.scene.fog = this.fog;

    this.camera = new THREE.PerspectiveCamera(68, window.innerWidth / window.innerHeight, 0.6, 40000);
    this.camera.rotation.order = 'YXZ';

    // Celestial sphere root centered on player every frame
    this.celestialGroup = new THREE.Group();
    this.scene.add(this.celestialGroup);

    // Procedural Rayleigh/Mie sky dome + Galactic Milky Way band
    this.skyUniforms = {
      uSunDir: { value: new THREE.Vector3(0.4, 0.8, 0.3).normalize() },
      uMoonDir: { value: new THREE.Vector3(0, -1, 0) },
      uMoonGlow: { value: 0.0 },
      uSkyZenith: { value: new THREE.Color(0x3878d1) },
      uSkyHorizon: { value: new THREE.Color(0xa3c7e6) },
      uSunGlow: { value: new THREE.Color(0xfff1d6) },
      uSunDisc: { value: 1.0 },
      uShaderQuality: { value: preset.shaderQuality },
      uWorldToGalMat: { value: new THREE.Matrix3() },
      uMilkyWayVis: { value: 0.0 },
    };
    this.skyMesh = this.createSkyDome();
    this.celestialGroup.add(this.skyMesh);

    // Phased Moon billboard
    this.moonUniforms = {
      uSunDir: { value: this.skyUniforms.uSunDir.value },
      uMoonDir: { value: this.skyUniforms.uMoonDir.value },
      uMoonSize: { value: 1850 },
      uMoonExtinction: { value: 0.0 },
      uMoonIllum: { value: 0.5 },
      uMoonVis: { value: 1.0 },
    };
    this.moonMesh = this.createMoonMesh();
    this.celestialGroup.add(this.moonMesh);

    // J2000 Equatorial frame rotated into local observer horizon via Rotation_EQJ_HOR
    this.equatorialFrameGroup = new THREE.Group();
    this.equatorialFrameGroup.matrixAutoUpdate = false;
    this.celestialGroup.add(this.equatorialFrameGroup);

    const catalog = buildStarCatalogBuffers(26500, 2400);
    this.starUniforms = {
      uTime: { value: 0 },
      uStarVis: { value: 0.0 },
      uPixelRatio: { value: 1.0 },
      uShaderQuality: { value: preset.shaderQuality },
    };
    this.starPoints = this.createStarField(catalog, preset.maxStars);
    this.equatorialFrameGroup.add(this.starPoints);

    this.constellationUniforms = {
      uStarVis: { value: 0.0 },
      uLineColor: { value: new THREE.Color(0x7fb4eb) },
    };
    const constel = this.createConstellations(catalog);
    this.constellationGroup = constel.group;
    this.constellationLines = constel.lines;
    this.constellationSprites = constel.sprites;
    this.constellationGroup.visible = this.constellationsEnabled;
    this.equatorialFrameGroup.add(this.constellationGroup);

    // Warm/cool directional + hemisphere lighting rig with texel-snapped sun shadow frustum
    this.hemiLight = new THREE.HemisphereLight(0xdceeff, 0x6b7d58, 1.1);
    this.scene.add(this.hemiLight);

    this.sunLight = new THREE.DirectionalLight(0xfff1d6, 1.5);
    this.sunLight.position.set(1200, 2200, 900);
    this.sunLight.castShadow = !this.isSoftwareGl && this.shadowsEnabled;
    this.sunLight.shadow.mapSize.set(this.shadowMapSize, this.shadowMapSize);
    this.sunLight.shadow.bias = -0.00045;
    this.sunLight.shadow.normalBias = 0.08;
    this.sunLight.shadow.radius = preset.softShadows ? 2.2 : 1.0;
    this.sunLight.shadow.camera.near = 100;
    this.sunLight.shadow.camera.far = 3400;
    this.sunLight.shadow.camera.left = -this.shadowFrustumRadius;
    this.sunLight.shadow.camera.right = this.shadowFrustumRadius;
    this.sunLight.shadow.camera.top = this.shadowFrustumRadius;
    this.sunLight.shadow.camera.bottom = -this.shadowFrustumRadius;
    this.scene.add(this.sunLight);
    this.scene.add(this.sunLight.target);

    this.fillLight = new THREE.DirectionalLight(0xb8d4f0, 0.28);
    this.fillLight.position.set(-1400, 1800, -1200);
    this.scene.add(this.fillLight);

    this.world = new THREE.Group();
    this.scene.add(this.world);

    this.vegGroup = new THREE.Group();
    this.world.add(this.vegGroup);

    // Build shared ground noise texture
    const noiseCanvas = document.createElement('canvas');
    noiseCanvas.width = noiseCanvas.height = 256;
    const nCtx = noiseCanvas.getContext('2d')!;
    const imgData = nCtx.createImageData(256, 256);
    for (let i = 0; i < imgData.data.length; i += 4) {
      const v = (Math.random() * 255) | 0;
      imgData.data[i] = imgData.data[i + 1] = imgData.data[i + 2] = v;
      imgData.data[i + 3] = 255;
    }
    nCtx.putImageData(imgData, 0, 0);
    this.noiseTex = new THREE.CanvasTexture(noiseCanvas);
    this.noiseTex.wrapS = this.noiseTex.wrapT = THREE.RepeatWrapping;
    this.noiseUniform = { value: this.noiseTex };
    this.terrainUniforms = {
      noiseTex: this.noiseUniform,
      uShaderQuality: { value: preset.shaderQuality },
      uSunDir: this.foliageUniforms.uSunDir,
      uSunGlow: this.foliageUniforms.uSunGlow,
    };

    // Build procedural botanical textures & multi-part vegetation prototypes once
    const barkTex = createBarkTexture();
    const pineTex = createPineNeedleTexture();
    const leafTex = createLeafClusterTexture();
    const grassTex = createGrassBladeTexture();
    const cactusTex = createCactusTexture();
    const palmTex = createPalmFrondTexture();
    this.vegTextures = [barkTex, pineTex, leafTex, grassTex, cactusTex, palmTex];

    this.vegGeos = {
      conifer: buildConiferGeometry(),
      broadleaf: buildBroadleafGeometry(),
      birch: buildBirchGeometry(),
      cypress: buildCypressGeometry(),
      cactus: buildCactusGeometry(),
      palm: buildPalmGeometry(),
      shrub: buildShrubGeometry(),
      grass: buildGrassTuftGeometry(),
      rock: buildBoulderGeometry(),
    };

    const barkMatTree = createFoliageMaterial({
      map: barkTex,
      windAmplitude: 0.06,
      fadeStart: 700,
      fadeEnd: 840,
      uniforms: this.foliageUniforms,
    });
    const barkMatShrub = createFoliageMaterial({
      map: barkTex,
      windAmplitude: 0.05,
      fadeStart: 270,
      fadeEnd: 340,
      uniforms: this.foliageUniforms,
    });

    this.vegMats = {
      conifer: [
        barkMatTree,
        createFoliageMaterial({
          map: pineTex,
          alphaTest: 0.4,
          doubleSided: true,
          windAmplitude: 0.18,
          fadeStart: 700,
          fadeEnd: 840,
          translucency: 0.22,
          uniforms: this.foliageUniforms,
        }),
      ],
      broadleaf: [
        barkMatTree,
        createFoliageMaterial({
          map: leafTex,
          alphaTest: 0.42,
          doubleSided: true,
          windAmplitude: 0.24,
          fadeStart: 700,
          fadeEnd: 840,
          translucency: 0.34,
          uniforms: this.foliageUniforms,
        }),
      ],
      birch: [
        barkMatTree,
        createFoliageMaterial({
          map: leafTex,
          alphaTest: 0.42,
          doubleSided: true,
          windAmplitude: 0.3,
          fadeStart: 700,
          fadeEnd: 840,
          translucency: 0.36,
          uniforms: this.foliageUniforms,
        }),
      ],
      cypress: [
        barkMatTree,
        createFoliageMaterial({
          map: pineTex,
          alphaTest: 0.4,
          doubleSided: true,
          windAmplitude: 0.14,
          fadeStart: 700,
          fadeEnd: 840,
          translucency: 0.2,
          uniforms: this.foliageUniforms,
        }),
      ],
      cactus: createFoliageMaterial({
        map: cactusTex,
        windAmplitude: 0.04,
        fadeStart: 420,
        fadeEnd: 520,
        translucency: 0.08,
        uniforms: this.foliageUniforms,
      }),
      palm: [
        barkMatTree,
        createFoliageMaterial({
          map: palmTex,
          alphaTest: 0.38,
          doubleSided: true,
          windAmplitude: 0.36,
          fadeStart: 700,
          fadeEnd: 840,
          translucency: 0.38,
          uniforms: this.foliageUniforms,
        }),
      ],
      shrub: [
        barkMatShrub,
        createFoliageMaterial({
          map: leafTex,
          alphaTest: 0.42,
          doubleSided: true,
          windAmplitude: 0.24,
          fadeStart: 270,
          fadeEnd: 340,
          translucency: 0.3,
          uniforms: this.foliageUniforms,
        }),
      ],
      grass: createFoliageMaterial({
        map: grassTex,
        alphaTest: 0.38,
        doubleSided: true,
        windAmplitude: 0.45,
        fadeStart: 70,
        fadeEnd: 95,
        translucency: 0.4,
        uniforms: this.foliageUniforms,
      }),
      rock: createFoliageMaterial({
        windAmplitude: 0.0,
        fadeStart: 320,
        fadeEnd: 400,
        translucency: 0.0,
        uniforms: this.foliageUniforms,
      }),
    };

    this.applyAtmosphere();
    this.createParticles(this.weather);
    this.handleResize();
    this.bindEvents();

    if (config.audioEnabled) {
      this.setAudioEnabled(true);
    }

    const parsed = parseCoords(config.coords) || [46.6535098, 25.0293113];
    this.load(parsed[0], parsed[1]);
    this.scheduleNextTick();
  }

  private bindEvents(): void {
    window.addEventListener('resize', this.handleResize);
    window.addEventListener('keydown', this.handleKeyDown);
    window.addEventListener('keyup', this.handleKeyUp);
    window.addEventListener('mousemove', this.handleMouseMove);
    window.addEventListener('pointerup', this.handlePointerUp);
    document.addEventListener('pointerlockchange', this.handlePointerLockChange);
    this.renderer.domElement.addEventListener('pointerdown', this.handlePointerDown);
    this.renderer.domElement.addEventListener('click', this.handleCanvasClick);
    this.renderer.domElement.addEventListener('webglcontextlost', this.handleContextLost);
    this.renderer.domElement.addEventListener('webglcontextrestored', this.handleContextRestored);
  }

  private unbindEvents(): void {
    window.removeEventListener('resize', this.handleResize);
    window.removeEventListener('keydown', this.handleKeyDown);
    window.removeEventListener('keyup', this.handleKeyUp);
    window.removeEventListener('mousemove', this.handleMouseMove);
    window.removeEventListener('pointerup', this.handlePointerUp);
    document.removeEventListener('pointerlockchange', this.handlePointerLockChange);
    this.renderer.domElement.removeEventListener('pointerdown', this.handlePointerDown);
    this.renderer.domElement.removeEventListener('click', this.handleCanvasClick);
    this.renderer.domElement.removeEventListener('webglcontextlost', this.handleContextLost);
    this.renderer.domElement.removeEventListener('webglcontextrestored', this.handleContextRestored);
  }

  private handleContextLost = (e: Event): void => {
    e.preventDefault();
    this.statusText = 'WebGL context paused';
    this.emitHud(true);
  };

  private handleContextRestored = (): void => {
    this.statusText = 'Ready';
    this.emitHud(true);
  };

  private handleResize = (): void => {
    const pr = this.isSoftwareGl ? 1 : clamp(this.renderScale, 0.5, 1.5);
    this.renderer.setPixelRatio(pr);
    this.renderer.setSize(window.innerWidth, window.innerHeight, false);
    this.starUniforms.uPixelRatio.value = pr;
    this.camera.aspect = window.innerWidth / window.innerHeight;
    this.camera.updateProjectionMatrix();
  };

  private handleKeyDown = (e: KeyboardEvent): void => {
    const tag = (e.target as HTMLElement | null)?.tagName;
    if (tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA') return;
    this.keys[e.code] = true;
    if (e.code === 'KeyF') {
      this.player.fly = !this.player.fly;
      this.emitHud(true);
    }
  };

  private handleKeyUp = (e: KeyboardEvent): void => {
    this.keys[e.code] = false;
  };

  private handlePointerDown = (e: PointerEvent): void => {
    if (document.pointerLockElement === this.renderer.domElement || e.button !== 0) return;
    this.isDraggingLook = true;
    this.dragMoved = false;
    this.lastPointerX = e.clientX;
    this.lastPointerY = e.clientY;
  };

  private handlePointerUp = (): void => {
    this.isDraggingLook = false;
  };

  private handleMouseMove = (e: MouseEvent): void => {
    if (document.pointerLockElement === this.renderer.domElement) {
      this.player.yaw -= e.movementX * 0.0022;
      this.player.pitch = clamp(this.player.pitch - e.movementY * 0.0022, -1.5, 1.5);
      return;
    }
    if (!this.isDraggingLook) return;
    const dx = e.clientX - this.lastPointerX;
    const dy = e.clientY - this.lastPointerY;
    this.lastPointerX = e.clientX;
    this.lastPointerY = e.clientY;
    if (Math.hypot(dx, dy) > 1.5) this.dragMoved = true;
    this.player.yaw -= dx * 0.004;
    this.player.pitch = clamp(this.player.pitch - dy * 0.004, -1.5, 1.5);
  };

  private handlePointerLockChange = (): void => {
    this.pointerLocked = document.pointerLockElement === this.renderer.domElement;
    this.emitHud(true);
  };

  private handleCanvasClick = (): void => {
    if (this.dragMoved) {
      this.dragMoved = false;
      return;
    }
    this.renderer.domElement.requestPointerLock?.();
  };

  // ---- Public Control API ----

  public loadCoords(coordsStr: string): boolean {
    const p = parseCoords(coordsStr);
    if (!p) return false;
    this.load(p[0], p[1]);
    return true;
  }

  public setVegDensity(density: number): void {
    this.vegDensity = clamp(density, 0.3, 2.5);
    this.applyVegDensity();
  }

  public setDrawDist(dist: number): void {
    this.drawDist = clamp(Math.round(dist), 2, 5);
    if (this.ready) this.updateChunks();
  }

  public setRenderScale(scale: number): void {
    this.renderScale = clamp(scale, 0.5, 1.5);
    this.handleResize();
  }

  public setOsmEnabled(enabled: boolean): void {
    this.osmEnabled = enabled;
    if (!this.ready) return;
    for (const c of this.chunks.values()) {
      if (enabled && c.lod === 2 && !c.osm) {
        c.osm = 1;
        this.osmQ.push(c);
        this.osmPump();
      } else if (!enabled) {
        this.killObj(c.roads);
        this.killObj(c.bld);
        c.roads = c.bld = null;
        c.osm = 0;
      }
    }
  }

  public setReliefAndCarve(boost: number, carve: number): void {
    this.reliefBoost = clamp(boost, 0, 3);
    this.canyonCarve = clamp(carve, 0, 120);
    if (!this.ready) return;
    // Reload current coordinates smoothly while preserving yaw/pitch/fly state
    const [lat, lon] = toLL(this.player.pos.x, this.player.pos.z, {
      tx0: this.tx0,
      ty0: this.ty0,
      cs: this.cs,
    });
    this.load(lat, lon);
  }

  public setQualityPreset(presetId: QualityPresetId): void {
    this.qualityPreset = presetId;
    const preset = QUALITY_PRESETS[presetId];
    this.shadowsEnabled = preset.shadowsEnabled;
    this.shadowFrustumRadius = preset.shadowFrustumRadius;
    this.castShrubShadows = preset.castShrubShadows;
    this.texAnisotropy = preset.anisotropy;
    this.renderScale = preset.renderScale;

    this.terrainUniforms.uShaderQuality.value = preset.shaderQuality;
    this.foliageUniforms.uShaderQuality.value = preset.shaderQuality;
    this.skyUniforms.uShaderQuality.value = preset.shaderQuality;
    this.starUniforms.uShaderQuality.value = preset.shaderQuality;
    this.starPoints.geometry.setDrawRange(0, preset.maxStars);

    this.handleResize();

    for (const c of this.chunks.values()) {
      const mat = c.mesh?.material as THREE.MeshLambertMaterial | undefined;
      if (mat?.map) {
        mat.map.anisotropy = Math.min(this.texAnisotropy, this.renderer.capabilities.getMaxAnisotropy());
        mat.map.needsUpdate = true;
      }
    }

    for (const patch of this.vegPatches.values()) {
      const shrubEntry = patch.meshes.shrub;
      if (shrubEntry) shrubEntry.mesh.castShadow = this.castShrubShadows;
    }

    this.applyShadowConfig(preset.shadowMapSize, preset.softShadows);
  }

  public setShadowsEnabled(enabled: boolean): void {
    this.shadowsEnabled = enabled;
    const preset = QUALITY_PRESETS[this.qualityPreset];
    this.applyShadowConfig(preset.shadowMapSize, preset.softShadows);
  }

  private applyShadowConfig(mapSize: number, softShadows: boolean): void {
    const active = !this.isSoftwareGl && this.shadowsEnabled;
    const prevEnabled = this.renderer.shadowMap.enabled;
    const nextType = softShadows ? THREE.PCFSoftShadowMap : THREE.PCFShadowMap;
    const typeChanged = this.renderer.shadowMap.type !== nextType;

    this.renderer.shadowMap.enabled = active;
    this.renderer.shadowMap.type = nextType;
    this.sunLight.castShadow = active;
    this.sunLight.shadow.radius = softShadows ? 2.2 : 1.0;

    this.sunLight.shadow.camera.left = -this.shadowFrustumRadius;
    this.sunLight.shadow.camera.right = this.shadowFrustumRadius;
    this.sunLight.shadow.camera.top = this.shadowFrustumRadius;
    this.sunLight.shadow.camera.bottom = -this.shadowFrustumRadius;
    this.sunLight.shadow.camera.updateProjectionMatrix();

    if (this.shadowMapSize !== mapSize) {
      this.shadowMapSize = mapSize;
      this.sunLight.shadow.mapSize.set(mapSize, mapSize);
      if (this.sunLight.shadow.map) {
        this.sunLight.shadow.map.dispose();
        this.sunLight.shadow.map = null;
      }
    }

    if (prevEnabled !== active || typeChanged) {
      this.renderer.shadowMap.needsUpdate = true;
      this.scene.traverse((obj) => {
        const m = (obj as THREE.Mesh).material;
        if (!m) return;
        if (Array.isArray(m)) m.forEach((sub) => (sub.needsUpdate = true));
        else m.needsUpdate = true;
      });
    }
  }

  public setTimeHours(hours: number): void {
    this.clockMode = 'custom';
    this.timeHours = ((hours % 24) + 24) % 24;
    this.dateMs = localDateAndSolarHoursToUtcMs(this.dateIso, this.timeHours, this.centerLon);
    this.applyAtmosphere();
    this.emitHud(true);
  }

  public setTimePreset(presetId: TimePresetId): void {
    this.setTimeHours(TIME_PRESET_HOURS[presetId]);
  }

  public setDateIso(dateIso: string): void {
    this.clockMode = 'custom';
    this.dateIso = dateIso;
    this.dateMs = localDateAndSolarHoursToUtcMs(this.dateIso, this.timeHours, this.centerLon);
    this.applyAtmosphere();
    this.emitHud(true);
  }

  public setClockMode(mode: SkyClockMode): void {
    this.clockMode = mode;
    if (mode === 'realtime') {
      this.timeSpeed = 0;
      this.dateMs = Date.now();
      this.dateIso = formatIsoDateUtc(this.dateMs);
      this.timeHours = utcMsToLocalSolarHours(this.dateMs, this.centerLon);
    } else {
      this.dateMs = localDateAndSolarHoursToUtcMs(this.dateIso, this.timeHours, this.centerLon);
    }
    this.applyAtmosphere();
    this.emitHud(true);
  }

  public setConstellationsEnabled(enabled: boolean): void {
    this.constellationsEnabled = enabled;
    this.constellationGroup.visible = enabled;
    this.updateConstellationSprites();
  }

  public setTimeSpeed(minutesPerSecond: number): void {
    this.timeSpeed = clamp(minutesPerSecond, 0, 600);
    if (this.timeSpeed > 0 && this.clockMode === 'realtime') {
      this.clockMode = 'custom';
    }
  }

  public setWeather(w: WeatherType): void {
    this.weather = w;
    this.foliageUniforms.uWind.value = w === 'rain' ? 1.55 : w === 'snow' ? 1.1 : w === 'overcast' ? 0.9 : 0.7;
    this.createParticles(w);
    this.applyAtmosphere();
  }

  public setAudioEnabled(enabled: boolean): void {
    this.audioEnabled = enabled;
    try {
      if (enabled && !this.audioCtx) {
        const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
        this.audioCtx = new AudioCtx();
        const bufferSize = this.audioCtx.sampleRate * 2;
        const noiseBuffer = this.audioCtx.createBuffer(1, bufferSize, this.audioCtx.sampleRate);
        const output = noiseBuffer.getChannelData(0);
        // Pink-ish filtered noise for natural forest wind
        let b0 = 0, b1 = 0, b2 = 0;
        for (let i = 0; i < bufferSize; i++) {
          const white = Math.random() * 2 - 1;
          b0 = 0.997 * b0 + white * 0.029;
          b1 = 0.985 * b1 + white * 0.032;
          b2 = 0.950 * b2 + white * 0.048;
          output[i] = (b0 + b1 + b2 + white * 0.05) * 0.35;
        }
        const source = this.audioCtx.createBufferSource();
        source.buffer = noiseBuffer;
        source.loop = true;

        const filter = this.audioCtx.createBiquadFilter();
        filter.type = 'lowpass';
        filter.frequency.value = 340;

        this.audioGain = this.audioCtx.createGain();
        this.audioGain.gain.value = 0.16;

        source.connect(filter);
        filter.connect(this.audioGain);
        this.audioGain.connect(this.audioCtx.destination);
        source.start(0);
      } else if (!enabled && this.audioCtx) {
        this.audioCtx.close();
        this.audioCtx = null;
        this.audioGain = null;
      }
    } catch {
      // Ignore audio permission errors in headless environments
    }
  }

  public toggleFlyMode(): void {
    this.player.fly = !this.player.fly;
    this.emitHud(true);
  }

  public captureSnapshot(): string {
    this.renderer.render(this.scene, this.camera);
    return this.renderer.domElement.toDataURL('image/png');
  }

  // ---- Lighting, Procedural Sky Dome, Milky Way, Moon, Stars & Constellations ----

  private createSkyDome(): THREE.Mesh {
    const geo = new THREE.SphereGeometry(28000, 32, 20);
    const mat = new THREE.ShaderMaterial({
      uniforms: this.skyUniforms,
      side: THREE.BackSide,
      depthWrite: false,
      fog: false,
      vertexShader: `
        varying vec3 vWorldDir;
        void main() {
          vWorldDir = position;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: `
        uniform vec3 uSunDir;
        uniform vec3 uMoonDir;
        uniform float uMoonGlow;
        uniform vec3 uSkyZenith;
        uniform vec3 uSkyHorizon;
        uniform vec3 uSunGlow;
        uniform float uSunDisc;
        uniform float uShaderQuality;
        uniform mat3 uWorldToGalMat;
        uniform float uMilkyWayVis;
        varying vec3 vWorldDir;

        float mwHash3(vec3 p) {
          p = fract(p * vec3(0.1031, 0.1030, 0.0973));
          p += dot(p, p.yxz + 33.33);
          return fract((p.x + p.y) * p.z);
        }

        float mwNoise3(vec3 p) {
          vec3 i = floor(p);
          vec3 f = fract(p);
          f = f * f * (3.0 - 2.0 * f);
          float n000 = mwHash3(i + vec3(0.0, 0.0, 0.0));
          float n100 = mwHash3(i + vec3(1.0, 0.0, 0.0));
          float n010 = mwHash3(i + vec3(0.0, 1.0, 0.0));
          float n110 = mwHash3(i + vec3(1.0, 1.0, 0.0));
          float n001 = mwHash3(i + vec3(0.0, 0.0, 1.0));
          float n101 = mwHash3(i + vec3(1.0, 0.0, 1.0));
          float n011 = mwHash3(i + vec3(0.0, 1.0, 1.0));
          float n111 = mwHash3(i + vec3(1.0, 1.0, 1.0));
          float nx00 = mix(n000, n100, f.x);
          float nx10 = mix(n010, n110, f.x);
          float nx01 = mix(n001, n101, f.x);
          float nx11 = mix(n011, n111, f.x);
          float nxy0 = mix(nx00, nx10, f.y);
          float nxy1 = mix(nx01, nx11, f.y);
          return mix(nxy0, nxy1, f.z);
        }

        float mwFbm(vec3 p) {
          float v = mwNoise3(p) * 0.58;
          v += mwNoise3(p * 2.17 + vec3(7.3, -4.1, 3.7)) * 0.28;
          if (uShaderQuality > 1.5) {
            v += mwNoise3(p * 4.71 + vec3(-11.2, 5.9, 8.4)) * 0.14;
          }
          return v;
        }

        void main() {
          vec3 dir = normalize(vWorldDir);
          float elev = clamp(dir.y, -0.25, 1.0);
          float skyGrad = pow(max(elev, 0.0), 0.48);
          vec3 col = mix(uSkyHorizon, uSkyZenith, skyGrad);

          // Darker ground reflection below the horizon line
          if (elev < 0.0) {
            col = mix(uSkyHorizon, uSkyHorizon * 0.45, smoothstep(0.0, -0.22, elev));
          }

          float sunDot = max(dot(dir, normalize(uSunDir)), 0.0);
          float sunWrap = clamp(dot(dir, normalize(uSunDir)) * 0.52 + 0.48, 0.0, 1.0);
          float horizonBand = pow(1.0 - max(elev, 0.0), 2.5);

          // Warm Rayleigh/Mie sunset & sunrise glow near solar azimuth
          float sunVis = smoothstep(-0.14, 0.12, uSunDir.y);
          float broadScatter = (pow(sunDot, 3.6) * 0.55 + pow(sunWrap, 2.2) * 0.35) * horizonBand * sunVis;
          col = mix(col, uSunGlow, clamp(broadScatter, 0.0, 0.85));

          // Anti-solar Belt of Venus twilight blush during sunrise/sunset
          if (uShaderQuality > 0.5) {
            float twi = smoothstep(-0.12, 0.02, uSunDir.y) * (1.0 - smoothstep(0.06, 0.28, uSunDir.y));
            float antiSun = max(dot(dir, -normalize(uSunDir)), 0.0);
            col += vec3(0.18, 0.07, 0.14) * pow(antiSun, 2.0) * horizonBand * twi;
          }

          // Solar aureole & sun disc
          if (uSunDisc > 0.01) {
            float aureole = pow(sunDot, 56.0) * 0.55 * uSunDisc;
            float disc = smoothstep(0.99935, 0.99972, sunDot) * 2.6 * uSunDisc;
            col += uSunGlow * (aureole + disc);
          }

          // Subtle lunar atmospheric halo above the horizon
          if (uMoonGlow > 0.01 && elev > -0.02) {
            float moonDot = max(dot(dir, normalize(uMoonDir)), 0.0);
            float moonHalo = pow(moonDot, 34.0) * 0.32 * uMoonGlow * smoothstep(-0.02, 0.05, elev);
            col += vec3(0.68, 0.78, 0.98) * moonHalo;
          }

          // Procedural Galactic Milky Way band + Great Rift dust lanes above horizon
          if (uMilkyWayVis > 0.01 && elev > 0.0) {
            vec3 gal = normalize(uWorldToGalMat * dir);
            float galLat = abs(gal.z);
            float band = exp(-galLat * galLat * 26.0);
            float coreBulge = pow(max(gal.x, 0.0) * 0.5 + 0.5, 2.6) * exp(-galLat * galLat * 9.0);
            float mwMask = (band * 0.78 + coreBulge * 0.55) * smoothstep(0.0, 0.08, elev);

            if (mwMask > 0.01) {
              float starCloud = uShaderQuality > 0.5
                ? mwFbm(gal * 5.2)
                : mwNoise3(gal * 4.5);
              float dustLane = uShaderQuality > 0.5
                ? smoothstep(0.32, 0.68, mwNoise3(gal * 9.5 + vec3(3.1, 1.4, -2.2)))
                : 0.5;
              float riftCenter = exp(-pow(gal.z / 0.045, 2.0)) * (0.45 + 0.55 * max(gal.x, 0.0));
              float absorption = 1.0 - riftCenter * (0.35 + 0.55 * dustLane);

              float moonWash = 1.0;
              if (uMoonGlow > 0.01) {
                float mDot = max(dot(dir, normalize(uMoonDir)), 0.0);
                moonWash = 1.0 - smoothstep(0.86, 1.0, mDot) * uMoonGlow * 0.72;
              }

              vec3 armColor = vec3(0.16, 0.23, 0.38);
              vec3 coreColor = vec3(0.42, 0.34, 0.28);
              vec3 mwColor = mix(armColor, coreColor, clamp(coreBulge * 1.3, 0.0, 1.0));
              float intensity = mwMask * (0.45 + 0.95 * starCloud) * absorption * moonWash * uMilkyWayVis;
              col += mwColor * intensity * 0.38;
            }
          }

          gl_FragColor = vec4(col, 1.0);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }
      `,
    });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.frustumCulled = false;
    mesh.renderOrder = -10;
    return mesh;
  }

  private createMoonMesh(): THREE.Mesh {
    const geo = new THREE.PlaneGeometry(1, 1);
    const mat = new THREE.ShaderMaterial({
      uniforms: this.moonUniforms,
      transparent: true,
      depthWrite: false,
      fog: false,
      vertexShader: `
        uniform vec3 uMoonDir;
        uniform float uMoonSize;
        varying vec2 vDiscUv;
        void main() {
          vDiscUv = position.xy * 2.0;
          vec4 mvCenter = modelViewMatrix * vec4(uMoonDir * 27000.0, 1.0);
          mvCenter.xy += position.xy * uMoonSize;
          gl_Position = projectionMatrix * mvCenter;
        }
      `,
      fragmentShader: `
        uniform vec3 uSunDir;
        uniform vec3 uMoonDir;
        uniform float uMoonExtinction;
        uniform float uMoonIllum;
        uniform float uMoonVis;
        varying vec2 vDiscUv;

        float lunarHash(vec3 p) {
          p = fract(p * vec3(0.1031, 0.1030, 0.0973));
          p += dot(p, p.yxz + 33.33);
          return fract((p.x + p.y) * p.z);
        }

        float lunarNoise(vec3 p) {
          vec3 i = floor(p);
          vec3 f = fract(p);
          f = f * f * (3.0 - 2.0 * f);
          float a = lunarHash(i);
          float b = lunarHash(i + vec3(1.0, 0.0, 0.0));
          float c = lunarHash(i + vec3(0.0, 1.0, 0.0));
          float d = lunarHash(i + vec3(1.0, 1.0, 0.0));
          float e = lunarHash(i + vec3(0.0, 0.0, 1.0));
          float g = lunarHash(i + vec3(1.0, 0.0, 1.0));
          float h = lunarHash(i + vec3(0.0, 1.0, 1.0));
          float k = lunarHash(i + vec3(1.0, 1.0, 1.0));
          return mix(
            mix(mix(a, b, f.x), mix(c, d, f.x), f.y),
            mix(mix(e, g, f.x), mix(h, k, f.x), f.y),
            f.z
          );
        }

        void main() {
          float r2 = dot(vDiscUv, vDiscUv);
          if (r2 > 1.0) discard;
          vec3 mDir = normalize(uMoonDir);
          if (mDir.y <= -0.015 || uMoonExtinction <= 0.005 || uMoonVis <= 0.01) discard;

          float z = sqrt(1.0 - r2);
          vec3 forward = -mDir;
          vec3 refUp = abs(forward.y) > 0.96 ? vec3(0.0, 0.0, 1.0) : vec3(0.0, 1.0, 0.0);
          vec3 right = normalize(cross(refUp, forward));
          vec3 up = cross(forward, right);

          vec3 sphereN = normalize(right * vDiscUv.x + up * vDiscUv.y + forward * z);

          // Procedural lunar maria & highland albedo
          float maria = lunarNoise(sphereN * 3.2) * 0.65 + lunarNoise(sphereN * 7.8) * 0.35;
          float craters = lunarNoise(sphereN * 18.0);
          float albedo = mix(0.46, 0.92, smoothstep(0.32, 0.68, maria)) * (0.90 + 0.16 * craters);

          // Physical 3D solar illumination across lunar sphere
          float ndl = max(dot(sphereN, normalize(uSunDir)), 0.0);
          float lit = smoothstep(0.0, 0.08, ndl) * (0.28 + 0.72 * pow(ndl, 0.65));
          float earthshine = 0.045 * (1.0 - uMoonIllum);
          float limb = mix(0.76, 1.0, sqrt(z));
          float edgeAA = smoothstep(1.0, 0.92, sqrt(r2));

          // Warm horizon reddening at low altitude
          float lowAlt = 1.0 - smoothstep(0.0, 0.22, mDir.y);
          vec3 lunarTint = mix(vec3(0.96, 0.95, 0.92), vec3(1.0, 0.76, 0.56), lowAlt * 0.65);

          vec3 color = lunarTint * albedo * (lit * 1.45 + earthshine) * limb;
          float alpha = edgeAA * uMoonExtinction * uMoonVis;

          gl_FragColor = vec4(color, alpha);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }
      `,
    });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.frustumCulled = false;
    mesh.renderOrder = -8;
    return mesh;
  }

  private createStarField(
    catalog: ReturnType<typeof buildStarCatalogBuffers>,
    maxStars: number
  ): THREE.Points {
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(catalog.positions, 3));
    geo.setAttribute('aColor', new THREE.BufferAttribute(catalog.colors, 3));
    geo.setAttribute('aMag', new THREE.BufferAttribute(catalog.mags, 1));
    geo.setAttribute('aSeed', new THREE.BufferAttribute(catalog.seeds, 1));
    geo.setDrawRange(0, maxStars);

    const mat = new THREE.ShaderMaterial({
      uniforms: this.starUniforms,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      fog: false,
      vertexShader: `
        attribute vec3 aColor;
        attribute float aMag;
        attribute float aSeed;
        uniform float uTime;
        uniform float uStarVis;
        uniform float uPixelRatio;
        uniform float uShaderQuality;
        varying vec3 vColor;
        varying float vAlpha;

        void main() {
          vec3 worldDir = normalize((modelMatrix * vec4(position, 0.0)).xyz);
          if (worldDir.y <= 0.002 || uStarVis <= 0.005) {
            vAlpha = 0.0;
            vColor = aColor;
            gl_PointSize = 0.0;
            gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
            return;
          }

          float extinction = smoothstep(0.002, 0.14, worldDir.y);
          float flux = clamp(pow(10.0, -0.34 * (aMag - 1.2)), 0.08, 1.65);

          float twinkle = 1.0;
          if (uShaderQuality > 0.5) {
            float rate = 2.4 + fract(aSeed) * 2.6;
            float airDepth = 1.0 - worldDir.y * 0.55;
            twinkle = 1.0 + 0.18 * airDepth * sin(uTime * rate + aSeed * 19.0);
          }

          vColor = aColor;
          vAlpha = flux * extinction * twinkle * uStarVis;

          float basePx = clamp(3.75 - aMag * 0.48, 1.35, 6.4);
          gl_PointSize = basePx * uPixelRatio;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: `
        varying vec3 vColor;
        varying float vAlpha;

        void main() {
          if (vAlpha <= 0.003) discard;
          vec2 c = gl_PointCoord * 2.0 - 1.0;
          float r2 = dot(c, c);
          if (r2 > 1.0) discard;
          float profile = exp(-r2 * 4.8) + 0.45 * exp(-r2 * 16.0);
          gl_FragColor = vec4(vColor * profile * vAlpha, profile * vAlpha);
        }
      `,
    });

    const pts = new THREE.Points(geo, mat);
    pts.frustumCulled = false;
    pts.renderOrder = -7;
    return pts;
  }

  private createConstellations(catalog: ReturnType<typeof buildStarCatalogBuffers>): {
    group: THREE.Group;
    lines: THREE.LineSegments;
    sprites: Array<{ sprite: THREE.Sprite; eqjDir: [number, number, number] }>;
  } {
    const group = new THREE.Group();

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(catalog.constellationPositions, 3));
    const lineMat = new THREE.ShaderMaterial({
      uniforms: this.constellationUniforms,
      transparent: true,
      depthWrite: false,
      fog: false,
      vertexShader: `
        varying float vWorldY;
        void main() {
          vec3 worldDir = normalize((modelMatrix * vec4(position, 0.0)).xyz);
          vWorldY = worldDir.y;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: `
        uniform float uStarVis;
        uniform vec3 uLineColor;
        varying float vWorldY;
        void main() {
          float horMask = smoothstep(0.005, 0.09, vWorldY);
          float alpha = horMask * uStarVis * 0.42;
          if (alpha <= 0.01) discard;
          gl_FragColor = vec4(uLineColor, alpha);
        }
      `,
    });
    const lines = new THREE.LineSegments(geo, lineMat);
    lines.frustumCulled = false;
    lines.renderOrder = -6;
    group.add(lines);

    const sprites: Array<{ sprite: THREE.Sprite; eqjDir: [number, number, number] }> = [];
    for (const label of catalog.constellationLabels) {
      const sprite = this.createConstellationLabelSprite(label);
      sprite.renderOrder = -5;
      group.add(sprite);
      sprites.push({ sprite, eqjDir: label.eqjDir });
    }

    return { group, lines, sprites };
  }

  private createConstellationLabelSprite(label: BuiltConstellationLabel): THREE.Sprite {
    const canvas = document.createElement('canvas');
    canvas.width = 256;
    canvas.height = 64;
    const ctx = canvas.getContext('2d')!;
    ctx.clearRect(0, 0, 256, 64);
    ctx.font = '600 24px ui-sans-serif, system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.shadowColor = 'rgba(2, 6, 18, 0.9)';
    ctx.shadowBlur = 6;
    ctx.fillStyle = 'rgba(176, 214, 255, 0.92)';
    ctx.fillText(label.name.toUpperCase(), 128, 32);

    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    const mat = new THREE.SpriteMaterial({
      map: tex,
      transparent: true,
      depthWrite: false,
      fog: false,
      opacity: 0.78,
    });
    const sprite = new THREE.Sprite(mat);
    sprite.position.set(
      label.eqjDir[0] * 26000,
      label.eqjDir[1] * 26000,
      label.eqjDir[2] * 26000
    );
    sprite.scale.set(2900, 725, 1);
    return sprite;
  }

  private updateConstellationSprites(): void {
    if (!this.constellationsEnabled || this.atmState.starVisibility <= 0.05) {
      for (let i = 0; i < this.constellationSprites.length; i++) {
        this.constellationSprites[i].sprite.visible = false;
      }
      return;
    }
    const m = this.atmState.eqjToWorldMat3;
    const vis = this.atmState.starVisibility;
    for (let i = 0; i < this.constellationSprites.length; i++) {
      const entry = this.constellationSprites[i];
      const wy = m[3] * entry.eqjDir[0] + m[4] * entry.eqjDir[1] + m[5] * entry.eqjDir[2];
      if (wy > 0.06) {
        entry.sprite.visible = true;
        const horFade = clamp((wy - 0.06) / 0.14, 0, 1);
        (entry.sprite.material as THREE.SpriteMaterial).opacity = 0.75 * vis * horFade;
      } else {
        entry.sprite.visible = false;
      }
    }
  }

  private applyAtmosphere(): void {
    const atm = computeAtmosphereState(
      {
        dateMs: this.dateMs,
        lat: this.centerLat,
        lon: this.centerLon,
        elevationM: Math.max(0, this.player.pos.y - EYE_HEIGHT),
        weather: this.weather,
      },
      this.atmState
    );
    this.timeHours = atm.timeHours;

    const bg = this.scene.background as THREE.Color;
    bg.setRGB(atm.fogColor[0], atm.fogColor[1], atm.fogColor[2]);
    this.fog.color.copy(bg);
    this.fog.density = atm.fogDensity;
    this.renderer.toneMappingExposure = atm.exposure;

    this.skyUniforms.uSunDir.value.set(atm.sunDir[0], atm.sunDir[1], atm.sunDir[2]).normalize();
    this.skyUniforms.uMoonDir.value.set(atm.moonDir[0], atm.moonDir[1], atm.moonDir[2]).normalize();
    const moonClear = this.weather === 'clear' ? 1.0 : this.weather === 'overcast' ? 0.25 : 0.12;
    const moonGlow = atm.moonIllumination * atm.moonExtinction * moonClear;
    this.skyUniforms.uMoonGlow.value = moonGlow;
    this.skyUniforms.uSkyZenith.value.setRGB(atm.skyZenith[0], atm.skyZenith[1], atm.skyZenith[2]);
    this.skyUniforms.uSkyHorizon.value.setRGB(atm.skyHorizon[0], atm.skyHorizon[1], atm.skyHorizon[2]);
    this.skyUniforms.uSunGlow.value.setRGB(atm.sunGlowColor[0], atm.sunGlowColor[1], atm.sunGlowColor[2]);
    this.skyUniforms.uSunDisc.value = atm.sunDiscIntensity;
    this.skyUniforms.uMilkyWayVis.value = atm.milkyWayVisibility;

    const g = atm.worldToGalacticMat3;
    this.skyUniforms.uWorldToGalMat.value.set(
      g[0], g[1], g[2],
      g[3], g[4], g[5],
      g[6], g[7], g[8]
    );

    const m = atm.eqjToWorldMat3;
    this.equatorialFrameGroup.matrix.set(
      m[0], m[1], m[2], 0,
      m[3], m[4], m[5], 0,
      m[6], m[7], m[8], 0,
      0,    0,    0,    1
    );
    this.equatorialFrameGroup.matrixWorldNeedsUpdate = true;

    this.moonUniforms.uMoonExtinction.value = atm.moonExtinction;
    this.moonUniforms.uMoonIllum.value = atm.moonIllumination;
    this.moonUniforms.uMoonVis.value = moonClear;
    this.moonMesh.visible = atm.moonElevationDeg > -1.0 && moonClear > 0.05;

    this.starUniforms.uStarVis.value = atm.starVisibility;
    this.starPoints.visible = atm.starVisibility > 0.005;
    this.constellationUniforms.uStarVis.value = atm.starVisibility;
    this.updateConstellationSprites();

    this._lightDir.set(atm.lightDir[0], atm.lightDir[1], atm.lightDir[2]).normalize();
    this.foliageUniforms.uSunDir.value.copy(this.skyUniforms.uSunDir.value);
    this.foliageUniforms.uSunGlow.value.copy(this.skyUniforms.uSunGlow.value);

    this.sunLight.color.setRGB(atm.sunLightColor[0], atm.sunLightColor[1], atm.sunLightColor[2]);
    this.sunLight.intensity = atm.sunLightIntensity;
    this.hemiLight.color.setRGB(atm.hemiSkyColor[0], atm.hemiSkyColor[1], atm.hemiSkyColor[2]);
    this.hemiLight.groundColor.setRGB(atm.hemiGroundColor[0], atm.hemiGroundColor[1], atm.hemiGroundColor[2]);
    this.hemiLight.intensity = atm.hemiIntensity;
    this.fillLight.intensity = atm.isNight ? 0.12 : 0.28;

    this.updateSunShadowFrustum();
  }

  private updateSunShadowFrustum(): void {
    const texelWorld = (this.shadowFrustumRadius * 2) / Math.max(256, this.shadowMapSize);
    const snapX = Math.round(this.player.pos.x / texelWorld) * texelWorld;
    const snapZ = Math.round(this.player.pos.z / texelWorld) * texelWorld;
    const snapY = Math.round(this.player.pos.y / texelWorld) * texelWorld;
    this.sunLight.target.position.set(snapX, snapY, snapZ);
    this.sunLight.position.set(
      snapX + this._lightDir.x * 1600,
      snapY + this._lightDir.y * 1600,
      snapZ + this._lightDir.z * 1600
    );
    this.sunLight.target.updateMatrixWorld();
  }

  private createParticles(type: WeatherType): void {
    if (this.particleSystem) {
      this.scene.remove(this.particleSystem);
      this.particleSystem.geometry.dispose();
      const oldMat = this.particleSystem.material as THREE.PointsMaterial;
      oldMat.map?.dispose();
      oldMat.dispose();
      this.particleSystem = null;
    }
    if (type === 'clear' || type === 'overcast') return;

    const sprite = document.createElement('canvas');
    sprite.width = 32;
    sprite.height = type === 'rain' ? 64 : 32;
    const ctx = sprite.getContext('2d')!;
    if (type === 'rain') {
      const grad = ctx.createLinearGradient(0, 0, 0, 64);
      grad.addColorStop(0, 'rgba(195,220,245,0)');
      grad.addColorStop(0.35, 'rgba(195,220,245,0.65)');
      grad.addColorStop(0.85, 'rgba(220,238,255,0.85)');
      grad.addColorStop(1, 'rgba(195,220,245,0)');
      ctx.fillStyle = grad;
      ctx.fillRect(14, 0, 4, 64);
    } else {
      const grad = ctx.createRadialGradient(16, 16, 1, 16, 16, 14);
      grad.addColorStop(0, 'rgba(255,255,255,0.95)');
      grad.addColorStop(0.5, 'rgba(240,248,255,0.6)');
      grad.addColorStop(1, 'rgba(240,248,255,0)');
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, 32, 32);
    }
    const pTex = new THREE.CanvasTexture(sprite);
    pTex.colorSpace = THREE.SRGBColorSpace;

    const count = 2400;
    const geom = new THREE.BufferGeometry();
    const pos = new Float32Array(count * 3);
    for (let i = 0; i < count * 3; i += 3) {
      pos[i] = (Math.random() - 0.5) * 320;
      pos[i + 1] = Math.random() * 140 - 20;
      pos[i + 2] = (Math.random() - 0.5) * 320;
    }
    geom.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    const mat = new THREE.PointsMaterial({
      color: type === 'snow' ? 0xf2f7ff : 0xc2d8ee,
      map: pTex,
      size: type === 'snow' ? 1.5 : 2.6,
      transparent: true,
      opacity: type === 'snow' ? 0.85 : 0.6,
      depthWrite: false,
      alphaTest: 0.02,
    });
    this.particleSystem = new THREE.Points(geom, mat);
    this.particleSystem.frustumCulled = false;
    this.scene.add(this.particleSystem);
  }

  // ---- Network & Terrain Tile Loading ----

  private loadImage(url: string): Promise<HTMLImageElement | null> {
    return new Promise((res) => {
      const img = new Image();
      img.crossOrigin = 'anonymous';
      img.onload = () => res(img);
      img.onerror = () => res(null);
      img.src = url;
    });
  }

  private async fetchImage(url: string): Promise<HTMLImageElement | null> {
    while (this.inflightImgs >= 12) {
      await new Promise<void>((r) => this.imgWaiters.push(r));
    }
    this.inflightImgs++;
    try {
      return await this.loadImage(url);
    } finally {
      this.inflightImgs--;
      const next = this.imgWaiters.shift();
      if (next) next();
    }
  }

  private pChunk(): [number, number] {
    return [Math.floor(this.player.pos.x / this.cs) + this.tx0, Math.floor(this.player.pos.z / this.cs) + this.ty0];
  }

  private heightAt(x: number, z: number, hint?: ChunkData): number | null {
    const cx = Math.floor(x / this.cs) + this.tx0;
    const cz = Math.floor(z / this.cs) + this.ty0;
    let c = this.chunks.get(`${cx},${cz}`);
    if (!c || !c.H) {
      c = hint;
      if (!c || !c.H) return null;
    }
    const u = (x - (c.x - this.tx0) * this.cs) / this.cs;
    const v = (z - (c.y - this.ty0) * this.cs) / this.cs;
    if (c.Hm && c.K) return triK(c.Hm, c.K, u, v);
    if (c.H2) return triH(c.H2, u * 255, v * 255);
    return triH(c.H, u * 255, v * 255);
  }

  private terrainMaterial(map: THREE.Texture): THREE.MeshLambertMaterial {
    const m = new THREE.MeshLambertMaterial({ map, side: THREE.FrontSide });
    m.customProgramCacheKey = () => 'terrain-shader-v2';
    m.onBeforeCompile = (sh) => {
      sh.uniforms.noiseTex = this.terrainUniforms.noiseTex;
      sh.uniforms.uShaderQuality = this.terrainUniforms.uShaderQuality;
      sh.uniforms.uSunDir = this.terrainUniforms.uSunDir;
      sh.uniforms.uSunGlow = this.terrainUniforms.uSunGlow;

      sh.vertexShader = sh.vertexShader
        .replace('#include <common>', '#include <common>\nvarying vec3 vWP; varying vec3 vWNorm;')
        .replace(
          '#include <begin_vertex>',
          '#include <begin_vertex>\nvWP=(modelMatrix*vec4(position,1.0)).xyz; vWNorm=normalize((modelMatrix*vec4(normal,0.0)).xyz);'
        );
      sh.fragmentShader = sh.fragmentShader
        .replace(
          '#include <common>',
          `#include <common>
          varying vec3 vWP;
          varying vec3 vWNorm;
          uniform sampler2D noiseTex;
          uniform float uShaderQuality;
          uniform vec3 uSunDir;
          uniform vec3 uSunGlow;`
        )
        .replace(
          '#include <map_fragment>',
          `#include <map_fragment>
          float camD = length(vWP - cameraPosition);
          float dm = 1.0 - smoothstep(150.0, 720.0, camD);
          float vNy = vWNorm.y;

          if (uShaderQuality < 0.5) {
            // Potato PC preset: single noise tap for subtle ground texture
            if (dm > 0.001) {
              float n1 = texture2D(noiseTex, vWP.xz * 0.06).r;
              diffuseColor.rgb *= mix(1.0, 0.80 + 0.40 * n1, dm);
            }
          } else {
            float grn = diffuseColor.g - max(diffuseColor.r, diffuseColor.b);
            float rockA = clamp(smoothstep(0.80, 0.60, vNy) * (1.0 - smoothstep(0.0, 0.012, grn)) + smoothstep(0.55, 0.40, vNy), 0.0, 1.0);
            float lum = dot(diffuseColor.rgb, vec3(0.3, 0.59, 0.11));

            if (dm > 0.001) {
              vec2 p = vWP.xz;
              float n0 = texture2D(noiseTex, p * 0.03).r;
              float n1 = texture2D(noiseTex, p * 0.12).r;
              float n2 = texture2D(noiseTex, p * 0.70).r;
              float nn = n0 * 0.45 + n1 * 0.30 + n2 * 0.25;
              diffuseColor.rgb *= mix(1.0, 0.58 + 0.84 * nn, dm);

              vec2 rp = vec2(vWP.x + vWP.z, vWP.y);
              float rn = texture2D(noiseTex, rp * vec2(0.08, 0.05)).r * 0.5 + texture2D(noiseTex, rp * vec2(0.25, 0.12)).r * 0.3 + texture2D(noiseTex, rp * vec2(0.9, 0.6)).r * 0.2;
              diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.50, 0.47, 0.42) * (0.42 + 0.96 * rn) * (0.55 + 1.9 * lum), rockA * (0.6 + 0.4 * dm));

              // High preset: micro-bump relief against sun direction
              if (uShaderQuality > 1.5) {
                float nx = texture2D(noiseTex, (p + vec2(0.8, 0.0)) * 0.16).r - n1;
                float nz = texture2D(noiseTex, (p + vec2(0.0, 0.8)) * 0.16).r - n1;
                vec3 bumpN = normalize(vWNorm + vec3(nx, 0.0, nz) * (0.55 + rockA * 0.95));
                float bumpLight = clamp(dot(bumpN, uSunDir), 0.15, 1.25) / max(0.25, clamp(dot(vWNorm, uSunDir), 0.15, 1.25));
                diffuseColor.rgb *= mix(1.0, clamp(bumpLight, 0.75, 1.25), dm * 0.7);
              }
            } else {
              diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.45, 0.42, 0.38) * (0.55 + 1.9 * lum), rockA * 0.6);
            }

            // Subtle slope crevice grounding
            diffuseColor.rgb *= 0.90 + 0.10 * clamp(vNy, 0.0, 1.0);
          }`
        )
        .replace(
          '#include <opaque_fragment>',
          `if (uShaderQuality > 1.5 && uSunDir.y > -0.02) {
            vec3 viewToFrag = normalize(vWP - cameraPosition);
            float lumWater = dot(diffuseColor.rgb, vec3(0.3, 0.59, 0.11));
            float flatWaterLike = smoothstep(0.985, 0.999, vWNorm.y) * (1.0 - smoothstep(0.10, 0.24, lumWater)) * (1.0 - smoothstep(0.01, 0.04, diffuseColor.g - max(diffuseColor.r, diffuseColor.b)));
            if (flatWaterLike > 0.05) {
              vec3 refl = reflect(viewToFrag, vec3(0.0, 1.0, 0.0));
              float spec = pow(max(dot(refl, normalize(uSunDir)), 0.0), 42.0);
              outgoingLight += uSunGlow * spec * flatWaterLike * 0.45 * smoothstep(-0.02, 0.15, uSunDir.y);
            }
          }
          #include <opaque_fragment>`
        );
    };
    return m;
  }

  private prepChunk(c: ChunkData): void {
    if (!c.H) return;
    const { B, H2 } = applyReliefBoost(c.H, this.reliefBoost, TILE_RES);
    c.B = B;
    c.H2 = H2;
    c.carved = false;
  }

  private carveChunk(c: ChunkData, rivers: Array<{ tags: Record<string, string>; geometry: Array<{ lat: number; lon: number }> }>, depth: number): void {
    if (!c.H || !c.H2 || !c.B) return;
    const ox = (c.x - this.tx0) * this.cs;
    const oz = (c.y - this.ty0) * this.cs;
    const pm = this.cs / 255;
    const cut = new Float32Array(TILE_RES * TILE_RES);
    const origin = { tx0: this.tx0, ty0: this.ty0, cs: this.cs };

    for (const el of rivers) {
      const widthM = ({ river: 70, canal: 40, stream: 35 } as Record<string, number>)[el.tags.waterway] || 35;
      const wp = widthM / pm;
      const pts = el.geometry.map((g) => {
        const p = toXZ(g.lat, g.lon, origin);
        return [(p[0] - ox) / pm, (p[1] - oz) / pm];
      });
      for (let s = 0; s < pts.length - 1; s++) {
        const [ax, az] = pts[s];
        const [bx, bz] = pts[s + 1];
        const n = Math.max(1, Math.ceil(Math.hypot(bx - ax, bz - az) / 1.5));
        for (let t = 0; t <= n; t++) {
          const cx = ax + ((bx - ax) * t) / n;
          const cz = az + ((bz - az) * t) / n;
          if (cx < -wp || cz < -wp || cx > 255 + wp || cz > 255 + wp) continue;
          const k0 = clamp(Math.round(cx), 0, 255) + clamp(Math.round(cz), 0, 255) * TILE_RES;
          const d0 = depth * clamp((c.B[k0] - c.H[k0]) / 120, 0.15, 1);
          const j0 = Math.max(0, Math.floor(cz - wp));
          const j1 = Math.min(255, Math.ceil(cz + wp));
          const i0 = Math.max(0, Math.floor(cx - wp));
          const i1 = Math.min(255, Math.ceil(cx + wp));
          for (let j = j0; j <= j1; j++) {
            for (let i = i0; i <= i1; i++) {
              const d = Math.hypot(i - cx, j - cz) / wp;
              if (d >= 1) continue;
              const v = d0 * (1 - d * d);
              if (v > cut[j * TILE_RES + i]) cut[j * TILE_RES + i] = v;
            }
          }
        }
      }
    }
    for (let k = 0; k < TILE_RES * TILE_RES; k++) c.H2[k] -= cut[k];
    c.carved = true;
  }

  /**
   * Computes seamless terrain height at chunk (c) vertex (i, j) by averaging shared border/corner
   * samples with adjacent loaded tiles so neighbor chunks match to 0.00m.
   */
  private sampleChunkVertexH(c: ChunkData, i: number, j: number, K: number): number {
    const u = i / (K - 1);
    const v = j / (K - 1);
    const self = c.H2!;
    const atLeft = i === 0;
    const atRight = i === K - 1;
    const atTop = j === 0;
    const atBottom = j === K - 1;

    if (!atLeft && !atRight && !atTop && !atBottom) {
      return triH(self, u * 255, v * 255);
    }

    const left = atLeft ? this.chunks.get(`${c.x - 1},${c.y}`) : undefined;
    const right = atRight ? this.chunks.get(`${c.x + 1},${c.y}`) : undefined;
    const up = atTop ? this.chunks.get(`${c.x},${c.y - 1}`) : undefined;
    const down = atBottom ? this.chunks.get(`${c.x},${c.y + 1}`) : undefined;

    // Corners: average all touching tiles in deterministic coordinate order
    if ((atLeft || atRight) && (atTop || atBottom)) {
      const dx = atLeft ? -1 : 1;
      const dy = atTop ? -1 : 1;
      const diag = this.chunks.get(`${c.x + dx},${c.y + dy}`);
      const txA = Math.min(c.x, c.x + dx);
      const tyA = Math.min(c.y, c.y + dy);
      let sum = 0;
      let cnt = 0;
      for (let oy = 0; oy <= 1; oy++) {
        for (let ox = 0; ox <= 1; ox++) {
          const ch = ox === 0 && oy === 0 && c.x === txA && c.y === tyA
            ? c
            : this.chunks.get(`${txA + ox},${tyA + oy}`);
          if (ch && ch.H2) {
            const su = ox === 0 ? 255 : 0;
            const sv = oy === 0 ? 255 : 0;
            sum += triH(ch.H2, su, sv);
            cnt++;
          }
        }
      }
      if (diag && !cnt) return triH(self, u * 255, v * 255);
      return cnt > 0 ? sum / cnt : triH(self, u * 255, v * 255);
    }

    // Edges
    if (atLeft && left?.H2) {
      return 0.5 * (triH(left.H2, 255, v * 255) + triH(self, 0, v * 255));
    }
    if (atRight && right?.H2) {
      return 0.5 * (triH(self, 255, v * 255) + triH(right.H2, 0, v * 255));
    }
    if (atTop && up?.H2) {
      return 0.5 * (triH(up.H2, u * 255, 255) + triH(self, u * 255, 0));
    }
    if (atBottom && down?.H2) {
      return 0.5 * (triH(self, u * 255, 255) + triH(down.H2, u * 255, 0));
    }
    return triH(self, u * 255, v * 255);
  }

  /**
   * Samples world height directly from tile H2 grids across chunk boundaries for seamless edge normals.
   */
  private sampleH2Global(c: ChunkData, u: number, v: number): number {
    let cx = c.x;
    let cy = c.y;
    let lu = u;
    let lv = v;
    if (lu < 0) { cx -= 1; lu += 1; }
    else if (lu > 1) { cx += 1; lu -= 1; }
    if (lv < 0) { cy -= 1; lv += 1; }
    else if (lv > 1) { cy += 1; lv -= 1; }
    const target = cx === c.x && cy === c.y ? c : this.chunks.get(`${cx},${cy}`);
    if (target?.H2) return triH(target.H2, clamp(lu, 0, 1) * 255, clamp(lv, 0, 1) * 255);
    return triH(c.H2!, clamp(u, 0, 1) * 255, clamp(v, 0, 1) * 255);
  }

  private chunkGeo(c: ChunkData, K: number, Hm: Float32Array): THREE.BufferGeometry {
    const ox = (c.x - this.tx0) * this.cs;
    const oz = (c.y - this.ty0) * this.cs;
    const P = K * K;
    const pos = new Float32Array((P + 4 * K) * 3);
    const uv = new Float32Array((P + 4 * K) * 2);

    for (let j = 0; j < K; j++) {
      const v = j / (K - 1);
      const z = j === K - 1 ? (c.y + 1 - this.ty0) * this.cs : oz + v * this.cs;
      for (let i = 0; i < K; i++) {
        const k = j * K + i;
        const u = i / (K - 1);
        pos[k * 3] = i === K - 1 ? (c.x + 1 - this.tx0) * this.cs : ox + u * this.cs;
        pos[k * 3 + 1] = Hm[k] = this.sampleChunkVertexH(c, i, j, K);
        pos[k * 3 + 2] = z;
        uv[k * 2] = u;
        uv[k * 2 + 1] = 1 - v;
      }
    }

    // Snap high-LOD intermediate edge vertices when bordering a lower-LOD neighbor and stitch watertight border triangles
    const edgeStride = (neighbor: ChunkData | undefined): number => {
      if (!neighbor || neighbor.lod < 0 || neighbor.lod >= c.lod) return 1;
      const nK = [33, 65, 193][neighbor.lod];
      return Math.max(1, Math.round((K - 1) / (nK - 1)));
    };
    const sN = edgeStride(this.chunks.get(`${c.x},${c.y - 1}`));
    const sE = edgeStride(this.chunks.get(`${c.x + 1},${c.y}`));
    const sS = edgeStride(this.chunks.get(`${c.x},${c.y + 1}`));
    const sW = edgeStride(this.chunks.get(`${c.x - 1},${c.y}`));

    const snapEdgeLOD = (stride: number, getIdx: (t: number) => number) => {
      if (stride <= 1) return;
      for (let t = 0; t < K - 1; t += stride) {
        const h0 = Hm[getIdx(t)];
        const h1 = Hm[getIdx(t + stride)];
        for (let s = 1; s < stride; s++) {
          const idx = getIdx(t + s);
          const h = h0 + ((h1 - h0) * s) / stride;
          Hm[idx] = h;
          pos[idx * 3 + 1] = h;
        }
      }
    };
    snapEdgeLOD(sN, (t) => t);
    snapEdgeLOD(sE, (t) => t * K + K - 1);
    snapEdgeLOD(sS, (t) => (K - 1) * K + t);
    snapEdgeLOD(sW, (t) => t * K);

    const surfIdx = buildWatertightTerrainIndices(K, sN, sE, sS, sW);
    const ni = surfIdx.length;
    const idx = new Uint32Array(ni + 4 * (K - 1) * 6);
    idx.set(surfIdx, 0);
    let q = ni;

    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
    g.setIndex(new THREE.BufferAttribute(idx.slice(0, ni), 1));
    g.computeVertexNormals();

    // Recompute seamless edge normals across tile boundaries so steep ridges show zero lighting crease
    const nrm = g.attributes.normal.array as Float32Array;
    const du = 1 / (K - 1);
    const ndu = 1 / 192;
    const stepM = this.cs * ndu;
    const setSeamlessNormal = (i: number, j: number) => {
      const u = i * du;
      const v = j * du;
      const hx1 = this.sampleH2Global(c, u + ndu, v);
      const hx0 = this.sampleH2Global(c, u - ndu, v);
      const hz1 = this.sampleH2Global(c, u, v + ndu);
      const hz0 = this.sampleH2Global(c, u, v - ndu);
      const dx = (hx1 - hx0) / (2 * stepM);
      const dz = (hz1 - hz0) / (2 * stepM);
      const len = Math.hypot(dx, 1, dz) || 1;
      const k = j * K + i;
      nrm[k * 3] = -dx / len;
      nrm[k * 3 + 1] = 1 / len;
      nrm[k * 3 + 2] = -dz / len;
    };
    for (let t = 0; t < K; t++) {
      setSeamlessNormal(t, 0);
      setSeamlessNormal(t, K - 1);
      setSeamlessNormal(0, t);
      setSeamlessNormal(K - 1, t);
    }

    // All 4 edge skirts wound outward counter-clockwise (works cleanly with FrontSide culling)
    const ed: number[][] = [[], [], [], []];
    for (let t = 0; t < K; t++) {
      ed[0].push(K - 1 - t);                 // North: -X -> outward -Z
      ed[1].push((K - 1 - t) * K + K - 1);   // East:  -Z -> outward +X
      ed[2].push((K - 1) * K + t);           // South: +X -> outward +Z
      ed[3].push(t * K);                     // West:  +Z -> outward -X
    }

    let sv = P;
    const cp: Array<[number, number]> = [];
    ed.forEach((e) => {
      const s0 = sv;
      e.forEach((ti) => {
        pos[sv * 3] = pos[ti * 3];
        pos[sv * 3 + 1] = pos[ti * 3 + 1] - 8;
        pos[sv * 3 + 2] = pos[ti * 3 + 2];
        uv[sv * 2] = uv[ti * 2];
        uv[sv * 2 + 1] = uv[ti * 2 + 1];
        cp.push([sv, ti]);
        sv++;
      });
      for (let t = 0; t < K - 1; t++) {
        const a = e[t];
        const b = e[t + 1];
        const cc = s0 + t;
        const d = s0 + t + 1;
        idx.set([a, cc, b, b, cc, d], q);
        q += 6;
      }
    });

    cp.forEach(([s, t]) => {
      nrm[s * 3] = nrm[t * 3];
      nrm[s * 3 + 1] = nrm[t * 3 + 1];
      nrm[s * 3 + 2] = nrm[t * 3 + 2];
    });
    g.setIndex(new THREE.BufferAttribute(idx, 1));
    return g;
  }

  private regeo(c: ChunkData, invalidateVeg = true): void {
    if (!c.K || !c.mesh) return;
    const K = c.K;
    const Hm = new Float32Array(K * K);
    const old = c.mesh.geometry;
    c.mesh.geometry = this.chunkGeo(c, K, Hm);
    old.dispose();
    c.Hm = Hm;
    if (invalidateVeg) {
      this.invalidatePatchesForChunk(c);
    }
  }

  // ---- Frustum-Culled Incremental Multi-Species Vegetation Patches ----

  private disposePatchMeshes(patch: {
    meshes: Partial<Record<VegetationSpecies, { mesh: THREE.InstancedMesh; maxCount: number }>>;
  }): void {
    for (const sp of Object.keys(patch.meshes) as VegetationSpecies[]) {
      const entry = patch.meshes[sp];
      if (entry) {
        this.vegGroup.remove(entry.mesh);
        entry.mesh.dispose();
        delete patch.meshes[sp];
      }
    }
  }

  private clearVegetationPatches(): void {
    for (const patch of this.vegPatches.values()) {
      this.disposePatchMeshes(patch);
    }
    this.vegPatches.clear();
    this.totalVegCount = 0;
    this.lastVegScanPos = [1e9, 1e9];
    this.vegScanPending = true;
  }

  private invalidatePatchesForChunk(c: ChunkData): void {
    if (!this.cs) return;
    const PATCH_SIZE = 320;
    const ox = (c.x - this.tx0) * this.cs;
    const oz = (c.y - this.ty0) * this.cs;
    const pMinX = Math.floor(ox / PATCH_SIZE);
    const pMaxX = Math.floor((ox + this.cs) / PATCH_SIZE);
    const pMinZ = Math.floor(oz / PATCH_SIZE);
    const pMaxZ = Math.floor((oz + this.cs) / PATCH_SIZE);

    let marked = false;
    for (const patch of this.vegPatches.values()) {
      if (patch.px >= pMinX && patch.px <= pMaxX && patch.pz >= pMinZ && patch.pz <= pMaxZ) {
        patch.built = false;
        marked = true;
      }
    }
    if (marked) this.vegScanPending = true;
  }

  private applyVegDensity(): void {
    const ratio = clamp(this.vegDensity / 2.2, 0.12, 1.0);
    let total = 0;
    for (const patch of this.vegPatches.values()) {
      for (const sp of Object.keys(patch.meshes) as VegetationSpecies[]) {
        const entry = patch.meshes[sp];
        if (!entry) continue;
        entry.mesh.count = Math.min(entry.maxCount, Math.max(0, Math.round(entry.maxCount * ratio)));
        if (entry.mesh.visible) total += entry.mesh.count;
      }
    }
    this.totalVegCount = total;
  }

  private estimateNormalY(x: number, z: number, centerH: number): number {
    const step = 3.0;
    const hx1 = this.heightAt(x + step, z) ?? centerH;
    const hx0 = this.heightAt(x - step, z) ?? centerH;
    const hz1 = this.heightAt(x, z + step) ?? centerH;
    const hz0 = this.heightAt(x, z - step) ?? centerH;
    const dx = (hx1 - hx0) / (2 * step);
    const dz = (hz1 - hz0) / (2 * step);
    return 1 / Math.sqrt(dx * dx + 1 + dz * dz);
  }

  private buildVegPatch(patch: {
    px: number;
    pz: number;
    centerX: number;
    centerZ: number;
    built: boolean;
    hasGrass: boolean;
    meshes: Partial<Record<VegetationSpecies, { mesh: THREE.InstancedMesh; maxCount: number }>>;
  }, includeGrass: boolean): boolean {
    const PATCH_SIZE = 320;
    const x0 = patch.px * PATCH_SIZE;
    const z0 = patch.pz * PATCH_SIZE;
    const x1 = x0 + PATCH_SIZE;
    const z1 = z0 + PATCH_SIZE;

    const cCenter = this.chunks.get(
      `${Math.floor(patch.centerX / this.cs) + this.tx0},${Math.floor(patch.centerZ / this.cs) + this.ty0}`
    );
    if (!cCenter || !cCenter.mask) return false;

    this.disposePatchMeshes(patch);

    type InstanceItem = {
      x: number;
      y: number;
      z: number;
      scale: number;
      yaw: number;
      tiltX: number;
      tiltZ: number;
      color: THREE.Color;
      prio: number;
    };

    const buckets: Record<VegetationSpecies, InstanceItem[]> = {
      conifer: [],
      broadleaf: [],
      birch: [],
      cypress: [],
      cactus: [],
      palm: [],
      shrub: [],
      grass: [],
      rock: [],
    };

    let minY = Infinity;
    let maxY = -Infinity;

    // 1. Trees, cacti, palms, shrubs & boulders inside this 320m x 320m patch (sampled at max 2.2x density)
    const CELL_TREE = 11.4;
    const gxMin = Math.floor(x0 / CELL_TREE) - 1;
    const gxMax = Math.floor(x1 / CELL_TREE) + 1;
    const gzMin = Math.floor(z0 / CELL_TREE) - 1;
    const gzMax = Math.floor(z1 / CELL_TREE) + 1;

    for (let gz = gzMin; gz <= gzMax; gz++) {
      for (let gx = gxMin; gx <= gxMax; gx++) {
        const x = (gx + 0.1 + hash2(gx, gz) * 0.8) * CELL_TREE;
        const z = (gz + 0.1 + hash2(gz + 7919, gx + 104729) * 0.8) * CELL_TREE;
        if (x < x0 || x >= x1 || z < z0 || z >= z1) continue;

        const c = this.chunks.get(`${Math.floor(x / this.cs) + this.tx0},${Math.floor(z / this.cs) + this.ty0}`);
        if (!c || !c.mask) continue;

        const u = clamp((x - (c.x - this.tx0) * this.cs) / this.cs, 0, 0.9999);
        const v = clamp((z - (c.y - this.ty0) * this.cs) / this.cs, 0, 0.9999);
        const biome = c.mask[((v * MASK_SIZE) | 0) * MASK_SIZE + ((u * MASK_SIZE) | 0)] as BiomeCell;
        if (biome === BiomeCell.Excluded) continue;

        const y = this.heightAt(x, z, c);
        if (y === null) continue;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;

        const rawY = c.H ? triH(c.H, u * 255, v * 255) : y;
        const ny = this.estimateNormalY(x, z, y);
        const decision = chooseVegetationAt(gx, gz, x, z, biome, y, ny, this.centerLat, true, this.centerLon, rawY);
        if (!decision || !decision.species || decision.species === 'grass') continue;

        const sink = decision.species === 'rock' ? 0.25 * decision.scale : 0.32 * decision.scale;
        const col = new THREE.Color();
        col.setHSL(0.28 + decision.hueShift, 0.08 + decision.satShift * 0.16, 0.94 + decision.lightShift * 0.18);

        buckets[decision.species].push({
          x,
          y: y - sink,
          z,
          scale: decision.scale,
          yaw: decision.yaw,
          tiltX: decision.tiltX,
          tiltZ: decision.tiltZ,
          color: col,
          prio: hash2(gx * 37 + 11, gz * 53 + 23),
        });
      }
    }

    // 2. Near-field grass & dry desert bunchgrass tufts (only generated for patches near the player)
    if (includeGrass) {
      const CELL_NEAR = 3.5;
      const nGxMin = Math.floor(x0 / CELL_NEAR) - 1;
      const nGxMax = Math.floor(x1 / CELL_NEAR) + 1;
      const nGzMin = Math.floor(z0 / CELL_NEAR) - 1;
      const nGzMax = Math.floor(z1 / CELL_NEAR) + 1;

      for (let gz = nGzMin; gz <= nGzMax; gz++) {
        for (let gx = nGxMin; gx <= nGxMax; gx++) {
          const x = (gx + hash2(gx + 4099, gz + 8191)) * CELL_NEAR;
          const z = (gz + hash2(gz + 12289, gx + 16381)) * CELL_NEAR;
          if (x < x0 || x >= x1 || z < z0 || z >= z1) continue;

          const c = this.chunks.get(`${Math.floor(x / this.cs) + this.tx0},${Math.floor(z / this.cs) + this.ty0}`);
          if (!c || !c.mask) continue;

          const u = clamp((x - (c.x - this.tx0) * this.cs) / this.cs, 0, 0.9999);
          const v = clamp((z - (c.y - this.ty0) * this.cs) / this.cs, 0, 0.9999);
          const biome = c.mask[((v * MASK_SIZE) | 0) * MASK_SIZE + ((u * MASK_SIZE) | 0)] as BiomeCell;
          if (biome === BiomeCell.Excluded || biome === BiomeCell.Rock) continue;

          const r = hash2(gx + 777, gz + 555);
          if (biome === BiomeCell.Forest && r > 0.45) continue;
          if (biome === BiomeCell.Meadow && r > 0.78) continue;
          if (biome === BiomeCell.AridScrub && r > 0.34) continue;

          const y = this.heightAt(x, z, c);
          if (y === null) continue;
          const ny = this.estimateNormalY(x, z, y);
          if (ny < 0.72) continue;

          const rawY = c.H ? triH(c.H, u * 255, v * 255) : y;
          if (rawY <= 0.6 && rawY > -15 && ny > 0.992) continue;

          if (y < minY) minY = y;
          if (y > maxY) maxY = y;

          const col = new THREE.Color();
          const r2 = hash2(gx + 333, gz + 999);
          const hueBase = biome === BiomeCell.AridScrub ? 0.14 : 0.25;
          col.setHSL(hueBase + (r2 - 0.5) * 0.08, 0.12 + r * 0.08, 0.92 + (r2 - 0.5) * 0.12);

          buckets.grass.push({
            x,
            y: y - 0.06,
            z,
            scale: (biome === BiomeCell.AridScrub ? 0.55 : 0.75) + r2 * 0.65,
            yaw: r * Math.PI * 2,
            tiltX: (r - 0.5) * 0.12,
            tiltZ: (r2 - 0.5) * 0.12,
            color: col,
            prio: hash2(gx * 71 + 7, gz * 97 + 13),
          });
        }
      }
    }

    const fallbackY = this.heightAt(patch.centerX, patch.centerZ, cCenter) ?? this.player.pos.y;
    const midY = minY <= maxY ? (minY + maxY) * 0.5 + 4 : fallbackY + 4;
    const halfSpanY = minY <= maxY ? (maxY - minY) * 0.5 : 20;
    const ratio = clamp(this.vegDensity / 2.2, 0.12, 1.0);
    const boundSphere = new THREE.Sphere(
      new THREE.Vector3(patch.centerX, midY, patch.centerZ),
      Math.hypot(PATCH_SIZE * 0.72, halfSpanY) + 18
    );

    for (const sp of Object.keys(buckets) as VegetationSpecies[]) {
      const list = buckets[sp];
      if (!list.length) continue;

      list.sort((a, b) => a.prio - b.prio);

      const mesh = new THREE.InstancedMesh(this.vegGeos[sp], this.vegMats[sp], list.length);
      for (let k = 0; k < list.length; k++) {
        const item = list[k];
        this._pos.set(item.x, item.y, item.z);
        this._euler.set(item.tiltX, item.yaw, item.tiltZ);
        this._quat.setFromEuler(this._euler);
        this._scale.setScalar(item.scale);
        this._mat4.compose(this._pos, this._quat, this._scale);
        mesh.setMatrixAt(k, this._mat4);
        mesh.setColorAt(k, item.color);
      }

      mesh.instanceMatrix.needsUpdate = true;
      if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
      mesh.boundingSphere = boundSphere.clone();
      mesh.frustumCulled = true;
      mesh.castShadow = sp === 'grass' ? false : sp === 'shrub' ? this.castShrubShadows : true;
      mesh.receiveShadow = true;
      mesh.count = Math.min(list.length, Math.max(0, Math.round(list.length * ratio)));

      this.vegGroup.add(mesh);
      patch.meshes[sp] = { mesh, maxCount: list.length };
    }

    patch.built = true;
    patch.hasGrass = includeGrass;
    return true;
  }

  private updateVegetationPatches(): void {
    const px0 = this.player.pos.x;
    const pz0 = this.player.pos.z;
    const moved = Math.hypot(px0 - this.lastVegScanPos[0], pz0 - this.lastVegScanPos[1]);
    if (!this.vegScanPending && moved < 18) return;
    this.lastVegScanPos = [px0, pz0];

    const PATCH_SIZE = 320;
    const RAD_TREE = 760;
    const RAD_KEEP = RAD_TREE + PATCH_SIZE * 1.4;
    const RAD_GRASS_BUILD = 340;
    const RAD_GRASS_VIS = 240;

    const ppx = Math.floor(px0 / PATCH_SIZE);
    const ppz = Math.floor(pz0 / PATCH_SIZE);
    const pRad = Math.ceil(RAD_TREE / PATCH_SIZE);

    const needed: Array<{ key: string; d2: number; wantGrass: boolean }> = [];
    for (let dz = -pRad; dz <= pRad; dz++) {
      for (let dx = -pRad; dx <= pRad; dx++) {
        const px = ppx + dx;
        const pz = ppz + dz;
        const cx = (px + 0.5) * PATCH_SIZE;
        const cz = (pz + 0.5) * PATCH_SIZE;
        const d2 = (cx - px0) ** 2 + (cz - pz0) ** 2;
        if (d2 > (RAD_TREE + PATCH_SIZE * 0.72) ** 2) continue;

        const key = `${px},${pz}`;
        let patch = this.vegPatches.get(key);
        if (!patch) {
          patch = { px, pz, centerX: cx, centerZ: cz, built: false, hasGrass: false, meshes: {} };
          this.vegPatches.set(key, patch);
        }

        const wantGrass = d2 <= RAD_GRASS_BUILD ** 2;
        const nearGrass = d2 <= RAD_GRASS_VIS ** 2;

        for (const sp of Object.keys(patch.meshes) as VegetationSpecies[]) {
          const entry = patch.meshes[sp];
          if (!entry) continue;
          if (sp === 'grass') entry.mesh.visible = nearGrass;
          else if (sp === 'shrub') entry.mesh.visible = d2 <= 440 ** 2;
          else if (sp === 'rock') entry.mesh.visible = d2 <= 480 ** 2;
          else if (sp === 'cactus') entry.mesh.visible = d2 <= 520 ** 2;
        }

        if (!patch.built || (wantGrass && !patch.hasGrass)) {
          needed.push({ key, d2, wantGrass });
        }
      }
    }

    let builtCount = 0;
    if (needed.length) {
      needed.sort((a, b) => a.d2 - b.d2);
      for (const item of needed) {
        if (builtCount >= 2) break;
        const patch = this.vegPatches.get(item.key);
        if (!patch) continue;
        if (this.buildVegPatch(patch, item.wantGrass)) {
          builtCount++;
        }
      }
    }
    this.vegScanPending = needed.length > builtCount;

    let removed = false;
    for (const [key, patch] of this.vegPatches.entries()) {
      const d2 = (patch.centerX - px0) ** 2 + (patch.centerZ - pz0) ** 2;
      if (d2 > RAD_KEEP ** 2) {
        this.disposePatchMeshes(patch);
        this.vegPatches.delete(key);
        removed = true;
      }
    }

    if (builtCount > 0 || removed) {
      let total = 0;
      for (const patch of this.vegPatches.values()) {
        for (const sp of Object.keys(patch.meshes) as VegetationSpecies[]) {
          const entry = patch.meshes[sp];
          if (entry && entry.mesh.visible) total += entry.mesh.count;
        }
      }
      this.totalVegCount = total;
    }
  }

  // ---- Chunk Streaming & OSM ----

  private wantLod(c: ChunkData): number {
    const p = this.pChunk();
    const d = Math.max(Math.abs(c.x - p[0]), Math.abs(c.y - p[1]));
    if (d <= 1 || (c.lod === 2 && d <= 2)) return 2;
    return d <= 3 || (c.lod === 1 && d <= 4) ? 1 : 0;
  }

  private killObj(o: THREE.Object3D | null | undefined): void {
    if (!o) return;
    this.world.remove(o);
    const mesh = o as THREE.Mesh;
    if (mesh.geometry) mesh.geometry.dispose();
    if (mesh.material) {
      const mat = mesh.material as THREE.MeshLambertMaterial;
      if (mat.map) mat.map.dispose();
      mat.dispose();
    }
  }

  private disposeChunk(c: ChunkData): void {
    c.dead = true;
    this.killObj(c.mesh);
    this.killObj(c.roads);
    this.killObj(c.bld);
    this.chunks.delete(`${c.x},${c.y}`);
  }

  private async getElev(c: ChunkData): Promise<Float32Array> {
    const im = await this.fetchImage(`https://s3.amazonaws.com/elevation-tiles-prod/terrarium/${ZOOM}/${c.x}/${c.y}.png`);
    const H = new Float32Array(TILE_RES * TILE_RES);
    if (!im) return H;
    const cv = document.createElement('canvas');
    cv.width = cv.height = TILE_RES;
    const ctx = cv.getContext('2d')!;
    ctx.drawImage(im, 0, 0);
    const d = ctx.getImageData(0, 0, TILE_RES, TILE_RES).data;
    for (let k = 0; k < TILE_RES * TILE_RES; k++) {
      H[k] = d[k * 4] * 256 + d[k * 4 + 1] + d[k * 4 + 2] / 256 - 32768;
    }
    return sanitizeElevationGrid(H, TILE_RES);
  }

  private async buildChunk(c: ChunkData): Promise<void> {
    const g = this.gen;
    const lod = this.wantLod(c);
    let newlyElevated = false;
    if (!c.H) {
      const H = await this.getElev(c);
      if (c.dead || g !== this.gen) return;
      c.H = H;
      this.prepChunk(c);
      newlyElevated = true;
    }

    const IS = [1, 2, 4][lod];
    const iz = ZOOM + [0, 1, 2][lod];
    const S = IS * TILE_RES;
    const cv = document.createElement('canvas');
    cv.width = cv.height = S;
    const cx = cv.getContext('2d')!;
    cx.fillStyle = '#3d4a32';
    cx.fillRect(0, 0, S, S);

    await Promise.all(
      Array.from({ length: IS * IS }, (_, k) => {
        const a = k % IS;
        const b = (k / IS) | 0;
        return this.fetchImage(
          `https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/${iz}/${c.y * IS + b}/${c.x * IS + a}`
        ).then((im) => {
          if (im) cx.drawImage(im, a * TILE_RES, b * TILE_RES);
        });
      })
    );

    if (c.dead || g !== this.gen) return;

    let mask: Uint8Array | null = null;
    if (lod === 2) {
      const mc = document.createElement('canvas');
      mc.width = mc.height = MASK_SIZE;
      const mx = mc.getContext('2d')!;
      mx.drawImage(cv, 0, 0, MASK_SIZE, MASK_SIZE);
      const d = mx.getImageData(0, 0, MASK_SIZE, MASK_SIZE).data;
      mask = computeBiomeMaskFromImageData(d, MASK_SIZE);
    }

    const tex = new THREE.CanvasTexture(cv);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = Math.min(this.texAnisotropy, this.renderer.capabilities.getMaxAnisotropy());
    const K = [33, 65, 193][lod];
    const Hm = new Float32Array(K * K);
    this.killObj(c.mesh);
    const prevLod = c.lod;
    c.lod = lod;
    c.mesh = new THREE.Mesh(this.chunkGeo(c, K, Hm), this.terrainMaterial(tex));
    c.mesh.castShadow = true;
    c.mesh.receiveShadow = true;
    c.Hm = Hm;
    c.K = K;
    this.world.add(c.mesh);
    c.mask = mask;
    if (lod === 2) {
      this.invalidatePatchesForChunk(c);
    }

    // Re-stitch already-meshed neighbors whenever new DEM data arrives or LOD changes so borders & T-junctions stay watertight
    if (newlyElevated || prevLod !== lod) {
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          if (dx === 0 && dy === 0) continue;
          const nb = this.chunks.get(`${c.x + dx},${c.y + dy}`);
          if (nb && nb.mesh && nb.H2) {
            this.regeo(nb, false);
          }
        }
      }
    }

    if (lod === 2) {
      if (this.osmEnabled && !c.osm) {
        c.osm = 1;
        this.osmQ.push(c);
        this.osmPump();
      }
    } else {
      this.killObj(c.roads);
      this.killObj(c.bld);
      c.roads = c.bld = null;
      c.osm = 0;
    }
  }

  private enqueue(c: ChunkData): void {
    if (c.pending) return;
    c.pending = true;
    this.queue.push(c);
    this.pump();
  }

  private pump(): void {
    while (this.activeDownloads < 2 && this.queue.length) {
      const p = this.pChunk();
      const dist = (ch: ChunkData) => Math.max(Math.abs(ch.x - p[0]), Math.abs(ch.y - p[1]));
      this.queue.sort((a, b) => dist(a) - dist(b));
      const c = this.queue.shift()!;
      if (c.dead) continue;
      this.activeDownloads++;
      this.buildChunk(c)
        .catch(() => {})
        .finally(() => {
          this.activeDownloads--;
          c.pending = false;
          if (!c.dead && c.lod !== this.wantLod(c)) this.enqueue(c);
          this.pump();
        });
    }
  }

  private updateChunks(): void {
    const p = this.pChunk();
    for (const c of [...this.chunks.values()]) {
      if (Math.max(Math.abs(c.x - p[0]), Math.abs(c.y - p[1])) > this.drawDist + 1) {
        this.disposeChunk(c);
      }
    }
    for (let dy = -this.drawDist; dy <= this.drawDist; dy++) {
      for (let dx = -this.drawDist; dx <= this.drawDist; dx++) {
        const x = p[0] + dx;
        const y = p[1] + dy;
        const key = `${x},${y}`;
        let c = this.chunks.get(key);
        if (!c) {
          c = { x, y, lod: -1, H: null };
          this.chunks.set(key, c);
        }
        if (c.lod !== this.wantLod(c)) this.enqueue(c);
      }
    }
  }

  private async osmPump(): Promise<void> {
    if (this.osmBusy) return;
    this.osmBusy = true;
    while (this.osmQ.length && !this.disposed) {
      const c = this.osmQ.shift()!;
      if (c.dead || c.lod !== 2) {
        c.osm = 0;
        continue;
      }
      try {
        await this.osmChunk(c);
      } catch {
        c.osm = 0;
        c.fails = (c.fails || 0) + 1;
        if (c.fails < 2) {
          c.osm = 1;
          this.osmQ.push(c);
        }
        await new Promise((r) => setTimeout(r, 6000));
      }
      await new Promise((r) => setTimeout(r, 1200));
    }
    this.osmBusy = false;
  }

  private async osmChunk(c: ChunkData): Promise<void> {
    const bb = [tileLat(c.y + 1), tileLon(c.x), tileLat(c.y), tileLon(c.x + 1)].join(',');
    const q = `[out:json][timeout:60];(way["highway"~"^(${Object.keys(ROAD_WIDTHS).join('|')})$"](${bb});way["waterway"~"^(river|stream|canal|riverbank)$"](${bb});way["natural"="water"](${bb});way["landuse"~"^(reservoir|basin)$"](${bb});way["building"](${bb}););out geom;`;
    let js: { elements: Array<{ id: number; type: string; tags?: Record<string, string>; geometry?: Array<{ lat: number; lon: number }> }> } | null = null;
    for (const url of ['https://overpass-api.de/api/interpreter', 'https://overpass.kumi.systems/api/interpreter']) {
      try {
        const r = await fetch(url, {
          method: 'POST',
          headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
          body: 'data=' + encodeURIComponent(q),
        });
        if (r.ok) {
          js = await r.json();
          break;
        }
      } catch {
        // try mirror
      }
    }
    if (!js) throw new Error('overpass');
    if (c.dead || c.lod !== 2) return;

    if (this.canyonCarve > 0 && !c.carved) {
      const rv = js.elements.filter((e) => e.type === 'way' && e.geometry && e.tags && WATER_WIDTHS[e.tags.waterway]) as Array<{
        tags: Record<string, string>;
        geometry: Array<{ lat: number; lon: number }>;
      }>;
      if (rv.length) {
        this.carveChunk(c, rv, this.canyonCarve);
        this.regeo(c);
        for (let dy = -1; dy <= 1; dy++) {
          for (let dx = -1; dx <= 1; dx++) {
            if (dx === 0 && dy === 0) continue;
            const nb = this.chunks.get(`${c.x + dx},${c.y + dy}`);
            if (nb && nb.mesh && nb.H2) {
              this.regeo(nb, false);
            }
          }
        }
      }
    }

    const ox = (c.x - this.tx0) * this.cs;
    const oz = (c.y - this.ty0) * this.cs;
    const origin = { tx0: this.tx0, ty0: this.ty0, cs: this.cs };
    const rp: number[] = [];
    const rc: number[] = [];
    const bp: number[] = [];
    const bcol: number[] = [];
    let waterMasked = false;
    const hA = (x: number, z: number) => this.heightAt(x, z, c) ?? 0;

    const excludePoly = (pts: Array<[number, number]>, widthM: number) => {
      if (!c.mask) return;
      const radUv = (widthM * 0.65) / this.cs;
      for (let i = 0; i < pts.length - 1; i++) {
        const u0 = (pts[i][0] - ox) / this.cs;
        const v0 = (pts[i][1] - oz) / this.cs;
        const u1 = (pts[i + 1][0] - ox) / this.cs;
        const v1 = (pts[i + 1][1] - oz) / this.cs;
        excludeSegmentOnMask(c.mask, u0, v0, u1, v1, radUv, MASK_SIZE);
      }
    };

    const ribbon = (pts: Array<[number, number]>, w: number, lift: number, cl: THREE.Color) => {
      excludePoly(pts, w + 4);
      const P: Array<[number, number]> = [];
      for (let i = 0; i < pts.length - 1; i++) {
        const [ax, az] = pts[i];
        const [bx, bz] = pts[i + 1];
        const k = Math.max(1, Math.ceil(Math.hypot(bx - ax, bz - az) / 15));
        for (let s = 0; s < k; s++) P.push([ax + ((bx - ax) * s) / k, az + ((bz - az) * s) / k]);
      }
      P.push(pts[pts.length - 1]);
      const E = P.map((p, i) => {
        const p0 = P[Math.max(i - 1, 0)];
        const p1 = P[Math.min(i + 1, P.length - 1)];
        let dx = p1[0] - p0[0];
        let dz = p1[1] - p0[1];
        const l = Math.hypot(dx, dz) || 1;
        dx /= l;
        dz /= l;
        return [
          [p[0] - (dz * w) / 2, p[1] + (dx * w) / 2],
          [p[0] + (dz * w) / 2, p[1] - (dx * w) / 2],
        ] as [[number, number], [number, number]];
      });
      const v = ([x, z]: [number, number]) => {
        rp.push(x, hA(x, z) + lift, z);
        rc.push(cl.r, cl.g, cl.b);
      };
      for (let i = 0; i < E.length - 1; i++) {
        const [a, b] = E[i];
        const [cc, e] = E[i + 1];
        v(a); v(b); v(cc); v(b); v(e); v(cc);
      }
    };

    const tri = (a: [number, number, number], b: [number, number, number], cc: [number, number, number], cl: THREE.Color) => {
      bp.push(...a, ...b, ...cc);
      for (let i = 0; i < 3; i++) bcol.push(cl.r, cl.g, cl.b);
    };

    for (const el of js.elements) {
      if (el.type !== 'way' || !el.geometry || el.geometry.length < 2) continue;
      const t = el.tags || {};
      const pts = el.geometry.map((g) => toXZ(g.lat, g.lon, origin));

      if (t.natural === 'water' || t.waterway === 'riverbank' || t.landuse === 'reservoir' || t.landuse === 'basin') {
        if (c.mask && pts.length >= 3) {
          const uvPts = pts.map(([x, z]) => [(x - ox) / this.cs, (z - oz) / this.cs] as [number, number]);
          excludePolygonOnMask(c.mask, uvPts, MASK_SIZE);
          excludePoly(pts, 12);
          waterMasked = true;
        }
      } else if (t.building) {
        if (pts.length < 4) continue;
        const poly = pts.slice(0, -1);
        const cxm = poly.reduce((s, p) => s + p[0], 0) / poly.length;
        const czm = poly.reduce((s, p) => s + p[1], 0) / poly.length;
        if (cxm < ox || cxm >= ox + this.cs || czm < oz || czm >= oz + this.cs) continue;
        excludePoly(pts, 12);

        const hs = poly.map(([x, z]) => hA(x, z));
        const lo = Math.min(...hs) - 1;
        const top = Math.max(...hs) + (parseFloat(t['building:levels']) * 3 || parseFloat(t.height) || 6);
        const wc = new THREE.Color().setHSL(0.08 + (el.id % 7) * 0.01, 0.15, 0.6 + (el.id % 5) * 0.05);
        const rf = new THREE.Color(0x7a3b2e);
        for (let i = 0; i < poly.length; i++) {
          const [ax, az] = poly[i];
          const [bx, bz] = poly[(i + 1) % poly.length];
          tri([ax, lo, az], [bx, lo, bz], [ax, top, az], wc);
          tri([bx, lo, bz], [bx, top, bz], [ax, top, az], wc);
        }
        const shapePts = poly.map(([x, z]) => new THREE.Vector2(x, z));
        const triangles = THREE.ShapeUtils.triangulateShape(shapePts, []);
        for (const f of triangles) {
          tri(
            [poly[f[0]][0], top, poly[f[0]][1]],
            [poly[f[1]][0], top, poly[f[1]][1]],
            [poly[f[2]][0], top, poly[f[2]][1]],
            rf
          );
        }
      } else if (t.highway && ROAD_WIDTHS[t.highway]) {
        ribbon(pts, ROAD_WIDTHS[t.highway], 0.6, new THREE.Color(t.highway === 'track' ? 0x6b5a45 : 0x33353a));
      } else if (t.waterway && WATER_WIDTHS[t.waterway]) {
        ribbon(pts, WATER_WIDTHS[t.waterway], 0.4, new THREE.Color(0x3a6ea5));
        waterMasked = true;
      }
    }

    const mk = (p: number[], cl: number[], castShadow: boolean) => {
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(p, 3));
      g.setAttribute('color', new THREE.Float32BufferAttribute(cl, 3));
      g.computeVertexNormals();
      const m = new THREE.Mesh(
        g,
        new THREE.MeshLambertMaterial({
          vertexColors: true,
          side: THREE.DoubleSide,
          polygonOffset: true,
          polygonOffsetFactor: -4,
          polygonOffsetUnits: -4,
        })
      );
      m.castShadow = castShadow;
      m.receiveShadow = true;
      this.world.add(m);
      return m;
    };

    if (rp.length) c.roads = mk(rp, rc, false);
    if (bp.length) c.bld = mk(bp, bcol, true);
    if (rp.length || bp.length || c.carved || waterMasked) {
      this.invalidatePatchesForChunk(c);
    }
  }

  private async load(lat: number, lon: number): Promise<void> {
    this.ready = false;
    this.gen++;
    document.body.setAttribute('data-state', 'loading');
    this.statusText = 'Loading terrain...';
    this.emitHud(true);

    for (const c of [...this.chunks.values()]) this.disposeChunk(c);
    this.queue.length = 0;
    this.osmQ.length = 0;
    this.clearVegetationPatches();
    this.centerLat = lat;
    this.centerLon = lon;
    if (this.clockMode === 'realtime') {
      this.dateMs = Date.now();
      this.dateIso = formatIsoDateUtc(this.dateMs);
      this.timeHours = utcMsToLocalSolarHours(this.dateMs, lon);
    } else {
      this.dateMs = localDateAndSolarHoursToUtcMs(this.dateIso, this.timeHours, lon);
    }
    this.applyAtmosphere();

    const { fx, fy, mpp, cs } = latLonToTileFloat(lat, lon);
    this.tx0 = Math.floor(fx);
    this.ty0 = Math.floor(fy);
    this.mpp = mpp;
    this.cs = cs;

    const c0: ChunkData = { x: this.tx0, y: this.ty0, lod: -1, H: null };
    this.chunks.set(`${this.tx0},${this.ty0}`, c0);
    const g = this.gen;
    c0.H = await this.getElev(c0);
    if (g !== this.gen || this.disposed) return;

    this.prepChunk(c0);
    const sx = (fx - this.tx0) * this.cs;
    const sz = (fy - this.ty0) * this.cs;
    const startH = this.heightAt(sx, sz, c0) ?? 100;
    this.player.pos.set(sx, startH + EYE_HEIGHT + 1.5, sz);
    this.player.vy = 0;

    // Face downhill/open vista if spawned on a sloped ridge
    const step = 18;
    const hx1 = this.heightAt(sx + step, sz, c0) ?? startH;
    const hx0 = this.heightAt(sx - step, sz, c0) ?? startH;
    const hz1 = this.heightAt(sx, sz + step, c0) ?? startH;
    const hz0 = this.heightAt(sx, sz - step, c0) ?? startH;
    const gx = hx0 - hx1; // downhill vector x
    const gz = hz0 - hz1; // downhill vector z
    if (Math.hypot(gx, gz) > 1.2) {
      this.player.yaw = Math.atan2(-gx, -gz);
    }
    this.player.pitch = -0.08;

    this.ready = true;
    this.lastPK = '';
    this.updateChunks();
    document.body.setAttribute('data-state', 'ready');
    this.statusText = 'Streaming imagery...';
    this.emitHud(true);
  }

  // ---- Frame Loop ----

  private scheduleNextTick(): void {
    if (this.disposed) return;
    if (this.isSoftwareGl) {
      this.afterDraw(() => this.tick());
    } else {
      this.animId = requestAnimationFrame(() => this.tick());
    }
  }

  private afterDraw(cb: () => void): void {
    if (this.disposed) return;
    const gl = this.renderer.getContext() as WebGL2RenderingContext;
    if (gl && typeof gl.fenceSync === 'function') {
      const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
      gl.flush();
      const poll = () => {
        if (this.disposed) return;
        const state = sync && gl.getSyncParameter(sync, gl.SYNC_STATUS);
        if (state === gl.UNSIGNALED) {
          this.animId = window.setTimeout(poll, 5);
        } else {
          if (sync) gl.deleteSync(sync);
          this.animId = window.setTimeout(cb, 80);
        }
      };
      this.animId = window.setTimeout(poll, 5);
    } else {
      this.animId = window.setTimeout(cb, 80);
    }
  }

  private tick(): void {
    if (this.disposed) return;
    const now = performance.now();
    const dt = Math.min((now - this.lastTime) / 1000, 0.08);
    this.lastTime = now;

    this.foliageUniforms.uTime.value = now * 0.001;
    this.starUniforms.uTime.value = now * 0.001;

    if (this.clockMode === 'realtime') {
      this.dateMs = Date.now();
      this.dateIso = formatIsoDateUtc(this.dateMs);
      this.applyAtmosphere();
    } else if (this.timeSpeed > 0) {
      this.dateMs += dt * this.timeSpeed * 60_000;
      this.dateIso = formatIsoDateUtc(this.dateMs);
      this.applyAtmosphere();
    }

    if (this.ready) {
      const sp = this.player.fly
        ? this.keys.ShiftLeft || this.keys.ShiftRight
          ? 1500
          : 150
        : this.keys.ShiftLeft || this.keys.ShiftRight
          ? 10
          : 4.5;
      const f = (this.keys.KeyW || this.keys.ArrowUp ? 1 : 0) - (this.keys.KeyS || this.keys.ArrowDown ? 1 : 0);
      const s = (this.keys.KeyD || this.keys.ArrowRight ? 1 : 0) - (this.keys.KeyA || this.keys.ArrowLeft ? 1 : 0);
      const sy = Math.sin(this.player.yaw);
      const cy = Math.cos(this.player.yaw);
      let dx = -sy * f + cy * s;
      let dz = -cy * f - sy * s;

      if (this.player.fly) {
        const cp = Math.cos(this.player.pitch);
        dx *= cp;
        dz *= cp;
        this.player.pos.y += Math.sin(this.player.pitch) * f * sp * dt;
      }
      this.player.pos.x += dx * sp * dt;
      this.player.pos.z += dz * sp * dt;

      const gh = this.heightAt(this.player.pos.x, this.player.pos.z);
      if (gh !== null) {
        if (this.player.fly) {
          this.player.pos.y = Math.max(this.player.pos.y, gh + EYE_HEIGHT);
        } else {
          this.player.vy -= 22 * dt;
          this.player.pos.y += this.player.vy * dt;
          if (this.player.pos.y <= gh + EYE_HEIGHT) {
            this.player.pos.y = gh + EYE_HEIGHT;
            this.player.vy = 0;
            if (this.keys.Space) this.player.vy = 7.5;
          }
        }
      }

      const pk = this.pChunk().join(',');
      if (pk !== this.lastPK || now - this.lastChunkUpd > 3000) {
        this.lastPK = pk;
        this.lastChunkUpd = now;
        this.updateChunks();
      }

      this.updateVegetationPatches();

      this.camera.position.copy(this.player.pos);
      this.camera.rotation.set(this.player.pitch, this.player.yaw, 0);
      this.celestialGroup.position.copy(this.player.pos);
      if (!this.isSoftwareGl && this.shadowsEnabled) {
        this.updateSunShadowFrustum();
      }

      if (this.particleSystem) {
        const positions = this.particleSystem.geometry.attributes.position.array as Float32Array;
        const fallSpeed = this.weather === 'snow' ? 12 : 55;
        for (let i = 1; i < positions.length; i += 3) {
          positions[i] -= dt * fallSpeed;
          if (positions[i] < -20) positions[i] = 120;
        }
        this.particleSystem.geometry.attributes.position.needsUpdate = true;
        this.particleSystem.position.copy(this.player.pos);
      }

      this.statusText = this.queue.length + this.activeDownloads > 0 ? 'Streaming terrain...' : 'Ready';
      if (now - this.lastHudEmit > 125) {
        this.emitHud(false);
        this.lastHudEmit = now;
      }
    }

    this.renderer.render(this.scene, this.camera);
    this.scheduleNextTick();
  }

  private emitHud(force: boolean): void {
    if (!force && this.disposed) return;
    const [lat, lon] = toLL(this.player.pos.x, this.player.pos.z, {
      tx0: this.tx0,
      ty0: this.ty0,
      cs: this.cs,
    });
    this.onHudUpdate({
      lat,
      lon,
      alt: this.player.pos.y - EYE_HEIGHT,
      mode: this.player.fly ? 'FLY' : 'WALK',
      chunks: this.chunks.size,
      loading: this.queue.length + this.activeDownloads,
      osmQueue: this.osmQ.length,
      vegCount: this.totalVegCount,
      timeHours: this.timeHours,
      dateIso: this.dateIso,
      clockMode: this.clockMode,
      moonPhaseName: this.atmState.moonPhaseName,
      moonIllumination: this.atmState.moonIllumination,
      moonAltitudeDeg: this.atmState.moonElevationDeg,
      lstHours: this.atmState.lstHours,
      status: this.statusText,
      ready: this.ready,
      pointerLocked: this.pointerLocked,
    });
  }

  public dispose(): void {
    this.disposed = true;
    cancelAnimationFrame(this.animId);
    clearTimeout(this.animId);
    this.unbindEvents();
    for (const c of [...this.chunks.values()]) this.disposeChunk(c);
    this.clearVegetationPatches();
    for (const g of Object.values(this.vegGeos)) g.dispose();
    for (const m of Object.values(this.vegMats)) {
      if (Array.isArray(m)) m.forEach((sub) => sub.dispose());
      else m.dispose();
    }
    this.vegTextures.forEach((t) => t.dispose());
    this.noiseTex.dispose();
    this.skyMesh.geometry.dispose();
    (this.skyMesh.material as THREE.ShaderMaterial).dispose();
    this.moonMesh.geometry.dispose();
    (this.moonMesh.material as THREE.ShaderMaterial).dispose();
    this.starPoints.geometry.dispose();
    (this.starPoints.material as THREE.ShaderMaterial).dispose();
    this.constellationLines.geometry.dispose();
    (this.constellationLines.material as THREE.ShaderMaterial).dispose();
    for (const s of this.constellationSprites) {
      const mat = s.sprite.material as THREE.SpriteMaterial;
      mat.map?.dispose();
      mat.dispose();
    }
    if (this.particleSystem) {
      this.particleSystem.geometry.dispose();
      const oldMat = this.particleSystem.material as THREE.PointsMaterial;
      oldMat.map?.dispose();
      oldMat.dispose();
    }
    if (this.audioCtx) this.audioCtx.close();
    this.renderer.dispose();
    this.renderer.domElement.remove();
  }
}
