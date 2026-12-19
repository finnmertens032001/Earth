import * as THREE from 'three';
import {
  applyReliefBoost,
  bicubicH,
  buildWatertightTerrainIndices,
  clamp,
  computeZoomFactor,
  DEFAULT_FOV_DEG,
  hash2,
  horizontalViewConeMetrics,
  isPointInHorizontalViewCone,
  latLonToTileFloat,
  MAX_FOV_DEG,
  MIN_FOV_DEG,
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
  excludePolygonWithHolesOnMask,
  excludeSegmentOnMask,
  MASK_SIZE,
  VegetationSpecies,
} from './vegetationRules';
import {
  bakeNaturalGroundWithMaskAsync,
  getActiveGroundBakeCount,
  HEIGHT_DEFAULT_PAD,
  MACRO_DEFAULT_PAD,
  MACRO_TEXELS_PER_CHUNK,
  MACRO_ZOOM,
  MASK_DEFAULT_PAD,
} from './groundBake';
import {
  buildSmoothWaterTextureData,
  buildWaterBandMask,
  detectWaterFallbackMask,
  fetchAndRasterizeChunkVectorWater,
  isFlatPlateauAdjacentToWater,
  WATER_TEXTURE_PAD,
  WaterBandCell,
} from './waterMask';
import { validateFallbackWaterMask } from './waterValidator';
import {
  computeChunkRockinessField,
  getRockLayerIndex,
  loadRockTextureArrayData,
  ROCK_PHOTO_LAYER_COUNT,
  ROCK_TINT_CONFIGS,
} from './rockLibrary';
import {
  assembleClipmapHeightGrid,
  computeShadowClipmapBounds,
  patchLightsFragmentBeginForShadowClipmap,
  SHADOW_CLIPMAP_HALF_EXTENT_M,
  SHADOW_CLIPMAP_SIZE,
  SHADOW_CLIPMAP_SPAN_M,
  shouldRecomputeShadowClipmap,
  type ChunkHeightSource,
} from './shadowClipmap';
import type {
  ShadowClipmapWorkerRequest,
  ShadowClipmapWorkerResponse,
} from './shadowClipmapWorker';
import {
  appendRiverRibbonToBuffers,
  BBox2D,
  bboxOverlaps,
  buildLakeGeometry,
  buildWaterBufferGeometry,
  buildWaterPolygonsFromOsmElement,
  buildWaterwaySamples,
  carveWaterIntoElevationGrid,
  computeFlatLakeElevation,
  createOceanClipmapGeometry,
  createOceanShaderMaterial,
  createRiverLakeWaterMaterial,
  createWaterNormalTexture,
  DemWaterType,
  detectDemWaterGrid,
  distanceToPolygonBoundary,
  distanceToPolyline,
  getWaterwayExclusionHalfWidth,
  OceanDataChunkInput,
  OceanUniforms,
  OsmElementLike,
  pointInPolygonWithHoles,
  resolveWaterwayWidth,
  updateOceanDataTexture,
  WATER_WIDTH_CONFIG,
  WaterMaterialUniforms,
  WaterMeshBuffers,
  WaterPolygon,
  WaterwayFeature,
} from './water';
import type {
  OceanWorkerBuildRequest,
  OceanWorkerBuildResponse,
  OceanWorkerChunkPayload,
} from './oceanDataWorker';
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
  CLOUD_QUALITY_PRESETS,
  CLOUD_REGIME_PRESETS,
  computeAtmosphereState,
  computeCloudLayerBounds,
  computeCloudLightingState,
  computeCloudWindVector,
  createEmptyAtmosphereState,
  formatIsoDateUtc,
  localDateAndSolarHoursToUtcMs,
  QUALITY_PRESETS,
  TIME_PRESET_HOURS,
  utcMsToLocalSolarHours,
  type AtmosphereState,
  type CloudQualityId,
  type CloudRegimeId,
  type QualityMode,
  type QualityPresetId,
  type SkyClockMode,
  type TimePresetId,
  type WeatherType,
} from './atmosphere';
import {
  buildCloudBlueNoise2D,
  buildCloudDetailVolume3D,
  buildCloudShapeVolume3D,
  buildCloudWeatherMap2D,
} from './cloudNoise';
import {
  buildStarCatalogBuffers,
  type BuiltConstellationLabel,
} from './starCatalog';
import {
  computeDynamicShadowFrustum,
  computeDynamicVegDistances,
  createDynamicPerfState,
  isPatchInShadowBounds,
  stepDynamicPerfGovernor,
  type DynamicPerfState,
  type DynamicShadowFrustum,
  type DynamicVegDistances,
} from './drawDistance';
import {
  computeChunkTexConfig,
  getMaxTextureUpgrades,
  shouldDowngradeChunkTextures,
  shouldPauseTextureUpgrades,
  TextureUpgradeQueue,
  type TextureUpgradeEntry,
} from './textureLod';

import {
  createAutoQualityState,
  formatAutoQualityLabel,
  getAutoQualityConfig,
  readBrowserMemoryBudget,
  selectFarthestKeysToEvict,
  stepAutoQualityGovernor,
  type AutoQualityLevelConfig,
  type AutoQualityState,
  type MemoryBudget,
} from './qualityGovernor';

export type { CloudQualityId, CloudRegimeId, QualityMode, QualityPresetId, SkyClockMode, TimePresetId, WeatherType };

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
  moonAzimuthDeg: number;
  moonParallacticAngleDeg: number;
  moonAngularDiamDeg: number;
  horizonDipDeg: number;
  lstHours: number;
  visiblePlanets: string[];
  cloudBaseM: number;
  cloudTopM: number;
  cloudCirrusM: number;
  status: string;
  ready: boolean;
  pointerLocked: boolean;
  maskDebug: boolean;
  /** 0 = off, 1 = biomes/water origin, 2 = rockiness, 3 = rock type, 4 = shadow clipmap */
  maskDebugMode: number;
  fovDeg: number;
  perfDebug: boolean;
  frameMs: number;
  drawCalls: number;
  triangles: number;
  texturesInMemory: number;
  texUpgradesInFlight: number;
  texUpgradesQueued: number;
  activeBakes: number;
  tileDownloadsInFlight: number;
  qualityMode: QualityMode;
  autoQualityLevel: number;
  autoQualityLabel: string;
  memoryBudgetLow: boolean;
  chunkTexturesResident: number;
  chunkTexturesCap: number;
  vegPatchesResident: number;
  vegPatchesCap: number;
  waterTrusted: number;
  waterConnected: number;
  waterKept: number;
  waterRejected: number;
  waterValidatorMs: number;
  shadowClipmapMs: number;
  shadowClipmapCount: number;
  shadowFrustumRadius: number;
}

export interface EngineInitialConfig {
  coords: string;
  drawDist: number;
  osmEnabled: boolean;
  naturalGround?: boolean;
  renderScale: number;
  reliefBoost: number;
  canyonCarve: number;
  vegDensity: number;
  qualityMode?: QualityMode;
  qualityPreset: QualityPresetId;
  shadowsEnabled: boolean;
  timeHours: number;
  dateIso: string;
  clockMode: SkyClockMode;
  timeSpeed: number;
  constellationsEnabled: boolean;
  milkyWayIntensity?: number;
  moonClarityAid?: boolean;
  weather: WeatherType;
  audioEnabled: boolean;
  cloudRegime?: CloudRegimeId;
  cloudCoverage?: number;
  cloudAltitudeOffsetM?: number;
  cloudWindSpeedMps?: number;
  cloudWindDirDeg?: number;
  cloudEvolutionSpeed?: number;
  cloudGodRays?: boolean;
  cloudQuality?: CloudQualityId;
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
  satCanvas?: HTMLCanvasElement | null;
  satTex?: THREE.CanvasTexture | null;
  natTex?: THREE.CanvasTexture | null;
  roads?: THREE.Mesh | null;
  water?: THREE.Mesh | null;
  bld?: THREE.Mesh | null;
  mask?: Uint8Array | null;
  rawMask?: Uint8Array | null;
  naturalMask?: Uint8Array | null;
  natNeighborKey?: number;
  natRefreshing?: boolean;
  maskTex?: THREE.DataTexture | null;
  waterBinaryMask?: Uint8Array | null;
  waterOriginMask?: Uint8Array | null;
  waterOriginTex?: THREE.DataTexture | null;
  waterStats?: { trusted: number; connected: number; kept: number; rejected: number; ms: number };
  waterTex?: THREE.DataTexture | null;
  waterTexUniform?: { value: THREE.DataTexture };
  waterNeighborKey?: number;
  waterBandMask?: Uint8Array | null;
  oceanMask?: Uint8Array | null;
  roadMask?: Uint8Array | null;
  oceanPixelCount?: number;
  oceanRevision?: number;
  waterReady?: boolean;
  demWater?: Uint8Array | null;
  demCoastalCount?: number;
  demLakeCount?: number;
  waterPolys?: WaterPolygon[];
  waterways?: WaterwayFeature[];
  lakeKeys?: string[];
  osm?: number;
  fails?: number;
  pending?: boolean;
  dead?: boolean;
  texTier?: number;
  bakeSize?: number;
  texDowngraded?: boolean;
  placeholderTex?: THREE.CanvasTexture | null;
  texUpgrading?: boolean;
  rockFieldTex?: THREE.DataTexture | null;
}

const OCEAN_TEX_SIZE = 768;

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
  private planetPoints: THREE.Points;
  private planetPosAttr: THREE.BufferAttribute;
  private planetColAttr: THREE.BufferAttribute;
  private planetMagAttr: THREE.BufferAttribute;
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
    uMoonExtinctionRgb: { value: THREE.Vector3 };
    uSkyZenith: { value: THREE.Color };
    uSkyHorizon: { value: THREE.Color };
    uSunGlow: { value: THREE.Color };
    uSunDisc: { value: number };
    uHorizonSin: { value: number };
    uShaderQuality: { value: number };
    uWorldToGalMat: { value: THREE.Matrix3 };
    uMilkyWayVis: { value: number };
  };
  private moonUniforms: {
    uSunDir: { value: THREE.Vector3 };
    uMoonDir: { value: THREE.Vector3 };
    uMoonRight: { value: THREE.Vector3 };
    uMoonUp: { value: THREE.Vector3 };
    uMoonSize: { value: number };
    uMoonExtinctionRgb: { value: THREE.Vector3 };
    uMoonIllum: { value: number };
    uMoonVis: { value: number };
    uSkyZenith: { value: THREE.Color };
    uSkyHorizon: { value: THREE.Color };
    uSunGlow: { value: THREE.Color };
    uHorizonSin: { value: number };
  };
  private starUniforms: {
    uTime: { value: number };
    uStarVis: { value: number };
    uPixelRatio: { value: number };
    uShaderQuality: { value: number };
    uHorizonSin: { value: number };
    uElevationScale: { value: number };
  };
  private constellationUniforms: {
    uStarVis: { value: number };
    uLineColor: { value: THREE.Color };
    uHorizonSin: { value: number };
  };
  private isSoftwareGl: boolean;

  // Terrain & streaming state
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
  private macroTileCache = new Map<string, Promise<Uint8ClampedArray | null>>();

  // Configurable parameters
  private drawDist: number;
  private osmEnabled: boolean;
  private naturalGround: boolean;
  private renderScale: number;
  private reliefBoost: number;
  private canyonCarve: number;
  private vegDensity: number;
  private qualityMode: QualityMode = 'auto';
  private qualityPreset: QualityPresetId;
  private autoQualityState: AutoQualityState = createAutoQualityState(0);
  private memoryBudget: MemoryBudget = readBrowserMemoryBudget();
  private lastMemoryBudgetRefreshMs = 0;
  private lastChunkTexturesResident = 0;
  private shadersWarmedUp = false;
  private shadowsEnabled: boolean;
  private userShadowsDisabled = false;
  private softShadowsEnabled = true;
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
  private milkyWayIntensity: number;
  private moonClarityAid: boolean;
  private weather: WeatherType;
  private statusText = 'Initializing terrain...';
  private readonly atmState: AtmosphereState = createEmptyAtmosphereState();
  private lastHorizonEvalPos: [number, number, number] = [1e9, 1e9, 1e9];
  private lastHorizonEvalMs = 0;

  // Volumetric + Cirrus Cloud Pipeline State & GPU Resources
  private terrainMinM = 200;
  private terrainMeanM = 600;
  private terrainMaxM = 1200;
  private hasTerrainBounds = false;
  private cloudRegime: CloudRegimeId;
  private cloudCoverage: number;
  private cloudAltitudeOffsetM: number;
  private cloudWindSpeedMps: number;
  private cloudWindDirDeg: number;
  private cloudEvolutionSpeed: number;
  private cloudGodRaysEnabled: boolean;
  private cloudQuality: CloudQualityId;
  private cloudBaseY = 1400;
  private cloudTopY = 2600;
  private cloudCirrusY = 4200;
  private readonly cloudWindOffset = new THREE.Vector2(0, 0);
  private readonly cloudCirrusOffset = new THREE.Vector2(0, 0);
  private cloudEvolTime = 0;
  private cloudShapeTex: THREE.Data3DTexture;
  private cloudDetailTex: THREE.Data3DTexture;
  private cloudWeatherTex: THREE.DataTexture;
  private cloudBlueNoiseTex: THREE.DataTexture;
  private sceneRT: THREE.WebGLRenderTarget;
  private cloudRT: THREE.WebGLRenderTarget;
  private cloudShadowRT: THREE.WebGLRenderTarget;
  private postQuadGeo: THREE.PlaneGeometry;
  private postCamera: THREE.OrthographicCamera;
  private cloudScene: THREE.Scene;
  private cloudShadowScene: THREE.Scene;
  private compositeScene: THREE.Scene;
  private cloudMaterial: THREE.ShaderMaterial;
  private cloudShadowMaterial: THREE.ShaderMaterial;
  private compositeMaterial: THREE.ShaderMaterial;
  private cloudShadowDirty = true;
  private shadowFrameCounter = 0;
  private cloudNoiseWorker: Worker | null = null;
  private cloudNoiseReady = false;
  private shadowClipmapTex: THREE.DataTexture;
  private shadowClipmapWorker: Worker | null = null;
  private shadowClipmapInFlight = false;
  private shadowClipmapReqId = 0;
  private shadowClipmapHasRun = false;
  private shadowClipmapChunksDirty = true;
  private shadowClipmapLastChunkMs = 0;
  private shadowClipmapLastReqMs = -Infinity;
  private shadowClipmapLastCenterX = 1e9;
  private shadowClipmapLastCenterZ = 1e9;
  private shadowClipmapLastSunAz = 0;
  private shadowClipmapLastSunEl = 0;
  private shadowClipmapMs = 0;
  private shadowClipmapCount = 0;
  private rockLibraryReady = false;
  private rockLibraryRequestedSize = 0;
  private rockLoadPromise: Promise<void> | null = null;
  private lastShadowTargetX = 1e9;
  private lastShadowTargetY = 1e9;
  private lastShadowTargetZ = 1e9;
  private lastLightDirX = 1e9;
  private lastLightDirY = 1e9;
  private lastLightDirZ = 1e9;
  private lastTexLodSyncMs = 0;
  private lastTexLodPK = '';
  private lastTexLodZoom = 1;
  private readonly texUpgradeQueue = new TextureUpgradeQueue();
  private lastChunkChangeMs = 0;
  private lastSpeedPosX = 0;
  private lastSpeedPosY = 0;
  private lastSpeedPosZ = 0;
  private hasSpeedPos = false;
  private playerSpeedMps = 0;
  private perfDebug = false;
  private lastFrameMs = 16.67;
  private lastDrawCalls = 0;
  private lastTriangles = 0;
  private cloudUniforms: {
    tSceneDepth: { value: THREE.DepthTexture };
    uShapeTex: { value: THREE.Data3DTexture };
    uDetailTex: { value: THREE.Data3DTexture };
    uWeatherTex: { value: THREE.DataTexture };
    uBlueNoiseTex: { value: THREE.DataTexture };
    uCamRight: { value: THREE.Vector3 };
    uCamUp: { value: THREE.Vector3 };
    uCamForward: { value: THREE.Vector3 };
    uCamPos: { value: THREE.Vector3 };
    uTanHalfFov: { value: number };
    uAspect: { value: number };
    uCamNear: { value: number };
    uCamFar: { value: number };
    uCloudRes: { value: THREE.Vector2 };
    uCloudBaseY: { value: number };
    uCloudTopY: { value: number };
    uCirrusBaseY: { value: number };
    uMaxCloudDist: { value: number };
    uWindOffset: { value: THREE.Vector2 };
    uWindShear: { value: THREE.Vector2 };
    uCirrusOffset: { value: THREE.Vector2 };
    uEvolTime: { value: number };
    uCloudCover: { value: number };
    uDensityMult: { value: number };
    uTowerBias: { value: number };
    uAnvilSpread: { value: number };
    uCloudTypeRatio: { value: number };
    uCirrusAmount: { value: number };
    uDetailStrength: { value: number };
    uMaxSteps: { value: number };
    uLightSteps: { value: number };
    uLightDir: { value: THREE.Vector3 };
    uLightColor: { value: THREE.Color };
    uLightIntensity: { value: number };
    uAmbientSky: { value: THREE.Color };
    uAmbientGround: { value: THREE.Color };
    uHorizonColor: { value: THREE.Color };
    uCirrusColor: { value: THREE.Color };
    uFogDensity: { value: number };
  };
  private cloudShadowUniforms: {
    uShapeTex: { value: THREE.Data3DTexture };
    uWeatherTex: { value: THREE.DataTexture };
    uCloudBaseY: { value: number };
    uCloudTopY: { value: number };
    uWindOffset: { value: THREE.Vector2 };
    uWindShear: { value: THREE.Vector2 };
    uEvolTime: { value: number };
    uCloudCover: { value: number };
    uDensityMult: { value: number };
    uTowerBias: { value: number };
    uAnvilSpread: { value: number };
    uCloudTypeRatio: { value: number };
    uLightDir: { value: THREE.Vector3 };
    uShadowCenterXZ: { value: THREE.Vector2 };
    uShadowSpanM: { value: number };
    uShadowSteps: { value: number };
  };
  private compositeUniforms: {
    tSceneColor: { value: THREE.Texture };
    tSceneDepth: { value: THREE.DepthTexture };
    tCloudTex: { value: THREE.Texture };
    uBlueNoiseTex: { value: THREE.DataTexture };
    uFullRes: { value: THREE.Vector2 };
    uCloudRes: { value: THREE.Vector2 };
    uCamNear: { value: number };
    uCamFar: { value: number };
    uSunScreenPos: { value: THREE.Vector2 };
    uSunRayVis: { value: number };
    uGodRayStrength: { value: number };
    uGodRayColor: { value: THREE.Color };
    uCloudsActive: { value: number };
  };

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
  private isDraggingFov = false;
  private dragMoved = false;
  private lastPointerX = 0;
  private lastPointerY = 0;
  private cameraFov = DEFAULT_FOV_DEG;
  private lastFovScanZoom = 1;
  private lastZoomScanYaw = 0;
  private lastZoomScanPitch = 0;
  private lastFovHudEmit = 0;

  // Procedural terrain micro-detail noise texture & shared shader uniforms
  private noiseTex: THREE.CanvasTexture;
  private noiseUniform: { value: THREE.CanvasTexture };
  private dummyMaskTex: THREE.DataTexture;
  private dummyDryWaterTex: THREE.DataTexture;
  private dummyDeepWaterTex: THREE.DataTexture;
  private dummyRockFieldTex: THREE.DataTexture;
  private rockTexArr: THREE.DataArrayTexture;
  private maskDebug = false;
  private maskDebugMode = 0;
  private terrainUniforms: {
    noiseTex: { value: THREE.CanvasTexture };
    uShaderQuality: { value: number };
    uMaskDebug: { value: number };
    uMaskDebugMode: { value: number };
    uOceanActive: { value: number };
    uZoomScale: { value: number };
    uRockTexArr: { value: THREE.DataArrayTexture };
    uRockLibraryReady: { value: number };
    uRockLat: { value: number };
    uRockTintDesat: { value: THREE.Vector4[] };
    uRockLayerParams: { value: THREE.Vector4[] };
    uRockMacroMix: { value: number[] };
    uSunDir: { value: THREE.Vector3 };
    uSunGlow: { value: THREE.Color };
    uSunDirectVis: { value: number };
    uMoonDir: { value: THREE.Vector3 };
    uMoonLightColor: { value: THREE.Color };
    uMoonLightFactor: { value: number };
    uCloudShadowMap: { value: THREE.Texture };
    uShadowCenterXZ: { value: THREE.Vector2 };
    uShadowSpanM: { value: number };
    uCloudCover: { value: number };
    uCloudShadowStrength: { value: number };
    uCloudBaseY: { value: number };
    uCloudTopY: { value: number };
    uShadowClipmap: { value: THREE.Texture };
    uShadowClipmapBounds: { value: THREE.Vector4 };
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
  private foliageFadeEntries: Array<{
    category: 'tree' | 'cactus' | 'rock' | 'shrub' | 'grass';
    baseStart: number;
    baseEnd: number;
    uStart: { value: number };
    uEnd: { value: number };
  }> = [];
  private foliageUniforms: FoliageUniforms = {
    uTime: { value: 0 },
    uWind: { value: 0.7 },
    uSunDir: { value: new THREE.Vector3(0.4, 0.8, 0.3).normalize() },
    uSunGlow: { value: new THREE.Color(0xfff1d6) },
    uShaderQuality: { value: 1 },
    uCloudShadowMap: { value: null },
    uShadowCenterXZ: { value: new THREE.Vector2(0, 0) },
    uShadowSpanM: { value: 9000 },
    uCloudBaseY: { value: 1400 },
    uCloudTopY: { value: 2600 },
    uCloudCover: { value: 0.42 },
    uCloudShadowStrength: { value: 0 },
    uShadowClipmap: { value: null },
    uShadowClipmapBounds: { value: new THREE.Vector4(0, 0, SHADOW_CLIPMAP_SPAN_M, 0) },
  };
  private totalVegCount = 0;
  private lastVegScanPos: [number, number] = [1e9, 1e9];
  private lastVegScanYaw = 0;
  private lastVegScanTreeCone = 0;
  private vegScanPending = true;
  private perfState: DynamicPerfState = createDynamicPerfState();
  private lastRenderWorkMs = 16;
  private lastDynamicSyncMs = 0;
  private lastFoliageFadeSig = '';
  private activeShadowFrustum: DynamicShadowFrustum = computeDynamicShadowFrustum({
    preset: 'balanced',
    shadowsEnabled: true,
    mapSize: 1024,
    shadowScale: 1,
    playerX: 0,
    playerY: 0,
    playerZ: 0,
    yaw: 0,
    pitch: -0.08,
    aglMeters: EYE_HEIGHT,
    zoomFactor: 1,
  });
  private activeVegDistances: DynamicVegDistances = computeDynamicVegDistances({
    preset: 'balanced',
    vegScale: 1,
    zoomFactor: 1,
    aglMeters: EYE_HEIGHT,
  });

  // Water bodies, ocean clipmap & global OSM water registry
  private waterNormalTex: THREE.DataTexture;
  private waterUniforms: WaterMaterialUniforms;
  private sharedWaterMat: THREE.MeshLambertMaterial;
  private waterBodiesGroup: THREE.Group;
  private lakeMeshes = new Map<string, { mesh: THREE.Mesh; poly: WaterPolygon; waterY: number }>();
  private osmWaterPolygons = new Map<string, WaterPolygon>();
  private osmWaterways = new Map<string, WaterwayFeature>();
  private hasOsmCoastline = false;
  private oceanDataTex: THREE.DataTexture;
  private oceanUniforms: OceanUniforms;
  private oceanMat: THREE.ShaderMaterial;
  private oceanMesh: THREE.Mesh;
  private oceanMaskDirty = false;
  private lastOceanCenter: [number, number] = [1e9, 1e9];
  private oceanWorker: Worker | null = null;
  private oceanWorkerDisabled = false;
  private oceanWorkerGen = 0;
  private oceanWorkerReqId = 0;
  private oceanWorkerInFlight = false;
  private oceanPendingRebuild = false;
  private oceanWorkerResetPending = true;
  private oceanSentChunkRevs = new Map<string, number>();
  private oceanPendingMeta = new Map<number, { gen: number; bounds: BBox2D; center: [number, number] }>();

  // Weather particles
  private particleSystem: THREE.Points | null = null;

  // Audio ambience
  private audioCtx: AudioContext | null = null;
  private audioGain: GainNode | null = null;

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
  private readonly _lightDir = new THREE.Vector3(0.4, 0.8, 0.3).normalize();
  private readonly _sunProj = new THREE.Vector3();
  private readonly _tmpColor = new THREE.Color();

  constructor(container: HTMLElement, config: EngineInitialConfig, onHudUpdate: (hud: HudSnapshot) => void) {
    this.container = container;
    this.onHudUpdate = onHudUpdate;
    this.drawDist = config.drawDist;
    this.osmEnabled = config.osmEnabled;
    this.naturalGround = config.naturalGround ?? true;
    this.renderScale = config.renderScale;
    this.reliefBoost = config.reliefBoost;
    this.canyonCarve = config.canyonCarve;
    this.vegDensity = config.vegDensity;
    this.qualityMode = config.qualityMode ?? config.qualityPreset;
    this.qualityPreset = this.qualityMode === 'auto'
      ? getAutoQualityConfig(0).effectivePreset
      : config.qualityPreset;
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
    this.milkyWayIntensity = clamp(config.milkyWayIntensity ?? 1.0, 0, 2.5);
    this.moonClarityAid = Boolean(config.moonClarityAid);
    this.weather = config.weather;

    this.cloudRegime = config.cloudRegime ?? 'cumulus';
    this.cloudCoverage = clamp(
      config.cloudCoverage ?? CLOUD_REGIME_PRESETS[this.cloudRegime].defaultCoverage,
      0,
      1
    );
    this.cloudAltitudeOffsetM = clamp(config.cloudAltitudeOffsetM ?? 0, -1500, 3000);
    this.cloudWindSpeedMps = clamp(config.cloudWindSpeedMps ?? 11, 0, 80);
    this.cloudWindDirDeg = ((config.cloudWindDirDeg ?? 255) % 360 + 360) % 360;
    this.cloudEvolutionSpeed = clamp(config.cloudEvolutionSpeed ?? 1.0, 0, 4);
    this.cloudGodRaysEnabled = config.cloudGodRays ?? true;
    this.cloudQuality = config.cloudQuality ?? 'balanced';

    const preset = QUALITY_PRESETS[this.qualityPreset];
    if (this.qualityMode === 'auto') {
      const autoCfg = getAutoQualityConfig(0);
      this.renderScale = autoCfg.renderScale;
      this.cloudQuality = autoCfg.cloudQuality;
      this.shadowsEnabled = autoCfg.shadowsEnabled;
      this.softShadowsEnabled = autoCfg.softShadows;
      this.shadowMapSize = autoCfg.shadowMapSize;
      this.drawDist = autoCfg.drawDist;
      this.vegDensity = autoCfg.vegDensity;
      this.shadowFrustumRadius = preset.shadowFrustumRadius;
      this.castShrubShadows = preset.castShrubShadows;
      this.texAnisotropy = preset.anisotropy;
      this.foliageUniforms.uShaderQuality.value = autoCfg.shaderQuality;
    } else {
      this.softShadowsEnabled = preset.softShadows;
      this.shadowFrustumRadius = preset.shadowFrustumRadius;
      this.shadowMapSize = preset.shadowMapSize;
      this.castShrubShadows = preset.castShrubShadows;
      this.texAnisotropy = preset.anisotropy;
      this.foliageUniforms.uShaderQuality.value = preset.shaderQuality;
    }

    this.isSoftwareGl = detectSoftwareWebGL();

    this.renderer = new THREE.WebGLRenderer({
      antialias: !this.isSoftwareGl && this.qualityPreset === 'high',
      powerPreference: 'high-performance',
    });
    this.renderer.info.autoReset = false;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.08;
    this.renderer.shadowMap.enabled = !this.isSoftwareGl && this.shadowsEnabled;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    this.renderer.domElement.className = 'w-full h-full block cursor-crosshair outline-none';
    this.renderer.domElement.setAttribute('data-testid', 'terrain-canvas');
    this.container.appendChild(this.renderer.domElement);

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0x9bb8d0);
    this.fog = new THREE.FogExp2(0x9bb8d0, 0.00018);
    this.scene.fog = this.fog;

    this.camera = new THREE.PerspectiveCamera(this.cameraFov, window.innerWidth / window.innerHeight, 0.6, 40000);
    this.camera.rotation.order = 'YXZ';

    // Celestial sphere root centered on player every frame
    this.celestialGroup = new THREE.Group();
    this.scene.add(this.celestialGroup);

    // Procedural Rayleigh/Mie sky dome + Galactic Milky Way band
    this.skyUniforms = {
      uSunDir: { value: new THREE.Vector3(0.4, 0.8, 0.3).normalize() },
      uMoonDir: { value: new THREE.Vector3(0, -1, 0) },
      uMoonGlow: { value: 0.0 },
      uMoonExtinctionRgb: { value: new THREE.Vector3(0.68, 0.78, 0.98) },
      uSkyZenith: { value: new THREE.Color(0x3878d1) },
      uSkyHorizon: { value: new THREE.Color(0xa3c7e6) },
      uSunGlow: { value: new THREE.Color(0xfff1d6) },
      uSunDisc: { value: 1.0 },
      uHorizonSin: { value: 0.0 },
      uShaderQuality: { value: preset.shaderQuality },
      uWorldToGalMat: { value: new THREE.Matrix3() },
      uMilkyWayVis: { value: 0.0 },
    };
    this.skyMesh = this.createSkyDome();
    this.celestialGroup.add(this.skyMesh);

    // Phased Moon disc oriented by real lunar north / parallactic angle at true angular diameter
    this.moonUniforms = {
      uSunDir: { value: this.skyUniforms.uSunDir.value },
      uMoonDir: { value: this.skyUniforms.uMoonDir.value },
      uMoonRight: { value: new THREE.Vector3(-1, 0, 0) },
      uMoonUp: { value: new THREE.Vector3(0, 1, 0) },
      uMoonSize: { value: 244 },
      uMoonExtinctionRgb: { value: new THREE.Vector3(1, 1, 1) },
      uMoonIllum: { value: 0.5 },
      uMoonVis: { value: 1.0 },
      uSkyZenith: { value: this.skyUniforms.uSkyZenith.value },
      uSkyHorizon: { value: this.skyUniforms.uSkyHorizon.value },
      uSunGlow: { value: this.skyUniforms.uSunGlow.value },
      uHorizonSin: { value: 0.0 },
    };
    this.moonMesh = this.createMoonMesh();
    this.celestialGroup.add(this.moonMesh);

    // J2000 Equatorial frame rotated into local observer horizon via Rotation_EQJ_HOR
    this.equatorialFrameGroup = new THREE.Group();
    this.equatorialFrameGroup.matrixAutoUpdate = false;
    this.celestialGroup.add(this.equatorialFrameGroup);

    const catalog = buildStarCatalogBuffers(26500, 7500);
    this.starUniforms = {
      uTime: { value: 0 },
      uStarVis: { value: 0.0 },
      uPixelRatio: { value: 1.0 },
      uShaderQuality: { value: preset.shaderQuality },
      uHorizonSin: { value: 0.0 },
      uElevationScale: { value: 1.0 },
    };
    this.starPoints = this.createStarField(catalog, preset.maxStars);
    this.equatorialFrameGroup.add(this.starPoints);

    const planetSetup = this.createPlanetField();
    this.planetPoints = planetSetup.points;
    this.planetPosAttr = planetSetup.posAttr;
    this.planetColAttr = planetSetup.colAttr;
    this.planetMagAttr = planetSetup.magAttr;
    this.celestialGroup.add(this.planetPoints);

    this.constellationUniforms = {
      uStarVis: { value: 0.0 },
      uLineColor: { value: new THREE.Color(0x7fb4eb) },
      uHorizonSin: { value: 0.0 },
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

    this.activeShadowFrustum = computeDynamicShadowFrustum({
      preset: this.qualityPreset,
      shadowsEnabled: this.shadowsEnabled,
      mapSize: this.shadowMapSize,
      shadowScale: this.perfState.shadowScale,
      playerX: 0,
      playerY: 0,
      playerZ: 0,
      yaw: 0,
      pitch: -0.08,
      aglMeters: EYE_HEIGHT,
      zoomFactor: 1,
    });
    this.shadowFrustumRadius = this.activeShadowFrustum.radius;
    this.sunLight = new THREE.DirectionalLight(0xfff1d6, 1.5);
    this.sunLight.position.set(1200, 2200, 900);
    this.sunLight.castShadow = !this.isSoftwareGl && this.shadowsEnabled;
    this.sunLight.shadow.mapSize.set(this.shadowMapSize, this.shadowMapSize);
    this.sunLight.shadow.bias = this.activeShadowFrustum.bias;
    this.sunLight.shadow.normalBias = this.activeShadowFrustum.normalBias;
    this.sunLight.shadow.radius = preset.softShadows ? 2.2 : 1.0;
    this.sunLight.shadow.camera.near = this.activeShadowFrustum.cameraNear;
    this.sunLight.shadow.camera.far = this.activeShadowFrustum.cameraFar;
    this.sunLight.shadow.camera.left = -this.activeShadowFrustum.radius;
    this.sunLight.shadow.camera.right = this.activeShadowFrustum.radius;
    this.sunLight.shadow.camera.top = this.activeShadowFrustum.radius;
    this.sunLight.shadow.camera.bottom = -this.activeShadowFrustum.radius;
    this.scene.add(this.sunLight);
    this.scene.add(this.sunLight.target);

    this.fillLight = new THREE.DirectionalLight(0xb8d4f0, 0.28);
    this.fillLight.position.set(-1400, 1800, -1200);
    this.scene.add(this.fillLight);

    this.world = new THREE.Group();
    this.scene.add(this.world);

    this.vegGroup = new THREE.Group();
    this.world.add(this.vegGroup);

    // Start with tiny instant placeholder cloud volumes so terrain fetching begins on frame 0;
    // generate full 64^3/32^3/256^2/64^2 volumes asynchronously off the main thread.
    const emptyVolData = new Uint8Array(2 * 2 * 2 * 4);
    this.cloudShapeTex = new THREE.Data3DTexture(emptyVolData, 2, 2, 2);
    this.cloudShapeTex.format = THREE.RGBAFormat;
    this.cloudShapeTex.type = THREE.UnsignedByteType;
    this.cloudShapeTex.wrapS = THREE.RepeatWrapping;
    this.cloudShapeTex.wrapT = THREE.RepeatWrapping;
    this.cloudShapeTex.wrapR = THREE.RepeatWrapping;
    this.cloudShapeTex.minFilter = THREE.LinearFilter;
    this.cloudShapeTex.magFilter = THREE.LinearFilter;
    this.cloudShapeTex.generateMipmaps = false;
    this.cloudShapeTex.needsUpdate = true;

    const emptyDetailData = new Uint8Array(2 * 2 * 2 * 4);
    this.cloudDetailTex = new THREE.Data3DTexture(emptyDetailData, 2, 2, 2);
    this.cloudDetailTex.format = THREE.RGBAFormat;
    this.cloudDetailTex.type = THREE.UnsignedByteType;
    this.cloudDetailTex.wrapS = THREE.RepeatWrapping;
    this.cloudDetailTex.wrapT = THREE.RepeatWrapping;
    this.cloudDetailTex.wrapR = THREE.RepeatWrapping;
    this.cloudDetailTex.minFilter = THREE.LinearFilter;
    this.cloudDetailTex.magFilter = THREE.LinearFilter;
    this.cloudDetailTex.generateMipmaps = false;
    this.cloudDetailTex.needsUpdate = true;

    const emptyWeatherData = new Uint8Array(2 * 2 * 4);
    this.cloudWeatherTex = new THREE.DataTexture(emptyWeatherData, 2, 2, THREE.RGBAFormat);
    this.cloudWeatherTex.wrapS = THREE.RepeatWrapping;
    this.cloudWeatherTex.wrapT = THREE.RepeatWrapping;
    this.cloudWeatherTex.minFilter = THREE.LinearFilter;
    this.cloudWeatherTex.magFilter = THREE.LinearFilter;
    this.cloudWeatherTex.generateMipmaps = false;
    this.cloudWeatherTex.needsUpdate = true;

    const emptyBlueData = new Uint8Array([128, 128, 128, 255, 64, 192, 64, 255, 192, 64, 192, 255, 96, 160, 96, 255]);
    this.cloudBlueNoiseTex = new THREE.DataTexture(emptyBlueData, 2, 2, THREE.RGBAFormat);
    this.cloudBlueNoiseTex.wrapS = THREE.RepeatWrapping;
    this.cloudBlueNoiseTex.wrapT = THREE.RepeatWrapping;
    this.cloudBlueNoiseTex.minFilter = THREE.NearestFilter;
    this.cloudBlueNoiseTex.magFilter = THREE.NearestFilter;
    this.cloudBlueNoiseTex.generateMipmaps = false;
    this.cloudBlueNoiseTex.needsUpdate = true;

    this.sceneRT = new THREE.WebGLRenderTarget(1, 1, {
      type: THREE.HalfFloatType,
      minFilter: THREE.LinearFilter,
      magFilter: THREE.LinearFilter,
      depthBuffer: true,
    });
    this.sceneRT.depthTexture = new THREE.DepthTexture(1, 1, THREE.UnsignedIntType);
    this.sceneRT.depthTexture.minFilter = THREE.NearestFilter;
    this.sceneRT.depthTexture.magFilter = THREE.NearestFilter;

    this.cloudRT = new THREE.WebGLRenderTarget(1, 1, {
      type: THREE.HalfFloatType,
      minFilter: THREE.LinearFilter,
      magFilter: THREE.LinearFilter,
      depthBuffer: false,
    });

    const cloudQCfg = CLOUD_QUALITY_PRESETS[this.cloudQuality];
    const regimeCfg = CLOUD_REGIME_PRESETS[this.cloudRegime];
    this.cloudShadowRT = new THREE.WebGLRenderTarget(cloudQCfg.shadowMapRes, cloudQCfg.shadowMapRes, {
      type: THREE.UnsignedByteType,
      minFilter: THREE.LinearFilter,
      magFilter: THREE.LinearFilter,
      depthBuffer: false,
    });
    this.cloudShadowRT.texture.generateMipmaps = false;

    this.cloudUniforms = {
      tSceneDepth: { value: this.sceneRT.depthTexture },
      uShapeTex: { value: this.cloudShapeTex },
      uDetailTex: { value: this.cloudDetailTex },
      uWeatherTex: { value: this.cloudWeatherTex },
      uBlueNoiseTex: { value: this.cloudBlueNoiseTex },
      uCamRight: { value: new THREE.Vector3(1, 0, 0) },
      uCamUp: { value: new THREE.Vector3(0, 1, 0) },
      uCamForward: { value: new THREE.Vector3(0, 0, -1) },
      uCamPos: { value: new THREE.Vector3() },
      uTanHalfFov: { value: Math.tan((this.cameraFov * Math.PI) / 360) },
      uAspect: { value: window.innerWidth / Math.max(1, window.innerHeight) },
      uCamNear: { value: 0.6 },
      uCamFar: { value: 40000 },
      uCloudRes: { value: new THREE.Vector2(1, 1) },
      uCloudBaseY: { value: this.cloudBaseY },
      uCloudTopY: { value: this.cloudTopY },
      uCirrusBaseY: { value: this.cloudCirrusY },
      uMaxCloudDist: { value: 27500 },
      uWindOffset: { value: this.cloudWindOffset },
      uWindShear: { value: new THREE.Vector2(140, 0) },
      uCirrusOffset: { value: this.cloudCirrusOffset },
      uEvolTime: { value: 0 },
      uCloudCover: { value: this.cloudCoverage },
      uDensityMult: { value: regimeCfg.densityMult },
      uTowerBias: { value: regimeCfg.towerBias },
      uAnvilSpread: { value: regimeCfg.anvilSpread },
      uCloudTypeRatio: { value: regimeCfg.cloudTypeRatio },
      uCirrusAmount: { value: regimeCfg.cirrusAmount },
      uDetailStrength: { value: cloudQCfg.detailStrength },
      uMaxSteps: { value: cloudQCfg.maxSteps },
      uLightSteps: { value: cloudQCfg.lightSteps },
      uLightDir: { value: new THREE.Vector3(0.4, 0.8, 0.3).normalize() },
      uLightColor: { value: new THREE.Color(0xfff4e0) },
      uLightIntensity: { value: 1.8 },
      uAmbientSky: { value: new THREE.Color(0x6c90c2) },
      uAmbientGround: { value: new THREE.Color(0x303830) },
      uHorizonColor: { value: new THREE.Color(0xa3c7e6) },
      uCirrusColor: { value: new THREE.Color(0xffffff) },
      uFogDensity: { value: 0.00014 },
    };

    this.cloudShadowUniforms = {
      uShapeTex: this.cloudUniforms.uShapeTex,
      uWeatherTex: this.cloudUniforms.uWeatherTex,
      uCloudBaseY: this.cloudUniforms.uCloudBaseY,
      uCloudTopY: this.cloudUniforms.uCloudTopY,
      uWindOffset: this.cloudUniforms.uWindOffset,
      uWindShear: this.cloudUniforms.uWindShear,
      uEvolTime: this.cloudUniforms.uEvolTime,
      uCloudCover: this.cloudUniforms.uCloudCover,
      uDensityMult: this.cloudUniforms.uDensityMult,
      uTowerBias: this.cloudUniforms.uTowerBias,
      uAnvilSpread: this.cloudUniforms.uAnvilSpread,
      uCloudTypeRatio: this.cloudUniforms.uCloudTypeRatio,
      uLightDir: this.cloudUniforms.uLightDir,
      uShadowCenterXZ: this.foliageUniforms.uShadowCenterXZ,
      uShadowSpanM: this.foliageUniforms.uShadowSpanM,
      uShadowSteps: { value: cloudQCfg.shadowSteps },
    };

    this.compositeUniforms = {
      tSceneColor: { value: this.sceneRT.texture },
      tSceneDepth: { value: this.sceneRT.depthTexture },
      tCloudTex: { value: this.cloudRT.texture },
      uBlueNoiseTex: { value: this.cloudBlueNoiseTex },
      uFullRes: { value: new THREE.Vector2(1, 1) },
      uCloudRes: { value: new THREE.Vector2(1, 1) },
      uCamNear: { value: 0.6 },
      uCamFar: { value: 40000 },
      uSunScreenPos: { value: new THREE.Vector2(0.5, 0.5) },
      uSunRayVis: { value: 0 },
      uGodRayStrength: { value: 0 },
      uGodRayColor: { value: new THREE.Color(0xffdfa8) },
      uCloudsActive: { value: 0 },
    };

    this.postQuadGeo = new THREE.PlaneGeometry(2, 2);
    this.postCamera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
    this.cloudMaterial = this.createCloudRaymarchMaterial();
    this.cloudScene = new THREE.Scene();
    const cloudQuad = new THREE.Mesh(this.postQuadGeo, this.cloudMaterial);
    cloudQuad.frustumCulled = false;
    this.cloudScene.add(cloudQuad);

    this.cloudShadowMaterial = this.createCloudShadowMaterial();
    this.cloudShadowScene = new THREE.Scene();
    const cloudShadowQuad = new THREE.Mesh(this.postQuadGeo, this.cloudShadowMaterial);
    cloudShadowQuad.frustumCulled = false;
    this.cloudShadowScene.add(cloudShadowQuad);

    this.compositeMaterial = this.createCloudCompositeMaterial();
    this.compositeScene = new THREE.Scene();
    const compQuad = new THREE.Mesh(this.postQuadGeo, this.compositeMaterial);
    compQuad.frustumCulled = false;
    this.compositeScene.add(compQuad);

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
    this.dummyMaskTex = new THREE.DataTexture(new Uint8Array([0]), 1, 1, THREE.RedFormat, THREE.UnsignedByteType);
    this.dummyMaskTex.needsUpdate = true;
    this.dummyDryWaterTex = new THREE.DataTexture(new Uint8Array([0, 0, 0, 255]), 1, 1, THREE.RGBAFormat, THREE.UnsignedByteType);
    this.dummyDryWaterTex.minFilter = THREE.LinearFilter;
    this.dummyDryWaterTex.magFilter = THREE.LinearFilter;
    this.dummyDryWaterTex.generateMipmaps = false;
    this.dummyDryWaterTex.needsUpdate = true;
    this.dummyDeepWaterTex = new THREE.DataTexture(new Uint8Array([255, 255, 0, 255]), 1, 1, THREE.RGBAFormat, THREE.UnsignedByteType);
    this.dummyDeepWaterTex.minFilter = THREE.LinearFilter;
    this.dummyDeepWaterTex.magFilter = THREE.LinearFilter;
    this.dummyDeepWaterTex.generateMipmaps = false;
    this.dummyDeepWaterTex.needsUpdate = true;
    this.dummyRockFieldTex = new THREE.DataTexture(new Uint8Array([0, 0, 0, 0]), 1, 1, THREE.RGBAFormat, THREE.UnsignedByteType);
    this.dummyRockFieldTex.minFilter = THREE.LinearFilter;
    this.dummyRockFieldTex.magFilter = THREE.LinearFilter;
    this.dummyRockFieldTex.generateMipmaps = false;
    this.dummyRockFieldTex.needsUpdate = true;

    const dummyRockPhotoData = new Uint8Array(ROCK_PHOTO_LAYER_COUNT * 4);
    for (let i = 0; i < ROCK_PHOTO_LAYER_COUNT; i++) {
      dummyRockPhotoData[i * 4] = 160;
      dummyRockPhotoData[i * 4 + 1] = 156;
      dummyRockPhotoData[i * 4 + 2] = 148;
      dummyRockPhotoData[i * 4 + 3] = 255;
    }
    this.rockTexArr = new THREE.DataArrayTexture(dummyRockPhotoData, 1, 1, ROCK_PHOTO_LAYER_COUNT);
    this.rockTexArr.format = THREE.RGBAFormat;
    this.rockTexArr.type = THREE.UnsignedByteType;
    this.rockTexArr.wrapS = THREE.RepeatWrapping;
    this.rockTexArr.wrapT = THREE.RepeatWrapping;
    this.rockTexArr.minFilter = THREE.LinearFilter;
    this.rockTexArr.magFilter = THREE.LinearFilter;
    this.rockTexArr.generateMipmaps = false;
    this.rockTexArr.needsUpdate = true;

    const rockTintDesat = ROCK_TINT_CONFIGS.map(
      (cfg) => new THREE.Vector4(cfg.tint[0], cfg.tint[1], cfg.tint[2], cfg.desaturate)
    );
    const rockLayerParams = ROCK_TINT_CONFIGS.map(
      (cfg) =>
        new THREE.Vector4(
          getRockLayerIndex(cfg.layerA),
          getRockLayerIndex(cfg.layerB),
          cfg.brightness,
          cfg.bumpStrength
        )
    );
    const rockMacroMix = ROCK_TINT_CONFIGS.map((cfg) => cfg.macroMix);

    const initClipBuf = new Uint8Array(SHADOW_CLIPMAP_SIZE * SHADOW_CLIPMAP_SIZE);
    initClipBuf.fill(255);
    this.shadowClipmapTex = new THREE.DataTexture(
      initClipBuf,
      SHADOW_CLIPMAP_SIZE,
      SHADOW_CLIPMAP_SIZE,
      THREE.RedFormat,
      THREE.UnsignedByteType
    );
    this.shadowClipmapTex.wrapS = THREE.ClampToEdgeWrapping;
    this.shadowClipmapTex.wrapT = THREE.ClampToEdgeWrapping;
    this.shadowClipmapTex.minFilter = THREE.LinearFilter;
    this.shadowClipmapTex.magFilter = THREE.LinearFilter;
    this.shadowClipmapTex.generateMipmaps = false;
    this.shadowClipmapTex.flipY = false;
    this.shadowClipmapTex.unpackAlignment = 1;
    this.shadowClipmapTex.colorSpace = THREE.NoColorSpace;
    this.shadowClipmapTex.needsUpdate = true;

    this.foliageUniforms.uCloudShadowMap.value = this.cloudShadowRT.texture;
    this.foliageUniforms.uShadowClipmap.value = this.shadowClipmapTex;
    this.terrainUniforms = {
      noiseTex: this.noiseUniform,
      uShaderQuality: { value: preset.shaderQuality },
      uMaskDebug: { value: 0 },
      uMaskDebugMode: { value: 0 },
      uOceanActive: { value: 0 },
      uZoomScale: { value: 1.0 },
      uRockTexArr: { value: this.rockTexArr },
      uRockLibraryReady: { value: 0 },
      uRockLat: { value: 46.0 },
      uRockTintDesat: { value: rockTintDesat },
      uRockLayerParams: { value: rockLayerParams },
      uRockMacroMix: { value: rockMacroMix },
      uSunDir: this.foliageUniforms.uSunDir,
      uSunGlow: this.foliageUniforms.uSunGlow,
      uSunDirectVis: { value: 1.0 },
      uMoonDir: { value: new THREE.Vector3(0, -1, 0) },
      uMoonLightColor: { value: new THREE.Color(0x8fb0f2) },
      uMoonLightFactor: { value: 0.0 },
      uCloudShadowMap: this.foliageUniforms.uCloudShadowMap as { value: THREE.Texture },
      uShadowCenterXZ: this.foliageUniforms.uShadowCenterXZ,
      uShadowSpanM: this.foliageUniforms.uShadowSpanM,
      uCloudCover: this.foliageUniforms.uCloudCover,
      uCloudShadowStrength: this.foliageUniforms.uCloudShadowStrength,
      uCloudBaseY: this.foliageUniforms.uCloudBaseY,
      uCloudTopY: this.foliageUniforms.uCloudTopY,
      uShadowClipmap: this.foliageUniforms.uShadowClipmap as { value: THREE.Texture },
      uShadowClipmapBounds: this.foliageUniforms.uShadowClipmapBounds,
    };

    // Shared realistic water shading, lake group & ocean clipmap
    this.waterNormalTex = createWaterNormalTexture(256);
    this.waterUniforms = {
      uTime: this.foliageUniforms.uTime,
      uWindSpeed: { value: this.cloudWindSpeedMps },
      uWindDir: { value: new THREE.Vector2(1, 0) },
      uRainFactor: { value: this.weather === 'rain' ? 1.0 : 0.0 },
      uSkyZenith: this.skyUniforms.uSkyZenith,
      uSkyHorizon: this.skyUniforms.uSkyHorizon,
      uStarVis: this.starUniforms.uStarVis,
      uWaterNormalTex: { value: this.waterNormalTex },
    };
    this.sharedWaterMat = createRiverLakeWaterMaterial(this.terrainUniforms, this.waterUniforms);

    this.waterBodiesGroup = new THREE.Group();
    this.world.add(this.waterBodiesGroup);

    const oceanDataBuf = new Float32Array(OCEAN_TEX_SIZE * OCEAN_TEX_SIZE * 4);
    this.oceanDataTex = new THREE.DataTexture(
      oceanDataBuf,
      OCEAN_TEX_SIZE,
      OCEAN_TEX_SIZE,
      THREE.RGBAFormat,
      THREE.FloatType
    );
    this.oceanDataTex.wrapS = THREE.ClampToEdgeWrapping;
    this.oceanDataTex.wrapT = THREE.ClampToEdgeWrapping;
    this.oceanDataTex.minFilter = THREE.NearestFilter;
    this.oceanDataTex.magFilter = THREE.NearestFilter;
    this.oceanDataTex.generateMipmaps = false;
    this.oceanDataTex.flipY = false;
    this.oceanDataTex.needsUpdate = true;

    this.oceanUniforms = {
      uTime: this.foliageUniforms.uTime,
      uWindSpeed: this.waterUniforms.uWindSpeed,
      uWindDir: this.waterUniforms.uWindDir,
      uRainFactor: this.waterUniforms.uRainFactor,
      uShaderQuality: this.terrainUniforms.uShaderQuality,
      uSunDir: this.terrainUniforms.uSunDir,
      uSunGlow: this.terrainUniforms.uSunGlow,
      uSunDirectVis: this.terrainUniforms.uSunDirectVis,
      uMoonDir: this.terrainUniforms.uMoonDir,
      uMoonLightColor: this.terrainUniforms.uMoonLightColor,
      uMoonLightFactor: this.terrainUniforms.uMoonLightFactor,
      uSkyZenith: this.skyUniforms.uSkyZenith,
      uSkyHorizon: this.skyUniforms.uSkyHorizon,
      uFogColor: { value: this.fog.color },
      uFogDensity: { value: this.fog.density },
      uStarVis: this.starUniforms.uStarVis,
      uWaterNormalTex: { value: this.waterNormalTex },
      uOceanDataTex: { value: this.oceanDataTex },
      uOceanBounds: { value: new THREE.Vector4(0, 0, 1000, 1000) },
      uOceanHasMask: { value: 0 },
      uOceanTexSize: { value: OCEAN_TEX_SIZE },
      uCloudShadowMap: this.terrainUniforms.uCloudShadowMap,
      uShadowCenterXZ: this.terrainUniforms.uShadowCenterXZ,
      uShadowSpanM: this.terrainUniforms.uShadowSpanM,
      uCloudCover: this.terrainUniforms.uCloudCover,
      uCloudShadowStrength: this.terrainUniforms.uCloudShadowStrength,
      uCloudBaseY: this.terrainUniforms.uCloudBaseY,
      uCloudTopY: this.terrainUniforms.uCloudTopY,
      uShadowClipmap: this.terrainUniforms.uShadowClipmap,
      uShadowClipmapBounds: this.terrainUniforms.uShadowClipmapBounds,
      uZoomScale: this.terrainUniforms.uZoomScale,
    };
    this.oceanMat = createOceanShaderMaterial(this.oceanUniforms);
    this.oceanMesh = new THREE.Mesh(createOceanClipmapGeometry(), this.oceanMat);
    this.oceanMesh.frustumCulled = false;
    this.oceanMesh.renderOrder = 1;
    this.oceanMesh.visible = false;
    this.world.add(this.oceanMesh);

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

    const barkMatTree = this.trackFoliageFade(
      createFoliageMaterial({
        map: barkTex,
        windAmplitude: 0,
        fadeStart: 700,
        fadeEnd: 840,
        uniforms: this.foliageUniforms,
      }),
      'tree',
      700,
      840
    );
    const barkMatShrub = this.trackFoliageFade(
      createFoliageMaterial({
        map: barkTex,
        windAmplitude: 0.05,
        fadeStart: 270,
        fadeEnd: 340,
        uniforms: this.foliageUniforms,
      }),
      'shrub',
      270,
      340
    );

    this.vegMats = {
      conifer: [
        barkMatTree,
        this.trackFoliageFade(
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
          'tree',
          700,
          840
        ),
      ],
      broadleaf: [
        barkMatTree,
        this.trackFoliageFade(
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
          'tree',
          700,
          840
        ),
      ],
      birch: [
        barkMatTree,
        this.trackFoliageFade(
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
          'tree',
          700,
          840
        ),
      ],
      cypress: [
        barkMatTree,
        this.trackFoliageFade(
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
          'tree',
          700,
          840
        ),
      ],
      cactus: this.trackFoliageFade(
        createFoliageMaterial({
          map: cactusTex,
          windAmplitude: 0,
          fadeStart: 420,
          fadeEnd: 520,
          translucency: 0.08,
          uniforms: this.foliageUniforms,
        }),
        'cactus',
        420,
        520
      ),
      palm: [
        barkMatTree,
        this.trackFoliageFade(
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
          'tree',
          700,
          840
        ),
      ],
      shrub: [
        barkMatShrub,
        this.trackFoliageFade(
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
          'shrub',
          270,
          340
        ),
      ],
      grass: this.trackFoliageFade(
        createFoliageMaterial({
          map: grassTex,
          alphaTest: 0.38,
          doubleSided: true,
          windAmplitude: 0.45,
          fadeStart: 70,
          fadeEnd: 95,
          translucency: 0.4,
          uniforms: this.foliageUniforms,
        }),
        'grass',
        70,
        95
      ),
      rock: this.trackFoliageFade(
        createFoliageMaterial({
          windAmplitude: 0.0,
          fadeStart: 320,
          fadeEnd: 400,
          translucency: 0.0,
          uniforms: this.foliageUniforms,
        }),
        'rock',
        320,
        400
      ),
    };
    this.applyDynamicFoliageFades(true);

    this.applyAtmosphere();
    this.createParticles(this.weather);
    this.handleResize();
    this.bindEvents();

    if (config.audioEnabled) {
      this.setAudioEnabled(true);
    }

    const parsed = parseCoords(config.coords) || [46.6535098, 25.0293113];
    this.load(parsed[0], parsed[1]);
    this.initCloudNoiseAsync();
    this.initRockLibraryAsync();
    this.scheduleNextTick();
  }

  private initCloudNoiseAsync(): void {
    const applyVolumes = (
      shapeSize: number,
      shapeData: Uint8Array,
      detailSize: number,
      detailData: Uint8Array,
      weatherSize: number,
      weatherData: Uint8Array,
      blueSize: number,
      blueData: Uint8Array
    ) => {
      if (this.disposed) return;

      const oldShape = this.cloudShapeTex;
      const shapeTex = new THREE.Data3DTexture(shapeData, shapeSize, shapeSize, shapeSize);
      shapeTex.format = THREE.RGBAFormat;
      shapeTex.type = THREE.UnsignedByteType;
      shapeTex.wrapS = THREE.RepeatWrapping;
      shapeTex.wrapT = THREE.RepeatWrapping;
      shapeTex.wrapR = THREE.RepeatWrapping;
      shapeTex.minFilter = THREE.LinearFilter;
      shapeTex.magFilter = THREE.LinearFilter;
      shapeTex.generateMipmaps = false;
      shapeTex.needsUpdate = true;
      this.cloudShapeTex = shapeTex;
      this.cloudUniforms.uShapeTex.value = shapeTex;
      oldShape.dispose();

      const oldDetail = this.cloudDetailTex;
      const detailTex = new THREE.Data3DTexture(detailData, detailSize, detailSize, detailSize);
      detailTex.format = THREE.RGBAFormat;
      detailTex.type = THREE.UnsignedByteType;
      detailTex.wrapS = THREE.RepeatWrapping;
      detailTex.wrapT = THREE.RepeatWrapping;
      detailTex.wrapR = THREE.RepeatWrapping;
      detailTex.minFilter = THREE.LinearFilter;
      detailTex.magFilter = THREE.LinearFilter;
      detailTex.generateMipmaps = false;
      detailTex.needsUpdate = true;
      this.cloudDetailTex = detailTex;
      this.cloudUniforms.uDetailTex.value = detailTex;
      oldDetail.dispose();

      const oldWeather = this.cloudWeatherTex;
      const weatherTex = new THREE.DataTexture(weatherData, weatherSize, weatherSize, THREE.RGBAFormat);
      weatherTex.wrapS = THREE.RepeatWrapping;
      weatherTex.wrapT = THREE.RepeatWrapping;
      weatherTex.minFilter = THREE.LinearFilter;
      weatherTex.magFilter = THREE.LinearFilter;
      weatherTex.generateMipmaps = false;
      weatherTex.needsUpdate = true;
      this.cloudWeatherTex = weatherTex;
      this.cloudUniforms.uWeatherTex.value = weatherTex;
      oldWeather.dispose();

      const oldBlue = this.cloudBlueNoiseTex;
      const blueTex = new THREE.DataTexture(blueData, blueSize, blueSize, THREE.RGBAFormat);
      blueTex.wrapS = THREE.RepeatWrapping;
      blueTex.wrapT = THREE.RepeatWrapping;
      blueTex.minFilter = THREE.NearestFilter;
      blueTex.magFilter = THREE.NearestFilter;
      blueTex.generateMipmaps = false;
      blueTex.needsUpdate = true;
      this.cloudBlueNoiseTex = blueTex;
      this.cloudUniforms.uBlueNoiseTex.value = blueTex;
      this.compositeUniforms.uBlueNoiseTex.value = blueTex;
      oldBlue.dispose();

      this.cloudNoiseReady = true;
      this.cloudShadowDirty = true;
    };

    const runSyncFallback = () => {
      if (this.disposed) return;
      const shape = buildCloudShapeVolume3D(64);
      const detail = buildCloudDetailVolume3D(32);
      const weather = buildCloudWeatherMap2D(256);
      const blue = buildCloudBlueNoise2D(64);
      applyVolumes(shape.size, shape.data, detail.size, detail.data, weather.size, weather.data, blue.size, blue.data);
    };

    if (typeof Worker === 'undefined') {
      window.setTimeout(runSyncFallback, 60);
      return;
    }

    try {
      const worker = new Worker(new URL('./cloudNoiseWorker.ts', import.meta.url), { type: 'module' });
      this.cloudNoiseWorker = worker;
      worker.onmessage = (
        e: MessageEvent<{
          shapeSize?: number;
          shapeBuffer?: ArrayBuffer;
          detailSize?: number;
          detailBuffer?: ArrayBuffer;
          weatherSize?: number;
          weatherBuffer?: ArrayBuffer;
          blueNoiseSize?: number;
          blueNoiseBuffer?: ArrayBuffer;
          error?: string;
        }>
      ) => {
        worker.terminate();
        if (this.cloudNoiseWorker === worker) this.cloudNoiseWorker = null;
        if (this.disposed) return;
        const d = e.data;
        if (
          d.shapeBuffer && d.shapeSize &&
          d.detailBuffer && d.detailSize &&
          d.weatherBuffer && d.weatherSize &&
          d.blueNoiseBuffer && d.blueNoiseSize
        ) {
          applyVolumes(
            d.shapeSize,
            new Uint8Array(d.shapeBuffer),
            d.detailSize,
            new Uint8Array(d.detailBuffer),
            d.weatherSize,
            new Uint8Array(d.weatherBuffer),
            d.blueNoiseSize,
            new Uint8Array(d.blueNoiseBuffer)
          );
        } else {
          runSyncFallback();
        }
      };
      worker.onerror = () => {
        worker.terminate();
        if (this.cloudNoiseWorker === worker) this.cloudNoiseWorker = null;
        runSyncFallback();
      };
      worker.postMessage({
        shapeSize: 64,
        detailSize: 32,
        weatherSize: 256,
        blueNoiseSize: 64,
      });
    } catch {
      window.setTimeout(runSyncFallback, 60);
    }
  }

  private getRockAnisotropy(): number {
    const q = this.terrainUniforms.uShaderQuality.value;
    if (q < 0.5) return 1;
    const maxAniso = this.renderer.capabilities.getMaxAnisotropy();
    if (q < 1.5) return Math.min(4, maxAniso);
    return Math.min(8, maxAniso);
  }

  private applyRockTextureAnisotropy(): void {
    if (!this.rockLibraryReady) return;
    const aniso = this.getRockAnisotropy();
    if (this.rockTexArr.anisotropy !== aniso) {
      this.rockTexArr.anisotropy = aniso;
      this.rockTexArr.needsUpdate = true;
    }
  }

  private initRockLibraryAsync(): Promise<void> {
    const wantSmall = this.qualityPreset === 'potato' || this.memoryBudget.isLowMemory;
    const targetSize = wantSmall ? 160 : 320;
    if (this.rockLibraryReady && this.rockLibraryRequestedSize === targetSize) {
      return Promise.resolve();
    }
    if (this.rockLoadPromise && this.rockLibraryRequestedSize === targetSize) {
      return this.rockLoadPromise;
    }
    this.rockLibraryRequestedSize = targetSize;

    const task = loadRockTextureArrayData(targetSize)
      .then((packed) => {
        if (this.disposed || this.rockLibraryRequestedSize !== targetSize) return;
        const aniso = this.getRockAnisotropy();
        const nextTex = new THREE.DataArrayTexture(packed.data, packed.size, packed.size, packed.layers);
        nextTex.format = THREE.RGBAFormat;
        nextTex.type = THREE.UnsignedByteType;
        nextTex.colorSpace = THREE.SRGBColorSpace;
        nextTex.wrapS = THREE.RepeatWrapping;
        nextTex.wrapT = THREE.RepeatWrapping;
        nextTex.minFilter = THREE.LinearMipmapLinearFilter;
        nextTex.magFilter = THREE.LinearFilter;
        nextTex.generateMipmaps = true;
        nextTex.anisotropy = aniso;
        nextTex.unpackAlignment = 1;
        nextTex.needsUpdate = true;

        const oldTex = this.rockTexArr;
        this.rockTexArr = nextTex;
        this.terrainUniforms.uRockTexArr.value = nextTex;
        this.terrainUniforms.uRockLibraryReady.value = 1;
        this.rockLibraryReady = true;
        oldTex.dispose();
      })
      .catch(() => {
        // Leave dummy texture intact if decoding is unavailable (e.g. headless stub)
      })
      .finally(() => {
        if (this.rockLoadPromise === task) this.rockLoadPromise = null;
      });

    this.rockLoadPromise = task;
    return task;
  }

  private bindEvents(): void {
    window.addEventListener('resize', this.handleResize);
    window.addEventListener('keydown', this.handleKeyDown);
    window.addEventListener('keyup', this.handleKeyUp);
    window.addEventListener('mousemove', this.handleMouseMove);
    window.addEventListener('pointerup', this.handlePointerUp);
    window.addEventListener('blur', this.handleWindowBlur);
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
    window.removeEventListener('blur', this.handleWindowBlur);
    document.removeEventListener('pointerlockchange', this.handlePointerLockChange);
    this.renderer.domElement.removeEventListener('pointerdown', this.handlePointerDown);
    this.renderer.domElement.removeEventListener('click', this.handleCanvasClick);
    this.renderer.domElement.removeEventListener('webglcontextlost', this.handleContextLost);
    this.renderer.domElement.removeEventListener('webglcontextrestored', this.handleContextRestored);
  }

  private trackFoliageFade(
    mat: THREE.MeshLambertMaterial,
    category: 'tree' | 'cactus' | 'rock' | 'shrub' | 'grass',
    baseStart: number,
    baseEnd: number
  ): THREE.MeshLambertMaterial {
    const uStart = { value: baseStart };
    const uEnd = { value: baseEnd };
    this.foliageFadeEntries.push({ category, baseStart, baseEnd, uStart, uEnd });
    const origOnBeforeCompile = mat.onBeforeCompile.bind(mat);
    mat.onBeforeCompile = (shader, renderer) => {
      origOnBeforeCompile(shader, renderer);
      shader.uniforms.uFadeStart = uStart;
      shader.uniforms.uFadeEnd = uEnd;
    };
    return mat;
  }

  private getAglMeters(): number {
    if (!this.ready) return EYE_HEIGHT;
    const gh = this.heightAt(this.player.pos.x, this.player.pos.z);
    if (gh === null) return EYE_HEIGHT;
    return Math.max(0, this.player.pos.y - gh);
  }

  private getCurrentVegDistances(): DynamicVegDistances {
    return computeDynamicVegDistances({
      preset: this.qualityPreset,
      vegScale: this.perfState.vegScale,
      zoomFactor: this.getZoomFactor(),
      aglMeters: this.getAglMeters(),
    });
  }

  private applyDynamicFoliageFades(force = false): void {
    const d = this.getCurrentVegDistances();
    this.activeVegDistances = d;
    const sig = `${d.treeFadeEnd}|${d.shrubFadeEnd}|${d.grassFadeEnd}|${d.nearDensityScale.toFixed(2)}`;
    if (!force && sig === this.lastFoliageFadeSig) return;
    this.lastFoliageFadeSig = sig;

    for (const entry of this.foliageFadeEntries) {
      if (entry.category === 'tree') {
        entry.uStart.value = d.treeFadeStart;
        entry.uEnd.value = d.treeFadeEnd;
      } else if (entry.category === 'cactus') {
        entry.uStart.value = d.cactusFadeStart;
        entry.uEnd.value = d.cactusFadeEnd;
      } else if (entry.category === 'rock') {
        entry.uStart.value = d.rockFadeStart;
        entry.uEnd.value = d.rockFadeEnd;
      } else if (entry.category === 'shrub') {
        entry.uStart.value = d.shrubFadeStart;
        entry.uEnd.value = d.shrubFadeEnd;
      } else {
        entry.uStart.value = d.grassFadeStart;
        entry.uEnd.value = d.grassFadeEnd;
      }
    }
  }

  private getZoomFactor(): number {
    return computeZoomFactor(this.cameraFov, DEFAULT_FOV_DEG);
  }

  public setCameraFov(fovDeg: number): void {
    const next = clamp(fovDeg, MIN_FOV_DEG, MAX_FOV_DEG);
    if (Math.abs(next - this.cameraFov) < 1e-4) return;
    this.cameraFov = next;
    this.camera.fov = next;
    this.camera.updateProjectionMatrix();
    this.cloudUniforms.uTanHalfFov.value = Math.tan((next * Math.PI) / 360);

    const zoom = this.getZoomFactor();
    const detailZoom = clamp(zoom, 1, 8);
    this.terrainUniforms.uZoomScale.value = detailZoom;
    this.oceanUniforms.uZoomScale.value = detailZoom;

    this.applyDynamicFoliageFades(true);

    const now = performance.now();
    if (now - this.lastFovHudEmit > 50) {
      this.lastFovHudEmit = now;
      this.emitHud(false);
    }

    if (this.ready) {
      if (!this.isSoftwareGl && this.shadowsEnabled) {
        this.updateSunShadowFrustum();
      }
      this.updateShadowClipmapIfNeeded(now);
      const crossedThreshold =
        (zoom > 1.15 && Math.abs(zoom - this.lastFovScanZoom) / this.lastFovScanZoom > 0.1) ||
        (zoom <= 1.15 && this.lastFovScanZoom > 1.15);
      if (crossedThreshold) {
        this.lastFovScanZoom = zoom;
        this.lastZoomScanYaw = this.player.yaw;
        this.lastZoomScanPitch = this.player.pitch;
        this.vegScanPending = true;
        this.updateChunks();
        this.updateVegetationPatches();
      }
    }
  }

  public resetFov(): void {
    this.setCameraFov(DEFAULT_FOV_DEG);
    this.emitHud(true);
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
    this.camera.aspect = window.innerWidth / Math.max(1, window.innerHeight);
    this.camera.updateProjectionMatrix();

    const bufW = Math.max(1, Math.round(window.innerWidth * pr));
    const bufH = Math.max(1, Math.round(window.innerHeight * pr));
    this.sceneRT.setSize(bufW, bufH);

    const cScale = CLOUD_QUALITY_PRESETS[this.cloudQuality].resolutionScale;
    const cloudW = Math.max(1, Math.round(bufW * cScale));
    const cloudH = Math.max(1, Math.round(bufH * cScale));
    this.cloudRT.setSize(cloudW, cloudH);

    this.cloudUniforms.uAspect.value = this.camera.aspect;
    this.cloudUniforms.uCloudRes.value.set(cloudW, cloudH);
    this.compositeUniforms.uFullRes.value.set(bufW, bufH);
    this.compositeUniforms.uCloudRes.value.set(cloudW, cloudH);
  };

  private handleKeyDown = (e: KeyboardEvent): void => {
    const tag = (e.target as HTMLElement | null)?.tagName;
    if (tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA') return;
    this.keys[e.code] = true;
    if (e.code === 'KeyF') {
      this.player.fly = !this.player.fly;
      this.emitHud(true);
    } else if (e.code === 'F3') {
      e.preventDefault();
      this.toggleMaskDebug();
    } else if (e.code === 'F4') {
      e.preventDefault();
      this.togglePerfDebug();
    }
  };

  private handleKeyUp = (e: KeyboardEvent): void => {
    this.keys[e.code] = false;
  };

  private handleWindowBlur = (): void => {
    this.isDraggingLook = false;
    this.isDraggingFov = false;
    this.keys = {};
  };

  private handlePointerDown = (e: PointerEvent): void => {
    if (e.button !== 0) return;
    if (e.shiftKey) {
      this.isDraggingFov = true;
      this.isDraggingLook = false;
      this.dragMoved = false;
      this.lastPointerX = e.clientX;
      this.lastPointerY = e.clientY;
      return;
    }
    if (document.pointerLockElement === this.renderer.domElement) return;
    this.isDraggingLook = true;
    this.dragMoved = false;
    this.lastPointerX = e.clientX;
    this.lastPointerY = e.clientY;
  };

  private handlePointerUp = (): void => {
    const wasFov = this.isDraggingFov;
    this.isDraggingLook = false;
    this.isDraggingFov = false;
    if (wasFov) {
      if (this.ready && this.getZoomFactor() > 1.15) {
        this.vegScanPending = true;
        this.updateChunks();
        this.updateVegetationPatches();
      }
      this.emitHud(true);
    }
  };

  private handleMouseMove = (e: MouseEvent): void => {
    const locked = document.pointerLockElement === this.renderer.domElement;
    if (this.isDraggingFov) {
      if ((e.buttons & 1) === 0 || !e.shiftKey) {
        this.isDraggingFov = false;
        this.lastPointerX = e.clientX;
        this.lastPointerY = e.clientY;
        this.emitHud(true);
        return;
      }
      const dy = locked ? e.movementY : e.clientY - this.lastPointerY;
      this.lastPointerX = e.clientX;
      this.lastPointerY = e.clientY;
      if (Math.abs(dy) > 0.5) this.dragMoved = true;
      if (dy !== 0) {
        const nextFov = this.cameraFov * Math.exp(dy * 0.0055);
        this.setCameraFov(nextFov);
      }
      return;
    }

    const lookScale = 1 / Math.max(1, this.getZoomFactor());
    if (locked) {
      this.player.yaw -= e.movementX * 0.0022 * lookScale;
      this.player.pitch = clamp(this.player.pitch - e.movementY * 0.0022 * lookScale, -1.5, 1.5);
      return;
    }
    if (!this.isDraggingLook) return;
    const dx = e.clientX - this.lastPointerX;
    const dy = e.clientY - this.lastPointerY;
    this.lastPointerX = e.clientX;
    this.lastPointerY = e.clientY;
    if (Math.hypot(dx, dy) > 1.5) this.dragMoved = true;
    this.player.yaw -= dx * 0.004 * lookScale;
    this.player.pitch = clamp(this.player.pitch - dy * 0.004 * lookScale, -1.5, 1.5);
  };

  private handlePointerLockChange = (): void => {
    this.pointerLocked = document.pointerLockElement === this.renderer.domElement;
    this.emitHud(true);
  };

  private handleCanvasClick = (e: MouseEvent): void => {
    if (this.dragMoved || e.shiftKey) {
      this.dragMoved = false;
      return;
    }
    try {
      this.renderer.domElement.requestPointerLock?.();
    } catch {
      // Browser may reject pointer lock acquisition immediately after exit
    }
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
        this.killObj(c.water);
        this.killObj(c.bld);
        c.roads = c.water = c.bld = null;
        this.releaseChunkLakes(c);
        c.osm = 0;
      }
    }
  }

  public setNaturalGround(enabled: boolean): void {
    if (this.naturalGround === enabled) return;
    this.naturalGround = enabled;
    this.texUpgradeQueue.clear();
    this.lastTexLodPK = '';
    if (!this.ready) return;

    const g = this.gen;
    for (const c of this.chunks.values()) {
      if (c.dead) continue;
      if (enabled) {
        this.killObj(c.roads);
        this.killObj(c.bld);
        c.roads = c.bld = null;
      } else if (this.osmEnabled && c.lod === 2 && !c.roads && !c.bld) {
        if (!this.osmQ.includes(c)) {
          c.osm = 1;
          this.osmQ.push(c);
          this.osmPump();
        }
      }

      const mat = c.mesh?.material as THREE.MeshLambertMaterial | undefined;
      if (!mat || !c.satCanvas) continue;

      if (!enabled) {
        if (!c.satTex) c.satTex = this.makeGroundTexture(c.satCanvas);
        mat.map = c.satTex;
        mat.needsUpdate = true;
        if (c.mask && c.rawMask) {
          c.mask.set(c.rawMask);
          c.waterBandMask = buildWaterBandMask(c.mask, MASK_SIZE, true, 1);
          if (c.maskTex) c.maskTex.needsUpdate = true;
          this.invalidatePatchesForChunk(c);
        }
      } else if (c.natTex && c.naturalMask) {
        mat.map = c.natTex;
        mat.needsUpdate = true;
        if (c.mask) {
          c.mask.set(c.naturalMask);
          c.waterBandMask = buildWaterBandMask(c.mask, MASK_SIZE, true, 1);
          if (c.maskTex) c.maskTex.needsUpdate = true;
          this.invalidatePatchesForChunk(c);
        }
        this.refreshNaturalGroundIfNeeded(c, g);
      } else {
        const targetSatCv = c.satCanvas;
        void this.bakeGroundTextureForChunk(c, targetSatCv).then((bakedRes) => {
          if (!bakedRes || c.dead || g !== this.gen || c.satCanvas !== targetSatCv) {
            bakedRes?.natTex.dispose();
            return;
          }
          c.natTex = bakedRes.natTex;
          c.naturalMask = bakedRes.naturalMask;
          c.natNeighborKey = bakedRes.natNeighborKey;
          if (this.naturalGround && c.mesh) {
            const curMat = c.mesh.material as THREE.MeshLambertMaterial;
            curMat.map = bakedRes.natTex;
            curMat.needsUpdate = true;
            if (c.mask) {
              c.mask.set(bakedRes.naturalMask);
              c.waterBandMask = buildWaterBandMask(c.mask, MASK_SIZE, true, 1);
              if (c.maskTex) c.maskTex.needsUpdate = true;
              this.invalidatePatchesForChunk(c);
            }
          }
        });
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

  public setQualityMode(mode: QualityMode): void {
    if (mode === 'auto') {
      this.qualityMode = 'auto';
      this.autoQualityState = createAutoQualityState(0);
      this.applyAutoQualityLevel(getAutoQualityConfig(0));
      this.emitHud(true);
      return;
    }
    this.setQualityPreset(mode);
  }

  public setQualityPreset(presetId: QualityPresetId): void {
    this.qualityMode = presetId;
    this.qualityPreset = presetId;
    const preset = QUALITY_PRESETS[presetId];
    this.userShadowsDisabled = false;
    this.shadowsEnabled = preset.shadowsEnabled;
    this.syncShadowClipmapEnabled();
    this.softShadowsEnabled = preset.softShadows;
    this.shadowFrustumRadius = preset.shadowFrustumRadius;
    this.castShrubShadows = preset.castShrubShadows;
    this.texAnisotropy = preset.anisotropy;
    this.renderScale = preset.renderScale;

    this.terrainUniforms.uShaderQuality.value = preset.shaderQuality;
    this.foliageUniforms.uShaderQuality.value = preset.shaderQuality;
    this.skyUniforms.uShaderQuality.value = preset.shaderQuality;
    this.starUniforms.uShaderQuality.value = preset.shaderQuality;
    this.starPoints.geometry.setDrawRange(0, preset.maxStars);
    this.applyRockTextureAnisotropy();
    void this.initRockLibraryAsync();

    this.handleResize();

    const p = this.pChunk();
    for (const c of this.chunks.values()) {
      const mat = c.mesh?.material as THREE.MeshLambertMaterial | undefined;
      if (mat?.map) {
        const d = Math.max(Math.abs(c.x - p[0]), Math.abs(c.y - p[1]));
        const nextAniso = this.getAnisotropyForDistance(d, c);
        if (mat.map.anisotropy !== nextAniso) {
          mat.map.anisotropy = nextAniso;
          mat.map.needsUpdate = true;
        }
      }
    }

    this.applyShadowConfig(preset.shadowMapSize, preset.softShadows);
    this.applyDynamicFoliageFades(true);
    this.vegScanPending = true;
    if (this.ready) {
      this.updateSunShadowFrustum();
      this.updateVegetationPatches();
    }
    this.emitHud(true);
  }

  private applyAutoQualityLevel(cfg: AutoQualityLevelConfig): void {
    const prevDrawDist = this.drawDist;
    const prevVegDensity = this.vegDensity;
    const prevCloudQuality = this.cloudQuality;
    const prevRenderScale = this.renderScale;

    this.qualityPreset = cfg.effectivePreset;
    const preset = QUALITY_PRESETS[cfg.effectivePreset];
    this.shadowFrustumRadius = preset.shadowFrustumRadius;
    this.castShrubShadows = preset.castShrubShadows;
    this.texAnisotropy = preset.anisotropy;
    this.renderScale = cfg.renderScale;
    this.shadowsEnabled = this.userShadowsDisabled ? false : cfg.shadowsEnabled;
    this.softShadowsEnabled = cfg.softShadows;
    this.syncShadowClipmapEnabled();
    this.drawDist = cfg.drawDist;
    this.vegDensity = cfg.vegDensity;

    this.terrainUniforms.uShaderQuality.value = cfg.shaderQuality;
    this.foliageUniforms.uShaderQuality.value = cfg.shaderQuality;
    this.skyUniforms.uShaderQuality.value = cfg.shaderQuality;
    this.starUniforms.uShaderQuality.value = cfg.shaderQuality;
    this.starPoints.geometry.setDrawRange(0, preset.maxStars);
    this.applyRockTextureAnisotropy();
    void this.initRockLibraryAsync();

    if (prevCloudQuality !== cfg.cloudQuality) {
      this.setCloudQuality(cfg.cloudQuality);
    } else if (prevRenderScale !== cfg.renderScale) {
      this.handleResize();
    }

    this.applyShadowConfig(cfg.shadowMapSize, cfg.softShadows);
    this.applyDynamicFoliageFades(true);

    if (prevVegDensity !== cfg.vegDensity) {
      this.applyVegDensity();
    }
    if (prevDrawDist !== cfg.drawDist && this.ready) {
      this.updateChunks();
    }
    this.vegScanPending = true;
    if (this.ready) {
      this.updateSunShadowFrustum();
      this.updateVegetationPatches();
    }
    this.emitHud(true);
  }

  public setShadowsEnabled(enabled: boolean): void {
    this.userShadowsDisabled = !enabled;
    this.shadowsEnabled = enabled;
    this.syncShadowClipmapEnabled();
    const preset = QUALITY_PRESETS[this.qualityPreset];
    const targetMapSize = this.qualityMode === 'auto' ? this.shadowMapSize : preset.shadowMapSize;
    const targetSoft = this.qualityMode === 'auto' ? this.softShadowsEnabled : preset.softShadows;
    this.applyShadowConfig(targetMapSize, targetSoft);
    if (this.ready) {
      this.updateSunShadowFrustum();
    }
  }

  private syncShadowClipmapEnabled(): void {
    const enabled = this.shadowClipmapHasRun && !this.userShadowsDisabled;
    this.terrainUniforms.uShadowClipmapBounds.value.w = enabled ? 1 : 0;
  }

  private applyShadowConfig(mapSize: number, softShadows: boolean): void {
    const active = !this.isSoftwareGl && this.shadowsEnabled;
    const prevEnabled = this.renderer.shadowMap.enabled;
    const nextType = THREE.PCFShadowMap;
    const typeChanged = this.renderer.shadowMap.type !== nextType;

    this.renderer.shadowMap.enabled = active;
    this.renderer.shadowMap.type = nextType;
    this.sunLight.castShadow = active;
    this.sunLight.shadow.radius = softShadows ? 2.2 : 1.0;

    if (this.shadowMapSize !== mapSize) {
      this.shadowMapSize = mapSize;
      this.sunLight.shadow.mapSize.set(mapSize, mapSize);
      if (this.sunLight.shadow.map) {
        this.sunLight.shadow.map.dispose();
        this.sunLight.shadow.map = null;
      }
    }

    this.activeShadowFrustum = computeDynamicShadowFrustum({
      preset: this.qualityPreset,
      shadowsEnabled: this.shadowsEnabled,
      mapSize: this.shadowMapSize,
      shadowScale: this.perfState.shadowScale,
      playerX: this.player.pos.x,
      playerY: this.player.pos.y,
      playerZ: this.player.pos.z,
      yaw: this.player.yaw,
      pitch: this.player.pitch,
      aglMeters: this.getAglMeters(),
      zoomFactor: this.getZoomFactor(),
    });
    this.shadowFrustumRadius = this.activeShadowFrustum.radius;
    this.sunLight.shadow.bias = this.activeShadowFrustum.bias;
    this.sunLight.shadow.normalBias = this.activeShadowFrustum.normalBias;
    this.sunLight.shadow.camera.near = this.activeShadowFrustum.cameraNear;
    this.sunLight.shadow.camera.far = this.activeShadowFrustum.cameraFar;
    this.sunLight.shadow.camera.left = -this.activeShadowFrustum.radius;
    this.sunLight.shadow.camera.right = this.activeShadowFrustum.radius;
    this.sunLight.shadow.camera.top = this.activeShadowFrustum.radius;
    this.sunLight.shadow.camera.bottom = -this.activeShadowFrustum.radius;
    this.sunLight.shadow.camera.updateProjectionMatrix();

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

  public setMilkyWayIntensity(intensity: number): void {
    this.milkyWayIntensity = clamp(intensity, 0, 2.5);
    this.skyUniforms.uMilkyWayVis.value = this.atmState.milkyWayVisibility * this.milkyWayIntensity;
  }

  public setMoonClarityAid(enabled: boolean): void {
    this.moonClarityAid = enabled;
    this.applyAtmosphere();
    this.emitHud(true);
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
    this.waterUniforms.uRainFactor.value = w === 'rain' ? 1.0 : w === 'overcast' ? 0.3 : 0.0;
    this.createParticles(w);
    this.applyAtmosphere();
  }

  public setCloudRegime(regime: CloudRegimeId): void {
    this.cloudRegime = regime;
    this.cloudCoverage = CLOUD_REGIME_PRESETS[regime].defaultCoverage;
    this.applyCloudSettings();
    this.emitHud(true);
  }

  public setCloudCoverage(coverage: number): void {
    this.cloudCoverage = clamp(coverage, 0, 1);
    this.applyCloudSettings();
  }

  public setCloudAltitudeOffset(offsetM: number): void {
    this.cloudAltitudeOffsetM = clamp(offsetM, -1500, 3000);
    this.applyCloudSettings();
    this.emitHud(true);
  }

  public setCloudWindSpeed(speedMps: number): void {
    this.cloudWindSpeedMps = clamp(speedMps, 0, 80);
    this.applyCloudSettings();
  }

  public setCloudWindDir(dirDeg: number): void {
    this.cloudWindDirDeg = ((dirDeg % 360) + 360) % 360;
    this.applyCloudSettings();
  }

  public setCloudEvolutionSpeed(speed: number): void {
    this.cloudEvolutionSpeed = clamp(speed, 0, 4);
  }

  public setCloudGodRaysEnabled(enabled: boolean): void {
    this.cloudGodRaysEnabled = enabled;
    this.applyAtmosphere();
  }

  public setCloudQuality(quality: CloudQualityId): void {
    this.cloudQuality = quality;
    const qCfg = CLOUD_QUALITY_PRESETS[quality];
    this.cloudShadowRT.setSize(qCfg.shadowMapRes, qCfg.shadowMapRes);
    this.cloudShadowUniforms.uShadowSteps.value = qCfg.shadowSteps;
    this.cloudShadowDirty = true;
    this.applyCloudSettings();
    this.handleResize();
    this.applyAtmosphere();
  }

  public setAudioEnabled(enabled: boolean): void {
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

  public setMaskDebugMode(mode: number): void {
    const next = ((Math.round(mode) % 5) + 5) % 5;
    this.maskDebugMode = next;
    this.maskDebug = next > 0;
    this.terrainUniforms.uMaskDebug.value = next > 0 ? 1 : 0;
    this.terrainUniforms.uMaskDebugMode.value = next;
    this.emitHud(true);
  }

  public setMaskDebug(enabled: boolean): void {
    this.setMaskDebugMode(enabled ? 1 : 0);
  }

  public toggleMaskDebug(): void {
    this.setMaskDebugMode((this.maskDebugMode + 1) % 5);
  }

  public setPerfDebug(enabled: boolean): void {
    this.perfDebug = enabled;
    this.emitHud(true);
  }

  public togglePerfDebug(): void {
    this.setPerfDebug(!this.perfDebug);
  }

  public captureSnapshot(): string {
    this.renderFrame();
    return this.renderer.domElement.toDataURL('image/png');
  }

  // ---- Lighting, Procedural Sky Dome, Volumetric Clouds, Moon, Stars & Constellations ----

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
        uniform vec3 uMoonExtinctionRgb;
        uniform vec3 uSkyZenith;
        uniform vec3 uSkyHorizon;
        uniform vec3 uSunGlow;
        uniform float uSunDisc;
        uniform float uHorizonSin;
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
          float elev = clamp(dir.y - uHorizonSin, -0.25, 1.0);
          float sunRelY = uSunDir.y - uHorizonSin;
          float nightFactor = 1.0 - smoothstep(-0.14, 0.08, sunRelY);
          float gradPow = mix(0.48, 0.24, nightFactor);
          float skyGrad = pow(max(elev, 0.0), gradPow);
          vec3 col = mix(uSkyHorizon, uSkyZenith, skyGrad);

          // Darker ground reflection below the elevation-adjusted horizon line
          if (elev < 0.0) {
            col = mix(uSkyHorizon, uSkyHorizon * 0.35, smoothstep(0.0, -0.22, elev));
          }

          float sunDot = max(dot(dir, normalize(uSunDir)), 0.0);
          float sunWrap = clamp(dot(dir, normalize(uSunDir)) * 0.52 + 0.48, 0.0, 1.0);
          float horizonBand = pow(1.0 - max(elev, 0.0), 2.5);

          // Warm Rayleigh/Mie sunset, sunrise & sub-horizon twilight scatter near solar azimuth
          float sunVis = smoothstep(-0.24, 0.12, sunRelY);
          float broadScatter = (pow(sunDot, 3.6) * 0.55 + pow(sunWrap, 2.2) * 0.35) * horizonBand * sunVis;
          col = mix(col, uSunGlow, clamp(broadScatter, 0.0, 0.85));

          // Anti-solar Belt of Venus twilight blush during civil/nautical twilight
          if (uShaderQuality > 0.5) {
            float twi = smoothstep(-0.16, 0.02, sunRelY) * (1.0 - smoothstep(0.06, 0.28, sunRelY));
            float antiSun = max(dot(dir, -normalize(uSunDir)), 0.0);
            col += vec3(0.18, 0.07, 0.14) * pow(antiSun, 2.0) * horizonBand * twi;
          }

          // Solar aureole & sun disc
          if (uSunDisc > 0.01) {
            float aureole = pow(sunDot, 56.0) * 0.55 * uSunDisc;
            float disc = smoothstep(0.99935, 0.99972, sunDot) * 2.6 * uSunDisc;
            col += uSunGlow * (aureole + disc);
          }

          // Subtle lunar atmospheric halo & horizon twilight scatter tinted by lunar extinction
          if (uMoonGlow > 0.005 && elev > -0.02) {
            float moonDot = max(dot(dir, normalize(uMoonDir)), 0.0);
            float moonHalo = pow(moonDot, 36.0) * 0.20 * uMoonGlow * smoothstep(-0.02, 0.05, elev);
            vec3 haloTint = mix(vec3(0.56, 0.68, 0.94), vec3(0.96, 0.72, 0.48), 1.0 - clamp(uMoonExtinctionRgb.b / max(0.01, uMoonExtinctionRgb.r), 0.0, 1.0));
            col += haloTint * moonHalo;
          }

          // Procedural Galactic Milky Way band + Great Rift dust lanes + fine unresolved star-cloud sheen
          if (uMilkyWayVis > 0.01 && elev > 0.0) {
            vec3 gal = normalize(uWorldToGalMat * dir);
            float galLat = abs(gal.z);
            float band = exp(-galLat * galLat * 24.0);
            float coreBulge = pow(max(gal.x, 0.0) * 0.5 + 0.5, 2.5) * exp(-galLat * galLat * 8.5);
            float winterArm = exp(-galLat * galLat * 14.0) * (0.62 + 0.38 * smoothstep(-1.0, 0.4, gal.x));
            float mwMask = (band * 0.85 + coreBulge * 0.65 + winterArm * 0.22) * smoothstep(0.0, 0.06, elev);

            if (mwMask > 0.01) {
              float starCloud = uShaderQuality > 0.5
                ? mwFbm(gal * 5.6)
                : mwNoise3(gal * 4.5);
              float fineClouds = uShaderQuality > 0.5
                ? mwNoise3(gal * 19.0 + vec3(2.1, -5.4, 3.3))
                : 0.5;
              float dustLane = uShaderQuality > 0.5
                ? smoothstep(0.28, 0.68, mwNoise3(gal * 10.5 + vec3(3.1, 1.4, -2.2)))
                : 0.5;
              float riftCenter = exp(-pow(gal.z / 0.042, 2.0)) * (0.48 + 0.52 * max(gal.x, 0.0));
              float absorption = 1.0 - riftCenter * (0.45 + 0.50 * dustLane);

              // Delicate unresolved starlight grain inside Milky Way clouds
              float microSparkle = 0.88 + 0.24 * mwHash3(floor(gal * 340.0));

              float moonWash = 1.0;
              if (uMoonGlow > 0.01) {
                float mDot = max(dot(dir, normalize(uMoonDir)), 0.0);
                moonWash = 1.0 - smoothstep(0.84, 1.0, mDot) * uMoonGlow * 0.78;
              }

              vec3 armColor = vec3(0.045, 0.082, 0.165);
              vec3 coreColor = vec3(0.165, 0.132, 0.105);
              vec3 mwColor = mix(armColor, coreColor, clamp(coreBulge * 1.25, 0.0, 1.0));
              float intensity = mwMask * (0.38 + 0.90 * starCloud) * (0.72 + 0.56 * fineClouds) * microSparkle * absorption * moonWash * uMilkyWayVis;
              col += mwColor * intensity * 0.42;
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
        uniform vec3 uMoonRight;
        uniform vec3 uMoonUp;
        uniform float uMoonSize;
        varying vec2 vDiscUv;
        varying vec3 vWorldDir;
        void main() {
          vDiscUv = position.xy * 2.0;
          vec3 worldPos = uMoonDir * 27000.0
            + uMoonRight * (position.x * uMoonSize)
            + uMoonUp * (position.y * uMoonSize);
          vWorldDir = normalize(worldPos);
          gl_Position = projectionMatrix * modelViewMatrix * vec4(worldPos, 1.0);
        }
      `,
      fragmentShader: `
        uniform vec3 uSunDir;
        uniform vec3 uMoonDir;
        uniform vec3 uMoonRight;
        uniform vec3 uMoonUp;
        uniform vec3 uMoonExtinctionRgb;
        uniform float uMoonIllum;
        uniform float uMoonVis;
        uniform vec3 uSkyZenith;
        uniform vec3 uSkyHorizon;
        uniform vec3 uSunGlow;
        uniform float uHorizonSin;
        varying vec2 vDiscUv;
        varying vec3 vWorldDir;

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

        float lunarFbm(vec3 p) {
          float v = lunarNoise(p) * 0.55;
          v += lunarNoise(p * 2.13 + vec3(4.2, -3.1, 1.7)) * 0.28;
          v += lunarNoise(p * 4.61 - vec3(2.8, 5.4, 3.9)) * 0.17;
          return v;
        }

        float mareBasin(vec2 uv, vec2 center, vec2 radii, float angle) {
          vec2 d = uv - center;
          float ca = cos(angle), sa = sin(angle);
          vec2 r = vec2(ca * d.x + sa * d.y, -sa * d.x + ca * d.y) / radii;
          return exp(-dot(r, r));
        }

        void main() {
          float r2 = dot(vDiscUv, vDiscUv);
          if (r2 > 1.0) discard;
          vec3 mDir = normalize(uMoonDir);
          float maxExt = max(uMoonExtinctionRgb.r, max(uMoonExtinctionRgb.g, uMoonExtinctionRgb.b));
          if (mDir.y - uHorizonSin <= -0.025 || maxExt <= 0.004 || uMoonVis <= 0.01) discard;

          float z = sqrt(1.0 - r2);
          // Selenographic surface normal in Moon-fixed frame (+X = Selenographic East, +Y = Lunar North, +Z = Sub-Earth)
          vec3 selenoN = normalize(vec3(vDiscUv.x, vDiscUv.y, z));
          // World-space surface normal aligned with exact observer horizon & parallactic orientation
          vec3 sphereN = normalize(uMoonRight * vDiscUv.x + uMoonUp * vDiscUv.y - mDir * z);

          // Realistic near-side lunar maria layout + highland contrast & crater rays
          vec2 suv = selenoN.xy;
          float mariaMask = 0.0;
          mariaMask = max(mariaMask, mareBasin(suv, vec2(-0.22,  0.34), vec2(0.28, 0.24),  0.2) * 0.90); // Imbrium
          mariaMask = max(mariaMask, mareBasin(suv, vec2( 0.22,  0.28), vec2(0.20, 0.18), -0.2) * 0.85); // Serenitatis
          mariaMask = max(mariaMask, mareBasin(suv, vec2( 0.34,  0.04), vec2(0.22, 0.18),  0.3) * 0.88); // Tranquillitatis
          mariaMask = max(mariaMask, mareBasin(suv, vec2( 0.62,  0.24), vec2(0.11, 0.10),  0.1) * 0.92); // Crisium
          mariaMask = max(mariaMask, mareBasin(suv, vec2( 0.56, -0.08), vec2(0.16, 0.16), -0.3) * 0.82); // Fecunditatis
          mariaMask = max(mariaMask, mareBasin(suv, vec2( 0.30, -0.22), vec2(0.14, 0.13),  0.0) * 0.78); // Nectaris
          mariaMask = max(mariaMask, mareBasin(suv, vec2(-0.56,  0.10), vec2(0.26, 0.38), -0.25) * 0.90); // Oceanus Procellarum
          mariaMask = max(mariaMask, mareBasin(suv, vec2(-0.42, -0.30), vec2(0.16, 0.14),  0.15) * 0.78); // Humorum/Nubium

          float detail = lunarFbm(selenoN * 6.5);
          float craters = lunarNoise(selenoN * 22.0);
          float mariaMod = clamp(mariaMask * (0.68 + 0.64 * detail), 0.0, 1.0);
          float highlandAlbedo = 0.82 + 0.18 * detail;
          float mareAlbedo = 0.40 + 0.14 * craters;
          float albedo = mix(highlandAlbedo, mareAlbedo, smoothstep(0.18, 0.72, mariaMod));

          // Bright Tycho & Copernicus highland crater ejecta accents
          float tychoDist = length(suv - vec2(-0.14, -0.62));
          float copernicusDist = length(suv - vec2(-0.30,  0.14));
          albedo += exp(-tychoDist * 14.0) * 0.14 + exp(-copernicusDist * 18.0) * 0.08;
          albedo *= 0.92 + 0.12 * craters;

          // Physical Lommel-Seeliger + subtle Lambertian lunar regolith scattering + opposition surge
          vec3 sDir = normalize(uSunDir);
          float mu0 = max(dot(sphereN, sDir), 0.0);
          float mu = max(z, 0.0);
          float lommel = mu0 / (mu0 + mu + 0.085);
          float terminatorSoft = smoothstep(0.0, 0.04, mu0);
          float oppSurge = 1.0 + 0.22 * pow(uMoonIllum, 4.0);
          float sunlit = terminatorSoft * mix(lommel * 1.65, mu0, 0.16) * oppSurge;

          // Subtle cool earthshine on the unlit limb (strongest near New Moon, attenuated in bright daylight)
          float earthshineStrength = 0.032 * (1.0 - 0.85 * uMoonIllum);
          vec3 earthshine = vec3(0.76, 0.85, 1.0) * albedo * earthshineStrength;

          // Foreground sky radiance at Moon direction so unlit limb blends seamlessly in daytime/twilight
          vec3 dir = normalize(vWorldDir);
          float elev = clamp(dir.y - uHorizonSin, -0.25, 1.0);
          float sunRelY = sDir.y - uHorizonSin;
          float nightFactor = 1.0 - smoothstep(-0.14, 0.08, sunRelY);
          float gradPow = mix(0.48, 0.24, nightFactor);
          vec3 skyBg = mix(uSkyHorizon, uSkyZenith, pow(max(elev, 0.0), gradPow));
          float sunDot = max(dot(dir, sDir), 0.0);
          float sunWrap = clamp(dot(dir, sDir) * 0.52 + 0.48, 0.0, 1.0);
          float horizonBand = pow(1.0 - max(elev, 0.0), 2.5);
          float sunVis = smoothstep(-0.24, 0.12, sunRelY);
          float broadScatter = (pow(sunDot, 3.6) * 0.55 + pow(sunWrap, 2.2) * 0.35) * horizonBand * sunVis;
          skyBg = mix(skyBg, uSunGlow, clamp(broadScatter, 0.0, 0.85));

          // Chromatic Rayleigh/aerosol atmospheric extinction (dims & reddens near 0° horizon)
          float skyLum = dot(skyBg, vec3(0.3, 0.59, 0.11));
          float dayEarthshineFade = 1.0 - smoothstep(0.04, 0.25, skyLum);
          vec3 lunarSurface = (vec3(1.0, 0.98, 0.94) * albedo * sunlit * 1.55 + earthshine * dayEarthshineFade) * uMoonExtinctionRgb;

          float edgeAA = smoothstep(1.0, 0.92, sqrt(r2));
          vec3 finalCol = skyBg + lunarSurface * uMoonVis;

          gl_FragColor = vec4(finalCol, edgeAA);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }
      `,
    });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.frustumCulled = false;
    mesh.renderOrder = -7;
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
        uniform float uHorizonSin;
        uniform float uElevationScale;
        varying vec3 vColor;
        varying float vBright;

        void main() {
          vec3 worldDir = normalize((modelMatrix * vec4(position, 0.0)).xyz);
          float relY = worldDir.y - uHorizonSin;
          if (relY <= -0.004 || uStarVis <= 0.005) {
            vBright = 0.0;
            vColor = aColor;
            gl_PointSize = 0.0;
            gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
            return;
          }

          float sinAlt = max(relY, 0.004);
          float airmass = (1.0 / (sinAlt + 0.04)) * uElevationScale;
          float horizonFade = smoothstep(-0.002, 0.045, relY);
          vec3 rgbExt = exp(-vec3(0.085, 0.145, 0.265) * max(0.0, airmass - uElevationScale));
          float flux = clamp(pow(10.0, -0.36 * (aMag - 1.35)), 0.022, 3.6);

          float twinkle = 1.0;
          if (uShaderQuality > 0.5) {
            float rate = 2.4 + fract(aSeed) * 2.6;
            float airDepth = 1.0 - clamp(relY, 0.0, 1.0) * 0.6;
            twinkle = 1.0 + 0.18 * airDepth * sin(uTime * rate + aSeed * 19.0);
          }

          vColor = aColor * rgbExt;
          vBright = flux * horizonFade * twinkle * uStarVis;

          float basePx = clamp(4.2 - aMag * 0.52, 1.35, 6.8);
          gl_PointSize = basePx * uPixelRatio;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: `
        varying vec3 vColor;
        varying float vBright;

        void main() {
          if (vBright <= 0.003) discard;
          vec2 c = gl_PointCoord * 2.0 - 1.0;
          float r2 = dot(c, c);
          if (r2 > 1.0) discard;
          float core = exp(-r2 * 11.5);
          float halo = exp(-r2 * 3.0) * 0.28;
          float profile = clamp(core + halo, 0.0, 1.0);
          gl_FragColor = vec4(vColor * vBright * (0.65 + 0.85 * core), profile);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }
      `,
    });

    const pts = new THREE.Points(geo, mat);
    pts.frustumCulled = false;
    pts.renderOrder = -9;
    return pts;
  }

  private createPlanetField(): {
    points: THREE.Points;
    posAttr: THREE.BufferAttribute;
    colAttr: THREE.BufferAttribute;
    magAttr: THREE.BufferAttribute;
  } {
    const count = 5;
    const positions = new Float32Array(count * 3);
    const colors = new Float32Array(count * 3);
    const mags = new Float32Array(count);

    const geo = new THREE.BufferGeometry();
    const posAttr = new THREE.BufferAttribute(positions, 3);
    const colAttr = new THREE.BufferAttribute(colors, 3);
    const magAttr = new THREE.BufferAttribute(mags, 1);
    geo.setAttribute('position', posAttr);
    geo.setAttribute('aColor', colAttr);
    geo.setAttribute('aMag', magAttr);

    const mat = new THREE.ShaderMaterial({
      uniforms: {
        uStarVis: this.starUniforms.uStarVis,
        uPixelRatio: this.starUniforms.uPixelRatio,
        uHorizonSin: this.starUniforms.uHorizonSin,
      },
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      fog: false,
      vertexShader: `
        attribute vec3 aColor;
        attribute float aMag;
        uniform float uStarVis;
        uniform float uPixelRatio;
        uniform float uHorizonSin;
        varying vec3 vColor;
        varying float vBright;

        void main() {
          vec3 worldDir = normalize(position);
          float relY = worldDir.y - uHorizonSin;
          if (relY <= -0.005 || uStarVis <= 0.005 || length(aColor) <= 0.001) {
            vBright = 0.0;
            vColor = vec3(0.0);
            gl_PointSize = 0.0;
            gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
            return;
          }
          float horizonFade = smoothstep(-0.003, 0.035, relY);
          // Bright naked-eye planets (Venus -4, Jupiter -2.5, Mars -1.5..+1.5) shine through early twilight
          float planetVis = smoothstep(0.0, 0.25, uStarVis + clamp(0.18 - aMag * 0.04, 0.0, 0.22));
          float flux = clamp(pow(10.0, -0.34 * (aMag - 1.5)), 0.35, 5.5);
          vColor = aColor;
          vBright = flux * horizonFade * planetVis;
          float basePx = clamp(5.2 - aMag * 0.55, 2.8, 8.2);
          gl_PointSize = basePx * uPixelRatio;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: `
        varying vec3 vColor;
        varying float vBright;

        void main() {
          if (vBright <= 0.003) discard;
          vec2 c = gl_PointCoord * 2.0 - 1.0;
          float r2 = dot(c, c);
          if (r2 > 1.0) discard;
          float core = exp(-r2 * 13.0);
          float halo = exp(-r2 * 3.4) * 0.34;
          float profile = clamp(core + halo, 0.0, 1.0);
          gl_FragColor = vec4(vColor * vBright * (0.75 + 0.9 * core), profile);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }
      `,
    });

    const points = new THREE.Points(geo, mat);
    points.frustumCulled = false;
    points.renderOrder = -9;
    return { points, posAttr, colAttr, magAttr };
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
        uniform float uHorizonSin;
        varying float vWorldY;
        void main() {
          float horMask = smoothstep(0.005, 0.09, vWorldY - uHorizonSin);
          float alpha = horMask * uStarVis * 0.42;
          if (alpha <= 0.01) discard;
          gl_FragColor = vec4(uLineColor, alpha);
        }
      `,
    });
    const lines = new THREE.LineSegments(geo, lineMat);
    lines.frustumCulled = false;
    lines.renderOrder = -8;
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
    const hSin = Math.sin((this.atmState.horizonDipDeg * Math.PI) / 180);
    for (let i = 0; i < this.constellationSprites.length; i++) {
      const entry = this.constellationSprites[i];
      const wy = m[3] * entry.eqjDir[0] + m[4] * entry.eqjDir[1] + m[5] * entry.eqjDir[2];
      const relY = wy - hSin;
      if (relY > 0.06) {
        entry.sprite.visible = true;
        const horFade = clamp((relY - 0.06) / 0.14, 0, 1);
        (entry.sprite.material as THREE.SpriteMaterial).opacity = 0.75 * vis * horFade;
      } else {
        entry.sprite.visible = false;
      }
    }
  }

  /**
   * Samples loaded DEM terrain along horizontal direction (dx, dz) to find the highest
   * surrounding mountain ridge elevation angle in degrees (for realistic mountain shadow occlusion).
   */
  private sampleTerrainHorizonAngleDeg(dirX: number, dirZ: number): number | undefined {
    if (!this.ready || this.chunks.size === 0) return undefined;
    const hLen = Math.hypot(dirX, dirZ);
    if (hLen < 1e-4) return undefined;
    const nx = dirX / hLen;
    const nz = dirZ / hLen;
    const px = this.player.pos.x;
    const py = this.player.pos.y;
    const pz = this.player.pos.z;

    let maxDeg = -10;
    let sampled = false;
    let dist = 45;
    for (let i = 0; i < 16; i++) {
      const h = this.heightAt(px + nx * dist, pz + nz * dist);
      if (h !== null) {
        sampled = true;
        const ang = (Math.atan2(h - py, dist) * 180) / Math.PI;
        if (ang > maxDeg) maxDeg = ang;
      }
      dist *= 1.38;
    }
    return sampled ? clamp(maxDeg, -8, 65) : undefined;
  }

  private applyAtmosphere(): void {
    const elevM = Math.max(0, this.player.pos.y - EYE_HEIGHT);
    // First compute ephemeris directions, then evaluate local terrain ridge occlusion along Sun & Moon azimuths
    const pre = computeAtmosphereState(
      {
        dateMs: this.dateMs,
        latitude: this.centerLat,
        longitude: this.centerLon,
        elevation: elevM,
        weather: this.weather,
      },
      this.atmState
    );

    const sunHorDeg =
      pre.sunElevationDeg > -5 && pre.sunElevationDeg < 55
        ? this.sampleTerrainHorizonAngleDeg(pre.sunDir[0], pre.sunDir[2])
        : undefined;
    const moonHorDeg =
      pre.moonElevationDeg > -5 && pre.moonElevationDeg < 55
        ? this.sampleTerrainHorizonAngleDeg(pre.moonDir[0], pre.moonDir[2])
        : undefined;

    const atm =
      sunHorDeg !== undefined || moonHorDeg !== undefined
        ? computeAtmosphereState(
            {
              dateMs: this.dateMs,
              latitude: this.centerLat,
              longitude: this.centerLon,
              elevation: elevM,
              sunTerrainHorizonDeg: sunHorDeg,
              moonTerrainHorizonDeg: moonHorDeg,
              weather: this.weather,
            },
            this.atmState
          )
        : pre;

    this.timeHours = atm.timeHours;
    this.lastHorizonEvalPos[0] = this.player.pos.x;
    this.lastHorizonEvalPos[1] = this.player.pos.y;
    this.lastHorizonEvalPos[2] = this.player.pos.z;
    this.lastHorizonEvalMs = performance.now();

    const horizonSin = Math.sin((atm.horizonDipDeg * Math.PI) / 180);
    const elevScale = Math.exp(-Math.max(0, elevM) / 8500);

    const bg = this.scene.background as THREE.Color;
    bg.setRGB(atm.fogColor[0], atm.fogColor[1], atm.fogColor[2]);
    this.fog.color.copy(bg);
    this.fog.density = atm.fogDensity;
    this.oceanUniforms.uFogDensity.value = atm.fogDensity;
    this.renderer.toneMappingExposure = atm.exposure;

    this.skyUniforms.uSunDir.value.set(atm.sunDir[0], atm.sunDir[1], atm.sunDir[2]).normalize();
    this.skyUniforms.uMoonDir.value.set(atm.moonDir[0], atm.moonDir[1], atm.moonDir[2]).normalize();
    const moonClear = this.weather === 'clear' ? 1.0 : this.weather === 'overcast' ? 0.25 : 0.12;
    const moonGlow = atm.moonIllumination * atm.moonExtinction * moonClear;
    this.skyUniforms.uMoonGlow.value = moonGlow;
    this.skyUniforms.uMoonExtinctionRgb.value.set(
      atm.moonExtinctionRgb[0],
      atm.moonExtinctionRgb[1],
      atm.moonExtinctionRgb[2]
    );
    this.skyUniforms.uSkyZenith.value.setRGB(atm.skyZenith[0], atm.skyZenith[1], atm.skyZenith[2]);
    this.skyUniforms.uSkyHorizon.value.setRGB(atm.skyHorizon[0], atm.skyHorizon[1], atm.skyHorizon[2]);
    this.skyUniforms.uSunGlow.value.setRGB(atm.sunGlowColor[0], atm.sunGlowColor[1], atm.sunGlowColor[2]);
    this.skyUniforms.uSunDisc.value = atm.sunDiscIntensity;
    this.skyUniforms.uHorizonSin.value = horizonSin;
    this.skyUniforms.uMilkyWayVis.value = atm.milkyWayVisibility * this.milkyWayIntensity;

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

    // True angular apparent diameter at distance 27000 (with optional 3.5x clarity aid)
    const moonDiamRad = (atm.moonAngularDiamDeg * Math.PI) / 180;
    const trueMoonWorldDiam = 2 * 27000 * Math.tan(moonDiamRad * 0.5);
    this.moonUniforms.uMoonSize.value = trueMoonWorldDiam * (this.moonClarityAid ? 3.5 : 1.0);
    this.moonUniforms.uMoonRight.value.set(atm.moonRight[0], atm.moonRight[1], atm.moonRight[2]).normalize();
    this.moonUniforms.uMoonUp.value.set(atm.moonUp[0], atm.moonUp[1], atm.moonUp[2]).normalize();
    this.moonUniforms.uMoonExtinctionRgb.value.set(
      atm.moonExtinctionRgb[0],
      atm.moonExtinctionRgb[1],
      atm.moonExtinctionRgb[2]
    );
    this.moonUniforms.uMoonIllum.value = atm.moonIllumination;
    this.moonUniforms.uMoonVis.value = moonClear;
    this.moonUniforms.uHorizonSin.value = horizonSin;
    this.moonMesh.visible = atm.moonElevationDeg > atm.horizonDipDeg - 1.0 && moonClear > 0.05;

    this.starUniforms.uStarVis.value = atm.starVisibility;
    this.starUniforms.uHorizonSin.value = horizonSin;
    this.starUniforms.uElevationScale.value = elevScale;
    this.starPoints.visible = atm.starVisibility > 0.005;

    // Update naked-eye planetary positions, magnitudes & horizon extinction (zero-GC)
    const pPosArr = this.planetPosAttr.array as Float32Array;
    const pColArr = this.planetColAttr.array as Float32Array;
    const pMagArr = this.planetMagAttr.array as Float32Array;
    for (let i = 0; i < atm.planets.length; i++) {
      const p = atm.planets[i];
      pPosArr[i * 3] = p.worldDir[0] * 26400;
      pPosArr[i * 3 + 1] = p.worldDir[1] * 26400;
      pPosArr[i * 3 + 2] = p.worldDir[2] * 26400;
      if (p.visible) {
        pColArr[i * 3] = p.color[0] * p.extinctionRgb[0];
        pColArr[i * 3 + 1] = p.color[1] * p.extinctionRgb[1];
        pColArr[i * 3 + 2] = p.color[2] * p.extinctionRgb[2];
      } else {
        pColArr[i * 3] = 0;
        pColArr[i * 3 + 1] = 0;
        pColArr[i * 3 + 2] = 0;
      }
      pMagArr[i] = p.mag;
    }
    this.planetPosAttr.needsUpdate = true;
    this.planetColAttr.needsUpdate = true;
    this.planetMagAttr.needsUpdate = true;
    this.planetPoints.visible = atm.starVisibility > 0.005;

    this.constellationUniforms.uStarVis.value = atm.starVisibility;
    this.constellationUniforms.uHorizonSin.value = horizonSin;
    this.updateConstellationSprites();

    this._lightDir.set(atm.lightDir[0], atm.lightDir[1], atm.lightDir[2]).normalize();
    this.foliageUniforms.uSunDir.value.copy(this.skyUniforms.uSunDir.value);
    this.foliageUniforms.uSunGlow.value.copy(this.skyUniforms.uSunGlow.value);

    this.terrainUniforms.uSunDirectVis.value = atm.sunDirectVisibility;
    this.terrainUniforms.uMoonDir.value.copy(this.skyUniforms.uMoonDir.value);
    this.terrainUniforms.uMoonLightColor.value.setRGB(
      atm.moonLightColor[0],
      atm.moonLightColor[1],
      atm.moonLightColor[2]
    );
    this.terrainUniforms.uMoonLightFactor.value = atm.moonLightIntensity;

    this.sunLight.color.setRGB(atm.sunLightColor[0], atm.sunLightColor[1], atm.sunLightColor[2]);
    this.sunLight.intensity = atm.sunLightIntensity;
    this.hemiLight.color.setRGB(atm.hemiSkyColor[0], atm.hemiSkyColor[1], atm.hemiSkyColor[2]);
    this.hemiLight.groundColor.setRGB(atm.hemiGroundColor[0], atm.hemiGroundColor[1], atm.hemiGroundColor[2]);
    this.hemiLight.intensity = atm.hemiIntensity;
    this.fillLight.intensity = atm.isNight ? 0.02 + atm.moonLightIntensity * 0.14 : 0.28;

    this.applyCloudAtmosphere();
    this.updateSunShadowFrustum();
  }

  private updateTerrainBoundsFromChunks(): void {
    let minH = Infinity;
    let maxH = -Infinity;
    let sum = 0;
    let count = 0;
    for (const c of this.chunks.values()) {
      const grid = c.H2 ?? c.H;
      if (!grid) continue;
      for (let j = 0; j < TILE_RES; j += 8) {
        const row = j * TILE_RES;
        for (let i = 0; i < TILE_RES; i += 8) {
          const h = grid[row + i];
          if (!Number.isFinite(h)) continue;
          if (h < minH) minH = h;
          if (h > maxH) maxH = h;
          sum += h;
          count++;
        }
      }
    }
    if (count > 0) {
      this.terrainMinM = minH;
      this.terrainMaxM = maxH;
      this.terrainMeanM = sum / count;
      this.hasTerrainBounds = true;
      this.applyCloudSettings();
    }
  }

  private applyCloudSettings(): void {
    const preset = CLOUD_REGIME_PRESETS[this.cloudRegime];
    const qCfg = CLOUD_QUALITY_PRESETS[this.cloudQuality];
    const bounds = computeCloudLayerBounds({
      terrainMinM: this.hasTerrainBounds ? this.terrainMinM : 200,
      terrainMeanM: this.hasTerrainBounds ? this.terrainMeanM : 600,
      terrainMaxM: this.hasTerrainBounds ? this.terrainMaxM : 1200,
      regime: this.cloudRegime,
      altitudeOffsetM: this.cloudAltitudeOffsetM,
    });
    this.cloudBaseY = bounds.cloudBaseY;
    this.cloudTopY = bounds.cloudTopY;
    this.cloudCirrusY = bounds.cirrusBaseY;

    const wind = computeCloudWindVector(this.cloudWindSpeedMps, this.cloudWindDirDeg);
    this.waterUniforms.uWindSpeed.value = this.cloudWindSpeedMps;
    const wMag = Math.hypot(wind.vx, wind.vz) || 1;
    this.waterUniforms.uWindDir.value.set(wind.vx / wMag, wind.vz / wMag);
    const stormBoost = this.weather === 'overcast' ? 0.16 : this.weather === 'rain' || this.weather === 'snow' ? 0.24 : 0;
    const effectiveCoverage = clamp(this.cloudCoverage + stormBoost * (1 - this.cloudCoverage * 0.45), 0, 1);

    this.cloudUniforms.uCloudBaseY.value = this.cloudBaseY;
    this.cloudUniforms.uCloudTopY.value = this.cloudTopY;
    this.cloudUniforms.uCirrusBaseY.value = this.cloudCirrusY;
    this.cloudUniforms.uWindShear.value.set(wind.shearX, wind.shearZ);
    this.cloudUniforms.uCloudCover.value = effectiveCoverage;
    this.cloudUniforms.uDensityMult.value = preset.densityMult * (1 + stormBoost * 0.65);
    this.cloudUniforms.uTowerBias.value = preset.towerBias;
    this.cloudUniforms.uAnvilSpread.value = preset.anvilSpread;
    this.cloudUniforms.uCloudTypeRatio.value = preset.cloudTypeRatio;
    this.cloudUniforms.uCirrusAmount.value =
      this.weather === 'rain' || this.weather === 'snow' ? preset.cirrusAmount * 0.35 : preset.cirrusAmount;
    this.cloudUniforms.uDetailStrength.value = qCfg.detailStrength;
    this.cloudUniforms.uMaxSteps.value = qCfg.maxSteps;
    this.cloudUniforms.uLightSteps.value = qCfg.lightSteps;

    this.cloudShadowUniforms.uShadowSteps.value = qCfg.shadowSteps;
    this.terrainUniforms.uCloudCover.value = effectiveCoverage;
    this.terrainUniforms.uCloudBaseY.value = this.cloudBaseY;
    this.terrainUniforms.uCloudTopY.value = this.cloudTopY;
    this.cloudShadowDirty = true;
  }

  private applyCloudAtmosphere(): void {
    this.applyCloudSettings();
    const qCfg = CLOUD_QUALITY_PRESETS[this.cloudQuality];
    const godRaysActive = this.cloudGodRaysEnabled && qCfg.godRaysEnabled;
    const cl = computeCloudLightingState(this.atmState, godRaysActive);

    this.cloudUniforms.uLightDir.value.set(
      cl.primaryLightDir[0],
      cl.primaryLightDir[1],
      cl.primaryLightDir[2]
    ).normalize();
    this.cloudUniforms.uLightColor.value.setRGB(
      cl.primaryLightColor[0],
      cl.primaryLightColor[1],
      cl.primaryLightColor[2]
    );
    this.cloudUniforms.uLightIntensity.value = cl.primaryLightIntensity;
    this.cloudUniforms.uAmbientSky.value.setRGB(
      cl.ambientSkyColor[0],
      cl.ambientSkyColor[1],
      cl.ambientSkyColor[2]
    );
    this.cloudUniforms.uAmbientGround.value.setRGB(
      cl.ambientGroundColor[0],
      cl.ambientGroundColor[1],
      cl.ambientGroundColor[2]
    );
    this.cloudUniforms.uHorizonColor.value.setRGB(
      cl.horizonHazeColor[0],
      cl.horizonHazeColor[1],
      cl.horizonHazeColor[2]
    );
    this.cloudUniforms.uCirrusColor.value.setRGB(
      cl.cirrusColor[0],
      cl.cirrusColor[1],
      cl.cirrusColor[2]
    );
    this.cloudUniforms.uFogDensity.value = this.atmState.fogDensity;

    this.compositeUniforms.uGodRayStrength.value = cl.godRayStrength;
    this.compositeUniforms.uGodRayColor.value.setRGB(
      this.atmState.sunGlowColor[0],
      this.atmState.sunGlowColor[1],
      this.atmState.sunGlowColor[2]
    );

    const effectiveCover = this.cloudUniforms.uCloudCover.value;
    this.terrainUniforms.uCloudShadowStrength.value =
      effectiveCover > 0.005 ? cl.groundShadowStrength : 0;
  }

  private createCloudRaymarchMaterial(): THREE.ShaderMaterial {
    return new THREE.ShaderMaterial({
      glslVersion: THREE.GLSL3,
      uniforms: this.cloudUniforms,
      depthTest: false,
      depthWrite: false,
      vertexShader: `
        out vec2 vUv;
        void main() {
          vUv = uv;
          gl_Position = vec4(position.xy, 0.0, 1.0);
        }
      `,
      fragmentShader: `
        precision highp float;
        precision highp sampler3D;

        layout(location = 0) out vec4 fragColor;

        uniform sampler2D tSceneDepth;
        uniform sampler3D uShapeTex;
        uniform sampler3D uDetailTex;
        uniform sampler2D uWeatherTex;
        uniform sampler2D uBlueNoiseTex;
        uniform vec3 uCamRight;
        uniform vec3 uCamUp;
        uniform vec3 uCamForward;
        uniform vec3 uCamPos;
        uniform float uTanHalfFov;
        uniform float uAspect;
        uniform float uCamNear;
        uniform float uCamFar;
        uniform vec2 uCloudRes;
        uniform float uCloudBaseY;
        uniform float uCloudTopY;
        uniform float uCirrusBaseY;
        uniform float uMaxCloudDist;
        uniform vec2 uWindOffset;
        uniform vec2 uWindShear;
        uniform vec2 uCirrusOffset;
        uniform float uEvolTime;
        uniform float uCloudCover;
        uniform float uDensityMult;
        uniform float uTowerBias;
        uniform float uAnvilSpread;
        uniform float uCloudTypeRatio;
        uniform float uCirrusAmount;
        uniform float uDetailStrength;
        uniform float uMaxSteps;
        uniform float uLightSteps;
        uniform vec3 uLightDir;
        uniform vec3 uLightColor;
        uniform float uLightIntensity;
        uniform vec3 uAmbientSky;
        uniform vec3 uAmbientGround;
        uniform vec3 uHorizonColor;
        uniform vec3 uCirrusColor;
        uniform float uFogDensity;

        in vec2 vUv;

        float remap(float v, float a0, float a1, float b0, float b1) {
          return b0 + ((v - a0) / max(1e-5, a1 - a0)) * (b1 - b0);
        }

        float sampleBlueNoise(vec2 fragCoord) {
          return texelFetch(uBlueNoiseTex, ivec2(fragCoord) & 63, 0).r;
        }

        float hg(float cosTheta, float g) {
          float g2 = g * g;
          return (1.0 - g2) / (4.0 * 3.14159265 * pow(max(0.05, 1.0 + g2 - 2.0 * g * cosTheta), 1.5));
        }

        float sampleCloudDensity(vec3 p, float distRatio, bool useDetail, bool applyDistFade, out float outH) {
          vec2 relXZ = p.xz - uCamPos.xz;
          // Subtle spherical Earth-horizon curvature drop at multi-kilometer ranges
          float curveY = p.y + dot(relXZ, relXZ) * (0.5 / 3200000.0);
          float slabH = max(40.0, uCloudTopY - uCloudBaseY);
          float h = (curveY - uCloudBaseY) / slabH;
          outH = clamp(h, 0.0, 1.0);
          if (h <= 0.0 || h >= 1.0) return 0.0;

          float distFade = applyDistFade ? smoothstep(1.0, 0.72, distRatio) : 1.0;
          if (distFade <= 0.002) return 0.0;

          vec2 weatherUv = (p.xz - uWindOffset) * 0.00018;
          vec4 wMap = texture(uWeatherTex, weatherUv);
          vec4 wBreak = texture(uWeatherTex, weatherUv * 2.4 + vec2(0.37, 0.71));
          float localCov = (wMap.r * 0.58 + wBreak.r * 0.42) * 0.88 + wMap.a * 0.12;
          float covThres = clamp(1.0 - uCloudCover * 1.12, 0.02, 0.96);
          float weatherCov = smoothstep(covThres - 0.16, covThres + 0.34, localCov);
          if (weatherCov <= 0.002) return 0.0;

          float baseStart = wMap.a * 0.10;
          float towerCap = mix(0.42, 1.0, clamp(wMap.g * uTowerBias + (1.0 - uTowerBias) * 0.62, 0.0, 1.0));
          float cumulusProf = smoothstep(baseStart, baseStart + 0.22, h) * (1.0 - smoothstep(towerCap * 0.56, towerCap, h));
          float deckProf = smoothstep(baseStart * 0.7, baseStart * 0.7 + 0.24, h) * (1.0 - smoothstep(0.62, 0.98, h));
          float heightGrad = mix(deckProf, cumulusProf, uCloudTypeRatio);
          float anvilBand = smoothstep(0.56, 0.82, h) * (1.0 - smoothstep(0.84, 1.0, h));
          heightGrad = max(heightGrad, anvilBand * uAnvilSpread * 0.72);
          if (heightGrad <= 0.002) return 0.0;

          // Altitude-dependent wind shear & continuous convective evolution
          vec3 q = p;
          q.xz -= uWindOffset + uWindShear * h;
          vec3 macroUVW = q * 0.00034 + vec3(uEvolTime * 0.0055, uEvolTime * 0.0022, -uEvolTime * 0.0038);
          vec4 shape = texture(uShapeTex, macroUVW);
          float lowFreqFbm = shape.g * 0.625 + shape.b * 0.25 + shape.a * 0.125;
          float baseShape = clamp(remap(shape.r, -(1.0 - lowFreqFbm) * 0.52, 1.0, 0.0, 1.0), 0.0, 1.0);
          baseShape = clamp(baseShape * heightGrad + anvilBand * uAnvilSpread * 0.10, 0.0, 1.0);

          float shaped = clamp(remap(baseShape, 1.0 - weatherCov, 1.0, 0.0, 1.0), 0.0, 1.0);
          if (shaped <= 0.002) return 0.0;

          if (useDetail && uDetailStrength > 0.01 && distRatio < 0.88) {
            vec3 detUVW = q * 0.00135 + vec3(uEvolTime * 0.015, uEvolTime * 0.010, uEvolTime * 0.012);
            vec4 det = texture(uDetailTex, detUVW);
            float detFbm = det.r * 0.625 + det.g * 0.25 + det.b * 0.125;
            float detMod = mix(detFbm, 1.0 - detFbm, clamp(h * 2.1, 0.0, 1.0));
            shaped = clamp(
              remap(shaped, detMod * 0.24 * uDetailStrength * (1.0 - 0.65 * distRatio), 1.0, 0.0, 1.0),
              0.0,
              1.0
            );
          }

          float edgeSoft = smoothstep(0.0, 0.22, shaped);
          shaped *= mix(0.35, 1.0, edgeSoft);
          return shaped * distFade * uDensityMult * 0.038;
        }

        float marchLightOpticalDepth(vec3 p, vec3 lDir) {
          float slabH = max(120.0, uCloudTopY - uCloudBaseY);
          float stepBase = clamp(slabH * 0.16, 42.0, 165.0);
          float tau = 0.0;
          int ls = int(uLightSteps + 0.5);
          for (int i = 0; i < 6; i++) {
            if (i >= ls) break;
            float dist = stepBase * (0.45 + float(i) * float(i) * 0.36);
            float dummyH;
            float d = sampleCloudDensity(p + lDir * dist, 0.35, false, false, dummyH);
            tau += d * stepBase * (0.55 + 0.38 * float(i));
          }
          return tau;
        }

        void main() {
          vec2 ndc = vUv * 2.0 - 1.0;
          vec3 rd = normalize(
            uCamForward +
            ndc.x * uTanHalfFov * uAspect * uCamRight +
            ndc.y * uTanHalfFov * uCamUp
          );

          float rawDepth = texture(tSceneDepth, vUv).r;
          bool hitTerrain = rawDepth < 0.999998;
          float ndcZ = rawDepth * 2.0 - 1.0;
          float viewZ = (2.0 * uCamNear * uCamFar) / max(1e-4, uCamFar + uCamNear - ndcZ * (uCamFar - uCamNear));
          float sceneDist = hitTerrain ? viewZ / max(dot(rd, uCamForward), 1e-4) : uMaxCloudDist;
          float maxTraceDist = min(sceneDist, uMaxCloudDist);

          float slabBot = uCloudBaseY - 125.0;
          float slabTop = uCloudTopY + 35.0;

          float t0 = 0.0;
          float t1 = -1.0;
          if (abs(rd.y) < 1e-4) {
            if (uCamPos.y >= slabBot && uCamPos.y <= slabTop) {
              t0 = 0.0;
              t1 = maxTraceDist;
            }
          } else {
            float tA = (slabBot - uCamPos.y) / rd.y;
            float tB = (slabTop - uCamPos.y) / rd.y;
            t0 = max(0.0, min(tA, tB));
            t1 = min(maxTraceDist, max(tA, tB));
          }

          vec3 accumCol = vec3(0.0);
          float transmittance = 1.0;

          if (t1 > t0 + 1.0 && uCloudCover > 0.005) {
            float span = t1 - t0;
            vec3 lDir = normalize(uLightDir);
            float bn = sampleBlueNoise(gl_FragCoord.xy);
            float cosTheta = dot(rd, lDir);
            float phase = mix(hg(cosTheta, 0.72), hg(cosTheta, -0.26), 0.34);

            int maxIter = int(uMaxSteps + 0.5);
            float avgAll = span / max(8.0, uMaxSteps);
            int emptyStreak = 0;
            float t = t0;

            for (int i = 0; i < 84; i++) {
              if (i >= maxIter || t >= t1 || transmittance < 0.015) break;

              float remSteps = max(1.0, float(maxIter - i));
              float avgRem = (t1 - t) / remSteps;
              float budgetRatio = float(i) / max(1.0, uMaxSteps);

              float fineBase = 28.0 + 0.014 * t;
              float fineStep = mix(fineBase, max(fineBase, avgRem * 1.02), smoothstep(0.60, 0.95, budgetRatio));
              float coarseStep = max(fineStep * 2.0, avgAll * 1.45);
              float stepLen = min(emptyStreak >= 2 ? coarseStep : fineStep, t1 - t);
              if (stepLen <= 0.25) break;

              // Full-step toroidal blue-noise + golden-ratio jitter eliminates horizontal raymarch slicing shells
              float stepJitter = fract(bn + float(i) * 0.61803398875);
              float sampleT = min(t1, t + stepLen * stepJitter);
              vec3 pos = uCamPos + rd * sampleT;
              float distRatio = clamp(sampleT / uMaxCloudDist, 0.0, 1.0);
              float hNorm;
              float dens = sampleCloudDensity(pos, distRatio, true, true, hNorm);

              // Smooth near-camera fly-through fade & soft mountain contact feathering
              float nearFade = smoothstep(2.5, 42.0, sampleT);
              float rockFade = hitTerrain ? smoothstep(0.0, min(65.0, stepLen * 2.2), sceneDist - sampleT) : 1.0;
              dens *= nearFade * rockFade;

              if (dens > 0.00008) {
                if (emptyStreak >= 2) {
                  t = max(t, sampleT - fineStep * 1.5);
                  emptyStreak = 0;
                  continue;
                }
                emptyStreak = 0;

                float tauLight = marchLightOpticalDepth(pos, lDir);
                float beer = exp(-tauLight * 1.12) * 0.72 + exp(-tauLight * 0.26) * 0.28;
                float powder = 1.0 - 0.58 * exp(-tauLight * 2.2 - dens * 42.0);
                float tauStep = dens * stepLen;

                vec3 directScat = uLightColor * uLightIntensity * beer * mix(1.0, powder, 0.65) * phase * 2.45;
                float ambHeight = mix(0.28, 1.0, hNorm);
                vec3 ambScat = mix(uAmbientGround, uAmbientSky, ambHeight) * (0.65 + 0.35 * exp(-dens * 12.0));
                vec3 sampleCol = directScat + ambScat;

                float aerial = 1.0 - exp(-sampleT * uFogDensity * 0.42);
                sampleCol = mix(sampleCol, uHorizonColor, clamp(aerial * 0.85, 0.0, 0.92));

                float stepT = exp(-tauStep);
                accumCol += transmittance * sampleCol * (1.0 - stepT);
                transmittance *= stepT;
              } else {
                emptyStreak++;
              }

              t += stepLen;
            }
          }

          // High-altitude wind-sheared ice-crystal Cirrus deck (supports looking up OR down from high flight)
          if (uCirrusAmount > 0.01 && transmittance > 0.02 && abs(rd.y) > 0.015) {
            float tCir = (uCirrusBaseY - uCamPos.y) / rd.y;
            float maxCirDist = hitTerrain ? min(sceneDist, 38500.0) : 38500.0;
            if (tCir > 8.0 && tCir < maxCirDist) {
              vec3 cPos = uCamPos + rd * tCir;
              vec2 cUv1 = (cPos.xz - uCirrusOffset) * 0.000036;
              vec2 cUv2 = (cPos.xz - uCirrusOffset * 1.18) * vec2(0.000085, 0.00014);
              float s1 = texture(uWeatherTex, cUv1).b;
              float s2 = texture(uWeatherTex, cUv2 + vec2(s1 * 0.14, 0.0)).b;
              float cirrusDens = clamp((s1 * 0.66 + s2 * 0.34 - 0.18) / 0.72, 0.0, 1.0);
              float horFade = smoothstep(0.015, 0.11, abs(rd.y));
              float nearCirFade = smoothstep(10.0, 120.0, tCir);
              float farCirFade = smoothstep(38500.0, 29000.0, tCir);
              float rockCirFade = hitTerrain ? smoothstep(0.0, 140.0, sceneDist - tCir) : 1.0;
              float cAlpha = clamp(cirrusDens * uCirrusAmount * horFade * nearCirFade * farCirFade * rockCirFade * 0.72, 0.0, 0.82);

              if (cAlpha > 0.004) {
                float cCos = max(dot(rd, normalize(uLightDir)), 0.0);
                float iceHalo = 0.62 + 1.55 * pow(cCos, 5.5);
                vec3 cRad = uCirrusColor * (0.42 + 0.58 * uLightIntensity) * iceHalo;
                float aerialCir = 1.0 - exp(-tCir * uFogDensity * 0.32);
                cRad = mix(cRad, uHorizonColor, clamp(aerialCir * 0.78, 0.0, 0.88));
                accumCol += transmittance * cRad * cAlpha;
                transmittance *= (1.0 - cAlpha);
              }
            }
          }

          fragColor = vec4(accumCol, clamp(transmittance, 0.0, 1.0));
        }
      `,
    });
  }

  private createCloudShadowMaterial(): THREE.ShaderMaterial {
    return new THREE.ShaderMaterial({
      glslVersion: THREE.GLSL3,
      uniforms: this.cloudShadowUniforms,
      depthTest: false,
      depthWrite: false,
      vertexShader: `
        out vec2 vUv;
        void main() {
          vUv = uv;
          gl_Position = vec4(position.xy, 0.0, 1.0);
        }
      `,
      fragmentShader: `
        precision highp float;
        precision highp sampler3D;

        layout(location = 0) out vec4 fragColor;

        uniform sampler3D uShapeTex;
        uniform sampler2D uWeatherTex;
        uniform float uCloudBaseY;
        uniform float uCloudTopY;
        uniform vec2 uWindOffset;
        uniform vec2 uWindShear;
        uniform float uEvolTime;
        uniform float uCloudCover;
        uniform float uDensityMult;
        uniform float uTowerBias;
        uniform float uAnvilSpread;
        uniform float uCloudTypeRatio;
        uniform vec3 uLightDir;
        uniform vec2 uShadowCenterXZ;
        uniform float uShadowSpanM;
        uniform float uShadowSteps;

        in vec2 vUv;

        float remap(float v, float a0, float a1, float b0, float b1) {
          return b0 + ((v - a0) / max(1e-5, a1 - a0)) * (b1 - b0);
        }

        float sampleShadowCloudDensity(vec3 p) {
          float slabH = max(40.0, uCloudTopY - uCloudBaseY);
          float h = (p.y - uCloudBaseY) / slabH;
          if (h <= 0.0 || h >= 1.0) return 0.0;

          vec2 weatherUv = (p.xz - uWindOffset) * 0.00018;
          vec4 wMap = texture(uWeatherTex, weatherUv);
          vec4 wBreak = texture(uWeatherTex, weatherUv * 2.4 + vec2(0.37, 0.71));
          float localCov = (wMap.r * 0.58 + wBreak.r * 0.42) * 0.88 + wMap.a * 0.12;
          float covThres = clamp(1.0 - uCloudCover * 1.12, 0.02, 0.96);
          float weatherCov = smoothstep(covThres - 0.16, covThres + 0.34, localCov);
          if (weatherCov <= 0.002) return 0.0;

          float baseStart = wMap.a * 0.10;
          float towerCap = mix(0.42, 1.0, clamp(wMap.g * uTowerBias + (1.0 - uTowerBias) * 0.62, 0.0, 1.0));
          float cumulusProf = smoothstep(baseStart, baseStart + 0.22, h) * (1.0 - smoothstep(towerCap * 0.56, towerCap, h));
          float deckProf = smoothstep(baseStart * 0.7, baseStart * 0.7 + 0.24, h) * (1.0 - smoothstep(0.62, 0.98, h));
          float heightGrad = mix(deckProf, cumulusProf, uCloudTypeRatio);
          float anvilBand = smoothstep(0.56, 0.82, h) * (1.0 - smoothstep(0.84, 1.0, h));
          heightGrad = max(heightGrad, anvilBand * uAnvilSpread * 0.72);
          if (heightGrad <= 0.002) return 0.0;

          vec3 q = p;
          q.xz -= uWindOffset + uWindShear * h;
          vec3 macroUVW = q * 0.00034 + vec3(uEvolTime * 0.0055, uEvolTime * 0.0022, -uEvolTime * 0.0038);
          vec4 shape = texture(uShapeTex, macroUVW);
          float lowFreqFbm = shape.g * 0.625 + shape.b * 0.25 + shape.a * 0.125;
          float baseShape = clamp(remap(shape.r, -(1.0 - lowFreqFbm) * 0.52, 1.0, 0.0, 1.0), 0.0, 1.0);
          baseShape = clamp(baseShape * heightGrad + anvilBand * uAnvilSpread * 0.10, 0.0, 1.0);

          float shaped = clamp(remap(baseShape, 1.0 - weatherCov, 1.0, 0.0, 1.0), 0.0, 1.0);
          float edgeSoft = smoothstep(0.0, 0.22, shaped);
          shaped *= mix(0.35, 1.0, edgeSoft);
          return shaped * uDensityMult * 0.038;
        }

        void main() {
          if (uCloudCover <= 0.005) {
            fragColor = vec4(1.0, 0.0, 0.0, 1.0);
            return;
          }

          vec2 baseXZ = uShadowCenterXZ + (vUv - 0.5) * uShadowSpanM;
          vec3 pBase = vec3(baseXZ.x, uCloudBaseY, baseXZ.y);
          vec3 sunStepDir = normalize(vec3(uLightDir.x, max(0.16, uLightDir.y), uLightDir.z));
          float slabH = max(60.0, uCloudTopY - uCloudBaseY);
          float pathLen = min(slabH / sunStepDir.y, 2400.0);

          int steps = int(uShadowSteps + 0.5);
          float stepLen = pathLen / max(1.0, float(steps));
          float tau = 0.0;
          for (int i = 0; i < 8; i++) {
            if (i >= steps) break;
            float f = (float(i) + 0.5) / float(steps);
            vec3 p = pBase + sunStepDir * (f * pathLen);
            tau += sampleShadowCloudDensity(p) * stepLen;
          }

          float trans = exp(-tau * 0.22) * 0.84 + exp(-tau * 0.06) * 0.16;
          fragColor = vec4(clamp(trans, 0.0, 1.0), 0.0, 0.0, 1.0);
        }
      `,
    });
  }

  private createCloudCompositeMaterial(): THREE.ShaderMaterial {
    return new THREE.ShaderMaterial({
      uniforms: this.compositeUniforms,
      depthTest: false,
      depthWrite: false,
      vertexShader: `
        varying vec2 vUv;
        void main() {
          vUv = uv;
          gl_Position = vec4(position.xy, 0.0, 1.0);
        }
      `,
      fragmentShader: `
        uniform sampler2D tSceneColor;
        uniform sampler2D tSceneDepth;
        uniform sampler2D tCloudTex;
        uniform sampler2D uBlueNoiseTex;
        uniform vec2 uFullRes;
        uniform vec2 uCloudRes;
        uniform float uCamNear;
        uniform float uCamFar;
        uniform vec2 uSunScreenPos;
        uniform float uSunRayVis;
        uniform float uGodRayStrength;
        uniform vec3 uGodRayColor;
        uniform float uCloudsActive;
        varying vec2 vUv;

        float linearizeDepth(float rawD) {
          float ndcZ = rawD * 2.0 - 1.0;
          return (2.0 * uCamNear * uCamFar) / max(1e-4, uCamFar + uCamNear - ndcZ * (uCamFar - uCamNear));
        }

        void main() {
          vec4 sceneCol = texture2D(tSceneColor, vUv);
          vec2 bnUv = (floor(gl_FragCoord.xy) + 0.5) / 64.0;
          vec2 bn = texture2D(uBlueNoiseTex, bnUv).rg;

          if (uCloudsActive < 0.5) {
            gl_FragColor = vec4(sceneCol.rgb, 1.0);
            #include <tonemapping_fragment>
            #include <colorspace_fragment>
            gl_FragColor.rgb += (bn.r + bn.g - 1.0) * (1.15 / 255.0);
            return;
          }

          float centerD = texture2D(tSceneDepth, vUv).r;
          float centerZ = linearizeDepth(centerD);

          // 3x3 tent depth-aware bilateral upsample removes Nyquist blue noise while keeping mountain ridges crisp
          vec2 texel = 1.0 / max(vec2(1.0), uCloudRes);
          vec4 cloudSum = vec4(0.0);
          float wSum = 0.0;

          for (int oy = -1; oy <= 1; oy++) {
            float wy = (oy == 0) ? 2.0 : 1.0;
            for (int ox = -1; ox <= 1; ox++) {
              float wx = (ox == 0) ? 2.0 : 1.0;
              vec2 sUv = clamp(vUv + vec2(float(ox), float(oy)) * texel, vec2(0.001), vec2(0.999));
              float sZ = linearizeDepth(texture2D(tSceneDepth, sUv).r);
              float relDiff = abs(sZ - centerZ) / max(2.0, centerZ);
              float w = (wx * wy) * exp(-relDiff * 20.0);
              cloudSum += texture2D(tCloudTex, sUv) * w;
              wSum += w;
            }
          }
          vec4 cloudSample = cloudSum / max(1e-4, wSum);
          vec3 cloudRadiance = cloudSample.rgb;
          float cloudT = clamp(cloudSample.a, 0.0, 1.0);

          // Screen-space crepuscular sunbeams: 28 blue-noise-jittered radial taps with crisp ray contrast
          vec3 shaftsCol = vec3(0.0);
          if (uGodRayStrength > 0.005 && uSunRayVis > 0.005) {
            vec2 toSun = uSunScreenPos - vUv;
            float aspect = uFullRes.x / max(1.0, uFullRes.y);
            float distSun = length(vec2(toSun.x * aspect, toSun.y));
            float radialFalloff = pow(clamp(1.0 - distSun / 1.28, 0.0, 1.0), 1.65);

            // Real atmospheric shafts grow with air path length: keep off immediate 25m foreground, visible across valleys & sky
            float isSkyPixel = step(0.999998, centerD);
            float airColumnFactor = mix(smoothstep(24.0, 680.0, centerZ), 1.0, isSkyPixel);

            if (radialFalloff > 0.005 && airColumnFactor > 0.005) {
              float rawLen = max(1e-4, length(toSun));
              float marchSpan = min(0.42, rawLen);
              vec2 dirToSun = toSun / rawLen;
              const int NUM_RAY_TAPS = 28;
              vec2 stepUv = dirToSun * (marchSpan / float(NUM_RAY_TAPS));
              vec2 rayUv = vUv + stepUv * bn.r;
              float decay = 1.0;
              float shaftAcc = 0.0;
              float weightAcc = 0.0;
              for (int i = 0; i < NUM_RAY_TAPS; i++) {
                if (i > 0 && (rayUv.x < 0.0 || rayUv.x > 1.0 || rayUv.y < 0.0 || rayUv.y > 1.0)) break;
                vec2 sUv = clamp(rayUv, vec2(0.001), vec2(0.999));
                float rDepth = texture2D(tSceneDepth, sUv).r;
                float skyMask = rDepth >= 0.999998 ? 1.0 : 0.0;
                float cTrans = pow(clamp(texture2D(tCloudTex, sUv).a, 0.0, 1.0), 1.4);
                shaftAcc += cTrans * skyMask * decay;
                weightAcc += decay;
                decay *= 0.91;
                rayUv += stepUv;
              }
              float shaftNorm = shaftAcc / max(1e-4, weightAcc);
              float beamContrast = smoothstep(0.06, 0.88, shaftNorm);
              float cloudPassMod = mix(0.84, 1.0, cloudT);
              shaftsCol =
                uGodRayColor *
                (beamContrast * 0.58) *
                radialFalloff *
                airColumnFactor *
                cloudPassMod *
                uGodRayStrength *
                uSunRayVis;
            }
          }

          vec3 hdr = sceneCol.rgb * cloudT + cloudRadiance + shaftsCol;
          gl_FragColor = vec4(hdr, 1.0);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>

          // Final 8-bit triangular blue-noise dither eliminates contour banding in deep night skies & gradients
          gl_FragColor.rgb += (bn.r + bn.g - 1.0) * (1.15 / 255.0);
        }
      `,
    });
  }

  private updateSunShadowFrustum(): void {
    const next = computeDynamicShadowFrustum({
      preset: this.qualityPreset,
      shadowsEnabled: this.shadowsEnabled,
      mapSize: this.shadowMapSize,
      shadowScale: this.perfState.shadowScale,
      playerX: this.player.pos.x,
      playerY: this.player.pos.y,
      playerZ: this.player.pos.z,
      yaw: this.player.yaw,
      pitch: this.player.pitch,
      aglMeters: this.getAglMeters(),
      zoomFactor: this.getZoomFactor(),
    });
    const projChanged =
      next.radius !== this.activeShadowFrustum.radius ||
      Math.abs(next.cameraFar - this.activeShadowFrustum.cameraFar) >= 32;

    this.activeShadowFrustum = next;
    this.shadowFrustumRadius = next.radius;

    if (projChanged) {
      this.sunLight.shadow.bias = next.bias;
      this.sunLight.shadow.normalBias = next.normalBias;
      this.sunLight.shadow.camera.near = next.cameraNear;
      this.sunLight.shadow.camera.far = next.cameraFar;
      this.sunLight.shadow.camera.left = -next.radius;
      this.sunLight.shadow.camera.right = next.radius;
      this.sunLight.shadow.camera.top = next.radius;
      this.sunLight.shadow.camera.bottom = -next.radius;
      this.sunLight.shadow.camera.updateProjectionMatrix();
    }

    const targetChanged =
      next.targetX !== this.lastShadowTargetX ||
      next.targetY !== this.lastShadowTargetY ||
      next.targetZ !== this.lastShadowTargetZ;
    const dirChanged =
      this._lightDir.x !== this.lastLightDirX ||
      this._lightDir.y !== this.lastLightDirY ||
      this._lightDir.z !== this.lastLightDirZ;

    if (projChanged || targetChanged || dirChanged) {
      this.lastShadowTargetX = next.targetX;
      this.lastShadowTargetY = next.targetY;
      this.lastShadowTargetZ = next.targetZ;
      this.lastLightDirX = this._lightDir.x;
      this.lastLightDirY = this._lightDir.y;
      this.lastLightDirZ = this._lightDir.z;
      this.sunLight.target.position.set(next.targetX, next.targetY, next.targetZ);
      this.sunLight.position.set(
        next.targetX + this._lightDir.x * next.lightDistance,
        next.targetY + this._lightDir.y * next.lightDistance,
        next.targetZ + this._lightDir.z * next.lightDistance
      );
      this.sunLight.target.updateMatrixWorld();
    }
  }

  private ensureShadowClipmapWorker(): Worker | null {
    if (this.shadowClipmapWorker) return this.shadowClipmapWorker;
    if (typeof Worker === 'undefined') return null;
    try {
      const worker = new Worker(new URL('./shadowClipmapWorker.ts', import.meta.url), {
        type: 'module',
      });
      worker.onmessage = (e: MessageEvent<ShadowClipmapWorkerResponse>) => {
        this.shadowClipmapInFlight = false;
        const msg = e.data;
        if (this.disposed || msg.gen !== this.gen) return;
        if (msg.error || !msg.visBuffer) return;
        const dst = this.shadowClipmapTex.image.data as Uint8Array;
        const src = new Uint8Array(msg.visBuffer);
        if (src.length === dst.length) {
          dst.set(src);
          this.shadowClipmapTex.needsUpdate = true;
          this.shadowClipmapHasRun = true;
          this.terrainUniforms.uShadowClipmapBounds.value.set(
            msg.originX,
            msg.originZ,
            msg.spanM,
            this.userShadowsDisabled ? 0 : 1
          );
          this.shadowClipmapMs = msg.elapsedMs;
          this.shadowClipmapCount++;
        }
      };
      worker.onerror = () => {
        this.shadowClipmapInFlight = false;
      };
      this.shadowClipmapWorker = worker;
      return worker;
    } catch {
      return null;
    }
  }

  private updateShadowClipmapIfNeeded(now: number): void {
    if (!this.ready || this.disposed || this.userShadowsDisabled) return;
    if (this.chunks.size === 0) return;

    const should = shouldRecomputeShadowClipmap({
      nowMs: now,
      hasRunOnce: this.shadowClipmapHasRun,
      inFlight: this.shadowClipmapInFlight,
      lastReqMs: this.shadowClipmapLastReqMs,
      playerX: this.player.pos.x,
      playerZ: this.player.pos.z,
      lastCenterX: this.shadowClipmapLastCenterX,
      lastCenterZ: this.shadowClipmapLastCenterZ,
      sunAzimuthDeg: this.atmState.sunAzimuthDeg,
      sunElevationDeg: this.atmState.sunElevationDeg,
      lastSunAzimuthDeg: this.shadowClipmapLastSunAz,
      lastSunElevationDeg: this.shadowClipmapLastSunEl,
      chunksDirty: this.shadowClipmapChunksDirty,
      lastChunkChangeMs: this.shadowClipmapLastChunkMs,
    });
    if (!should) return;

    const worker = this.ensureShadowClipmapWorker();
    if (!worker) return;

    const bounds = computeShadowClipmapBounds(
      this.player.pos.x,
      this.player.pos.z,
      SHADOW_CLIPMAP_SIZE,
      SHADOW_CLIPMAP_HALF_EXTENT_M
    );
    const sources: ChunkHeightSource[] = [];
    for (const c of this.chunks.values()) {
      const grid = c.H2 ?? c.H;
      if (!grid) continue;
      sources.push({ x: c.x, y: c.y, grid, res: TILE_RES });
    }
    if (sources.length === 0) return;

    const heights = assembleClipmapHeightGrid(bounds, sources, this.tx0, this.ty0, this.cs);
    const sun = this.skyUniforms.uSunDir.value;
    const req: ShadowClipmapWorkerRequest = {
      id: ++this.shadowClipmapReqId,
      gen: this.gen,
      size: bounds.size,
      originX: bounds.originX,
      originZ: bounds.originZ,
      spanM: bounds.spanM,
      texelM: bounds.texelM,
      sunDir: [sun.x, sun.y, sun.z],
      heightsBuffer: heights.buffer as ArrayBuffer,
      softBlur: true,
    };

    this.shadowClipmapInFlight = true;
    this.shadowClipmapLastReqMs = now;
    this.shadowClipmapLastCenterX = bounds.centerX;
    this.shadowClipmapLastCenterZ = bounds.centerZ;
    this.shadowClipmapLastSunAz = this.atmState.sunAzimuthDeg;
    this.shadowClipmapLastSunEl = this.atmState.sunElevationDeg;
    this.shadowClipmapChunksDirty = false;
    worker.postMessage(req, [req.heightsBuffer]);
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
    while (this.inflightImgs >= 24) {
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

  private createMaskTexture(mask: Uint8Array): THREE.DataTexture {
    const tex = new THREE.DataTexture(mask, MASK_SIZE, MASK_SIZE, THREE.RedFormat, THREE.UnsignedByteType);
    tex.wrapS = THREE.ClampToEdgeWrapping;
    tex.wrapT = THREE.ClampToEdgeWrapping;
    tex.minFilter = THREE.NearestFilter;
    tex.magFilter = THREE.NearestFilter;
    tex.generateMipmaps = false;
    tex.flipY = false;
    tex.unpackAlignment = 1;
    tex.colorSpace = THREE.NoColorSpace;
    tex.needsUpdate = true;
    return tex;
  }

  private createRockFieldTexture(data: Uint8Array, size = 256): THREE.DataTexture {
    const tex = new THREE.DataTexture(data, size, size, THREE.RGBAFormat, THREE.UnsignedByteType);
    tex.wrapS = THREE.ClampToEdgeWrapping;
    tex.wrapT = THREE.ClampToEdgeWrapping;
    tex.minFilter = THREE.LinearFilter;
    tex.magFilter = THREE.LinearFilter;
    tex.generateMipmaps = false;
    tex.flipY = false;
    tex.unpackAlignment = 1;
    tex.colorSpace = THREE.NoColorSpace;
    tex.needsUpdate = true;
    return tex;
  }

  private terrainMaterial(
    map: THREE.Texture,
    maskTex?: THREE.DataTexture | null,
    waterTexUniform?: { value: THREE.DataTexture } | null,
    waterOriginTex?: THREE.DataTexture | null,
    rockFieldTex?: THREE.DataTexture | null
  ): THREE.MeshLambertMaterial {
    const m = new THREE.MeshLambertMaterial({ map, side: THREE.FrontSide });
    m.customProgramCacheKey = () => 'terrain-shader-v14';
    m.onBeforeCompile = (sh) => {
      sh.uniforms.noiseTex = this.terrainUniforms.noiseTex;
      sh.uniforms.uShaderQuality = this.terrainUniforms.uShaderQuality;
      sh.uniforms.uMaskDebug = this.terrainUniforms.uMaskDebug;
      sh.uniforms.uMaskDebugMode = this.terrainUniforms.uMaskDebugMode;
      sh.uniforms.uOceanActive = this.terrainUniforms.uOceanActive;
      sh.uniforms.uZoomScale = this.terrainUniforms.uZoomScale;
      sh.uniforms.uRockTexArr = this.terrainUniforms.uRockTexArr;
      sh.uniforms.uRockLibraryReady = this.terrainUniforms.uRockLibraryReady;
      sh.uniforms.uRockLat = this.terrainUniforms.uRockLat;
      sh.uniforms.uRockTintDesat = this.terrainUniforms.uRockTintDesat;
      sh.uniforms.uRockLayerParams = this.terrainUniforms.uRockLayerParams;
      sh.uniforms.uRockMacroMix = this.terrainUniforms.uRockMacroMix;
      sh.uniforms.uMaskTex = { value: maskTex ?? this.dummyMaskTex };
      sh.uniforms.uWaterOriginTex = { value: waterOriginTex ?? this.dummyMaskTex };
      sh.uniforms.uRockFieldTex = { value: rockFieldTex ?? this.dummyRockFieldTex };
      sh.uniforms.uWaterTex = waterTexUniform ?? { value: this.dummyDryWaterTex };
      sh.uniforms.uWaterNormalTex = this.waterUniforms.uWaterNormalTex;
      sh.uniforms.uTime = this.waterUniforms.uTime;
      sh.uniforms.uWindSpeed = this.waterUniforms.uWindSpeed;
      sh.uniforms.uWindDir = this.waterUniforms.uWindDir;
      sh.uniforms.uRainFactor = this.waterUniforms.uRainFactor;
      sh.uniforms.uSkyZenith = this.waterUniforms.uSkyZenith;
      sh.uniforms.uSkyHorizon = this.waterUniforms.uSkyHorizon;
      sh.uniforms.uSunDir = this.terrainUniforms.uSunDir;
      sh.uniforms.uSunGlow = this.terrainUniforms.uSunGlow;
      sh.uniforms.uSunDirectVis = this.terrainUniforms.uSunDirectVis;
      sh.uniforms.uMoonDir = this.terrainUniforms.uMoonDir;
      sh.uniforms.uMoonLightColor = this.terrainUniforms.uMoonLightColor;
      sh.uniforms.uMoonLightFactor = this.terrainUniforms.uMoonLightFactor;
      sh.uniforms.uCloudShadowMap = this.terrainUniforms.uCloudShadowMap;
      sh.uniforms.uShadowCenterXZ = this.terrainUniforms.uShadowCenterXZ;
      sh.uniforms.uShadowSpanM = this.terrainUniforms.uShadowSpanM;
      sh.uniforms.uCloudCover = this.terrainUniforms.uCloudCover;
      sh.uniforms.uCloudShadowStrength = this.terrainUniforms.uCloudShadowStrength;
      sh.uniforms.uCloudBaseY = this.terrainUniforms.uCloudBaseY;
      sh.uniforms.uCloudTopY = this.terrainUniforms.uCloudTopY;
      sh.uniforms.uShadowClipmap = this.terrainUniforms.uShadowClipmap;
      sh.uniforms.uShadowClipmapBounds = this.terrainUniforms.uShadowClipmapBounds;

      sh.vertexShader = sh.vertexShader
        .replace('#include <common>', '#include <common>\nvarying vec3 vWP; varying vec3 vWNorm; varying vec2 vMaskUv;')
        .replace(
          '#include <begin_vertex>',
          '#include <begin_vertex>\nvWP=(modelMatrix*vec4(position,1.0)).xyz; vWNorm=normalize((modelMatrix*vec4(normal,0.0)).xyz); vMaskUv=vec2(uv.x, 1.0 - uv.y);'
        );
      sh.fragmentShader = sh.fragmentShader
        .replace(
          '#include <common>',
          `#include <common>
          varying vec3 vWP;
          varying vec3 vWNorm;
          varying vec2 vMaskUv;
          uniform sampler2D noiseTex;
          uniform sampler2D uMaskTex;
          uniform sampler2D uWaterOriginTex;
          uniform sampler2D uRockFieldTex;
          uniform sampler2D uWaterTex;
          uniform sampler2D uWaterNormalTex;
          uniform sampler2DArray uRockTexArr;
          uniform float uRockLibraryReady;
          uniform float uRockLat;
          uniform vec4 uRockTintDesat[9];
          uniform vec4 uRockLayerParams[9];
          uniform float uRockMacroMix[9];
          uniform float uShaderQuality;
          uniform float uMaskDebug;
          uniform float uMaskDebugMode;
          uniform float uOceanActive;
          uniform float uZoomScale;
          uniform float uTime;
          uniform float uWindSpeed;
          uniform vec2 uWindDir;
          uniform float uRainFactor;
          uniform vec3 uSkyZenith;
          uniform vec3 uSkyHorizon;
          uniform vec3 uSunDir;
          uniform vec3 uSunGlow;
          uniform float uSunDirectVis;
          uniform vec3 uMoonDir;
          uniform vec3 uMoonLightColor;
          uniform float uMoonLightFactor;
          uniform sampler2D uCloudShadowMap;
          uniform vec2 uShadowCenterXZ;
          uniform float uShadowSpanM;
          uniform float uCloudCover;
          uniform float uCloudShadowStrength;
          uniform float uCloudBaseY;
          uniform float uCloudTopY;
          uniform sampler2D uShadowClipmap;
          uniform vec4 uShadowClipmapBounds;

          float sampleTerrainShadowClipmap(vec2 wxz) {
            if (uShadowClipmapBounds.w < 0.5 || uSunDir.y <= 0.0) return 1.0;
            vec2 cUv = (wxz - uShadowClipmapBounds.xy) / max(100.0, uShadowClipmapBounds.z);
            vec2 e = abs(cUv - 0.5) * 2.0;
            float edgeFade = smoothstep(0.88, 1.0, max(e.x, e.y));
            if (edgeFade >= 0.999) return 1.0;
            float vis = texture2D(uShadowClipmap, clamp(cUv, vec2(0.001), vec2(0.999))).r;
            float sunFade = smoothstep(0.0, 0.03, uSunDir.y);
            return mix(1.0, mix(vis, 1.0, edgeFade), sunFade);
          }

          float sampleWorldCloudShadow(vec3 wp) {
            if (uCloudShadowStrength <= 0.005 || uCloudCover <= 0.005 || uSunDir.y <= 0.02) return 1.0;
            float sy = max(0.16, uSunDir.y);
            float elevBelow = max(0.0, uCloudBaseY - wp.y);
            vec2 baseXZ = wp.xz + uSunDir.xz * (elevBelow / sy);
            vec2 sUv = (baseXZ - uShadowCenterXZ) / max(100.0, uShadowSpanM) + 0.5;
            vec2 edgeDist = abs(sUv - 0.5) * 2.0;
            float mapValid = 1.0 - smoothstep(0.84, 1.0, max(edgeDist.x, edgeDist.y));
            float tMap = texture2D(uCloudShadowMap, clamp(sUv, vec2(0.002), vec2(0.998))).r;
            float fallbackT = 1.0 - uCloudCover * 0.45;
            float cloudT = mix(fallbackT, tMap, mapValid);
            float aboveFade = smoothstep(uCloudTopY, uCloudBaseY, wp.y);
            float atten = (1.0 - cloudT) * uCloudShadowStrength * aboveFade;
            return clamp(1.0 - atten, 0.08, 1.0);
          }

          vec3 maskIdToColor(float id) {
            if (id < 0.5) return vec3(0.88, 0.14, 0.14); // Excluded = red
            if (id < 1.5) return vec3(0.46, 0.86, 0.32); // Meadow = light green
            if (id < 2.5) return vec3(0.52, 0.58, 0.18); // Shrub = olive
            if (id < 3.5) return vec3(0.06, 0.40, 0.14); // Forest = dark green
            if (id < 4.5) return vec3(0.56, 0.58, 0.62); // Rock = grey
            if (id < 5.5) return vec3(0.84, 0.68, 0.40); // AridScrub = tan
            return vec3(0.10, 0.44, 0.96);               // Water = blue
          }

          vec3 rockTypeDebugColor(float id) {
            if (id < 0.5) return vec3(0.91, 0.88, 0.74); // Pale Limestone
            if (id < 1.5) return vec3(0.38, 0.46, 0.58); // Dark Limestone
            if (id < 2.5) return vec3(0.84, 0.66, 0.64); // Granite
            if (id < 3.5) return vec3(0.91, 0.54, 0.24); // Sandstone
            if (id < 4.5) return vec3(0.28, 0.31, 0.42); // Basalt
            if (id < 5.5) return vec3(0.32, 0.68, 0.72); // Slate
            if (id < 6.5) return vec3(0.72, 0.23, 0.20); // Scoria
            if (id < 7.5) return vec3(0.97, 0.97, 0.95); // Chalk / Marble
            return vec3(0.67, 0.82, 0.35);               // Scree / Talus
          }

          float rockHash21(vec2 p) {
            p = fract(p * vec2(123.34, 456.21));
            p += dot(p, p + 45.32);
            return fract(p.x * p.y);
          }

          float rockNoise2(vec2 p) {
            vec2 i = floor(p);
            vec2 f = fract(p);
            vec2 u = f * f * (3.0 - 2.0 * f);
            float a = rockHash21(i);
            float b = rockHash21(i + vec2(1.0, 0.0));
            float c = rockHash21(i + vec2(0.0, 1.0));
            float d = rockHash21(i + vec2(1.0, 1.0));
            return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
          }

          vec2 rot2(vec2 p, float a) {
            float c = cos(a);
            float s = sin(a);
            return vec2(c * p.x - s * p.y, s * p.x + c * p.y);
          }

          // Random per-cell transform: offset, 90-degree rotation step, and X/Y mirroring (zero visible grid)
          vec2 transformRockCellUv(vec2 uv, vec2 cell, out float rotStep, out vec2 mir) {
            float h = rockHash21(cell);
            float h2 = rockHash21(cell + vec2(17.3, 41.9));
            rotStep = floor(h * 4.0);
            mir = vec2(h2 > 0.5 ? -1.0 : 1.0, rockHash21(cell + vec2(53.1, 19.7)) > 0.5 ? -1.0 : 1.0);
            vec2 off = vec2(rockHash21(cell + vec2(7.1, 91.3)), rockHash21(cell + vec2(31.7, 13.5)));
            vec2 p = uv * mir;
            if (rotStep > 2.5) p = vec2(p.y, -p.x);
            else if (rotStep > 1.5) p = -p;
            else if (rotStep > 0.5) p = vec2(-p.y, p.x);
            return p + off;
          }

          vec2 transformRockGrad(vec2 g, float rotStep, vec2 mir) {
            vec2 p = g * mir;
            if (rotStep > 2.5) return vec2(p.y, -p.x);
            if (rotStep > 1.5) return -p;
            if (rotStep > 0.5) return vec2(-p.y, p.x);
            return p;
          }

          // Anti-repetition photo sampling: mode 0 = 1 tap, mode 1 = 2-tap blend, mode 2 = hex-style 3-tap simplex blend
          // Cell size is larger than the tile (1.47x) so no repeating grid or seam ever appears.
          vec3 sampleRockPhoto(vec2 uv, float layer, int blendMode) {
            vec2 dux = dFdx(uv);
            vec2 duy = dFdy(uv);
            if (blendMode == 0) {
              return texture(uRockTexArr, vec3(uv, layer)).rgb;
            }
            if (blendMode == 1) {
              vec2 cUv = uv / 1.47;
              vec2 cA = floor(cUv);
              vec2 cB = cA + vec2(1.0, 1.0);
              float rA, rB;
              vec2 mA, mB;
              vec2 uvA = transformRockCellUv(uv, cA, rA, mA);
              vec2 uvB = transformRockCellUv(uv, cB + vec2(3.7, -5.2), rB, mB);
              vec3 sA = textureGrad(uRockTexArr, vec3(uvA, layer), transformRockGrad(dux, rA, mA), transformRockGrad(duy, rA, mA)).rgb;
              vec3 sB = textureGrad(uRockTexArr, vec3(uvB, layer), transformRockGrad(dux, rB, mB), transformRockGrad(duy, rB, mB)).rgb;
              float mask = smoothstep(0.25, 0.75, rockNoise2(cUv * 1.15));
              return mix(sA, sB, mask);
            }
            // Hex-style 3-tap triangular simplex blend
            vec2 sUv = uv / 1.47;
            const mat2 toSkew = mat2(1.0, 0.0, 0.57735027, 1.15470054);
            vec2 p = toSkew * sUv;
            vec2 i = floor(p);
            vec2 f = fract(p);
            float tri = f.x > f.y ? 1.0 : 0.0;
            vec2 v1 = i;
            vec2 v2 = i + vec2(tri, 1.0 - tri);
            vec2 v3 = i + vec2(1.0, 1.0);
            float w1 = tri > 0.5 ? (1.0 - f.x) : (1.0 - f.y);
            float w2 = abs(f.x - f.y);
            float w3 = tri > 0.5 ? f.y : f.x;
            // Sharpen weights to preserve crisp photo rock contrast without mushy averaging
            vec3 ww = pow(max(vec3(w1, w2, w3), vec3(0.0)), vec3(3.0));
            ww /= max(1e-4, ww.x + ww.y + ww.z);

            float r1, r2, r3;
            vec2 m1, m2, m3;
            vec2 uv1 = transformRockCellUv(uv, v1, r1, m1);
            vec2 uv2 = transformRockCellUv(uv, v2, r2, m2);
            vec2 uv3 = transformRockCellUv(uv, v3, r3, m3);
            vec3 t1 = textureGrad(uRockTexArr, vec3(uv1, layer), transformRockGrad(dux, r1, m1), transformRockGrad(duy, r1, m1)).rgb;
            vec3 t2 = textureGrad(uRockTexArr, vec3(uv2, layer), transformRockGrad(dux, r2, m2), transformRockGrad(duy, r2, m2)).rgb;
            vec3 t3 = textureGrad(uRockTexArr, vec3(uv3, layer), transformRockGrad(dux, r3, m3), transformRockGrad(duy, r3, m3)).rgb;
            return t1 * ww.x + t2 * ww.y + t3 * ww.z;
          }

          void getRockProps(float idF, out vec4 tintDesat, out vec4 params, out float macroMix) {
            int id = int(floor(clamp(idF, 0.0, 8.0) + 0.5));
            tintDesat = uRockTintDesat[0];
            params = uRockLayerParams[0];
            macroMix = uRockMacroMix[0];
            for (int i = 1; i < 9; i++) {
              if (i == id) {
                tintDesat = uRockTintDesat[i];
                params = uRockLayerParams[i];
                macroMix = uRockMacroMix[i];
              }
            }
          }

          vec3 applyRockTint(vec3 col, vec4 tintDesat, float brightness, float macroMix, vec3 macroCol) {
            float lum = dot(col, vec3(0.299, 0.587, 0.114));
            vec3 desat = mix(col, vec3(lum), tintDesat.a);
            vec3 tinted = desat * tintDesat.rgb * brightness;
            vec3 satMod = clamp(macroCol * 1.45 + 0.35, 0.65, 1.25);
            return clamp(mix(tinted, tinted * satMod, macroMix), 0.0, 1.0);
          }

          float sstep(float e0, float e1, float x) {
            float t = clamp((x - e0) / (e1 - e0), 0.0, 1.0);
            return t * t * (3.0 - 2.0 * t);
          }

          // World-space geology selector mirroring chooseRockMix (returns top 3 bedrock ids & weights)
          void chooseRockMixGLSL(
            vec3 macroCol, float lat, float alt, vec2 wxz,
            out vec3 ids, out vec3 wts
          ) {
            vec3 rgb = macroCol * 255.0;
            float lum = dot(rgb, vec3(0.299, 0.587, 0.114));
            float maxC = max(rgb.r, max(rgb.g, rgb.b));
            float minC = min(rgb.r, min(rgb.g, rgb.b));
            float sat = maxC > 1.0 ? (maxC - minC) / maxC : 0.0;
            float warmth = (rgb.r - rgb.b) / 255.0;
            float redness = (rgb.r - 0.5 * (rgb.g + rgb.b)) / 255.0;
            float absLat = abs(lat);

            float geoL = rockNoise2(wxz / 3600.0 + vec2(13.7, -7.3));
            float geoM = rockNoise2(wxz / 1500.0 + vec2(-41.2, 29.5));
            float geoB = geoL * 0.65 + geoM * 0.35;
            float warp = rockNoise2(wxz / 220.0 + vec2(5.1, -11.9)) * 38.0;
            float sCoarse = sin((alt + warp) / 160.0 * 6.283185) * 0.5 + 0.5;
            float sFine = sin((alt + warp * 0.45) / 28.0 * 6.283185) * 0.5 + 0.5;
            float strata = sCoarse * 0.65 + sFine * 0.35;

            float darkF = sstep(130.0, 52.0, lum);
            float brightF = sstep(145.0, 222.0, lum);
            float neutF = sstep(0.32, 0.06, sat);
            float warmF = sstep(0.03, 0.22, warmth);
            float redF = sstep(0.04, 0.19, redness);
            float coolLat = sstep(32.0, 66.0, absLat);
            float hiAlt = sstep(900.0, 3200.0, alt);

            float sc[8];
            sc[0] = 0.58 + neutF * 0.65 + sstep(105.0, 195.0, lum) * 0.55 + sstep(0.30, 0.72, geoB) * 0.52 + strata * 0.32 - darkF * 0.45 - redF * 0.35;
            sc[1] = 0.26 + neutF * 0.42 + sstep(160.0, 78.0, lum) * 0.42 + hiAlt * 0.32 + (1.0 - geoB) * 0.45 + (1.0 - strata) * 0.28;
            sc[2] = 0.30 + neutF * 0.48 + sstep(0.45, 0.75, geoM) * 0.62 + hiAlt * 0.45 + coolLat * 0.25 + sstep(80.0, 145.0, lum) * sstep(225.0, 155.0, lum) * 0.35;
            sc[3] = 0.10 + warmF * 1.45 + redF * 0.85 + strata * 0.42 + sstep(0.28, 0.62, geoL) * 0.24 - coolLat * 0.22;
            sc[4] = 0.05 + darkF * 1.38 + neutF * 0.35 + sstep(0.48, 0.85, 1.0 - geoL) * 0.30 - brightF * 0.55 - warmF * 0.35;
            sc[5] = 0.08 + darkF * 0.78 + coolLat * 0.48 + sstep(0.30, 0.72, 1.0 - geoM) * 0.46 + sstep(0.05, -0.05, warmth) * 0.30 + sFine * 0.25;
            sc[6] = 0.02 + darkF * redF * 2.45 + sstep(105.0, 50.0, lum) * sstep(0.06, 0.20, warmth) * 1.05 + sstep(0.68, 0.92, geoM) * 0.25 - brightF * 0.80;
            sc[7] = 0.02 + sstep(168.0, 232.0, lum) * 1.85 + neutF * sstep(155.0, 220.0, lum) * 0.85 + sstep(0.55, 0.85, sCoarse) * 0.25 - darkF * 0.80 - redF * 0.50;

            float w0 = 0.0, w1 = 0.0, w2 = 0.0;
            float i0 = 0.0, i1 = 1.0, i2 = 2.0;
            for (int k = 0; k < 8; k++) {
              float s = max(0.0, sc[k]);
              float sh = s * s * s;
              if (sh > w0) {
                w2 = w1; i2 = i1;
                w1 = w0; i1 = i0;
                w0 = sh; i0 = float(k);
              } else if (sh > w1) {
                w2 = w1; i2 = i1;
                w1 = sh; i1 = float(k);
              } else if (sh > w2) {
                w2 = sh; i2 = float(k);
              }
            }
            float sum = max(1e-5, w0 + w1 + w2);
            ids = vec3(i0, i1, i2);
            wts = vec3(w0, w1, w2) / sum;
          }

          // Triplanar on steep faces (bedding axis horizontal), top-down planar on gentle slopes
          vec3 sampleRockProj(
            float layer, vec3 wp, vec3 wn, float scaleM, float rotAngle,
            bool useTriplanar, int blendMode
          ) {
            float invS = 1.0 / scaleM;
            vec2 uvXZ = rot2(wp.xz * invS, rotAngle);
            if (!useTriplanar) {
              return sampleRockPhoto(uvXZ, layer, blendMode);
            }
            vec3 aw = pow(abs(wn), vec3(4.0));
            aw /= max(1e-4, aw.x + aw.y + aw.z);
            vec2 uvXY = vec2(wp.x * invS + rotAngle * 0.37, wp.y * invS);
            vec2 uvZY = vec2(wp.z * invS - rotAngle * 0.29, wp.y * invS);
            vec3 cX = aw.x > 0.01 ? sampleRockPhoto(uvZY, layer, blendMode) : vec3(0.0);
            vec3 cY = aw.y > 0.01 ? sampleRockPhoto(uvXZ, layer, blendMode) : vec3(0.0);
            vec3 cZ = aw.z > 0.01 ? sampleRockPhoto(uvXY, layer, blendMode) : vec3(0.0);
            return cX * aw.x + cY * aw.y + cZ * aw.z;
          }

          // Strongly warped photo sampling for scree & boulder zones (zero regular cells or polygons)
          vec3 sampleScreeWarped(vec3 wp, vec3 wn, float layerA, float layerB, int blendMode) {
            vec2 wq = wp.xz;
            vec2 warp = vec2(
              rockNoise2(wq * 0.14 + vec2(3.1, 7.9)) - 0.5,
              rockNoise2(wq * 0.14 + vec2(-11.4, 5.2)) - 0.5
            ) * 2.1;
            warp += vec2(
              rockNoise2(wq * 0.42 + vec2(17.7, -2.3)) - 0.5,
              rockNoise2(wq * 0.42 + vec2(-4.8, 19.1)) - 0.5
            ) * 0.75;
            vec3 wwp = vec3(wp.x + warp.x, wp.y + warp.y * 0.35, wp.z + warp.y);
            vec3 sA = sampleRockProj(layerA, wwp, wn, 2.8, 0.37, false, blendMode);
            if (blendMode == 0) return sA;
            vec3 sB = sampleRockProj(layerB, wwp + vec3(4.3, 0.0, -2.7), wn, 6.2, 1.41, false, 0);
            return mix(sA, sB, 0.38);
          }`
        )
        .replace(
          '#include <map_fragment>',
          `float camD = length(vWP - cameraPosition);
          float zoomS = max(1.0, uZoomScale);
          // Dynamic texture LOD bias: very far terrain samples lower mip levels while mesh geometry stays full LOD
          float farTexBias = smoothstep(720.0 * zoomS, 2800.0 * zoomS, camD) * 2.2;
          vec3 macroBaseCol = vec3(0.5);
          #ifdef USE_MAP
            vec4 sampledDiffuseColor = texture2D( map, vMapUv, farTexBias );
            macroBaseCol = sampledDiffuseColor.rgb;
            diffuseColor *= sampledDiffuseColor;
          #endif
          float dm = 1.0 - smoothstep(150.0 * zoomS, 720.0 * zoomS, camD);
          float vNy = vWNorm.y;
          float waterSdf = 0.0;
          float waterCov = 0.0;
          float waterDepth01 = 0.0;
          float rockPerturbed = 0.0;
          vec3 rockNormalW = normalize(vWNorm);

          if (uShaderQuality < 0.5) {
            // Potato PC preset: single noise tap + legacy shallow seabed
            if (dm > 0.001) {
              float n1 = texture2D(noiseTex, vWP.xz * 0.06).r;
              diffuseColor.rgb *= mix(1.0, 0.80 + 0.40 * n1, dm);
            }
            if (uOceanActive > 0.5 && vWP.y < 0.18) {
              float wetBand = smoothstep(0.18, -0.22, vWP.y);
              float bedDepth = clamp(-vWP.y / 6.0, 0.0, 1.0);
              vec3 wetSand = diffuseColor.rgb * 0.62 + vec3(0.14, 0.12, 0.09);
              vec3 shallowBed = vec3(0.08, 0.34, 0.37);
              vec3 deepBed = vec3(0.015, 0.075, 0.14);
              vec3 seabedCol = mix(wetSand, mix(shallowBed, deepBed, bedDepth), smoothstep(0.04, 0.55, max(0.0, -vWP.y)));
              diffuseColor.rgb = mix(diffuseColor.rgb, seabedCol, wetBand * 0.86);
            }
          } else {
            // Balanced / High preset: linearly filtered water SDF/depth texture + smooth shoreline
            vec2 waterSample = texture2D(uWaterTex, clamp(vMaskUv, 0.0, 1.0)).rg;
            waterSdf = waterSample.r;
            waterCov = smoothstep(0.47, 0.535, waterSdf);
            waterDepth01 = waterSample.g;
            float wetBank = smoothstep(0.30, 0.50, waterSdf) * (1.0 - waterCov);

            if (waterCov < 0.999) {
              if (dm > 0.001) {
                vec2 p = vWP.xz;
                float n0 = texture2D(noiseTex, p * 0.03).r;
                float n1 = texture2D(noiseTex, p * 0.12).r;
                float n2 = texture2D(noiseTex, p * 0.70).r;
                float nn = n0 * 0.45 + n1 * 0.30 + n2 * 0.25;
                diffuseColor.rgb *= mix(1.0, 0.64 + 0.72 * nn, dm * (uShaderQuality > 1.5 ? 0.88 : 1.0));
              }
              // Subtle slope crevice grounding + natural damp bank darkening right at water's edge
              diffuseColor.rgb *= (0.92 + 0.08 * clamp(vNy, 0.0, 1.0)) * mix(1.0, 0.68, wetBank * 0.72);
            }
          }

          // Photo-based rock shading (single 8-layer DataArrayTexture sampler + single-tap rockiness guard)
          float rockFade = 1.0 - smoothstep(420.0 * zoomS, 600.0 * zoomS, camD);
          if (uRockLibraryReady > 0.5 && waterCov < 0.995 && rockFade > 0.005 && uMaskDebugMode < 0.5) {
            vec4 rf = texture2D(uRockFieldTex, clamp(vMaskUv, 0.0, 1.0));
            float rockiness = rf.r;
            if (rockiness > 0.04) {
              float rockScree = rf.b;
              float rockWeather = rf.a;
              float rockMidFade = 1.0 - smoothstep(180.0 * zoomS, 420.0 * zoomS, camD);
              float rockDetailFade = 1.0 - smoothstep(70.0 * zoomS, 240.0 * zoomS, camD);
              vec3 wn = normalize(vWNorm);
              bool steepFace = wn.y < 0.74;

              // Faint ~30 m world color modulation so vast cliff faces never repeat uniformly
              float macroMod = 0.90 + 0.20 * rockNoise2(vWP.xz / 30.0 + vec2(vWP.y / 42.0, 3.1));

              if (uShaderQuality < 0.5) {
                // Potato: 1 rock type, 1 tap top projection, no bump derivatives
                float domId = rockScree > 0.55 ? 8.0 : floor(rf.g * 8.0 + 0.5);
                vec4 tD, pR;
                float mMix;
                getRockProps(domId, tD, pR, mMix);
                vec3 raw = sampleRockProj(pR.x, vWP, wn, 3.2, 0.17, false, 0);
                vec3 alb = applyRockTint(raw, tD, pR.z, mMix, macroBaseCol) * macroMod;
                diffuseColor.rgb = mix(diffuseColor.rgb, alb, rockiness * rockFade * (1.0 - waterCov));
              } else {
                // Balanced (2-tap blend) / High (hex-style 3-tap blend)
                int blendMode = uShaderQuality > 1.5 ? 2 : 1;
                vec3 ids;
                vec3 wts;
                chooseRockMixGLSL(macroBaseCol, uRockLat, vWP.y, vWP.xz, ids, wts);

                // Dominant rock type props
                vec4 t0, p0, t1, p1;
                float m0, m1;
                getRockProps(ids.x, t0, p0, m0);
                getRockProps(ids.y, t1, p1, m1);

                // 3 m main photo detail
                vec3 raw0 = sampleRockProj(p0.x, vWP, wn, 3.0, 0.0, steepFace, blendMode);
                vec3 alb0 = applyRockTint(raw0, t0, p0.z, m0, macroBaseCol);
                vec3 alb = alb0;
                float bumpStr = p0.w;

                // Blend 2nd rock type cleanly on Balanced & High
                if (wts.y > 0.08) {
                  vec3 raw1 = sampleRockProj(p1.x, vWP, wn, 3.0, 0.0, steepFace, 0);
                  vec3 alb1 = applyRockTint(raw1, t1, p1.z, m1, macroBaseCol);
                  float w2 = wts.y / max(1e-4, wts.x + wts.y);
                  alb = mix(alb, alb1, w2);
                  bumpStr = mix(bumpStr, p1.w, w2);
                }

                // 9 m anti-repetition layer (different photo layer and rotation)
                if (rockMidFade > 0.01) {
                  vec3 raw9 = sampleRockProj(p0.y, vWP, wn, 9.0, 1.19, steepFace, uShaderQuality > 1.5 ? 1 : 0);
                  vec3 alb9 = applyRockTint(raw9, t0, p0.z, m0, macroBaseCol);
                  alb = mix(alb, alb9, 0.36 * rockMidFade);
                }

                // Faint 30 m color modulation from photo luminance/hue
                vec3 raw30 = sampleRockProj(p0.y, vWP, wn, 30.0, 2.09, false, 0);
                float mod30 = 0.88 + 0.24 * dot(raw30, vec3(0.299, 0.587, 0.114));
                alb *= mix(1.0, mod30, 0.55);

                // Blend 3rd rock type softly on High when present
                if (uShaderQuality > 1.5 && wts.z > 0.08) {
                  vec4 t2, p2;
                  float m2;
                  getRockProps(ids.z, t2, p2, m2);
                  vec3 raw2 = sampleRockProj(p2.x, vWP, wn, 9.0, 0.73, steepFace, 0);
                  vec3 alb2 = applyRockTint(raw2, t2, p2.z, m2, macroBaseCol);
                  alb = mix(alb, alb2, wts.z * 0.65);
                }

                // Scree & boulder zones: same photo layers with strongly warped coords + darker gravel tint
                if (rockScree > 0.04) {
                  vec4 tS, pS;
                  float mS;
                  getRockProps(8.0, tS, pS, mS);
                  vec3 rawS = sampleScreeWarped(vWP, wn, pS.x, pS.y, blendMode > 1 ? 1 : 0);
                  vec3 albS = applyRockTint(rawS, tS, pS.z, mS, macroBaseCol);
                  alb = mix(alb, albS, rockScree * 0.90);
                  bumpStr = mix(bumpStr, pS.w, rockScree * 0.85);
                }

                // Luminance from sampled photo drives crack cavity darkening + dFdx/dFdy relief
                float rockLum = dot(alb, vec3(0.299, 0.587, 0.114));

                // Low-amplitude multiplicative weathering (water streaks, ochre staining, lichen, north/shaded moss)
                float streakN = rockNoise2(vec2(vWP.x * 0.11 + vWP.z * 0.11, vWP.y * 0.022));
                float waterStreak = smoothstep(0.56, 0.90, streakN) * rockWeather * (1.0 - rockScree * 0.6);
                float ochreStreak = smoothstep(0.60, 0.92, rockNoise2(vec2(vWP.x * 0.07 - vWP.z * 0.06, vWP.y * 0.018 + 9.2))) * rockWeather;
                alb *= (1.0 - waterStreak * 0.18) * mix(vec3(1.0), vec3(1.08, 0.94, 0.80), ochreStreak * 0.42);
                if (uShaderQuality > 1.5) {
                  float lichenMask = smoothstep(0.64, 0.84, rockNoise2(vWP.xz * 0.12 + vWP.y * 0.04)) * smoothstep(0.22, 0.55, rockLum);
                  float northShade = sstep(0.10, -0.55, uRockLat >= 0.0 ? wn.z : -wn.z) * (0.45 + 0.55 * rockWeather);
                  float mossMask = smoothstep(0.52, 0.86, rockNoise2(vWP.xz * 0.16 + vec2(3.4, -7.8))) * northShade * smoothstep(0.22, 0.68, wn.y + 0.35);
                  alb *= mix(vec3(1.0), vec3(0.92, 1.00, 0.84), lichenMask * 0.35);
                  alb *= mix(vec3(1.0), vec3(0.76, 0.88, 0.68), mossMask * 0.45);
                }

                // Cavity darkening from real photo luminance cracks + gentle 30 m modulation
                alb *= macroMod * mix(0.64, 1.05, smoothstep(0.08, 0.62, rockLum));

                // Relief without extra normal textures: screen-space luminance derivatives (dFdx/dFdy)
                float dLx = dFdx(rockLum);
                float dLy = dFdy(rockLum);
                vec3 dPx = dFdx(vWP);
                vec3 dPy = dFdy(vWP);
                vec3 r1 = cross(dPy, wn);
                vec3 r2 = cross(wn, dPx);
                float det = dot(dPx, r1);
                if (abs(det) > 1e-6) {
                  vec3 grad = (r1 * dLx + r2 * dLy) / det;
                  rockNormalW = normalize(wn - grad * (bumpStr * 2.1 * rockDetailFade));
                  rockPerturbed = rockiness * rockFade * rockDetailFade * (1.0 - waterCov) * (uShaderQuality > 1.5 ? 0.95 : 0.78);
                }

                diffuseColor.rgb = mix(diffuseColor.rgb, alb, rockiness * rockFade * (1.0 - waterCov));
              }
            }
          }

          if (uMaskDebugMode > 0.5) {
            vec2 mUv = clamp(vMaskUv, 0.0, 1.0);
            vec3 dbgCol = vec3(0.0);
            if (uMaskDebugMode < 1.5) {
              // Mode 1: Biomes + water origin
              float maskId = floor(texture2D(uMaskTex, mUv).r * 255.0 + 0.5);
              float wOrigin = floor(texture2D(uWaterOriginTex, mUv).r * 255.0 + 0.5);
              dbgCol = maskIdToColor(maskId);
              if (wOrigin > 0.5 && wOrigin < 1.5) dbgCol = vec3(0.08, 0.42, 0.98);      // Trusted water
              else if (wOrigin >= 1.5 && wOrigin < 2.5) dbgCol = vec3(0.08, 0.85, 0.92); // Connected fallback
              else if (wOrigin >= 2.5 && wOrigin < 3.5) dbgCol = vec3(0.18, 0.88, 0.46); // Validated kept
              else if (wOrigin >= 3.5) dbgCol = vec3(1.0, 0.22, 0.72);                   // Validated rejected
            } else if (uMaskDebugMode < 2.5) {
              // Mode 2: Rockiness heatmap (blue=0, cyan=0.33, yellow=0.66, red=1.0; scree boosted bright green-white)
              vec4 rfDbg = texture2D(uRockFieldTex, mUv);
              float rk = rfDbg.r;
              float sc = rfDbg.b;
              vec3 c0 = vec3(0.08, 0.14, 0.42);
              vec3 c1 = vec3(0.10, 0.72, 0.88);
              vec3 c2 = vec3(0.96, 0.84, 0.16);
              vec3 c3 = vec3(0.94, 0.18, 0.12);
              dbgCol = rk < 0.33 ? mix(c0, c1, rk / 0.33) : (rk < 0.66 ? mix(c1, c2, (rk - 0.33) / 0.33) : mix(c2, c3, (rk - 0.66) / 0.34));
              dbgCol = mix(dbgCol, vec3(0.84, 0.98, 0.72), sc * 0.55);
            } else if (uMaskDebugMode < 3.5) {
              // Mode 3: Dominant rock type colors (exact texelFetch so LinearFilter never creates false IDs)
              ivec2 tSz = textureSize(uRockFieldTex, 0);
              ivec2 tc = clamp(ivec2(mUv * vec2(tSz)), ivec2(0), tSz - ivec2(1));
              vec4 rfExact = texelFetch(uRockFieldTex, tc, 0);
              float rId = rfExact.b > 0.52 ? 8.0 : floor(rfExact.g * 8.0 + 0.5);
              dbgCol = rfExact.r > 0.04 ? rockTypeDebugColor(rId) : vec3(0.18, 0.22, 0.20);
            } else {
              // Mode 4: Far-field terrain sun-visibility shadow clipmap (with coverage edge marker)
              vec2 cUv = (vWP.xz - uShadowClipmapBounds.xy) / max(100.0, uShadowClipmapBounds.z);
              vec2 cE = abs(cUv - 0.5) * 2.0;
              float cMax = max(cE.x, cE.y);
              if (cMax <= 1.0 && uShadowClipmapBounds.w > 0.5) {
                float cv = texture2D(uShadowClipmap, clamp(cUv, vec2(0.001), vec2(0.999))).r;
                dbgCol = mix(vec3(0.05, 0.09, 0.20), vec3(0.98, 0.94, 0.80), cv);
                float rim = smoothstep(0.88, 0.94, cMax) * (1.0 - smoothstep(0.96, 1.0, cMax));
                dbgCol = mix(dbgCol, vec3(0.18, 0.95, 0.45), rim * 0.85);
              } else {
                dbgCol = vec3(0.28, 0.14, 0.34);
              }
            }
            diffuseColor.rgb = mix(diffuseColor.rgb, dbgCol, 0.78);
          }`
        )
        .replace(
          '#include <lights_fragment_begin>',
          `float _tClipVis = sampleTerrainShadowClipmap(vWP.xz);
          ${patchLightsFragmentBeginForShadowClipmap(THREE.ShaderChunk.lights_fragment_begin, '_tClipVis')}`
        )
        .replace(
          '#include <lights_fragment_end>',
          `#include <lights_fragment_end>
          if (rockPerturbed > 0.001) {
            vec3 sunD = normalize(uSunDir);
            float baseNdL = max(0.0, dot(normalize(vWNorm), sunD));
            float rockNdL = max(0.0, dot(rockNormalW, sunD));
            float directRatio = clamp((rockNdL + 0.08) / (baseNdL + 0.08), 0.35, 1.55);
            float hemiRatio = clamp(mix(0.72, 1.18, rockNormalW.y * 0.5 + 0.5), 0.72, 1.18);
            reflectedLight.directDiffuse *= mix(1.0, directRatio, rockPerturbed);
            reflectedLight.indirectDiffuse *= mix(1.0, hemiRatio, rockPerturbed * 0.7);
          }
          float cShadow = sampleWorldCloudShadow(vWP);
          reflectedLight.directDiffuse *= cShadow;
          reflectedLight.indirectDiffuse *= mix(vec3(0.54, 0.60, 0.72), vec3(1.0), cShadow);`
        )
        .replace(
          '#include <opaque_fragment>',
          `if (uShaderQuality >= 0.5 && waterCov > 0.001 && uMaskDebugMode < 0.5) {
            float windScale = clamp(uWindSpeed / 12.0, 0.25, 2.2);
            vec2 wPerp = vec2(-uWindDir.y, uWindDir.x);
            vec2 uv1 = vWP.xz * 0.024 - uWindDir * uTime * (0.040 * windScale);
            vec4 nTap1 = texture2D(uWaterNormalTex, uv1);
            vec2 nXY = (nTap1.rg * 2.0 - 1.0) * 0.60;
            float foamNoise = nTap1.a;
            if (uShaderQuality > 1.5 && dm > 0.01) {
              vec2 uv2 = vWP.xz * 0.068 - (uWindDir * 0.75 + wPerp * 0.45) * uTime * (0.056 * windScale);
              vec4 nTap2 = texture2D(uWaterNormalTex, uv2);
              nXY += (nTap2.rg * 2.0 - 1.0) * (0.45 + 0.22 * uRainFactor) * dm;
              foamNoise = 0.54 * foamNoise + 0.46 * nTap2.a;
            }

            float nAmp = (0.10 + 0.07 * windScale) * (0.35 + 0.65 * dm) * (1.0 + 0.35 * uRainFactor);
            vec3 waterN = normalize(vec3(nXY.x * nAmp, 1.0, nXY.y * nAmp));
            vec3 viewDirW = normalize(cameraPosition - vWP);
            vec3 reflW = reflect(-viewDirW, waterN);

            float cosThetaW = clamp(dot(viewDirW, waterN), 0.0, 1.0);
            float fresnelW = mix(0.04, 0.92, pow(1.0 - cosThetaW, 4.2));

            vec3 shallowCol = vec3(0.045, 0.33, 0.37);
            vec3 midCol = vec3(0.024, 0.17, 0.26);
            vec3 deepCol = vec3(0.012, 0.065, 0.145);
            vec3 waterBody = mix(shallowCol, midCol, smoothstep(0.0, 0.38, waterDepth01));
            waterBody = mix(waterBody, deepCol, smoothstep(0.30, 0.92, waterDepth01));

            float dayLight = smoothstep(-0.08, 0.25, uSunDir.y);
            waterBody *= (0.10 + 0.90 * dayLight) * mix(0.45, 1.0, cShadow) * mix(0.54, 1.0, _tClipVis);

            vec3 skyReflW = mix(uSkyHorizon, uSkyZenith, pow(clamp(reflW.y, 0.0, 1.0), 0.46));
            vec3 procWaterCol = mix(waterBody, skyReflW, fresnelW * 0.85);

            if (uSunDir.y > -0.02 && uSunDirectVis > 0.01) {
              float specExp = mix(140.0, 52.0, uRainFactor);
              float specTight = pow(max(dot(reflW, normalize(uSunDir)), 0.0), specExp);
              float specBroad = pow(max(dot(reflW, normalize(uSunDir)), 0.0), 22.0) * 0.12;
              procWaterCol += uSunGlow * (specTight * 1.15 + specBroad) * (0.35 + fresnelW) * uSunDirectVis * cShadow * _tClipVis * smoothstep(-0.02, 0.14, uSunDir.y);
            }
            if (uMoonLightFactor > 0.01 && uMoonDir.y > -0.01) {
              float moonSpec = pow(max(dot(reflW, normalize(uMoonDir)), 0.0), 88.0);
              procWaterCol += uMoonLightColor * moonSpec * (0.3 + fresnelW) * uMoonLightFactor * cShadow * 0.85;
            }

            float shoreFoamBand = (1.0 - smoothstep(0.01, 0.14, waterDepth01)) * smoothstep(0.48, 0.72, waterSdf);
            float shoreFoam = shoreFoamBand * dm * smoothstep(0.46, 0.78, foamNoise);
            vec3 shoreFoamCol = mix(vec3(0.18, 0.22, 0.28), vec3(0.88, 0.94, 0.97), dayLight) * mix(0.55, 1.0, cShadow) * mix(0.62, 1.0, _tClipVis);
            procWaterCol = mix(procWaterCol, shoreFoamCol, clamp(shoreFoam * 0.45, 0.0, 0.45));

            outgoingLight = mix(outgoingLight, procWaterCol, waterCov);
          }
          #include <opaque_fragment>`
        );
    };
    return m;
  }

  private osmStructureMaterial(): THREE.MeshLambertMaterial {
    const m = new THREE.MeshLambertMaterial({
      vertexColors: true,
      side: THREE.DoubleSide,
      polygonOffset: true,
      polygonOffsetFactor: -4,
      polygonOffsetUnits: -4,
    });
    m.customProgramCacheKey = () => 'osm-struct-shader-v1';
    m.onBeforeCompile = (sh) => {
      sh.uniforms.uSunDir = this.terrainUniforms.uSunDir;
      sh.uniforms.uCloudShadowMap = this.terrainUniforms.uCloudShadowMap;
      sh.uniforms.uShadowCenterXZ = this.terrainUniforms.uShadowCenterXZ;
      sh.uniforms.uShadowSpanM = this.terrainUniforms.uShadowSpanM;
      sh.uniforms.uCloudCover = this.terrainUniforms.uCloudCover;
      sh.uniforms.uCloudShadowStrength = this.terrainUniforms.uCloudShadowStrength;
      sh.uniforms.uCloudBaseY = this.terrainUniforms.uCloudBaseY;
      sh.uniforms.uCloudTopY = this.terrainUniforms.uCloudTopY;

      sh.vertexShader = sh.vertexShader
        .replace('#include <common>', '#include <common>\nvarying vec3 vStructWP;')
        .replace(
          '#include <begin_vertex>',
          '#include <begin_vertex>\nvStructWP=(modelMatrix*vec4(position,1.0)).xyz;'
        );
      sh.fragmentShader = sh.fragmentShader
        .replace(
          '#include <common>',
          `#include <common>
          varying vec3 vStructWP;
          uniform vec3 uSunDir;
          uniform sampler2D uCloudShadowMap;
          uniform vec2 uShadowCenterXZ;
          uniform float uShadowSpanM;
          uniform float uCloudCover;
          uniform float uCloudShadowStrength;
          uniform float uCloudBaseY;
          uniform float uCloudTopY;

          float sampleStructCloudShadow(vec3 wp) {
            if (uCloudShadowStrength <= 0.005 || uCloudCover <= 0.005 || uSunDir.y <= 0.02) return 1.0;
            float sy = max(0.16, uSunDir.y);
            float elevBelow = max(0.0, uCloudBaseY - wp.y);
            vec2 baseXZ = wp.xz + uSunDir.xz * (elevBelow / sy);
            vec2 sUv = (baseXZ - uShadowCenterXZ) / max(100.0, uShadowSpanM) + 0.5;
            vec2 edgeDist = abs(sUv - 0.5) * 2.0;
            float mapValid = 1.0 - smoothstep(0.84, 1.0, max(edgeDist.x, edgeDist.y));
            float tMap = texture2D(uCloudShadowMap, clamp(sUv, vec2(0.002), vec2(0.998))).r;
            float fallbackT = 1.0 - uCloudCover * 0.45;
            float cloudT = mix(fallbackT, tMap, mapValid);
            float aboveFade = smoothstep(uCloudTopY, uCloudBaseY, wp.y);
            float atten = (1.0 - cloudT) * uCloudShadowStrength * aboveFade;
            return clamp(1.0 - atten, 0.08, 1.0);
          }`
        )
        .replace(
          '#include <lights_fragment_end>',
          `#include <lights_fragment_end>
          float sCloudShadow = sampleStructCloudShadow(vStructWP);
          reflectedLight.directDiffuse *= sCloudShadow;
          reflectedLight.indirectDiffuse *= mix(vec3(0.54, 0.60, 0.72), vec3(1.0), sCloudShadow);`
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
    const dem = detectDemWaterGrid(c.H, TILE_RES);
    c.demWater = dem.grid;
    c.demCoastalCount = dem.coastalCount;
    c.demLakeCount = dem.lakeCount;
    c.oceanRevision = (c.oceanRevision ?? 0) + 1;
    if (dem.coastalCount >= 12) {
      this.oceanMaskDirty = true;
    }
    this.carveCoastalSeabedOnChunk(c);
  }

  /**
   * Depresses flat 0m Terrarium ocean & nearshore coastal shelves cleanly beneath y = 0m
   * using OpenFreeMap vector ocean polygons + DEM coastal sea so ocean triangles never z-fight
   * or protrude above sea level as jagged tan polygons.
   */
  private carveCoastalSeabedOnChunk(c: ChunkData): void {
    if (!c.H2) return;
    const hasVecOcean = !!(c.oceanMask && (c.oceanPixelCount ?? 0) > 0);
    const hasDemOcean = (c.demCoastalCount ?? 0) > 0;
    const hasSeaContext = hasVecOcean || hasDemOcean || this.hasOsmCoastline;
    const wm = hasSeaContext && c.waterBinaryMask ? c.waterBinaryMask : null;
    if (!hasVecOcean && !hasDemOcean && !wm) return;

    const H2 = c.H2;
    const om = hasVecOcean ? c.oceanMask! : null;
    const dw = c.demWater;
    const scaleM = (MASK_SIZE - 1) / (TILE_RES - 1);

    for (let j = 0; j < TILE_RES; j++) {
      const mv = j * scaleM;
      const mv0 = Math.min(MASK_SIZE - 1, mv | 0);
      const mv1 = Math.min(MASK_SIZE - 1, mv0 + 1);
      const mfy = mv - mv0;
      const rowOff = j * TILE_RES;
      const mRow0 = mv0 * MASK_SIZE;
      const mRow1 = mv1 * MASK_SIZE;

      for (let i = 0; i < TILE_RES; i++) {
        const idx = rowOff + i;
        const h = H2[idx];
        if (h >= 1.2) continue;

        const mu = i * scaleM;
        const mu0 = Math.min(MASK_SIZE - 1, mu | 0);
        const mu1 = Math.min(MASK_SIZE - 1, mu0 + 1);
        const mfx = mu - mu0;

        let oceanPoly = 0;
        if (om) {
          oceanPoly =
            (om[mRow0 + mu0] * (1 - mfx) + om[mRow0 + mu1] * mfx) * (1 - mfy) +
            (om[mRow1 + mu0] * (1 - mfx) + om[mRow1 + mu1] * mfx) * mfy;
        }
        if (wm && h <= 0.65) {
          const waterPoly =
            (wm[mRow0 + mu0] * (1 - mfx) + wm[mRow0 + mu1] * mfx) * (1 - mfy) +
            (wm[mRow1 + mu0] * (1 - mfx) + wm[mRow1 + mu1] * mfx) * mfy;
          if (waterPoly > oceanPoly) oceanPoly = waterPoly;
        }

        const isDemSea = dw ? dw[idx] === DemWaterType.CoastalSea : false;
        const polyW = clamp((oceanPoly - 0.32) / 0.52, 0, 1);
        const seaW = isDemSea ? Math.max(polyW, 0.85) : polyW;
        if (seaW <= 0) continue;

        const tElev = clamp((1.2 - h) / 0.95, 0, 1);
        const elevW = tElev * tElev * (3 - 2 * tElev);
        const targetDepth = -0.55 - 2.6 * seaW;
        const carved = h + (Math.min(h, targetDepth) - h) * elevW * seaW;
        H2[idx] = Math.min(h, carved);
      }
    }
  }

  private computeNeighborWaterKey(c: ChunkData): number {
    let key = 0;
    let bit = 1;
    for (let dy = -1; dy <= 1; dy++) {
      for (let dx = -1; dx <= 1; dx++) {
        if (dx === 0 && dy === 0) continue;
        const nb = this.chunks.get(`${c.x + dx},${c.y + dy}`);
        if (nb && !nb.dead && nb.waterBinaryMask) {
          key |= bit;
        }
        bit <<= 1;
      }
    }
    return key;
  }

  private buildPaddedWaterContext(c: ChunkData): { paddedWater: Uint8Array; neighborKey: number } {
    const pad = WATER_TEXTURE_PAD;
    const pSize = MASK_SIZE + 2 * pad;
    const paddedWater = new Uint8Array(pSize * pSize);
    const center = c.waterBinaryMask!;
    const neighborKey = this.computeNeighborWaterKey(c);

    for (let py = 0; py < pSize; py++) {
      const gy = py - pad;
      const dy = gy < 0 ? -1 : gy >= MASK_SIZE ? 1 : 0;
      const ly = gy - dy * MASK_SIZE;
      const cLy = clamp(gy, 0, MASK_SIZE - 1);
      const outRow = py * pSize;

      for (let px = 0; px < pSize; px++) {
        const gx = px - pad;
        const dx = gx < 0 ? -1 : gx >= MASK_SIZE ? 1 : 0;
        const nb = dx === 0 && dy === 0 ? c : this.chunks.get(`${c.x + dx},${c.y + dy}`);
        const nbWater = nb && !nb.dead ? nb.waterBinaryMask : null;
        if (nbWater) {
          const lx = gx - dx * MASK_SIZE;
          paddedWater[outRow + px] = nbWater[ly * MASK_SIZE + lx];
        } else {
          paddedWater[outRow + px] = center[cLy * MASK_SIZE + clamp(gx, 0, MASK_SIZE - 1)];
        }
      }
    }
    return { paddedWater, neighborKey };
  }

  private buildOrUpdateChunkWaterTex(c: ChunkData): void {
    if (!c.waterBinaryMask) return;
    const { paddedWater, neighborKey } = this.buildPaddedWaterContext(c);
    const existingBuf =
      c.waterTex &&
      c.waterTex !== this.dummyDryWaterTex &&
      c.waterTex !== this.dummyDeepWaterTex
        ? (c.waterTex.image.data as Uint8Array)
        : undefined;

    const res = buildSmoothWaterTextureData({
      waterMask: c.waterBinaryMask,
      size: MASK_SIZE,
      paddedWater,
      pad: WATER_TEXTURE_PAD,
      chunkSizeM: this.cs,
      out: existingBuf,
    });

    c.waterNeighborKey = neighborKey;
    c.oceanRevision = (c.oceanRevision ?? 0) + 1;
    if ((c.oceanPixelCount ?? 0) > 0 || (c.demCoastalCount ?? 0) > 0 || this.oceanMesh.visible || this.hasOsmCoastline) {
      this.oceanMaskDirty = true;
    }
    if (!c.waterTexUniform) {
      c.waterTexUniform = { value: this.dummyDryWaterTex };
    }

    if (!res.hasWater) {
      if (c.waterTex && c.waterTex !== this.dummyDryWaterTex && c.waterTex !== this.dummyDeepWaterTex) {
        c.waterTex.dispose();
      }
      c.waterTex = this.dummyDryWaterTex;
      c.waterTexUniform.value = this.dummyDryWaterTex;
      return;
    }

    if (res.allWater) {
      if (c.waterTex && c.waterTex !== this.dummyDryWaterTex && c.waterTex !== this.dummyDeepWaterTex) {
        c.waterTex.dispose();
      }
      c.waterTex = this.dummyDeepWaterTex;
      c.waterTexUniform.value = this.dummyDeepWaterTex;
      return;
    }

    if (
      c.waterTex &&
      c.waterTex !== this.dummyDryWaterTex &&
      c.waterTex !== this.dummyDeepWaterTex &&
      c.waterTex.image.data === res.rgba
    ) {
      c.waterTex.needsUpdate = true;
      c.waterTexUniform.value = c.waterTex;
      return;
    }

    const tex = new THREE.DataTexture(res.rgba, MASK_SIZE, MASK_SIZE, THREE.RGBAFormat, THREE.UnsignedByteType);
    tex.wrapS = THREE.ClampToEdgeWrapping;
    tex.wrapT = THREE.ClampToEdgeWrapping;
    tex.minFilter = THREE.LinearFilter;
    tex.magFilter = THREE.LinearFilter;
    tex.generateMipmaps = false;
    tex.flipY = false;
    tex.unpackAlignment = 1;
    tex.colorSpace = THREE.NoColorSpace;
    tex.needsUpdate = true;
    c.waterTex = tex;
    c.waterTexUniform.value = tex;
  }

  private refreshWaterTexIfNeeded(nb: ChunkData): void {
    if (nb.dead || !nb.waterBinaryMask || !nb.mesh) return;
    if (nb.waterNeighborKey === this.computeNeighborWaterKey(nb)) return;
    this.buildOrUpdateChunkWaterTex(nb);
  }

  private chunkBBox(c: ChunkData): BBox2D {
    const ox = (c.x - this.tx0) * this.cs;
    const oz = (c.y - this.ty0) * this.cs;
    return { minX: ox, minZ: oz, maxX: ox + this.cs, maxZ: oz + this.cs };
  }

  private stampWaterOnChunkMask(c: ChunkData, skipTexRefresh = false): void {
    if (!c.mask) return;
    // 1. Stamp DEM-detected flat inland lakes & coastal sea onto biome mask immediately (all LODs)
    if (c.demWater && ((c.demCoastalCount ?? 0) > 0 || (c.demLakeCount ?? 0) > 0)) {
      const ratio = (TILE_RES - 1) / (MASK_SIZE - 1);
      for (let my = 0; my < MASK_SIZE; my++) {
        const dy = Math.round(my * ratio);
        const rowM = my * MASK_SIZE;
        const rowD = dy * TILE_RES;
        for (let mx = 0; mx < MASK_SIZE; mx++) {
          const dx = Math.round(mx * ratio);
          if (c.demWater[rowD + dx] !== DemWaterType.None) {
            c.mask[rowM + mx] = BiomeCell.Water;
          }
        }
      }
    }

    // 2. Attach & stamp any known global OSM water polygons/waterways overlapping this chunk
    const ox = (c.x - this.tx0) * this.cs;
    const oz = (c.y - this.ty0) * this.cs;
    const cBox = this.chunkBBox(c);
    const polys: WaterPolygon[] = [];
    const ways: WaterwayFeature[] = [];

    for (const poly of this.osmWaterPolygons.values()) {
      if (!bboxOverlaps(poly.bbox, cBox, 8)) continue;
      polys.push(poly);
      const outerUv = poly.outer.map(([x, z]) => [(x - ox) / this.cs, (z - oz) / this.cs] as [number, number]);
      const holesUv = poly.holes.map((h) => h.map(([x, z]) => [(x - ox) / this.cs, (z - oz) / this.cs] as [number, number]));
      excludePolygonWithHolesOnMask(c.mask, outerUv, holesUv, MASK_SIZE, BiomeCell.Water);
    }

    for (const ww of this.osmWaterways.values()) {
      if (!bboxOverlaps(ww.bbox, cBox, ww.exclusionHalfWidthM + 8)) continue;
      ways.push(ww);
      const radUv = ww.exclusionHalfWidthM / this.cs;
      for (let i = 0; i < ww.points.length - 1; i++) {
        excludeSegmentOnMask(
          c.mask,
          (ww.points[i][0] - ox) / this.cs,
          (ww.points[i][1] - oz) / this.cs,
          (ww.points[i + 1][0] - ox) / this.cs,
          (ww.points[i + 1][1] - oz) / this.cs,
          radUv,
          MASK_SIZE,
          BiomeCell.Water
        );
      }
    }

    let addedWater = false;
    if (c.rawMask) {
      for (let k = 0; k < c.mask.length; k++) {
        if (c.mask[k] === BiomeCell.Water) {
          if (c.rawMask[k] !== BiomeCell.Water) addedWater = true;
          c.rawMask[k] = BiomeCell.Water;
        }
      }
    }
    if (c.naturalMask) {
      for (let k = 0; k < c.mask.length; k++) {
        if (c.mask[k] === BiomeCell.Water) c.naturalMask[k] = BiomeCell.Water;
      }
    }
    if (c.waterBinaryMask) {
      for (let k = 0; k < c.mask.length; k++) {
        if (c.mask[k] === BiomeCell.Water) {
          if (!c.waterBinaryMask[k]) addedWater = true;
          c.waterBinaryMask[k] = 1;
        }
      }
    }
    c.waterPolys = polys;
    c.waterways = ways;
    c.waterBandMask = buildWaterBandMask(c.mask, MASK_SIZE, true, 1);
    if (c.maskTex) {
      c.maskTex.needsUpdate = true;
    }

    if (!skipTexRefresh && c.waterBinaryMask) {
      this.buildOrUpdateChunkWaterTex(c);
      if (addedWater) {
        for (let dy = -1; dy <= 1; dy++) {
          for (let dx = -1; dx <= 1; dx++) {
            if (dx === 0 && dy === 0) continue;
            const nb = this.chunks.get(`${c.x + dx},${c.y + dy}`);
            if (nb && !nb.dead && nb.waterBinaryMask && nb.mesh) {
              this.buildOrUpdateChunkWaterTex(nb);
            }
          }
        }
        if (this.naturalGround && c.natTex) {
          c.natNeighborKey = undefined;
          this.refreshNaturalGroundIfNeeded(c, this.gen);
        }
      }
    }
  }

  private evaluateWaterEdgeDistAt(
    x: number,
    z: number,
    rawY: number,
    c: ChunkData,
    u: number,
    v: number
  ): number {
    let minEdgeDist = Infinity;

    // 1. Hard DEM water check (coastal sea & Terrarium flat lakes, active before OSM loads and at all LODs)
    if (c.demWater) {
      const gx = clamp(u * (TILE_RES - 1), 0, TILE_RES - 1.001);
      const gz = clamp(v * (TILE_RES - 1), 0, TILE_RES - 1.001);
      const ix = gx | 0;
      const iz = gz | 0;
      const cell00 = c.demWater[iz * TILE_RES + ix];
      const cell10 = c.demWater[iz * TILE_RES + Math.min(TILE_RES - 1, ix + 1)];
      const cell01 = c.demWater[Math.min(TILE_RES - 1, iz + 1) * TILE_RES + ix];
      const cell11 = c.demWater[Math.min(TILE_RES - 1, iz + 1) * TILE_RES + Math.min(TILE_RES - 1, ix + 1)];
      const nearCenter = c.demWater[Math.round(gz) * TILE_RES + Math.round(gx)];
      if (nearCenter !== DemWaterType.None) return 0;
      const hasCoastalNb =
        cell00 === DemWaterType.CoastalSea ||
        cell10 === DemWaterType.CoastalSea ||
        cell01 === DemWaterType.CoastalSea ||
        cell11 === DemWaterType.CoastalSea;
      if (hasCoastalNb && rawY <= 0.38 && rawY >= -15) return 0;
      if (cell00 !== DemWaterType.None || cell10 !== DemWaterType.None || cell01 !== DemWaterType.None || cell11 !== DemWaterType.None) {
        minEdgeDist = Math.min(minEdgeDist, (this.cs / (TILE_RES - 1)) * 0.45);
      }
    }

    // 2. Hard OSM polygon-with-holes safety net (lakes, reservoirs, wide riverbanks; islands in holes stay dry!)
    const polys = c.waterPolys;
    if (polys && polys.length) {
      for (let i = 0; i < polys.length; i++) {
        const poly = polys[i];
        if (
          x < poly.bbox.minX - 6 ||
          x > poly.bbox.maxX + 6 ||
          z < poly.bbox.minZ - 6 ||
          z > poly.bbox.maxZ + 6
        ) {
          continue;
        }
        if (pointInPolygonWithHoles(x, z, poly)) return 0;
        const dEdge = distanceToPolygonBoundary(x, z, poly);
        if (poly.waterLevel !== null && rawY <= poly.waterLevel + 0.04 && dEdge <= 4.0) {
          return 0;
        }
        if (dEdge < minEdgeDist) minEdgeDist = dEdge;
      }
    }

    // 3. Hard OSM waterway centerline safety net (channel half-width + independent 1.5m margin)
    const ways = c.waterways;
    if (ways && ways.length) {
      for (let i = 0; i < ways.length; i++) {
        const ww = ways[i];
        const pad = ww.exclusionHalfWidthM + 6;
        if (
          x < ww.bbox.minX - pad ||
          x > ww.bbox.maxX + pad ||
          z < ww.bbox.minZ - pad ||
          z > ww.bbox.maxZ + pad
        ) {
          continue;
        }
        const dCenter = distanceToPolyline(x, z, ww.points);
        if (dCenter <= ww.exclusionHalfWidthM) return 0;
        if (ww.samples && dCenter <= ww.exclusionHalfWidthM + 3.0) {
          let bestSmpY = Infinity;
          let bestSmpD2 = Infinity;
          for (let s = 0; s < ww.samples.length; s++) {
            const smp = ww.samples[s];
            const sd2 = (smp.x - x) * (smp.x - x) + (smp.z - z) * (smp.z - z);
            if (sd2 < bestSmpD2) {
              bestSmpD2 = sd2;
              bestSmpY = smp.y;
            }
          }
          if (rawY <= bestSmpY + 0.02) return 0;
        }
        const halfBase = Math.max(
          ww.channelWidthM * 0.5,
          WATER_WIDTH_CONFIG.exclusionMinHalfWidths[ww.waterwayType] ?? 1.5
        );
        const edgeDist = Math.max(0.01, dCenter - halfBase);
        if (edgeDist < minEdgeDist) minEdgeDist = edgeDist;
      }
    }

    return minEdgeDist;
  }

  private sampleUncarvedHeight(x: number, z: number, hint?: ChunkData): number | null {
    const cx = Math.floor(x / this.cs) + this.tx0;
    const cz = Math.floor(z / this.cs) + this.ty0;
    let c = this.chunks.get(`${cx},${cz}`);
    if (!c || !c.H) {
      c = hint;
      if (!c || !c.H) return null;
    }
    const u = clamp((x - (c.x - this.tx0) * this.cs) / this.cs, 0, 1);
    const v = clamp((z - (c.y - this.ty0) * this.cs) / this.cs, 0, 1);
    const raw = c.H[Math.round(v * 255) * TILE_RES + Math.round(u * 255)];
    if (!c.B || this.reliefBoost === 0) return raw;
    const bVal = c.B[Math.round(v * 255) * TILE_RES + Math.round(u * 255)];
    const px = u * 255;
    const py = v * 255;
    let w = clamp(Math.min(px, py, 255 - px, 255 - py) / 10, 0, 1);
    w = w * w * (3 - 2 * w);
    return raw + this.reliefBoost * w * (raw - bVal);
  }

  private upsertLakeMesh(poly: WaterPolygon, waterY: number): void {
    const existing = this.lakeMeshes.get(poly.osmKey);
    if (existing && Math.abs(existing.waterY - waterY) < 0.05) return;
    if (existing) {
      this.waterBodiesGroup.remove(existing.mesh);
      existing.mesh.geometry.dispose();
      this.lakeMeshes.delete(poly.osmKey);
    }
    const geo = buildLakeGeometry(poly, waterY);
    if (!geo) return;
    const mesh = new THREE.Mesh(geo, this.sharedWaterMat);
    mesh.castShadow = false;
    mesh.receiveShadow = true;
    mesh.renderOrder = 1;
    this.waterBodiesGroup.add(mesh);
    this.lakeMeshes.set(poly.osmKey, { mesh, poly, waterY });
  }

  private releaseChunkLakes(c: ChunkData): void {
    if (!c.lakeKeys || !c.lakeKeys.length) return;
    c.lakeKeys = [];
    this.pruneOrphanedLakes();
  }

  private pruneOrphanedLakes(): void {
    const activeKeys = new Set<string>();
    for (const ch of this.chunks.values()) {
      if (ch.dead || ch.lod !== 2 || !ch.lakeKeys) continue;
      for (const k of ch.lakeKeys) activeKeys.add(k);
    }
    for (const [key, entry] of this.lakeMeshes.entries()) {
      if (!activeKeys.has(key)) {
        this.waterBodiesGroup.remove(entry.mesh);
        entry.mesh.geometry.dispose();
        this.lakeMeshes.delete(key);
      }
    }
  }

  private getChunkWaterState(c: ChunkData): {
    waterState: 0 | 1 | 2;
    smoothWaterRgba: Uint8Array | null;
  } {
    if (!c.waterTex) return { waterState: 0, smoothWaterRgba: null };
    if (c.waterTex === this.dummyDryWaterTex) return { waterState: 1, smoothWaterRgba: null };
    if (c.waterTex === this.dummyDeepWaterTex) return { waterState: 2, smoothWaterRgba: null };
    return {
      waterState: 0,
      smoothWaterRgba: (c.waterTex.image.data as Uint8Array) ?? null,
    };
  }

  private getOceanWorker(): Worker | null {
    if (this.oceanWorkerDisabled || typeof Worker === 'undefined') return null;
    if (this.oceanWorker) return this.oceanWorker;
    try {
      const worker = new Worker(new URL('./oceanDataWorker.ts', import.meta.url), { type: 'module' });
      worker.onmessage = (e: MessageEvent<OceanWorkerBuildResponse>) => {
        const msg = e.data;
        const meta = this.oceanPendingMeta.get(msg.id);
        this.oceanPendingMeta.delete(msg.id);
        this.oceanWorkerInFlight = false;

        if (!this.disposed && meta && meta.gen === this.oceanWorkerGen && msg.buffer) {
          const buf = new Float32Array(msg.buffer);
          const img = this.oceanDataTex.image as { data: Float32Array; width: number; height: number };
          img.data = buf;
          img.width = msg.texSize;
          img.height = msg.texSize;
          this.oceanDataTex.needsUpdate = true;

          this.oceanUniforms.uOceanBounds.value.set(
            meta.bounds.minX,
            meta.bounds.minZ,
            Math.max(10, meta.bounds.maxX - meta.bounds.minX),
            Math.max(10, meta.bounds.maxZ - meta.bounds.minZ)
          );
          this.oceanUniforms.uOceanHasMask.value = 1;
          this.oceanUniforms.uOceanTexSize.value = msg.texSize;
          this.terrainUniforms.uOceanActive.value = 1;
          this.oceanMesh.visible = true;
          this.lastOceanCenter = meta.center;
        }

        if (!this.disposed && this.oceanPendingRebuild) {
          this.oceanPendingRebuild = false;
          this.refreshOceanMask();
        }
      };
      worker.onerror = () => {
        this.oceanWorkerDisabled = true;
        this.oceanWorkerInFlight = false;
        this.oceanPendingMeta.clear();
        this.oceanWorker = null;
        if (!this.disposed) {
          this.oceanPendingRebuild = false;
          this.refreshOceanMask();
        }
      };
      this.oceanWorker = worker;
      return worker;
    } catch {
      this.oceanWorkerDisabled = true;
      return null;
    }
  }

  private refreshOceanMask(): void {
    let totalCoastal = 0;
    let totalVectorOcean = 0;
    let minX = Infinity;
    let minZ = Infinity;
    let maxX = -Infinity;
    let maxZ = -Infinity;

    for (const c of this.chunks.values()) {
      if (c.dead || !c.H) continue;
      totalCoastal += c.demCoastalCount ?? 0;
      totalVectorOcean += c.oceanPixelCount ?? 0;
      const ox = (c.x - this.tx0) * this.cs;
      const oz = (c.y - this.ty0) * this.cs;
      if (ox < minX) minX = ox;
      if (oz < minZ) minZ = oz;
      if (ox + this.cs > maxX) maxX = ox + this.cs;
      if (oz + this.cs > maxZ) maxZ = oz + this.cs;
    }

    const hasOcean = (this.hasOsmCoastline || totalCoastal >= 20 || totalVectorOcean >= 64) && minX < maxX;
    if (!hasOcean) {
      this.oceanPendingRebuild = false;
      this.oceanMesh.visible = false;
      this.oceanUniforms.uOceanHasMask.value = 0;
      this.terrainUniforms.uOceanActive.value = 0;
      return;
    }

    // Center high-res 768x768 Float32 ocean height/coast atlas around the player (~18-23m/texel),
    // snapped to 64m texel-aligned steps so panning stays shimmer-free.
    const HALF_OCEAN_SPAN = 8500;
    const fMinX = Math.max(minX, Math.floor((this.player.pos.x - HALF_OCEAN_SPAN) / 64) * 64);
    const fMaxX = Math.min(maxX, Math.ceil((this.player.pos.x + HALF_OCEAN_SPAN) / 64) * 64);
    const fMinZ = Math.max(minZ, Math.floor((this.player.pos.z - HALF_OCEAN_SPAN) / 64) * 64);
    const fMaxZ = Math.min(maxZ, Math.ceil((this.player.pos.z + HALF_OCEAN_SPAN) / 64) * 64);
    const bounds: BBox2D = {
      minX: fMinX < fMaxX - 64 ? fMinX : minX,
      minZ: fMinZ < fMaxZ - 64 ? fMinZ : minZ,
      maxX: fMinX < fMaxX - 64 ? fMaxX : maxX,
      maxZ: fMinZ < fMaxZ - 64 ? fMaxZ : maxZ,
    };

    const worker = this.getOceanWorker();
    if (worker) {
      if (this.oceanWorkerInFlight) {
        this.oceanPendingRebuild = true;
        return;
      }

      const removedKeys: string[] = [];
      for (const key of this.oceanSentChunkRevs.keys()) {
        const cur = this.chunks.get(key);
        if (!cur || cur.dead || !cur.H) {
          removedKeys.push(key);
        }
      }
      for (let i = 0; i < removedKeys.length; i++) {
        this.oceanSentChunkRevs.delete(removedKeys[i]);
      }

      const upserts: OceanWorkerChunkPayload[] = [];
      const transferables: Transferable[] = [];
      for (const [key, c] of this.chunks.entries()) {
        if (c.dead || !c.H) continue;
        const rev = c.oceanRevision ?? 0;
        if (!this.oceanWorkerResetPending && this.oceanSentChunkRevs.get(key) === rev) {
          continue;
        }
        const hCopy = new Float32Array(c.H);
        transferables.push(hCopy.buffer);

        let demSeaBuffer: ArrayBuffer | undefined;
        if (c.demWater) {
          const ds = new Uint8Array(c.demWater.length);
          for (let i = 0; i < c.demWater.length; i++) {
            if (c.demWater[i] === DemWaterType.CoastalSea) ds[i] = 1;
          }
          demSeaBuffer = ds.buffer;
          transferables.push(demSeaBuffer);
        }

        let oceanMaskBuffer: ArrayBuffer | undefined;
        if (c.oceanMask) {
          const om = new Uint8Array(c.oceanMask);
          oceanMaskBuffer = om.buffer;
          transferables.push(oceanMaskBuffer);
        }

        const { waterState, smoothWaterRgba } = this.getChunkWaterState(c);
        let waterSdfBuffer: ArrayBuffer | undefined;
        if (waterState === 0 && smoothWaterRgba) {
          const pxCount = MASK_SIZE * MASK_SIZE;
          const sdf = new Uint8Array(pxCount);
          for (let i = 0; i < pxCount; i++) {
            sdf[i] = smoothWaterRgba[i * 4];
          }
          waterSdfBuffer = sdf.buffer;
          transferables.push(waterSdfBuffer);
        }

        let waterMaskBuffer: ArrayBuffer | undefined;
        if (!c.waterTex && c.waterBinaryMask) {
          const wm = new Uint8Array(c.waterBinaryMask);
          waterMaskBuffer = wm.buffer;
          transferables.push(waterMaskBuffer);
        }

        upserts.push({
          key,
          x: c.x,
          y: c.y,
          hBuffer: hCopy.buffer,
          demSeaBuffer,
          oceanMaskBuffer,
          waterMaskBuffer,
          waterSdfBuffer,
          waterState,
        });
        this.oceanSentChunkRevs.set(key, rev);
      }

      const id = ++this.oceanWorkerReqId;
      const resetAll = this.oceanWorkerResetPending;
      this.oceanWorkerResetPending = false;
      this.oceanWorkerInFlight = true;
      this.oceanPendingMeta.set(id, {
        gen: this.oceanWorkerGen,
        bounds,
        center: [this.player.pos.x, this.player.pos.z],
      });

      const req: OceanWorkerBuildRequest = {
        id,
        gen: this.oceanWorkerGen,
        bounds,
        tx0: this.tx0,
        ty0: this.ty0,
        cs: this.cs,
        texSize: OCEAN_TEX_SIZE,
        upserts,
        removedKeys,
        resetAll,
      };
      worker.postMessage(req, transferables);
      return;
    }

    // Synchronous fallback when Web Workers are unavailable
    const loadedChunks: OceanDataChunkInput[] = [];
    for (const c of this.chunks.values()) {
      if (c.dead || !c.H) continue;
      const { waterState, smoothWaterRgba } = this.getChunkWaterState(c);
      loadedChunks.push({
        x: c.x,
        y: c.y,
        H: c.H,
        demWater: c.demWater,
        oceanMask: c.oceanMask,
        waterMask: c.waterBinaryMask,
        smoothWaterRgba,
        waterState,
      });
    }

    updateOceanDataTexture(this.oceanDataTex, bounds, loadedChunks, this.tx0, this.ty0, this.cs);

    this.oceanUniforms.uOceanBounds.value.set(
      bounds.minX,
      bounds.minZ,
      Math.max(10, bounds.maxX - bounds.minX),
      Math.max(10, bounds.maxZ - bounds.minZ)
    );
    this.oceanUniforms.uOceanHasMask.value = 1;
    this.oceanUniforms.uOceanTexSize.value = this.oceanDataTex.image.width;
    this.terrainUniforms.uOceanActive.value = 1;
    this.oceanMesh.visible = true;
    this.lastOceanCenter = [this.player.pos.x, this.player.pos.z];
  }

  private sampleCoastalSmoothH(grid: Float32Array, su: number, sv: number): number {
    const hTri = triH(grid, su, sv);
    if (hTri >= 32 || hTri <= -32) return hTri;
    const hBic = bicubicH(grid, su, sv);
    const w = 1 - clamp((Math.abs(hTri) - 8) / 24, 0, 1);
    return hTri + (hBic - hTri) * w;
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
      return this.sampleCoastalSmoothH(self, u * 255, v * 255);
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
            sum += this.sampleCoastalSmoothH(ch.H2, su, sv);
            cnt++;
          }
        }
      }
      if (diag && !cnt) return this.sampleCoastalSmoothH(self, u * 255, v * 255);
      return cnt > 0 ? sum / cnt : this.sampleCoastalSmoothH(self, u * 255, v * 255);
    }

    // Edges
    if (atLeft && left?.H2) {
      return 0.5 * (this.sampleCoastalSmoothH(left.H2, 255, v * 255) + this.sampleCoastalSmoothH(self, 0, v * 255));
    }
    if (atRight && right?.H2) {
      return 0.5 * (this.sampleCoastalSmoothH(self, 255, v * 255) + this.sampleCoastalSmoothH(right.H2, 0, v * 255));
    }
    if (atTop && up?.H2) {
      return 0.5 * (this.sampleCoastalSmoothH(up.H2, u * 255, 255) + this.sampleCoastalSmoothH(self, u * 255, 0));
    }
    if (atBottom && down?.H2) {
      return 0.5 * (this.sampleCoastalSmoothH(self, u * 255, 255) + this.sampleCoastalSmoothH(down.H2, u * 255, 0));
    }
    return this.sampleCoastalSmoothH(self, u * 255, v * 255);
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
    if (target?.H2) return this.sampleCoastalSmoothH(target.H2, clamp(lu, 0, 1) * 255, clamp(lv, 0, 1) * 255);
    return this.sampleCoastalSmoothH(c.H2!, clamp(u, 0, 1) * 255, clamp(v, 0, 1) * 255);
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
    const ox = (c.x - this.tx0) * this.cs;
    const oz = (c.y - this.ty0) * this.cs;
    this.invalidatePatchesForBBox({ minX: ox, minZ: oz, maxX: ox + this.cs, maxZ: oz + this.cs }, 0);
  }

  private invalidatePatchesForBBox(bbox: BBox2D, pad = 20): void {
    const PATCH_SIZE = 320;
    const pMinX = Math.floor((bbox.minX - pad) / PATCH_SIZE);
    const pMaxX = Math.floor((bbox.maxX + pad) / PATCH_SIZE);
    const pMinZ = Math.floor((bbox.minZ - pad) / PATCH_SIZE);
    const pMaxZ = Math.floor((bbox.maxZ + pad) / PATCH_SIZE);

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
    const nearScale = this.activeVegDistances.nearDensityScale;
    let total = 0;
    for (const patch of this.vegPatches.values()) {
      for (const sp of Object.keys(patch.meshes) as VegetationSpecies[]) {
        const entry = patch.meshes[sp];
        if (!entry) continue;
        const spRatio = sp === 'grass' || sp === 'shrub' ? ratio * nearScale : ratio;
        entry.mesh.count = Math.min(entry.maxCount, Math.max(0, Math.round(entry.maxCount * spRatio)));
        if (entry.mesh.visible) total += entry.mesh.count;
      }
    }
    this.totalVegCount = total;
  }

  private estimateNormalY(x: number, z: number, centerH: number, hint?: ChunkData): number {
    const step = 3.0;
    const hx1 = this.heightAt(x + step, z, hint) ?? centerH;
    const hx0 = this.heightAt(x - step, z, hint) ?? centerH;
    const hz1 = this.heightAt(x, z + step, hint) ?? centerH;
    const hz0 = this.heightAt(x, z - step, hint) ?? centerH;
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
    if (!cCenter || !cCenter.mask || !cCenter.waterReady) return false;

    // Gate patch creation until every overlapping chunk's vector water-tile fetch settles/times out
    const cx0 = Math.floor(x0 / this.cs) + this.tx0;
    const cx1 = Math.floor((x1 - 0.01) / this.cs) + this.tx0;
    const cz0 = Math.floor(z0 / this.cs) + this.ty0;
    const cz1 = Math.floor((z1 - 0.01) / this.cs) + this.ty0;
    for (let cz = cz0; cz <= cz1; cz++) {
      for (let cx = cx0; cx <= cx1; cx++) {
        const ch = this.chunks.get(`${cx},${cz}`);
        if (ch && !ch.dead && (!ch.mask || !ch.waterReady)) return false;
      }
    }

    this.disposePatchMeshes(patch);

    type InstanceItem = {
      x: number;
      y: number;
      z: number;
      scale: number;
      yaw: number;
      tiltX: number;
      tiltZ: number;
      cr: number;
      cg: number;
      cb: number;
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
    const invCs = 1 / this.cs;
    const tmpCol = this._tmpColor;
    let lastCx = 1e9;
    let lastCz = 1e9;
    let lastCh: ChunkData | undefined;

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

        const cxi = Math.floor(x * invCs) + this.tx0;
        const czi = Math.floor(z * invCs) + this.ty0;
        if (cxi !== lastCx || czi !== lastCz) {
          lastCx = cxi;
          lastCz = czi;
          lastCh = this.chunks.get(`${cxi},${czi}`);
        }
        const c = lastCh;
        if (!c || !c.mask || !c.waterReady) continue;

        const u = clamp((x - (c.x - this.tx0) * this.cs) * invCs, 0, 0.9999);
        const v = clamp((z - (c.y - this.ty0) * this.cs) * invCs, 0, 0.9999);
        const mIdx = ((v * MASK_SIZE) | 0) * MASK_SIZE + ((u * MASK_SIZE) | 0);
        const biome = c.mask[mIdx] as BiomeCell;
        if (biome === BiomeCell.Excluded || biome === BiomeCell.Water) continue;

        const wBand = c.waterBandMask ? (c.waterBandMask[mIdx] as WaterBandCell) : WaterBandCell.Dry;
        if (wBand === WaterBandCell.Water) continue;

        const y = this.heightAt(x, z, c);
        if (y === null) continue;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;

        const rawY = c.H ? triH(c.H, u * 255, v * 255) : y;
        if (c.H && isFlatPlateauAdjacentToWater(c.H, u, v, c.demWater, c.waterBandMask, TILE_RES, MASK_SIZE)) {
          continue;
        }
        let waterEdgeDistM = this.evaluateWaterEdgeDistAt(x, z, rawY, c, u, v);
        if (wBand === WaterBandCell.BankBand) {
          waterEdgeDistM = Math.min(waterEdgeDistM, 1.0);
        }
        if (waterEdgeDistM <= 0) continue;
        const ny = this.estimateNormalY(x, z, y, c);
        const decision = chooseVegetationAt(
          gx,
          gz,
          x,
          z,
          biome,
          y,
          ny,
          this.centerLat,
          true,
          this.centerLon,
          rawY,
          waterEdgeDistM
        );
        if (!decision || !decision.species || decision.species === 'grass') continue;

        const sink = decision.species === 'rock' ? 0.25 * decision.scale : 0.32 * decision.scale;
        tmpCol.setHSL(0.28 + decision.hueShift, 0.08 + decision.satShift * 0.16, 0.94 + decision.lightShift * 0.18);

        buckets[decision.species].push({
          x,
          y: y - sink,
          z,
          scale: decision.scale,
          yaw: decision.yaw,
          tiltX: decision.tiltX,
          tiltZ: decision.tiltZ,
          cr: tmpCol.r,
          cg: tmpCol.g,
          cb: tmpCol.b,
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

          const cxi = Math.floor(x * invCs) + this.tx0;
          const czi = Math.floor(z * invCs) + this.ty0;
          if (cxi !== lastCx || czi !== lastCz) {
            lastCx = cxi;
            lastCz = czi;
            lastCh = this.chunks.get(`${cxi},${czi}`);
          }
          const c = lastCh;
          if (!c || !c.mask || !c.waterReady) continue;

          const u = clamp((x - (c.x - this.tx0) * this.cs) * invCs, 0, 0.9999);
          const v = clamp((z - (c.y - this.ty0) * this.cs) * invCs, 0, 0.9999);
          const mIdx = ((v * MASK_SIZE) | 0) * MASK_SIZE + ((u * MASK_SIZE) | 0);
          const biome = c.mask[mIdx] as BiomeCell;
          if (biome === BiomeCell.Excluded || biome === BiomeCell.Water || biome === BiomeCell.Rock) continue;

          const wBand = c.waterBandMask ? (c.waterBandMask[mIdx] as WaterBandCell) : WaterBandCell.Dry;
          if (wBand === WaterBandCell.Water) continue;

          const y = this.heightAt(x, z, c);
          if (y === null) continue;
          const ny = this.estimateNormalY(x, z, y, c);
          if (ny < 0.72) continue;

          const rawY = c.H ? triH(c.H, u * 255, v * 255) : y;
          if (rawY <= 0.6 && rawY > -15 && ny > 0.992) continue;
          if (c.H && isFlatPlateauAdjacentToWater(c.H, u, v, c.demWater, c.waterBandMask, TILE_RES, MASK_SIZE)) {
            continue;
          }

          let waterEdgeDistM = this.evaluateWaterEdgeDistAt(x, z, rawY, c, u, v);
          if (wBand === WaterBandCell.BankBand) {
            waterEdgeDistM = Math.min(waterEdgeDistM, 1.2);
          }
          if (waterEdgeDistM <= 0.15) continue;

          const r = hash2(gx + 777, gz + 555);
          const isShoreBand = waterEdgeDistM <= WATER_WIDTH_CONFIG.shorelineBandM;
          if (!isShoreBand) {
            if (biome === BiomeCell.Forest && r > 0.45) continue;
            if (biome === BiomeCell.Meadow && r > 0.78) continue;
            if (biome === BiomeCell.AridScrub && r > 0.34) continue;
          } else if (biome === BiomeCell.AridScrub && r > 0.45) {
            continue;
          }

          if (y < minY) minY = y;
          if (y > maxY) maxY = y;

          const r2 = hash2(gx + 333, gz + 999);
          const hueBase = biome === BiomeCell.AridScrub ? 0.14 : isShoreBand ? 0.27 : 0.25;
          tmpCol.setHSL(hueBase + (r2 - 0.5) * 0.08, 0.12 + r * 0.08, 0.92 + (r2 - 0.5) * 0.12);

          buckets.grass.push({
            x,
            y: y - 0.06,
            z,
            scale: (biome === BiomeCell.AridScrub ? 0.55 : isShoreBand ? 0.95 : 0.75) + r2 * 0.65,
            yaw: r * Math.PI * 2,
            tiltX: (r - 0.5) * 0.12,
            tiltZ: (r2 - 0.5) * 0.12,
            cr: tmpCol.r,
            cg: tmpCol.g,
            cb: tmpCol.b,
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
        tmpCol.setRGB(item.cr, item.cg, item.cb);
        mesh.setColorAt(k, tmpCol);
      }

      const inShadow =
        !this.isSoftwareGl &&
        this.shadowsEnabled &&
        isPatchInShadowBounds(
          patch.centerX,
          patch.centerZ,
          PATCH_SIZE * 0.72,
          this.activeShadowFrustum.targetX,
          this.activeShadowFrustum.targetZ,
          this.activeShadowFrustum.radius
        );
      const spRatio = sp === 'grass' || sp === 'shrub' ? ratio * this.activeVegDistances.nearDensityScale : ratio;

      mesh.instanceMatrix.needsUpdate = true;
      if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
      mesh.boundingSphere = boundSphere.clone();
      mesh.frustumCulled = true;
      mesh.castShadow = !inShadow ? false : sp === 'grass' ? false : sp === 'shrub' ? this.castShrubShadows : true;
      mesh.receiveShadow = true;
      mesh.count = Math.min(list.length, Math.max(0, Math.round(list.length * spRatio)));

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
    const d = this.getCurrentVegDistances();
    this.activeVegDistances = d;
    const moved = Math.hypot(px0 - this.lastVegScanPos[0], pz0 - this.lastVegScanPos[1]);
    let deltaYaw = Math.abs(this.player.yaw - this.lastVegScanYaw) % (Math.PI * 2);
    if (deltaYaw > Math.PI) deltaYaw = Math.PI * 2 - deltaYaw;
    const coneDelta = Math.abs(d.treeCone - this.lastVegScanTreeCone);
    if (!this.vegScanPending && moved < 18 && deltaYaw < 0.14 && coneDelta < 50) return;
    this.lastVegScanPos = [px0, pz0];
    this.lastVegScanYaw = this.player.yaw;
    this.lastVegScanTreeCone = d.treeCone;

    const PATCH_SIZE = 320;
    const baseRatio = clamp(this.vegDensity / 2.2, 0.12, 1.0);
    const sh = this.activeShadowFrustum;
    const shadowsActive = !this.isSoftwareGl && this.shadowsEnabled;

    const ppx = Math.floor(px0 / PATCH_SIZE);
    const ppz = Math.floor(pz0 / PATCH_SIZE);
    const pRad = Math.ceil(d.treeCone / PATCH_SIZE);

    const needed: Array<{ key: string; score: number; wantGrass: boolean }> = [];
    for (let dz = -pRad; dz <= pRad; dz++) {
      for (let dx = -pRad; dx <= pRad; dx++) {
        const px = ppx + dx;
        const pz = ppz + dz;
        const cx = (px + 0.5) * PATCH_SIZE;
        const cz = (pz + 0.5) * PATCH_SIZE;
        const d2 = (cx - px0) ** 2 + (cz - pz0) ** 2;
        if (d2 > (d.treeCone + PATCH_SIZE * 0.72) ** 2) continue;

        const cone = horizontalViewConeMetrics(
          px0,
          pz0,
          this.player.yaw,
          this.cameraFov,
          this.camera.aspect,
          cx,
          cz,
          PATCH_SIZE * 0.8
        );

        const effTreeRad = cone.inCone ? d.treeCone : d.tree360;
        if (d2 > (effTreeRad + PATCH_SIZE * 0.72) ** 2) continue;

        const key = `${px},${pz}`;
        let patch = this.vegPatches.get(key);
        if (!patch) {
          patch = { px, pz, centerX: cx, centerZ: cz, built: false, hasGrass: false, meshes: {} };
          this.vegPatches.set(key, patch);
        }

        const effGrassBuild = cone.inCone ? d.grassBuild : Math.min(d.grassBuild, d.grass360 + 85);
        const effGrassVis = cone.inCone ? d.grassCone : d.grass360;
        const effShrubVis = cone.inCone ? d.shrubCone : d.shrub360;
        const effRockVis = cone.inCone ? d.rockCone : d.rock360;
        const effCactusVis = cone.inCone ? d.cactusCone : d.cactus360;

        const wantGrass = d2 <= effGrassBuild ** 2;
        const nearGrass = d2 <= effGrassVis ** 2;
        const inShadow =
          shadowsActive &&
          isPatchInShadowBounds(cx, cz, PATCH_SIZE * 0.72, sh.targetX, sh.targetZ, sh.radius);

        for (const sp of Object.keys(patch.meshes) as VegetationSpecies[]) {
          const entry = patch.meshes[sp];
          if (!entry) continue;
          if (sp === 'grass') entry.mesh.visible = nearGrass;
          else if (sp === 'shrub') entry.mesh.visible = d2 <= effShrubVis ** 2;
          else if (sp === 'rock') entry.mesh.visible = d2 <= effRockVis ** 2;
          else if (sp === 'cactus') entry.mesh.visible = d2 <= effCactusVis ** 2;
          else entry.mesh.visible = d2 <= (effTreeRad + PATCH_SIZE * 0.72) ** 2;

          entry.mesh.castShadow = !inShadow
            ? false
            : sp === 'grass'
              ? false
              : sp === 'shrub'
                ? this.castShrubShadows
                : true;

          if (sp === 'grass' || sp === 'shrub') {
            entry.mesh.count = Math.min(
              entry.maxCount,
              Math.max(0, Math.round(entry.maxCount * baseRatio * d.nearDensityScale))
            );
          }
        }

        if (!patch.built || (wantGrass && !patch.hasGrass)) {
          const score = cone.inCone ? d2 * (0.24 + cone.alignPenalty * 2.4) : d2 * 2.3;
          needed.push({ key, score, wantGrass });
        }
      }
    }

    let builtCount = 0;
    const maxPerFrame = d.maxPatchesPerFrame;
    const budgetMs = 6.5;
    const buildStart = performance.now();
    if (needed.length) {
      needed.sort((a, b) => a.score - b.score);
      for (const item of needed) {
        if (builtCount >= maxPerFrame) break;
        if (builtCount > 0 && performance.now() - buildStart >= budgetMs) break;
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
      if (d2 > d.keepRadius ** 2) {
        this.disposePatchMeshes(patch);
        this.vegPatches.delete(key);
        removed = true;
      }
    }

    // Enforce memory-budget cap on vegetation patches, evicting farthest first.
    if (this.vegPatches.size > this.memoryBudget.maxVegPatches) {
      const patchEntries: Array<{ key: string; dist: number }> = [];
      for (const [key, patch] of this.vegPatches.entries()) {
        patchEntries.push({
          key,
          dist: Math.hypot(patch.centerX - px0, patch.centerZ - pz0),
        });
      }
      const evictKeys = selectFarthestKeysToEvict(
        patchEntries,
        this.memoryBudget.maxVegPatches,
        PATCH_SIZE * 1.1
      );
      for (const key of evictKeys) {
        const patch = this.vegPatches.get(key);
        if (!patch) continue;
        this.disposePatchMeshes(patch);
        this.vegPatches.delete(key);
        removed = true;
      }
    }

    if (builtCount > 0 || removed || deltaYaw >= 0.14 || coneDelta >= 50) {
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
    let effD = d;
    const zoom = this.getZoomFactor();
    if (zoom > 1.15 && d > 1) {
      const cx = (c.x + 0.5 - this.tx0) * this.cs;
      const cz = (c.y + 0.5 - this.ty0) * this.cs;
      if (
        isPointInHorizontalViewCone(
          this.player.pos.x,
          this.player.pos.z,
          this.player.yaw,
          this.cameraFov,
          this.camera.aspect,
          cx,
          cz,
          this.cs * 0.78
        )
      ) {
        effD = d / Math.min(zoom, 4.5);
      }
    }
    let desired = 0;
    if (effD <= 1 || (c.lod === 2 && effD <= 2)) desired = 2;
    else if (effD <= 3 || (c.lod === 1 && effD <= 4)) desired = 1;
    // Keep already-streamed higher detail inside active drawDist when zooming back out
    return c.lod > desired && d <= this.drawDist ? c.lod : desired;
  }

  private killObj(o: THREE.Object3D | null | undefined): void {
    if (!o) return;
    this.world.remove(o);
    const mesh = o as THREE.Mesh;
    if (mesh.geometry) mesh.geometry.dispose();
    if (mesh.material) {
      const mat = mesh.material as THREE.Material;
      if (mat !== this.sharedWaterMat && mat !== this.oceanMat) {
        const lMat = mat as THREE.MeshLambertMaterial;
        if (lMat.map) lMat.map.dispose();
        mat.dispose();
      }
    }
  }

  private isChunkInViewCone(c: ChunkData): boolean {
    const cx = (c.x + 0.5 - this.tx0) * this.cs;
    const cz = (c.y + 0.5 - this.ty0) * this.cs;
    return isPointInHorizontalViewCone(
      this.player.pos.x,
      this.player.pos.z,
      this.player.yaw,
      this.cameraFov,
      this.camera.aspect,
      cx,
      cz,
      this.cs * 0.78
    );
  }

  private getAnisotropyForDistance(d: number, c?: ChunkData): number {
    const maxCap = Math.min(this.texAnisotropy, this.renderer.capabilities.getMaxAnisotropy());
    if (maxCap <= 1) return 1;
    let effD = d;
    const zoom = this.getZoomFactor();
    if (c && zoom > 1.15 && d > 1 && this.isChunkInViewCone(c)) {
      effD = d / Math.min(zoom, 4.5);
    }
    if (effD <= 1) return maxCap;
    if (effD <= 2) return Math.min(maxCap, 4);
    if (effD <= 3) return Math.min(maxCap, 2);
    return 1;
  }

  private makeGroundTexture(canvas: HTMLCanvasElement, chunkDist = 0, c?: ChunkData): THREE.CanvasTexture {
    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = this.getAnisotropyForDistance(chunkDist, c);
    return tex;
  }

  /**
   * Disposes heavy natTex / satTex / satCanvas backing buffers for far chunks so memory
   * stays bounded during flight, leaving a tiny 16x16 color placeholder on the mesh.
   */
  private downgradeChunkTextures(c: ChunkData): void {
    if (c.dead || (!c.natTex && !c.satTex && !c.satCanvas)) return;
    if (c.texUpgrading) return;

    const activeSrc: HTMLCanvasElement | undefined =
      this.naturalGround && c.natTex
        ? (c.natTex.image as HTMLCanvasElement | undefined)
        : c.satCanvas ?? (c.satTex?.image as HTMLCanvasElement | undefined);

    if (c.mesh && activeSrc) {
      const tiny = document.createElement('canvas');
      tiny.width = tiny.height = 16;
      const tCtx = tiny.getContext('2d');
      if (tCtx) {
        try {
          tCtx.drawImage(activeSrc, 0, 0, 16, 16);
        } catch {
          tCtx.fillStyle = '#3d4a32';
          tCtx.fillRect(0, 0, 16, 16);
        }
      }
      const placeholder = new THREE.CanvasTexture(tiny);
      placeholder.colorSpace = THREE.SRGBColorSpace;
      placeholder.generateMipmaps = false;
      placeholder.minFilter = THREE.LinearFilter;
      placeholder.magFilter = THREE.LinearFilter;
      placeholder.anisotropy = 1;
      placeholder.needsUpdate = true;

      const prevPlaceholder = c.placeholderTex;
      c.placeholderTex = placeholder;
      const mat = c.mesh.material as THREE.MeshLambertMaterial;
      mat.map = placeholder;
      mat.needsUpdate = true;
      if (prevPlaceholder) prevPlaceholder.dispose();
    }

    if (c.natTex) {
      c.natTex.dispose();
      c.natTex = null;
    }
    if (c.satTex) {
      c.satTex.dispose();
      c.satTex = null;
    }
    c.satCanvas = null;
    c.texTier = -1;
    c.bakeSize = 0;
    c.texDowngraded = true;
    this.texUpgradeQueue.remove(`${c.x},${c.y}`);
  }

  private isTextureUpgradeStillWanted = (entry: TextureUpgradeEntry): boolean => {
    const c = this.chunks.get(entry.key);
    if (!c || c.dead || !c.mesh || c.pending || c.texUpgrading) return false;
    const p = this.pChunk();
    const d = Math.max(Math.abs(c.x - p[0]), Math.abs(c.y - p[1]));
    if (d > this.drawDist) return false;
    const inCone = d <= 1 || this.isChunkInViewCone(c);
    const zoom = this.getZoomFactor();
    if (shouldDowngradeChunkTextures({ chunkDist: d, drawDist: this.drawDist, inViewCone: inCone, zoomFactor: zoom })) {
      return false;
    }
    const cfg = computeChunkTexConfig({
      chunkDist: d,
      meshLod: c.lod,
      naturalGround: this.naturalGround,
      inViewCone: inCone,
      zoomFactor: zoom,
    });
    if (c.texDowngraded) return true;
    const curTier = c.texTier ?? -1;
    const curBake = c.bakeSize ?? 0;
    if (this.naturalGround) {
      return curTier < cfg.satTier || curBake < cfg.bakeSize;
    }
    return curTier < cfg.satTier;
  };

  private updateChunkTextureLod(now: number): void {
    const pk = this.pChunk();
    const pkStr = `${pk[0]},${pk[1]}`;
    const zoom = this.getZoomFactor();
    const paused = shouldPauseTextureUpgrades({
      speedMps: this.playerSpeedMps,
      msSinceChunkChange: now - this.lastChunkChangeMs,
    });
    const fullScanDue =
      pkStr !== this.lastTexLodPK ||
      Math.abs(zoom - this.lastTexLodZoom) >= 0.12 ||
      now - this.lastTexLodSyncMs >= 450;

    if (!fullScanDue) {
      if (!paused && this.texUpgradeQueue.queuedCount > 0) {
        this.pumpTextureUpgrades();
      }
      return;
    }

    this.lastTexLodSyncMs = now;
    this.lastTexLodPK = pkStr;
    this.lastTexLodZoom = zoom;

    for (const c of this.chunks.values()) {
      if (c.dead || !c.mesh) continue;
      const key = `${c.x},${c.y}`;
      const d = Math.max(Math.abs(c.x - pk[0]), Math.abs(c.y - pk[1]));
      const inCone = d <= 1 || this.isChunkInViewCone(c);

      const mat = c.mesh.material as THREE.MeshLambertMaterial | undefined;
      if (mat?.map && mat.map !== c.placeholderTex) {
        const nextAniso = this.getAnisotropyForDistance(d, c);
        if (mat.map.anisotropy !== nextAniso) {
          mat.map.anisotropy = nextAniso;
          mat.map.needsUpdate = true;
        }
      }

      if (shouldDowngradeChunkTextures({ chunkDist: d, drawDist: this.drawDist, inViewCone: inCone, zoomFactor: zoom })) {
        this.downgradeChunkTextures(c);
        continue;
      }

      if (paused || c.pending || c.texUpgrading || this.texUpgradeQueue.hasInFlight(key)) {
        continue;
      }

      const cfg = computeChunkTexConfig({
        chunkDist: d,
        meshLod: c.lod,
        naturalGround: this.naturalGround,
        inViewCone: inCone,
        zoomFactor: zoom,
      });
      const curTier = c.texTier ?? -1;
      const curBake = c.bakeSize ?? 0;
      const needsUpgrade = c.texDowngraded
        ? true
        : this.naturalGround
          ? curTier < cfg.satTier || curBake < cfg.bakeSize
          : curTier < cfg.satTier;

      if (needsUpgrade) {
        this.texUpgradeQueue.enqueue({
          key,
          targetTier: cfg.satTier,
          targetBakeSize: cfg.bakeSize,
          dist: d,
          inCone,
        });
      } else {
        this.texUpgradeQueue.remove(key);
      }
    }

    // Enforce memory-budget cap on resident chunk textures (dispose farthest heavy textures first)
    this.refreshMemoryBudget(now);
    const heavyTexEntries: Array<{ key: string; dist: number }> = [];
    for (const c of this.chunks.values()) {
      if (c.dead || !c.mesh) continue;
      if (c.natTex || c.satTex || c.satCanvas) {
        heavyTexEntries.push({
          key: `${c.x},${c.y}`,
          dist: Math.max(Math.abs(c.x - pk[0]), Math.abs(c.y - pk[1])),
        });
      }
    }
    const effectiveTexCap = this.memoryBudget.isPressure
      ? Math.max(9, Math.floor(this.memoryBudget.maxChunkTextures * 0.75))
      : this.memoryBudget.maxChunkTextures;
    if (heavyTexEntries.length > effectiveTexCap) {
      const toDowngrade = selectFarthestKeysToEvict(heavyTexEntries, effectiveTexCap, 1);
      for (const key of toDowngrade) {
        const ch = this.chunks.get(key);
        if (ch && !ch.dead) {
          this.downgradeChunkTextures(ch);
        }
      }
      this.lastChunkTexturesResident = Math.max(0, heavyTexEntries.length - toDowngrade.length);
    } else {
      this.lastChunkTexturesResident = heavyTexEntries.length;
    }

    this.texUpgradeQueue.prune(this.isTextureUpgradeStillWanted);
    if (!paused) {
      this.pumpTextureUpgrades();
    }
  }

  private refreshMemoryBudget(now: number, force = false): void {
    if (!force && now - this.lastMemoryBudgetRefreshMs < 2000) return;
    this.lastMemoryBudgetRefreshMs = now;
    this.memoryBudget = readBrowserMemoryBudget();
  }

  private pumpTextureUpgrades(): void {
    const maxConcurrent = getMaxTextureUpgrades(this.qualityPreset);
    const g = this.gen;
    while (this.texUpgradeQueue.inFlightCount < maxConcurrent) {
      const next = this.texUpgradeQueue.popNext(maxConcurrent, this.isTextureUpgradeStillWanted);
      if (!next) break;
      const c = this.chunks.get(next.key);
      if (!c || c.dead || !c.mesh) {
        this.texUpgradeQueue.complete(next.key);
        continue;
      }
      const p = this.pChunk();
      const d = Math.max(Math.abs(c.x - p[0]), Math.abs(c.y - p[1]));
      void this.upgradeChunkTextureOnly(c, next.key, next.targetTier, next.targetBakeSize, d, g);
    }
  }

  private async upgradeChunkTextureOnly(
    c: ChunkData,
    key: string,
    targetTier: number,
    targetBakeSize: number,
    chunkDist: number,
    g: number
  ): Promise<void> {
    if (c.dead || c.texUpgrading || g !== this.gen) {
      this.texUpgradeQueue.complete(key);
      return;
    }
    c.texUpgrading = true;
    try {
      const IS = [1, 1, 2, 4][targetTier];
      const iz = ZOOM + [0, 0, 1, 2][targetTier];
      const S = targetTier === 0 ? 128 : IS * TILE_RES;
      const cv = document.createElement('canvas');
      cv.width = cv.height = S;
      const cx = cv.getContext('2d');
      if (!cx) return;
      cx.fillStyle = '#3d4a32';
      cx.fillRect(0, 0, S, S);

      await Promise.all(
        Array.from({ length: IS * IS }, (_, k) => {
          const a = k % IS;
          const b = (k / IS) | 0;
          return this.fetchImage(
            `https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/${iz}/${c.y * IS + b}/${c.x * IS + a}`
          ).then((im) => {
            if (im) {
              const dst = S / IS;
              cx.drawImage(im, a * dst, b * dst, dst, dst);
            }
          });
        })
      );
      if (c.dead || g !== this.gen || !c.mesh) return;

      let nextNat: THREE.CanvasTexture | null = null;
      let nextSat: THREE.CanvasTexture | null = null;
      let appliedBakeSize = S;
      if (this.naturalGround) {
        const clampedBake = Math.min(512, Math.max(128, targetBakeSize));
        appliedBakeSize = clampedBake;
        const baked = await this.bakeGroundTextureForChunk(c, cv, undefined, chunkDist, clampedBake);
        if (c.dead || g !== this.gen || !c.mesh) {
          baked?.natTex.dispose();
          return;
        }
        if (baked) {
          nextNat = baked.natTex;
          c.naturalMask = baked.naturalMask;
          c.natNeighborKey = baked.natNeighborKey;
        }
      }
      if (!this.naturalGround || !nextNat) {
        nextSat = this.makeGroundTexture(cv, chunkDist, c);
        appliedBakeSize = S;
      }

      const prevNat = c.natTex;
      const prevSat = c.satTex;
      const prevPlaceholder = c.placeholderTex;
      c.satCanvas = cv;
      c.natTex = nextNat;
      c.satTex = nextSat;
      c.placeholderTex = null;
      c.texTier = targetTier;
      c.bakeSize = appliedBakeSize;
      c.texDowngraded = false;

      const curMat = c.mesh.material as THREE.MeshLambertMaterial;
      curMat.map = this.naturalGround && nextNat ? nextNat : (nextSat ?? nextNat ?? null);
      curMat.needsUpdate = true;

      if (prevNat && prevNat !== nextNat) prevNat.dispose();
      if (prevSat && prevSat !== nextSat) prevSat.dispose();
      if (prevPlaceholder) prevPlaceholder.dispose();
    } catch {
      // Non-fatal; existing lower-res texture remains visible
    } finally {
      c.texUpgrading = false;
      this.texUpgradeQueue.complete(key);
      if (!this.disposed && g === this.gen) {
        const now = performance.now();
        if (
          !shouldPauseTextureUpgrades({
            speedMps: this.playerSpeedMps,
            msSinceChunkChange: now - this.lastChunkChangeMs,
          })
        ) {
          this.pumpTextureUpgrades();
        }
      }
    }
  }

  private fetchMacroTile(mx: number, my: number): Promise<Uint8ClampedArray | null> {
    const numMacro = 1 << MACRO_ZOOM;
    const wrapMx = ((mx % numMacro) + numMacro) % numMacro;
    const clampMy = clamp(my, 0, numMacro - 1);
    const key = `${MACRO_ZOOM}/${wrapMx}/${clampMy}`;
    const existing = this.macroTileCache.get(key);
    if (existing) return existing;

    const promise = this.fetchImage(
      `https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/${MACRO_ZOOM}/${clampMy}/${wrapMx}`
    ).then((im) => {
      if (!im) {
        this.macroTileCache.delete(key);
        return null;
      }
      const cv = document.createElement('canvas');
      cv.width = cv.height = TILE_RES;
      const ctx = cv.getContext('2d');
      if (!ctx) return null;
      ctx.drawImage(im, 0, 0, TILE_RES, TILE_RES);
      return new Uint8ClampedArray(ctx.getImageData(0, 0, TILE_RES, TILE_RES).data);
    });
    this.macroTileCache.set(key, promise);
    return promise;
  }

  private async fetchMacroPatchForChunk(
    c: ChunkData
  ): Promise<{ macroRgba: Uint8ClampedArray; gridSize: number } | null> {
    const pad = MACRO_DEFAULT_PAD;
    const chunkTexels = MACRO_TEXELS_PER_CHUNK;
    const gridSize = chunkTexels + 2 * pad;
    const gx0 = c.x * chunkTexels;
    const gy0 = c.y * chunkTexels;
    const minGx = gx0 - pad;
    const minGy = gy0 - pad;
    const maxGx = gx0 + chunkTexels + pad - 1;
    const maxGy = gy0 + chunkTexels + pad - 1;

    const mxMin = Math.floor(minGx / TILE_RES);
    const mxMax = Math.floor(maxGx / TILE_RES);
    const myMin = Math.floor(minGy / TILE_RES);
    const myMax = Math.floor(maxGy / TILE_RES);
    const spanX = mxMax - mxMin + 1;
    const spanY = myMax - myMin + 1;

    const fetches: Array<Promise<Uint8ClampedArray | null>> = [];
    for (let my = myMin; my <= myMax; my++) {
      for (let mx = mxMin; mx <= mxMax; mx++) {
        fetches.push(this.fetchMacroTile(mx, my));
      }
    }
    const tiles = await Promise.all(fetches);
    if (tiles.some((t) => !t)) return null;

    const out = new Uint8ClampedArray(gridSize * gridSize * 4);
    for (let py = 0; py < gridSize; py++) {
      const gy = minGy + py;
      const my = Math.floor(gy / TILE_RES);
      const ly = gy - my * TILE_RES;
      const ty = my - myMin;
      const outRow = py * gridSize;
      const srcRow = ly * TILE_RES;

      for (let px = 0; px < gridSize; px++) {
        const gx = minGx + px;
        const mx = Math.floor(gx / TILE_RES);
        const lx = gx - mx * TILE_RES;
        const tx = mx - mxMin;
        const tile = tiles[ty * spanX + tx]!;
        const s4 = (srcRow + lx) * 4;
        const d4 = (outRow + px) * 4;
        out[d4] = tile[s4];
        out[d4 + 1] = tile[s4 + 1];
        out[d4 + 2] = tile[s4 + 2];
        out[d4 + 3] = tile[s4 + 3];
      }
    }

    return { macroRgba: out, gridSize };
  }

  private computeNeighborBakeKey(c: ChunkData): number {
    let key = 0;
    let bit = 1;
    for (let dy = -1; dy <= 1; dy++) {
      for (let dx = -1; dx <= 1; dx++) {
        if (dx === 0 && dy === 0) continue;
        const nb = this.chunks.get(`${c.x + dx},${c.y + dy}`);
        if (nb && !nb.dead && (nb.rawMask ?? nb.mask) && (nb.H2 ?? nb.H)) {
          key |= bit;
        }
        bit <<= 1;
      }
    }
    return key;
  }

  private buildPaddedBakeContext(c: ChunkData): {
    paddedMask: Uint8Array;
    paddedOceanMask?: Uint8Array;
    paddedRoadMask?: Uint8Array;
    paddedHeights?: Float32Array;
    neighborKey: number;
  } {
    const maskPad = MASK_DEFAULT_PAD;
    const pmSize = MASK_SIZE + 2 * maskPad;
    const paddedMask = new Uint8Array(pmSize * pmSize);
    const centerMask = (c.rawMask ?? c.mask)!;

    let anyOcean = Boolean(c.oceanMask);
    let anyRoad = Boolean(c.roadMask);
    const neighborKey = this.computeNeighborBakeKey(c);
    if (!anyOcean || !anyRoad) {
      for (let dy = -1; dy <= 1 && (!anyOcean || !anyRoad); dy++) {
        for (let dx = -1; dx <= 1 && (!anyOcean || !anyRoad); dx++) {
          if (dx === 0 && dy === 0) continue;
          const nb = this.chunks.get(`${c.x + dx},${c.y + dy}`);
          if (nb?.oceanMask) anyOcean = true;
          if (nb?.roadMask) anyRoad = true;
        }
      }
    }
    const paddedOceanMask = anyOcean ? new Uint8Array(pmSize * pmSize) : undefined;
    const paddedRoadMask = anyRoad ? new Uint8Array(pmSize * pmSize) : undefined;

    for (let py = 0; py < pmSize; py++) {
      const gy = py - maskPad;
      const dy = gy < 0 ? -1 : gy >= MASK_SIZE ? 1 : 0;
      const ly = gy - dy * MASK_SIZE;
      const cLy = clamp(gy, 0, MASK_SIZE - 1);
      const outRow = py * pmSize;

      for (let px = 0; px < pmSize; px++) {
        const gx = px - maskPad;
        const dx = gx < 0 ? -1 : gx >= MASK_SIZE ? 1 : 0;
        const nb = dx === 0 && dy === 0 ? c : this.chunks.get(`${c.x + dx},${c.y + dy}`);
        const nbMask = nb && !nb.dead ? (nb.rawMask ?? nb.mask) : null;
        if (nbMask) {
          const lx = gx - dx * MASK_SIZE;
          const idx = ly * MASK_SIZE + lx;
          paddedMask[outRow + px] = nbMask[idx];
          if (paddedOceanMask && nb!.oceanMask) {
            paddedOceanMask[outRow + px] = nb!.oceanMask[idx];
          }
          if (paddedRoadMask && nb!.roadMask) {
            paddedRoadMask[outRow + px] = nb!.roadMask[idx];
          }
        } else {
          const cLx = clamp(gx, 0, MASK_SIZE - 1);
          const idx = cLy * MASK_SIZE + cLx;
          paddedMask[outRow + px] = centerMask[idx];
          if (paddedOceanMask && c.oceanMask) {
            paddedOceanMask[outRow + px] = c.oceanMask[idx];
          }
          if (paddedRoadMask && c.roadMask) {
            paddedRoadMask[outRow + px] = c.roadMask[idx];
          }
        }
      }
    }

    const centerH = c.H2 ?? c.H;
    let paddedHeights: Float32Array | undefined;
    if (centerH) {
      const hPad = HEIGHT_DEFAULT_PAD;
      const phSize = TILE_RES + 2 * hPad;
      paddedHeights = new Float32Array(phSize * phSize);
      for (let py = 0; py < phSize; py++) {
        const gy = py - hPad;
        const dy = gy < 0 ? -1 : gy >= TILE_RES ? 1 : 0;
        const ly = clamp(
          gy < 0 ? TILE_RES - 1 + gy : gy >= TILE_RES ? gy - (TILE_RES - 1) : gy,
          0,
          TILE_RES - 1
        );
        const cLy = clamp(gy, 0, TILE_RES - 1);
        const outRow = py * phSize;

        for (let px = 0; px < phSize; px++) {
          const gx = px - hPad;
          const dx = gx < 0 ? -1 : gx >= TILE_RES ? 1 : 0;
          const nb = dx === 0 && dy === 0 ? c : this.chunks.get(`${c.x + dx},${c.y + dy}`);
          const nbH = nb && !nb.dead ? (nb.H2 ?? nb.H) : null;
          if (nbH) {
            const lx = clamp(
              gx < 0 ? TILE_RES - 1 + gx : gx >= TILE_RES ? gx - (TILE_RES - 1) : gx,
              0,
              TILE_RES - 1
            );
            paddedHeights[outRow + px] = nbH[ly * TILE_RES + lx];
          } else {
            paddedHeights[outRow + px] = centerH[cLy * TILE_RES + clamp(gx, 0, TILE_RES - 1)];
          }
        }
      }
    }

    return { paddedMask, paddedOceanMask, paddedRoadMask, paddedHeights, neighborKey };
  }

  private async bakeGroundTextureForChunk(
    c: ChunkData,
    satCv: HTMLCanvasElement,
    prefetchedMacro?: { macroRgba: Uint8ClampedArray; gridSize: number } | null,
    chunkDist?: number,
    targetBakeSize?: number
  ): Promise<{ natTex: THREE.CanvasTexture; naturalMask: Uint8Array; natNeighborKey: number } | null> {
    const rawS = satCv.width;
    const S = Math.min(512, targetBakeSize ?? rawS);
    const sourceMask = c.rawMask ?? c.mask;
    if (!sourceMask) return null;

    let bakeCv = satCv;
    if (S !== rawS) {
      bakeCv = document.createElement('canvas');
      bakeCv.width = bakeCv.height = S;
      const bCtx = bakeCv.getContext('2d');
      if (!bCtx) return null;
      bCtx.imageSmoothingEnabled = true;
      bCtx.drawImage(satCv, 0, 0, S, S);
    }
    const cx = bakeCv.getContext('2d');
    if (!cx) return null;

    const macroPatch =
      prefetchedMacro !== undefined ? prefetchedMacro : await this.fetchMacroPatchForChunk(c);
    if (c.dead) return null;

    const { paddedMask, paddedOceanMask, paddedRoadMask, paddedHeights, neighborKey } = this.buildPaddedBakeContext(c);
    const rgba = cx.getImageData(0, 0, S, S).data;
    const heights = c.H2 ?? c.H;
    const worldX = (c.x - this.tx0) * this.cs;
    const worldZ = (c.y - this.ty0) * this.cs;
    const lat = tileLat(c.y + 0.5);
    const lon = tileLon(c.x + 0.5);
    const baked = await bakeNaturalGroundWithMaskAsync({
      rgba,
      size: S,
      mask: sourceMask,
      maskSize: MASK_SIZE,
      oceanMask: c.oceanMask ?? undefined,
      roadMask: c.roadMask ?? undefined,
      heights: heights ?? undefined,
      heightSize: TILE_RES,
      macroRgba: macroPatch?.macroRgba,
      macroGridSize: macroPatch?.gridSize,
      macroChunkTexels: MACRO_TEXELS_PER_CHUNK,
      macroPad: MACRO_DEFAULT_PAD,
      paddedMask,
      paddedOceanMask,
      paddedRoadMask,
      maskPad: MASK_DEFAULT_PAD,
      paddedHeights,
      heightPad: HEIGHT_DEFAULT_PAD,
      lat,
      lon,
      worldX,
      worldZ,
      chunkSizeM: this.cs,
    });
    if (c.dead) return null;
    const natCv = document.createElement('canvas');
    natCv.width = natCv.height = S;
    const nCtx = natCv.getContext('2d')!;
    const imgData = nCtx.createImageData(S, S);
    imgData.data.set(baked.rgba);
    nCtx.putImageData(imgData, 0, 0);
    const dist =
      chunkDist !== undefined
        ? chunkDist
        : (() => {
            const p = this.pChunk();
            return Math.max(Math.abs(c.x - p[0]), Math.abs(c.y - p[1]));
          })();
    return {
      natTex: this.makeGroundTexture(natCv, dist, c),
      naturalMask: baked.naturalMask,
      natNeighborKey: neighborKey,
    };
  }

  private refreshNaturalGroundIfNeeded(nb: ChunkData, g: number): void {
    if (!this.naturalGround || nb.dead || nb.natRefreshing || !nb.natTex || !nb.satCanvas || !nb.mesh) return;
    const p = this.pChunk();
    const d = Math.max(Math.abs(nb.x - p[0]), Math.abs(nb.y - p[1]));
    // Skip expensive neighbor re-bakes on distant chunks to prevent bake storms while moving
    if (d > 2) return;
    if (nb.natNeighborKey === this.computeNeighborBakeKey(nb)) return;
    const targetSatCv = nb.satCanvas;
    const targetBake = Math.min(512, nb.bakeSize ?? (d <= 2 ? 512 : 256));
    nb.natRefreshing = true;
    void this.bakeGroundTextureForChunk(nb, targetSatCv, undefined, d, targetBake)
      .then((bakedRes) => {
        if (!bakedRes || nb.dead || g !== this.gen || nb.satCanvas !== targetSatCv) {
          bakedRes?.natTex.dispose();
          return;
        }
        const prevNat = nb.natTex;
        nb.natTex = bakedRes.natTex;
        nb.naturalMask = bakedRes.naturalMask;
        nb.natNeighborKey = bakedRes.natNeighborKey;
        if (this.naturalGround && nb.mesh) {
          const curMat = nb.mesh.material as THREE.MeshLambertMaterial;
          curMat.map = bakedRes.natTex;
          curMat.needsUpdate = true;
          if (nb.mask) {
            nb.mask.set(bakedRes.naturalMask);
            nb.waterBandMask = buildWaterBandMask(nb.mask, MASK_SIZE, true, 1);
            if (nb.maskTex) nb.maskTex.needsUpdate = true;
            this.invalidatePatchesForChunk(nb);
          }
          if (prevNat && prevNat !== bakedRes.natTex) prevNat.dispose();
        }
      })
      .finally(() => {
        nb.natRefreshing = false;
      });
  }

  private disposeChunk(c: ChunkData): void {
    c.dead = true;
    if (c.mesh) {
      const mat = c.mesh.material as THREE.MeshLambertMaterial | undefined;
      if (mat) mat.map = null;
    }
    this.killObj(c.mesh);
    if (c.satTex) {
      c.satTex.dispose();
      c.satTex = null;
    }
    if (c.natTex) {
      c.natTex.dispose();
      c.natTex = null;
    }
    if (c.placeholderTex) {
      c.placeholderTex.dispose();
      c.placeholderTex = null;
    }
    c.satCanvas = null;
    this.texUpgradeQueue.remove(`${c.x},${c.y}`);
    c.mask = null;
    c.rawMask = null;
    c.naturalMask = null;
    c.natNeighborKey = undefined;
    c.natRefreshing = false;
    if (c.maskTex) {
      c.maskTex.dispose();
      c.maskTex = null;
    }
    if (c.waterOriginTex) {
      c.waterOriginTex.dispose();
      c.waterOriginTex = null;
    }
    if (c.rockFieldTex) {
      c.rockFieldTex.dispose();
      c.rockFieldTex = null;
    }
    c.waterOriginMask = null;
    c.waterStats = undefined;
    c.roadMask = null;
    if (c.waterTex && c.waterTex !== this.dummyDryWaterTex && c.waterTex !== this.dummyDeepWaterTex) {
      c.waterTex.dispose();
    }
    c.waterTex = null;
    c.waterTexUniform = undefined;
    c.waterBinaryMask = null;
    c.waterNeighborKey = undefined;
    this.killObj(c.roads);
    this.killObj(c.water);
    this.killObj(c.bld);
    this.releaseChunkLakes(c);
    this.chunks.delete(`${c.x},${c.y}`);
    this.oceanMaskDirty = true;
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

    // Dynamic Texture LOD: keep terrain mesh K=[33, 65, 193] unchanged.
    // When naturalGround is ON, cap satellite download at 1 tile (256x256) and bake at 512x512 max.
    const p = this.pChunk();
    const chunkDist = Math.max(Math.abs(c.x - p[0]), Math.abs(c.y - p[1]));
    const inCone = chunkDist <= 1 || this.isChunkInViewCone(c);
    const texCfg = computeChunkTexConfig({
      chunkDist,
      meshLod: lod,
      naturalGround: this.naturalGround,
      inViewCone: inCone,
      zoomFactor: this.getZoomFactor(),
    });
    const texTier = texCfg.satTier;
    const IS = texCfg.tilesPerAxis;
    const iz = ZOOM + texCfg.zoomOffset;
    const S = texCfg.satSize;
    const cv = document.createElement('canvas');
    cv.width = cv.height = S;
    const cx = cv.getContext('2d')!;
    cx.fillStyle = '#3d4a32';
    cx.fillRect(0, 0, S, S);

    // Fetch satellite imagery (biome mask), shared low-zoom macro field (ground/water color), and OpenFreeMap z14 vector water in parallel
    const vecWaterMask = new Uint8Array(MASK_SIZE * MASK_SIZE);
    const [_, vecWaterRes, macroPatch] = await Promise.all([
      Promise.all(
        Array.from({ length: IS * IS }, (_, k) => {
          const a = k % IS;
          const b = (k / IS) | 0;
          return this.fetchImage(
            `https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/${iz}/${c.y * IS + b}/${c.x * IS + a}`
          ).then((im) => {
            if (im) {
              const dst = S / IS;
              cx.drawImage(im, a * dst, b * dst, dst, dst);
            }
          });
        })
      ),
      fetchAndRasterizeChunkVectorWater(c.x, c.y, this.cs, vecWaterMask, MASK_SIZE).catch(() => null),
      this.naturalGround ? this.fetchMacroPatchForChunk(c).catch(() => null) : Promise.resolve(null),
    ]);

    if (c.dead || g !== this.gen) return;

    // Compute vegetation biome mask for EVERY LOD and overlay vector water polygons/waterways
    const mc = document.createElement('canvas');
    mc.width = mc.height = MASK_SIZE;
    const mx = mc.getContext('2d')!;
    mx.drawImage(cv, 0, 0, MASK_SIZE, MASK_SIZE);
    const d = mx.getImageData(0, 0, MASK_SIZE, MASK_SIZE).data;
    const mask = computeBiomeMaskFromImageData(d, MASK_SIZE);
    const biomeMaskBeforeWater = new Uint8Array(mask);

    if (vecWaterRes && vecWaterRes.waterPixelCount > 0) {
      for (let k = 0; k < MASK_SIZE * MASK_SIZE; k++) {
        if (vecWaterMask[k] === BiomeCell.Water) {
          mask[k] = BiomeCell.Water;
        }
      }
    }
    if (vecWaterRes && vecWaterRes.roadPixelCount > 0) {
      c.roadMask = vecWaterRes.roadMask;
    } else {
      c.roadMask = null;
    }
    let vecOceanUpdated = false;
    if (vecWaterRes && vecWaterRes.oceanPixelCount > 0) {
      c.oceanMask = vecWaterRes.oceanMask;
      c.oceanPixelCount = vecWaterRes.oceanPixelCount;
      this.carveCoastalSeabedOnChunk(c);
      this.oceanMaskDirty = true;
      vecOceanUpdated = true;
    } else if (!c.oceanMask) {
      c.oceanPixelCount = 0;
    }

    c.mask = mask;
    c.rawMask = new Uint8Array(mask);
    c.naturalMask = null;
    c.natNeighborKey = undefined;
    this.stampWaterOnChunkMask(c, true);

    // Build unified water mask from union of vector water polygons/waterways, ocean mask, DEM sea/lakes,
    // OSM polygons/waterways, and DEM-flatness + color fallback before groundBake runs.
    const seedWater = new Uint8Array(MASK_SIZE * MASK_SIZE);
    for (let k = 0; k < MASK_SIZE * MASK_SIZE; k++) {
      if (c.mask[k] === BiomeCell.Water || (c.oceanMask && c.oceanMask[k] > 0)) {
        seedWater[k] = 1;
      }
    }
    const unifiedWater = detectWaterFallbackMask({
      rgba: d,
      rgbaSize: MASK_SIZE,
      size: MASK_SIZE,
      heights: c.H,
      heightSize: TILE_RES,
      chunkSizeM: this.cs,
      seedWater,
      biomeMask: biomeMaskBeforeWater,
      roadMask: c.roadMask,
    });
    const validatedWater = validateFallbackWaterMask({
      waterMask: unifiedWater.waterMask,
      trustedMask: seedWater,
      biomeMask: biomeMaskBeforeWater,
      heights: c.H,
      heightSize: TILE_RES,
      vectorWaterMask: vecWaterMask,
      size: MASK_SIZE,
    });
    c.waterBinaryMask = validatedWater.waterMask;
    c.waterOriginMask = validatedWater.originMask;
    c.waterStats = {
      trusted: validatedWater.counts.trusted,
      connected: validatedWater.counts.connected,
      kept: validatedWater.counts.kept,
      rejected: validatedWater.counts.rejected,
      ms: validatedWater.elapsedMs,
    };
    for (let k = 0; k < MASK_SIZE * MASK_SIZE; k++) {
      if (c.waterBinaryMask[k]) {
        c.mask[k] = BiomeCell.Water;
        c.rawMask[k] = BiomeCell.Water;
      }
    }
    c.waterBandMask = buildWaterBandMask(c.mask, MASK_SIZE, true, 1);

    if ((c.oceanPixelCount ?? 0) > 0 || (c.demCoastalCount ?? 0) > 0 || this.hasOsmCoastline) {
      this.carveCoastalSeabedOnChunk(c);
      if (validatedWater.counts.connected > 0 || validatedWater.counts.kept > 0) {
        this.oceanMaskDirty = true;
        vecOceanUpdated = true;
      }
    }

    let natTex: THREE.CanvasTexture | null = null;
    let satTex: THREE.CanvasTexture | null = null;
    let appliedBakeSize = S;
    if (this.naturalGround) {
      appliedBakeSize = Math.min(512, texCfg.bakeSize);
      const bakedRes = await this.bakeGroundTextureForChunk(c, cv, macroPatch, chunkDist, appliedBakeSize);
      if (c.dead || g !== this.gen) {
        bakedRes?.natTex.dispose();
        return;
      }
      if (bakedRes) {
        natTex = bakedRes.natTex;
        c.naturalMask = bakedRes.naturalMask;
        c.natNeighborKey = bakedRes.natNeighborKey;
        if (this.naturalGround) {
          c.mask.set(bakedRes.naturalMask);
          c.waterBandMask = buildWaterBandMask(c.mask, MASK_SIZE, true, 1);
        }
      }
    }
    if (!this.naturalGround || !natTex) {
      satTex = this.makeGroundTexture(cv, chunkDist, c);
      appliedBakeSize = S;
    }
    const tex = this.naturalGround && natTex ? natTex : (satTex ?? this.makeGroundTexture(cv, chunkDist, c));

    const K = [33, 65, 193][lod];
    const Hm = new Float32Array(K * K);
    if (c.mesh) {
      const oldMat = c.mesh.material as THREE.MeshLambertMaterial | undefined;
      if (oldMat) oldMat.map = null;
    }
    this.killObj(c.mesh);
    if (c.satTex) {
      c.satTex.dispose();
      c.satTex = null;
    }
    if (c.natTex) {
      c.natTex.dispose();
      c.natTex = null;
    }
    if (c.placeholderTex) {
      c.placeholderTex.dispose();
      c.placeholderTex = null;
    }
    c.satCanvas = cv;
    c.satTex = satTex;
    c.natTex = natTex;
    c.texTier = texTier;
    c.bakeSize = appliedBakeSize;
    c.texDowngraded = false;
    if (c.maskTex) {
      c.maskTex.dispose();
      c.maskTex = null;
    }
    if (c.waterOriginTex) {
      c.waterOriginTex.dispose();
      c.waterOriginTex = null;
    }
    if (c.rockFieldTex) {
      c.rockFieldTex.dispose();
      c.rockFieldTex = null;
    }
    c.waterReady = true;
    c.maskTex = this.createMaskTexture(c.mask);
    const hasWaterOrigin =
      !!c.waterOriginMask &&
      !!c.waterStats &&
      c.waterStats.trusted + c.waterStats.connected + c.waterStats.kept + c.waterStats.rejected > 0;
    c.waterOriginTex = hasWaterOrigin && c.waterOriginMask ? this.createMaskTexture(c.waterOriginMask) : null;
    const rockFieldData = computeChunkRockinessField({
      heights: c.H,
      heightSize: TILE_RES,
      chunkSizeM: this.cs,
      biomeMask: biomeMaskBeforeWater,
      maskSize: MASK_SIZE,
      waterMask: c.waterBinaryMask,
      rgba: d,
      rgbaSize: MASK_SIZE,
      lat: this.centerLat,
      lon: this.centerLon,
      worldX: (c.x - this.tx0) * this.cs,
      worldZ: (c.y - this.ty0) * this.cs,
      outSize: 256,
    });
    c.rockFieldTex = this.createRockFieldTexture(rockFieldData, 256);
    this.buildOrUpdateChunkWaterTex(c);
    const prevLod = c.lod;
    c.lod = lod;
    c.mesh = new THREE.Mesh(
      this.chunkGeo(c, K, Hm),
      this.terrainMaterial(tex, c.maskTex, c.waterTexUniform, c.waterOriginTex, c.rockFieldTex)
    );
    c.mesh.castShadow = true;
    c.mesh.receiveShadow = true;
    c.Hm = Hm;
    c.K = K;
    this.world.add(c.mesh);
    this.invalidatePatchesForChunk(c);

    // Re-stitch already-meshed neighbors whenever new DEM data, ocean carving, or LOD changes so borders stay watertight
    if (newlyElevated || vecOceanUpdated || prevLod !== lod) {
      if (newlyElevated || vecOceanUpdated) {
        this.updateTerrainBoundsFromChunks();
        this.oceanMaskDirty = true;
        this.shadowClipmapChunksDirty = true;
        this.shadowClipmapLastChunkMs = performance.now();
      }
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

    // Polish neighbor natural ground & smooth water textures once this chunk's mask/heights arrive
    for (let dy = -1; dy <= 1; dy++) {
      for (let dx = -1; dx <= 1; dx++) {
        if (dx === 0 && dy === 0) continue;
        const nb = this.chunks.get(`${c.x + dx},${c.y + dy}`);
        if (nb) {
          if (this.naturalGround) this.refreshNaturalGroundIfNeeded(nb, g);
          this.refreshWaterTexIfNeeded(nb);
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
      this.killObj(c.water);
      this.killObj(c.bld);
      c.roads = c.water = c.bld = null;
      this.releaseChunkLakes(c);
      c.osm = 0;
    }
  }

  private enqueue(c: ChunkData): void {
    if (c.pending) return;
    c.pending = true;
    this.queue.push(c);
    this.pump();
  }

  private chunkStreamPriority(ch: ChunkData, p: [number, number], zoomed: boolean): number {
    const d = Math.max(Math.abs(ch.x - p[0]), Math.abs(ch.y - p[1]));
    if (!zoomed) return d;
    const cx = (ch.x + 0.5 - this.tx0) * this.cs;
    const cz = (ch.y + 0.5 - this.ty0) * this.cs;
    const m = horizontalViewConeMetrics(
      this.player.pos.x,
      this.player.pos.z,
      this.player.yaw,
      this.cameraFov,
      this.camera.aspect,
      cx,
      cz,
      this.cs * 0.78
    );
    return m.inCone ? d * (0.3 + m.alignPenalty * 2.5) : d * 2.0 + 3.0;
  }

  private pump(): void {
    const zoom = this.getZoomFactor();
    const maxConcurrent = zoom > 1.25 ? 5 : this.chunks.size < 25 ? 5 : 4;
    while (this.activeDownloads < maxConcurrent && this.queue.length) {
      const p = this.pChunk();
      const zoomed = zoom > 1.25;
      if (this.queue.length > 1) {
        this.queue.sort((a, b) => this.chunkStreamPriority(a, p, zoomed) - this.chunkStreamPriority(b, p, zoomed));
      }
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
    this.refreshMemoryBudget(performance.now());
    const p = this.pChunk();
    const effectiveDrawDist =
      this.memoryBudget.isLowMemory && this.memoryBudget.maxResidentChunks <= 29
        ? Math.min(this.drawDist, 2)
        : this.drawDist;

    for (const c of [...this.chunks.values()]) {
      if (Math.max(Math.abs(c.x - p[0]), Math.abs(c.y - p[1])) > effectiveDrawDist + 1) {
        this.disposeChunk(c);
      }
    }
    for (let dy = -effectiveDrawDist; dy <= effectiveDrawDist; dy++) {
      for (let dx = -effectiveDrawDist; dx <= effectiveDrawDist; dx++) {
        const x = p[0] + dx;
        const y = p[1] + dy;
        const key = `${x},${y}`;
        let c = this.chunks.get(key);
        if (!c) {
          c = { x, y, lod: -1, H: null, waterReady: false };
          this.chunks.set(key, c);
        }
        if (c.lod !== this.wantLod(c)) this.enqueue(c);
      }
    }

    if (this.chunks.size > this.memoryBudget.maxResidentChunks) {
      const entries: Array<{ key: string; dist: number }> = [];
      for (const [key, ch] of this.chunks.entries()) {
        entries.push({
          key,
          dist: Math.max(Math.abs(ch.x - p[0]), Math.abs(ch.y - p[1])),
        });
      }
      const evictKeys = selectFarthestKeysToEvict(entries, this.memoryBudget.maxResidentChunks, 1);
      for (const key of evictKeys) {
        const ch = this.chunks.get(key);
        if (ch && !ch.dead) this.disposeChunk(ch);
      }
    }
  }

  private async osmPump(): Promise<void> {
    if (this.osmBusy) return;
    this.osmBusy = true;
    while (this.osmQ.length && !this.disposed) {
      const p = this.pChunk();
      const zoomed = this.getZoomFactor() > 1.25;
      if (this.osmQ.length > 1) {
        this.osmQ.sort((a, b) => this.chunkStreamPriority(a, p, zoomed) - this.chunkStreamPriority(b, p, zoomed));
      }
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
    const waterwayKeys = Object.keys(WATER_WIDTH_CONFIG.defaults).join('|');
    const roadAndBuildingQuery = this.naturalGround
      ? ''
      : `way["highway"~"^(${Object.keys(ROAD_WIDTHS).join('|')})$"](${bb});way["building"](${bb});`;
    const q = `[out:json][timeout:60];(${roadAndBuildingQuery}way["waterway"~"^(${waterwayKeys})$"](${bb});way["natural"~"^(water|coastline)$"](${bb});way["landuse"~"^(reservoir|basin)$"](${bb});relation["natural"="water"](${bb});relation["waterway"="riverbank"](${bb});relation["landuse"~"^(reservoir|basin)$"](${bb}););out geom;`;
    let js: { elements: OsmElementLike[] } | null = null;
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

    const ox = (c.x - this.tx0) * this.cs;
    const oz = (c.y - this.ty0) * this.cs;
    const origin = { tx0: this.tx0, ty0: this.ty0, cs: this.cs };
    const projectLL = (lat: number, lon: number): [number, number] => toXZ(lat, lon, origin);
    const sampleUncarved = (x: number, z: number) => this.sampleUncarvedHeight(x, z, c) ?? 0;

    const chunkWaterPolys: WaterPolygon[] = [];
    const chunkWaterways: WaterwayFeature[] = [];
    const chunkLakeKeys: string[] = [];

    for (const el of js.elements) {
      const t = el.tags || {};
      if (t.natural === 'coastline') {
        if (!this.hasOsmCoastline) {
          this.hasOsmCoastline = true;
          this.oceanMaskDirty = true;
        }
        continue;
      }

      const polys = buildWaterPolygonsFromOsmElement(el, projectLL);
      if (polys.length) {
        for (const rawPoly of polys) {
          const existing = this.osmWaterPolygons.get(rawPoly.osmKey);
          const poly = existing ?? rawPoly;
          if (poly.waterLevel === null) {
            poly.waterLevel = computeFlatLakeElevation(poly, (px, pz) => this.sampleUncarvedHeight(px, pz, c));
          }
          if (!existing) {
            this.osmWaterPolygons.set(poly.osmKey, poly);
          }
          chunkWaterPolys.push(poly);
        }
        continue;
      }

      if (
        el.type === 'way' &&
        el.geometry &&
        el.geometry.length >= 2 &&
        t.waterway &&
        WATER_WIDTH_CONFIG.defaults[t.waterway] !== undefined &&
        t.waterway !== 'riverbank'
      ) {
        const wKey = `way:${el.id}`;
        const pts = el.geometry.map((g) => projectLL(g.lat, g.lon));
        const widthM = resolveWaterwayWidth(t, WATER_WIDTH_CONFIG);
        const exclHalfW = getWaterwayExclusionHalfWidth(widthM, t.waterway, WATER_WIDTH_CONFIG);
        const samples = buildWaterwaySamples(pts, widthM, sampleUncarved, 10);
        const ww: WaterwayFeature = {
          osmKey: wKey,
          waterwayType: t.waterway,
          channelWidthM: widthM,
          exclusionHalfWidthM: exclHalfW,
          points: pts,
          bbox: {
            minX: Math.min(...pts.map((p) => p[0])),
            minZ: Math.min(...pts.map((p) => p[1])),
            maxX: Math.max(...pts.map((p) => p[0])),
            maxZ: Math.max(...pts.map((p) => p[1])),
          },
          samples,
        };
        this.osmWaterways.set(wKey, ww);
        chunkWaterways.push(ww);
      }
    }

    // Stamp water exclusions across this chunk AND any neighboring loaded chunks overlapped by large lakes/rivers
    let waterMasked = chunkWaterPolys.length > 0 || chunkWaterways.length > 0;
    for (const poly of chunkWaterPolys) {
      this.invalidatePatchesForBBox(poly.bbox, 16);
      if (poly.waterLevel !== null) {
        this.upsertLakeMesh(poly, poly.waterLevel);
        chunkLakeKeys.push(poly.osmKey);
      }
    }
    for (const ww of chunkWaterways) {
      this.invalidatePatchesForBBox(ww.bbox, ww.exclusionHalfWidthM + 12);
    }
    c.lakeKeys = chunkLakeKeys;

    if (waterMasked) {
      for (const loaded of this.chunks.values()) {
        if (loaded.dead) continue;
        const lBox = this.chunkBBox(loaded);
        const overlapsNewWater =
          chunkWaterPolys.some((p) => bboxOverlaps(p.bbox, lBox, 8)) ||
          chunkWaterways.some((w) => bboxOverlaps(w.bbox, lBox, w.exclusionHalfWidthM + 8));
        if (overlapsNewWater) {
          this.stampWaterOnChunkMask(loaded);
        }
      }
    }

    // Carve smooth riverbeds & flatten lake basins cleanly into chunk elevation H2
    if ((chunkWaterways.length || chunkWaterPolys.length) && c.H && c.B) {
      if (c.carved) {
        const fresh = applyReliefBoost(c.H, this.reliefBoost, TILE_RES);
        c.B = fresh.B;
        c.H2 = fresh.H2;
        this.carveCoastalSeabedOnChunk(c);
        c.carved = false;
      }
      if (c.H2 && carveWaterIntoElevationGrid(c.H, c.H2, c.B, ox, oz, this.cs, chunkWaterways, chunkWaterPolys, this.canyonCarve, TILE_RES)) {
        this.carveCoastalSeabedOnChunk(c);
        c.carved = true;
        this.regeo(c, false);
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

    const rp: number[] = [];
    const rc: number[] = [];
    const waterBuf: WaterMeshBuffers = { positions: [], colors: [], flows: [], waterInfo: [] };
    const bp: number[] = [];
    const bcol: number[] = [];
    const hA = (x: number, z: number) => this.heightAt(x, z, c) ?? 0;

    for (const ww of chunkWaterways) {
      if (ww.samples && ww.samples.length >= 2) {
        appendRiverRibbonToBuffers(ww.samples, ww.channelWidthM, waterBuf);
      }
    }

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

    const ribbon = (
      pts: Array<[number, number]>,
      w: number,
      lift: number,
      cl: THREE.Color,
      outPos: number[],
      outCol: number[]
    ) => {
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
        outPos.push(x, hA(x, z) + lift, z);
        outCol.push(cl.r, cl.g, cl.b);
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

    if (!this.naturalGround) {
      for (const el of js.elements) {
        if (el.type !== 'way' || !el.geometry || el.geometry.length < 2) continue;
        const t = el.tags || {};
        const pts = el.geometry.map((g) => toXZ(g.lat, g.lon, origin));

        if (t.building) {
          if (pts.length < 4) continue;
          const poly = pts.slice(0, -1);
          const cxm = poly.reduce((s, p) => s + p[0], 0) / poly.length;
          const czm = poly.reduce((s, p) => s + p[1], 0) / poly.length;
          if (cxm < ox || cxm >= ox + this.cs || czm < oz || czm >= oz + this.cs) continue;
          excludePoly(pts, 12);

          const hs = poly.map(([x, z]) => hA(x, z));
          const lo = Math.min(...hs) - 1;
          const top = Math.max(...hs) + (parseFloat(t['building:levels']) * 3 || parseFloat(t.height) || 6);
          const wcol = new THREE.Color().setHSL(0.08 + (el.id % 7) * 0.01, 0.15, 0.6 + (el.id % 5) * 0.05);
          const rf = new THREE.Color(0x7a3b2e);
          for (let i = 0; i < poly.length; i++) {
            const [ax, az] = poly[i];
            const [bx, bz] = poly[(i + 1) % poly.length];
            tri([ax, lo, az], [bx, lo, bz], [ax, top, az], wcol);
            tri([bx, lo, bz], [bx, top, bz], [ax, top, az], wcol);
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
          ribbon(pts, ROAD_WIDTHS[t.highway], 0.6, new THREE.Color(t.highway === 'track' ? 0x6b5a45 : 0x33353a), rp, rc);
        }
      }
    }

    const mk = (p: number[], cl: number[], castShadow: boolean, mat?: THREE.Material) => {
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(p, 3));
      g.setAttribute('color', new THREE.Float32BufferAttribute(cl, 3));
      g.computeVertexNormals();
      const m = new THREE.Mesh(g, mat ?? this.osmStructureMaterial());
      m.castShadow = castShadow;
      m.receiveShadow = true;
      this.world.add(m);
      return m;
    };

    if (rp.length) c.roads = mk(rp, rc, false);
    if (waterBuf.positions.length) {
      this.killObj(c.water);
      const wg = buildWaterBufferGeometry(waterBuf);
      const wm = new THREE.Mesh(wg, this.sharedWaterMat);
      wm.castShadow = false;
      wm.receiveShadow = true;
      wm.renderOrder = 1;
      this.world.add(wm);
      c.water = wm;
    }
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
    this.texUpgradeQueue.clear();
    this.hasSpeedPos = false;
    this.playerSpeedMps = 0;
    this.lastChunkChangeMs = performance.now();
    this.osmWaterPolygons.clear();
    this.osmWaterways.clear();
    for (const entry of this.lakeMeshes.values()) {
      this.waterBodiesGroup.remove(entry.mesh);
      entry.mesh.geometry.dispose();
    }
    this.lakeMeshes.clear();
    this.hasOsmCoastline = false;
    this.oceanMesh.visible = false;
    this.oceanUniforms.uOceanHasMask.value = 0;
    this.terrainUniforms.uOceanActive.value = 0;
    this.oceanMaskDirty = false;
    this.oceanWorkerGen++;
    this.oceanWorkerInFlight = false;
    this.oceanPendingRebuild = false;
    this.oceanWorkerResetPending = true;
    this.oceanSentChunkRevs.clear();
    this.oceanPendingMeta.clear();
    this.lastOceanCenter = [1e9, 1e9];
    this.hasTerrainBounds = false;
    this.shadowClipmapInFlight = false;
    this.shadowClipmapHasRun = false;
    this.shadowClipmapChunksDirty = true;
    this.shadowClipmapLastChunkMs = performance.now();
    this.shadowClipmapLastReqMs = -Infinity;
    this.terrainUniforms.uShadowClipmapBounds.value.w = 0;
    this.clearVegetationPatches();
    this.centerLat = lat;
    this.centerLon = lon;
    this.terrainUniforms.uRockLat.value = lat;
    if (this.clockMode === 'realtime') {
      this.dateMs = Date.now();
      this.dateIso = formatIsoDateUtc(this.dateMs);
      this.timeHours = utcMsToLocalSolarHours(this.dateMs, lon);
    } else {
      this.dateMs = localDateAndSolarHoursToUtcMs(this.dateIso, this.timeHours, lon);
    }
    this.applyAtmosphere();

    const { fx, fy, cs } = latLonToTileFloat(lat, lon);
    this.tx0 = Math.floor(fx);
    this.ty0 = Math.floor(fy);
    this.cs = cs;

    const c0: ChunkData = { x: this.tx0, y: this.ty0, lod: -1, H: null, waterReady: false };
    this.chunks.set(`${this.tx0},${this.ty0}`, c0);
    const g = this.gen;
    c0.H = await this.getElev(c0);
    if (g !== this.gen || this.disposed) return;

    this.prepChunk(c0);
    this.updateTerrainBoundsFromChunks();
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
    this.setCameraFov(DEFAULT_FOV_DEG);
    this.lastFovScanZoom = 1;
    this.applyAtmosphere();

    await Promise.all([this.warmUpShadersOnce(g), this.initRockLibraryAsync()]);
    if (g !== this.gen || this.disposed) return;

    this.ready = true;
    this.lastPK = '';
    this.updateChunks();
    document.body.setAttribute('data-state', 'ready');
    this.statusText = 'Streaming imagery...';
    this.emitHud(true);
  }

  private async warmUpShadersOnce(gen: number): Promise<void> {
    if (this.shadersWarmedUp || this.disposed || gen !== this.gen) return;
    this.shadersWarmedUp = true;
    this.statusText = 'Warming up shaders...';
    this.emitHud(true);

    const warmGeo = new THREE.PlaneGeometry(1, 1);
    const warmTerrainMat = this.terrainMaterial(
      this.dummyMaskTex,
      this.dummyMaskTex,
      { value: this.dummyDryWaterTex },
      this.dummyMaskTex,
      this.dummyRockFieldTex
    );
    const warmGroup = new THREE.Group();
    warmGroup.name = 'shader-warmup';
    warmGroup.position.copy(this.player.pos);

    const addDummy = (mat: THREE.Material) => {
      const m = new THREE.Mesh(warmGeo, mat);
      m.frustumCulled = false;
      m.scale.set(0.001, 0.001, 0.001);
      warmGroup.add(m);
    };

    addDummy(warmTerrainMat);
    addDummy(this.sharedWaterMat);
    addDummy(this.oceanMat);
    for (const mat of Object.values(this.vegMats)) {
      if (Array.isArray(mat)) {
        for (const sub of mat) addDummy(sub);
      } else {
        addDummy(mat);
      }
    }

    const prevOceanVis = this.oceanMesh.visible;
    this.oceanMesh.visible = true;
    this.scene.add(warmGroup);

    try {
      const rendererWithAsync = this.renderer as THREE.WebGLRenderer & {
        compileAsync?: (scene: THREE.Scene, camera: THREE.Camera) => Promise<void>;
      };
      if (typeof rendererWithAsync.compileAsync === 'function' && !this.isSoftwareGl) {
        await Promise.all([
          rendererWithAsync.compileAsync(this.scene, this.camera),
          rendererWithAsync.compileAsync(this.cloudScene, this.postCamera),
          rendererWithAsync.compileAsync(this.cloudShadowScene, this.postCamera),
          rendererWithAsync.compileAsync(this.compositeScene, this.postCamera),
        ]);
      } else {
        const prevTarget = this.renderer.getRenderTarget();
        this.renderer.compile(this.scene, this.camera);
        this.renderer.compile(this.cloudScene, this.postCamera);
        this.renderer.compile(this.cloudShadowScene, this.postCamera);
        this.renderer.compile(this.compositeScene, this.postCamera);
        this.renderer.setRenderTarget(this.sceneRT);
        this.renderer.render(this.scene, this.camera);
        this.renderer.setRenderTarget(prevTarget);
      }
    } catch {
      try {
        this.renderer.compile(this.scene, this.camera);
      } catch {
        // Warm-up failure must not block terrain startup.
      }
    } finally {
      this.scene.remove(warmGroup);
      this.oceanMesh.visible = prevOceanVis;
      warmGeo.dispose();
      warmTerrainMat.dispose();
    }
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
    const rawFrameMs = now - this.lastTime;
    const dt = Math.min(rawFrameMs / 1000, 0.08);
    this.lastTime = now;

    this.perfState = stepDynamicPerfGovernor(this.perfState, {
      frameMs: rawFrameMs,
      workMs: this.lastRenderWorkMs,
      dtSec: dt,
      isSoftwareGl: this.isSoftwareGl,
      ready: this.ready,
    });

    if (this.ready && this.qualityMode === 'auto') {
      const autoRes = stepAutoQualityGovernor(this.autoQualityState, {
        nowMs: now,
        frameMs: rawFrameMs,
        isLoadingChunks: this.queue.length + this.activeDownloads > 2,
        enabled: true,
        isSoftwareGl: this.isSoftwareGl,
      });
      this.autoQualityState = autoRes.state;
      if (autoRes.changed) {
        this.applyAutoQualityLevel(autoRes.levelConfig);
      }
    }

    this.foliageUniforms.uTime.value = now * 0.001;
    this.starUniforms.uTime.value = now * 0.001;

    // Continuous cloud wind advection, upper-troposphere cirrus jet drift & living noise evolution
    const windVec = computeCloudWindVector(this.cloudWindSpeedMps, this.cloudWindDirDeg);
    this.cloudWindOffset.x = (this.cloudWindOffset.x + windVec.vx * dt) % 32768;
    this.cloudWindOffset.y = (this.cloudWindOffset.y + windVec.vz * dt) % 32768;
    this.cloudCirrusOffset.x = (this.cloudCirrusOffset.x + windVec.cirrusVx * dt) % 32768;
    this.cloudCirrusOffset.y = (this.cloudCirrusOffset.y + windVec.cirrusVz * dt) % 32768;
    this.cloudEvolTime += dt * this.cloudEvolutionSpeed;
    this.cloudUniforms.uEvolTime.value = this.cloudEvolTime;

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

      if (this.hasSpeedPos && dt > 0.001) {
        const instDist = Math.hypot(
          this.player.pos.x - this.lastSpeedPosX,
          this.player.pos.y - this.lastSpeedPosY,
          this.player.pos.z - this.lastSpeedPosZ
        );
        const instSpeed = instDist / dt;
        this.playerSpeedMps += (instSpeed - this.playerSpeedMps) * Math.min(1, dt * 6);
      } else {
        this.hasSpeedPos = true;
      }
      this.lastSpeedPosX = this.player.pos.x;
      this.lastSpeedPosY = this.player.pos.y;
      this.lastSpeedPosZ = this.player.pos.z;
      if (Number.isFinite(rawFrameMs) && rawFrameMs > 0 && rawFrameMs < 2000) {
        this.lastFrameMs += (rawFrameMs - this.lastFrameMs) * 0.15;
      }

      const pk = this.pChunk().join(',');
      if (pk !== this.lastPK) {
        this.lastChunkChangeMs = now;
      }
      const zoom = this.getZoomFactor();
      const zoomedTurned =
        zoom > 1.25 &&
        (Math.abs(this.player.yaw - this.lastZoomScanYaw) > 0.04 ||
          Math.abs(this.player.pitch - this.lastZoomScanPitch) > 0.06);
      if (zoomedTurned) {
        this.lastZoomScanYaw = this.player.yaw;
        this.lastZoomScanPitch = this.player.pitch;
        this.vegScanPending = true;
      }
      const chunkPollMs = zoom > 1.25 ? 250 : 3000;
      if (pk !== this.lastPK || zoomedTurned || now - this.lastChunkUpd > chunkPollMs) {
        this.lastPK = pk;
        this.lastChunkUpd = now;
        this.updateChunks();
      }

      if (now - this.lastDynamicSyncMs > 180) {
        this.lastDynamicSyncMs = now;
        this.applyDynamicFoliageFades();
      }
      this.updateChunkTextureLod(now);
      this.updateVegetationPatches();
      if (
        this.oceanMesh.visible &&
        Math.hypot(this.player.pos.x - this.lastOceanCenter[0], this.player.pos.z - this.lastOceanCenter[1]) > 1400
      ) {
        this.oceanMaskDirty = true;
      }
      if (this.oceanMaskDirty) {
        this.oceanMaskDirty = false;
        this.refreshOceanMask();
      }
      if (this.oceanMesh.visible) {
        this.oceanMesh.position.set(
          Math.round(this.player.pos.x / 24) * 24,
          0,
          Math.round(this.player.pos.z / 24) * 24
        );
      }

      this.camera.position.copy(this.player.pos);
      this.camera.rotation.set(this.player.pitch, this.player.yaw, 0);
      this.celestialGroup.position.copy(this.player.pos);
      if (!this.isSoftwareGl && this.shadowsEnabled) {
        this.updateSunShadowFrustum();
      }
      this.updateShadowClipmapIfNeeded(now);

      // Refresh local terrain skyline occlusion & elevation airmass when player moves noticeably
      const movedHor = Math.hypot(
        this.player.pos.x - this.lastHorizonEvalPos[0],
        this.player.pos.y - this.lastHorizonEvalPos[1],
        this.player.pos.z - this.lastHorizonEvalPos[2]
      );
      if (movedHor > 85 && now - this.lastHorizonEvalMs > 1200 && this.clockMode !== 'realtime' && this.timeSpeed === 0) {
        this.applyAtmosphere();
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

    this.renderFrame();
    this.lastRenderWorkMs = performance.now() - now;
    this.scheduleNextTick();
  }

  private renderFrame(): void {
    this.renderer.info.reset();
    this.camera.updateMatrixWorld();
    const e = this.camera.matrixWorld.elements;
    this.cloudUniforms.uCamRight.value.set(e[0], e[1], e[2]).normalize();
    this.cloudUniforms.uCamUp.value.set(e[4], e[5], e[6]).normalize();
    this.cloudUniforms.uCamForward.value.set(-e[8], -e[9], -e[10]).normalize();
    this.cloudUniforms.uCamPos.value.copy(this.camera.position);

    const sunForwardDot = this.skyUniforms.uSunDir.value.dot(this.cloudUniforms.uCamForward.value);
    if (sunForwardDot > 0.14) {
      this._sunProj.copy(this.camera.position).addScaledVector(this.skyUniforms.uSunDir.value, 28000);
      this._sunProj.project(this.camera);
      this.compositeUniforms.uSunScreenPos.value.set(
        this._sunProj.x * 0.5 + 0.5,
        this._sunProj.y * 0.5 + 0.5
      );
      this.compositeUniforms.uSunRayVis.value = clamp((sunForwardDot - 0.14) / 0.36, 0, 1);
    } else {
      this.compositeUniforms.uSunRayVis.value = 0;
    }

    const prevTarget = this.renderer.getRenderTarget();

    const cloudsActive = this.cloudNoiseReady && this.cloudCoverage > 0.005;
    this.compositeUniforms.uCloudsActive.value = cloudsActive ? 1 : 0;

    // Update 2D projected cloud shadow map (1:1 locked to volumetric clouds; throttled on Low/Balanced presets)
    if (
      cloudsActive &&
      this.terrainUniforms.uCloudShadowStrength.value > 0.005 &&
      this.skyUniforms.uSunDir.value.y > 0.02
    ) {
      const throttleShadow = this.cloudQuality === 'low' || this.cloudQuality === 'balanced';
      if (!throttleShadow || this.cloudShadowDirty || (this.shadowFrameCounter & 1) === 0) {
        const sy = Math.max(0.16, this.skyUniforms.uSunDir.value.y);
        const elevAbovePlayer = Math.max(0, this.cloudBaseY - this.player.pos.y);
        const rawCx = this.player.pos.x + this.skyUniforms.uSunDir.value.x * (elevAbovePlayer / sy);
        const rawCz = this.player.pos.z + this.skyUniforms.uSunDir.value.z * (elevAbovePlayer / sy);
        const shadowSpan = this.cloudShadowUniforms.uShadowSpanM.value;
        const texelWorld = shadowSpan / Math.max(64, this.cloudShadowRT.width);
        const snapCx = Math.round(rawCx / texelWorld) * texelWorld;
        const snapCz = Math.round(rawCz / texelWorld) * texelWorld;
        this.cloudShadowUniforms.uShadowCenterXZ.value.set(snapCx, snapCz);

        this.renderer.setRenderTarget(this.cloudShadowRT);
        this.renderer.render(this.cloudShadowScene, this.postCamera);
        this.cloudShadowDirty = false;
      }
      this.shadowFrameCounter++;
    }

    this.renderer.setRenderTarget(this.sceneRT);
    this.renderer.clear();
    this.renderer.render(this.scene, this.camera);

    if (cloudsActive) {
      this.renderer.setRenderTarget(this.cloudRT);
      this.renderer.clear();
      this.renderer.render(this.cloudScene, this.postCamera);
    }

    this.renderer.setRenderTarget(prevTarget);
    this.renderer.clear();
    this.renderer.render(this.compositeScene, this.postCamera);

    this.lastDrawCalls = this.renderer.info.render.calls;
    this.lastTriangles = this.renderer.info.render.triangles;
  }

  private emitHud(force: boolean): void {
    if (!force && this.disposed) return;
    document.body.setAttribute('data-shadow-reach', String(Math.round(this.activeShadowFrustum.forwardReachMeters)));
    document.body.setAttribute('data-veg-reach', String(this.activeVegDistances.treeCone));
    document.body.setAttribute('data-perf-scale', this.perfState.perfScale.toFixed(2));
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
      moonAzimuthDeg: this.atmState.moonAzimuthDeg,
      moonParallacticAngleDeg: this.atmState.moonParallacticAngleDeg,
      moonAngularDiamDeg: this.atmState.moonAngularDiamDeg,
      horizonDipDeg: this.atmState.horizonDipDeg,
      lstHours: this.atmState.lstHours,
      visiblePlanets: this.atmState.planets
        .filter((p) => p.visible && p.altitudeDeg > 0)
        .map((p) => p.id),
      cloudBaseM: Math.round(this.cloudBaseY),
      cloudTopM: Math.round(this.cloudTopY),
      cloudCirrusM: Math.round(this.cloudCirrusY),
      status: this.statusText,
      ready: this.ready,
      pointerLocked: this.pointerLocked,
      maskDebug: this.maskDebug,
      maskDebugMode: this.maskDebugMode,
      fovDeg: this.cameraFov,
      perfDebug: this.perfDebug,
      frameMs: this.lastFrameMs,
      drawCalls: this.lastDrawCalls,
      triangles: this.lastTriangles,
      texturesInMemory: this.renderer.info.memory.textures,
      texUpgradesInFlight: this.texUpgradeQueue.inFlightCount,
      texUpgradesQueued: this.texUpgradeQueue.queuedCount,
      activeBakes: getActiveGroundBakeCount(),
      tileDownloadsInFlight: this.inflightImgs,
      qualityMode: this.qualityMode,
      autoQualityLevel: this.autoQualityState.level,
      autoQualityLabel: formatAutoQualityLabel(this.qualityMode, this.autoQualityState.level),
      memoryBudgetLow: this.memoryBudget.isLowMemory,
      chunkTexturesResident: this.lastChunkTexturesResident,
      chunkTexturesCap: this.memoryBudget.maxChunkTextures,
      vegPatchesResident: this.vegPatches.size,
      vegPatchesCap: this.memoryBudget.maxVegPatches,
      waterTrusted: this.chunks.get(this.pChunk().join(','))?.waterStats?.trusted ?? 0,
      waterConnected: this.chunks.get(this.pChunk().join(','))?.waterStats?.connected ?? 0,
      waterKept: this.chunks.get(this.pChunk().join(','))?.waterStats?.kept ?? 0,
      waterRejected: this.chunks.get(this.pChunk().join(','))?.waterStats?.rejected ?? 0,
      waterValidatorMs: this.chunks.get(this.pChunk().join(','))?.waterStats?.ms ?? 0,
      shadowClipmapMs: this.shadowClipmapMs,
      shadowClipmapCount: this.shadowClipmapCount,
      shadowFrustumRadius: !this.isSoftwareGl && this.shadowsEnabled ? this.activeShadowFrustum.radius : 0,
    });
  }

  public dispose(): void {
    this.disposed = true;
    cancelAnimationFrame(this.animId);
    clearTimeout(this.animId);
    this.unbindEvents();
    this.texUpgradeQueue.reset();
    for (const c of [...this.chunks.values()]) this.disposeChunk(c);
    for (const entry of this.lakeMeshes.values()) {
      this.waterBodiesGroup.remove(entry.mesh);
      entry.mesh.geometry.dispose();
    }
    this.lakeMeshes.clear();
    this.sharedWaterMat.dispose();
    this.waterNormalTex.dispose();
    this.oceanMesh.geometry.dispose();
    this.oceanMat.dispose();
    this.oceanDataTex.dispose();
    if (this.oceanWorker) {
      this.oceanWorker.terminate();
      this.oceanWorker = null;
    }
    if (this.cloudNoiseWorker) {
      this.cloudNoiseWorker.terminate();
      this.cloudNoiseWorker = null;
    }
    if (this.shadowClipmapWorker) {
      this.shadowClipmapWorker.terminate();
      this.shadowClipmapWorker = null;
    }
    this.shadowClipmapTex.dispose();
    this.oceanSentChunkRevs.clear();
    this.oceanPendingMeta.clear();
    this.clearVegetationPatches();
    for (const g of Object.values(this.vegGeos)) g.dispose();
    for (const m of Object.values(this.vegMats)) {
      if (Array.isArray(m)) m.forEach((sub) => sub.dispose());
      else m.dispose();
    }
    this.vegTextures.forEach((t) => t.dispose());
    this.noiseTex.dispose();
    this.dummyMaskTex.dispose();
    this.dummyDryWaterTex.dispose();
    this.dummyDeepWaterTex.dispose();
    this.dummyRockFieldTex.dispose();
    this.rockTexArr.dispose();
    this.cloudShapeTex.dispose();
    this.cloudDetailTex.dispose();
    this.cloudWeatherTex.dispose();
    this.cloudBlueNoiseTex.dispose();
    this.sceneRT.depthTexture?.dispose();
    this.sceneRT.dispose();
    this.cloudRT.dispose();
    this.cloudShadowRT.dispose();
    this.postQuadGeo.dispose();
    this.cloudMaterial.dispose();
    this.cloudShadowMaterial.dispose();
    this.compositeMaterial.dispose();
    this.skyMesh.geometry.dispose();
    (this.skyMesh.material as THREE.ShaderMaterial).dispose();
    this.moonMesh.geometry.dispose();
    (this.moonMesh.material as THREE.ShaderMaterial).dispose();
    this.starPoints.geometry.dispose();
    (this.starPoints.material as THREE.ShaderMaterial).dispose();
    this.planetPoints.geometry.dispose();
    (this.planetPoints.material as THREE.ShaderMaterial).dispose();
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
