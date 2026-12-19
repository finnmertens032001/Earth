import React, { useEffect, useRef, useState } from 'react';
import {
  Calendar,
  Camera,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Clock,
  Cloud,
  Compass,
  Eye,
  Feather,
  Footprints,
  Globe,
  HelpCircle,
  MapPin,
  Moon,
  Mountain,
  Sparkles,
  Sun,
  Trees,
  Volume2,
  VolumeX,
  Wind,
  X,
  ZoomIn,
} from 'lucide-react';
import {
  CLOUD_QUALITY_PRESETS,
  CLOUD_REGIME_PRESETS,
  formatSolarTime,
  QUALITY_PRESETS,
} from '../terrain/atmosphere';
import { computeZoomFactor, DEFAULT_FOV_DEG } from '../terrain/math';
import { ROCK_TYPES } from '../terrain/rockLibrary';
import type {
  CloudQualityId,
  CloudRegimeId,
  HudSnapshot,
  QualityMode,
  QualityPresetId,
  SkyClockMode,
  TimePresetId,
  WeatherType,
} from '../terrain/TerrainEngine';

export interface LocationPreset {
  name: string;
  region: string;
  coords: string;
}

export const LOCATION_PRESETS: LocationPreset[] = [
  { name: 'Transylvanian Carpathians', region: 'Romania (Mid-North)', coords: '46.6535098, 25.0293113' },
  { name: 'Svalbard Arctic Fjords', region: 'Norway (Polar 78°N)', coords: '78.2232, 15.6267' },
  { name: 'Mount Kenya Massif', region: 'Kenya (Equatorial 0°)', coords: '-0.1521, 37.3084' },
  { name: 'Aoraki / Mount Cook', region: 'New Zealand (44°S)', coords: '-43.5950, 170.1418' },
  { name: 'Matterhorn Ridge', region: 'Swiss Alps', coords: '45.9763, 7.6586' },
  { name: 'Yosemite Valley', region: 'California, USA', coords: '37.7425, -119.5890' },
  { name: 'Grand Canyon Rim', region: 'Arizona, USA', coords: '36.1069, -112.1129' },
  { name: 'Mount Fuji Foothills', region: 'Honshu, Japan', coords: '35.3606, 138.7274' },
  { name: 'Dolomites Peaks', region: 'South Tyrol, Italy', coords: '46.5401, 11.8540' },
  { name: 'Scottish Highlands', region: 'Glencoe, UK', coords: '56.6826, -5.1023' },
  { name: 'Norwegian Fjords', region: 'Geiranger, Norway', coords: '62.1008, 7.2059' },
];

const OBSERVER_LAT_PRESETS = [
  { label: 'Eq 0°', coords: '-0.1521, 37.3084', title: 'Equatorial sky (Mount Kenya)' },
  { label: '47°N', coords: '46.6535, 25.0293', title: 'Northern mid-latitude (Carpathians)' },
  { label: '78°N', coords: '78.2232, 15.6267', title: 'High Arctic / Polar sky (Svalbard)' },
  { label: '44°S', coords: '-43.5950, 170.1418', title: 'Southern Hemisphere sky (Aoraki / Mt Cook)' },
] as const;

function shiftIsoDate(dateIso: string, deltaDays: number): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateIso);
  if (!m) return dateIso;
  const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]) + deltaDays));
  const y = d.getUTCFullYear();
  const mo = String(d.getUTCMonth() + 1).padStart(2, '0');
  const da = String(d.getUTCDate()).padStart(2, '0');
  return `${y}-${mo}-${da}`;
}

type DockTab = 'vegetation' | 'terrain' | 'atmosphere' | 'clouds';

interface ControlsOverlayProps {
  hud: HudSnapshot;
  coordInput: string;
  coordError: string | null;
  vegDensity: number;
  drawDist: number;
  qualityMode: QualityMode;
  qualityPreset: QualityPresetId;
  shadowsEnabled: boolean;
  renderScale: number;
  reliefBoost: number;
  canyonCarve: number;
  osmEnabled: boolean;
  naturalGround?: boolean;
  timeHours: number;
  dateIso: string;
  clockMode: SkyClockMode;
  timeSpeed: number;
  constellationsEnabled: boolean;
  milkyWayIntensity: number;
  moonClarityAid: boolean;
  weather: WeatherType;
  cloudRegime: CloudRegimeId;
  cloudCoverage: number;
  cloudAltitudeOffsetM: number;
  cloudWindSpeedMps: number;
  cloudWindDirDeg: number;
  cloudEvolutionSpeed: number;
  cloudGodRays: boolean;
  cloudQuality: CloudQualityId;
  audioEnabled: boolean;
  showHelp: boolean;
  onCoordInputChange: (val: string) => void;
  onTeleport: (coords?: string) => boolean | void;
  onVegDensityChange: (val: number) => void;
  onDrawDistChange: (val: number) => void;
  onQualityModeChange: (mode: QualityMode) => void;
  onQualityPresetChange: (preset: QualityPresetId) => void;
  onShadowsToggle: (val: boolean) => void;
  onRenderScaleChange: (val: number) => void;
  onReliefBoostChange: (val: number) => void;
  onReliefCommit: () => void;
  onCanyonCarveChange: (val: number) => void;
  onCanyonCommit: () => void;
  onOsmToggle: (val: boolean) => void;
  onNaturalGroundToggle?: (val: boolean) => void;
  onTimeHoursChange: (hours: number) => void;
  onTimePresetChange: (preset: TimePresetId) => void;
  onDateIsoChange: (dateIso: string) => void;
  onClockModeToggle: () => void;
  onTimeSpeedChange: (speed: number) => void;
  onConstellationsToggle: (enabled: boolean) => void;
  onMilkyWayIntensityChange: (val: number) => void;
  onMoonClarityAidToggle: (enabled: boolean) => void;
  onWeatherChange: (val: WeatherType) => void;
  onCloudRegimeChange: (regime: CloudRegimeId) => void;
  onCloudCoverageChange: (val: number) => void;
  onCloudAltitudeOffsetChange: (offsetM: number) => void;
  onCloudWindSpeedChange: (speedMps: number) => void;
  onCloudWindDirChange: (dirDeg: number) => void;
  onCloudEvolutionSpeedChange: (speed: number) => void;
  onCloudGodRaysToggle: (enabled: boolean) => void;
  onCloudQualityChange: (quality: CloudQualityId) => void;
  onAudioToggle: () => void;
  onFlyToggle: () => void;
  onMaskDebugToggle: () => void;
  onResetFov: () => void;
  onSnapshot: () => void;
  onHelpToggle: (show: boolean) => void;
}

export const ControlsOverlay: React.FC<ControlsOverlayProps> = ({
  hud,
  coordInput,
  coordError,
  vegDensity,
  drawDist,
  qualityMode,
  qualityPreset,
  shadowsEnabled,
  renderScale,
  reliefBoost,
  canyonCarve,
  osmEnabled,
  naturalGround = true,
  timeHours,
  dateIso,
  clockMode,
  timeSpeed,
  constellationsEnabled,
  milkyWayIntensity,
  moonClarityAid,
  weather,
  cloudRegime,
  cloudCoverage,
  cloudAltitudeOffsetM,
  cloudWindSpeedMps,
  cloudWindDirDeg,
  cloudEvolutionSpeed,
  cloudGodRays,
  cloudQuality,
  audioEnabled,
  showHelp,
  onCoordInputChange,
  onTeleport,
  onVegDensityChange,
  onDrawDistChange,
  onQualityModeChange,
  onQualityPresetChange,
  onShadowsToggle,
  onRenderScaleChange,
  onReliefBoostChange,
  onReliefCommit,
  onCanyonCarveChange,
  onCanyonCommit,
  onOsmToggle,
  onNaturalGroundToggle,
  onTimeHoursChange,
  onTimePresetChange,
  onDateIsoChange,
  onClockModeToggle,
  onTimeSpeedChange,
  onConstellationsToggle,
  onMilkyWayIntensityChange,
  onMoonClarityAidToggle,
  onWeatherChange,
  onCloudRegimeChange,
  onCloudCoverageChange,
  onCloudAltitudeOffsetChange,
  onCloudWindSpeedChange,
  onCloudWindDirChange,
  onCloudEvolutionSpeedChange,
  onCloudGodRaysToggle,
  onCloudQualityChange,
  onAudioToggle,
  onFlyToggle,
  onMaskDebugToggle,
  onResetFov,
  onSnapshot,
  onHelpToggle,
}) => {
  const [dockOpen, setDockOpen] = useState(true);
  const [activeTab, setActiveTab] = useState<DockTab>('vegetation');
  const [presetsOpen, setPresetsOpen] = useState(false);
  const [coordsOpen, setCoordsOpen] = useState(false);
  const coordsInputRef = useRef<HTMLInputElement>(null);
  const [obsLatDraft, setObsLatDraft] = useState(() => hud.lat.toFixed(4));
  const [obsLonDraft, setObsLonDraft] = useState(() => hud.lon.toFixed(4));
  const prevHudCoordsRef = useRef({ lat: hud.lat, lon: hud.lon });

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && coordsOpen) {
        setCoordsOpen(false);
        return;
      }
      if (e.repeat || e.metaKey || e.ctrlKey || e.altKey) return;
      const target = e.target as HTMLElement | null;
      const tag = target?.tagName;
      if (tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA' || target?.isContentEditable) return;
      if (e.code === 'KeyC') {
        e.preventDefault();
        setCoordsOpen((prev) => {
          const next = !prev;
          if (next) {
            if (document.pointerLockElement) {
              document.exitPointerLock?.();
            }
            requestAnimationFrame(() => {
              coordsInputRef.current?.focus();
              coordsInputRef.current?.select();
            });
          }
          return next;
        });
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [coordsOpen]);

  useEffect(() => {
    const prev = prevHudCoordsRef.current;
    if (Math.abs(prev.lat - hud.lat) > 0.02 || Math.abs(prev.lon - hud.lon) > 0.02) {
      prevHudCoordsRef.current = { lat: hud.lat, lon: hud.lon };
      setObsLatDraft(hud.lat.toFixed(4));
      setObsLonDraft(hud.lon.toFixed(4));
    }
  }, [hud.lat, hud.lon]);

  const applyObserverLatLon = (e: React.FormEvent) => {
    e.preventDefault();
    const lat = Number(obsLatDraft);
    const lon = Number(obsLonDraft);
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) return;
    const clampedLat = Math.max(-85, Math.min(85, lat));
    const wrappedLon = ((((lon + 180) % 360) + 360) % 360) - 180;
    const formatted = `${clampedLat.toFixed(4)}, ${wrappedLon.toFixed(4)}`;
    setObsLatDraft(clampedLat.toFixed(4));
    setObsLonDraft(wrappedLon.toFixed(4));
    onCoordInputChange(formatted);
    onTeleport(formatted);
  };

  return (
    <>
      {/* Subtle center reticle */}
      <div
        aria-hidden="true"
        className="pointer-events-none fixed left-1/2 top-1/2 z-10 h-1.5 w-1.5 -translate-x-1/2 -translate-y-1/2 rounded-full bg-white/75 ring-1 ring-black/40"
      />

      {/* Top HUD Bar */}
      <header className="pointer-events-none fixed left-4 right-4 top-4 z-20 flex flex-wrap items-center justify-between gap-3">
        <div className="pointer-events-auto flex items-center gap-3 rounded-xl border border-white/12 bg-slate-950/88 px-3.5 py-2 shadow-lg">
          <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-emerald-600 text-white">
            <Compass className="h-4 w-4" />
          </div>
          <div className="flex flex-col">
            <h1 className="text-sm font-semibold text-white">Real Terrain Walker</h1>
            <div className="flex flex-wrap items-center gap-2 font-mono text-[11px] tabular-nums text-slate-300">
              <span>{hud.lat.toFixed(5)}, {hud.lon.toFixed(5)}</span>
              <span aria-hidden="true" className="text-slate-600">·</span>
              <span className="text-emerald-400">{Math.round(hud.alt)} m</span>
              <span aria-hidden="true" className="text-slate-600">·</span>
              <span className="text-amber-300" data-testid="hud-solar-time">{formatSolarTime(timeHours)}</span>
              <span aria-hidden="true" className="text-slate-600">·</span>
              <span className="text-slate-400">{hud.vegCount.toLocaleString()} flora</span>
              <span aria-hidden="true" className="text-slate-600">·</span>
              <button
                type="button"
                onClick={onResetFov}
                title="Shift + Left-Click + Drag up/down to zoom FOV. Click to reset to 68°."
                className={`inline-flex items-center gap-1 rounded px-1 py-0.5 transition-colors ${
                  Math.abs(hud.fovDeg - DEFAULT_FOV_DEG) > 0.5
                    ? 'bg-sky-500/20 text-sky-300 hover:bg-sky-500/30'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                <ZoomIn className="h-3 w-3" />
                <span>
                  {computeZoomFactor(hud.fovDeg, DEFAULT_FOV_DEG).toFixed(1)}x ({Math.round(hud.fovDeg)}°)
                </span>
              </button>
              <span aria-hidden="true" className="text-slate-600">·</span>
              <span className="text-slate-400">{hud.status}</span>
            </div>
          </div>
        </div>

        <div className="pointer-events-auto flex items-center gap-2">
          <button
            type="button"
            onClick={() => setPresetsOpen((v) => !v)}
            className={`flex items-center gap-2 rounded-xl border px-3.5 py-2 text-xs font-medium whitespace-nowrap shrink-0 transition-colors ${
              presetsOpen
                ? 'border-emerald-500/60 bg-emerald-950/90 text-emerald-200'
                : 'border-white/12 bg-slate-950/88 text-slate-200 hover:bg-slate-900'
            }`}
          >
            <MapPin className="h-3.5 w-3.5 text-emerald-400" />
            <span>Locations</span>
          </button>

          <button
            type="button"
            onClick={onFlyToggle}
            className={`flex items-center gap-1.5 rounded-xl border px-3.5 py-2 text-xs font-medium whitespace-nowrap shrink-0 transition-colors ${
              hud.mode === 'FLY'
                ? 'border-sky-500/60 bg-sky-950/90 text-sky-200'
                : 'border-white/12 bg-slate-950/88 text-slate-200 hover:bg-slate-900'
            }`}
            title="Toggle Walk / Fly mode (F)"
          >
            {hud.mode === 'FLY' ? <Feather className="h-3.5 w-3.5 text-sky-400" /> : <Footprints className="h-3.5 w-3.5 text-emerald-400" />}
            <span>{hud.mode === 'FLY' ? 'Fly Mode' : 'Walk Mode'}</span>
          </button>

          <button
            type="button"
            onClick={onMaskDebugToggle}
            aria-pressed={hud.maskDebug}
            className={`flex items-center gap-1.5 rounded-xl border px-3 py-2 text-xs font-medium whitespace-nowrap shrink-0 transition-colors ${
              hud.maskDebug
                ? 'border-amber-400/70 bg-amber-950/90 text-amber-200'
                : 'border-white/12 bg-slate-950/88 text-slate-200 hover:bg-slate-900'
            }`}
            title="Cycle Debug Overlay: Biomes / Rockiness / Rock Types / Shadow Clipmap (F3)"
          >
            <Eye className={`h-3.5 w-3.5 ${hud.maskDebug ? 'text-amber-300' : 'text-slate-400'}`} />
            <span>
              {hud.maskDebugMode === 1
                ? 'Mask: Biomes'
                : hud.maskDebugMode === 2
                  ? 'Mask: Rock'
                  : hud.maskDebugMode === 3
                    ? 'Mask: Types'
                    : hud.maskDebugMode === 4
                      ? 'Mask: Shadow'
                      : 'Mask (F3)'}
            </span>
          </button>

          <button
            type="button"
            onClick={onAudioToggle}
            aria-label={audioEnabled ? 'Mute wind ambience' : 'Enable wind ambience'}
            className={`flex h-9 w-9 items-center justify-center rounded-xl border transition-colors ${
              audioEnabled
                ? 'border-emerald-500/60 bg-emerald-950/90 text-emerald-300'
                : 'border-white/12 bg-slate-950/88 text-slate-300 hover:bg-slate-900 hover:text-white'
            }`}
            title="Toggle Wind Ambience"
          >
            {audioEnabled ? <Volume2 className="h-4 w-4" /> : <VolumeX className="h-4 w-4" />}
          </button>

          <button
            type="button"
            onClick={onSnapshot}
            aria-label="Capture snapshot"
            className="flex h-9 w-9 items-center justify-center rounded-xl border border-white/12 bg-slate-950/88 text-slate-300 transition-colors hover:bg-slate-900 hover:text-white"
            title="Download Snapshot"
          >
            <Camera className="h-4 w-4" />
          </button>

          <button
            type="button"
            onClick={() => onHelpToggle(!showHelp)}
            aria-label="Controls guide"
            className="flex h-9 w-9 items-center justify-center rounded-xl border border-white/12 bg-slate-950/88 text-slate-300 transition-colors hover:bg-slate-900 hover:text-white"
            title="Controls Guide"
          >
            <HelpCircle className="h-4 w-4" />
          </button>
        </div>
      </header>

      {hud.perfDebug && (
        <aside
          aria-label="Performance debug readout"
          className="pointer-events-none fixed left-4 top-20 z-20 min-w-[210px] rounded-xl border border-white/12 bg-slate-950/88 px-3 py-2 font-mono text-[11px] tabular-nums text-slate-200 shadow-lg"
        >
          <div className="mb-1 flex items-center justify-between border-b border-white/10 pb-1 text-[10px] font-semibold tracking-wider text-emerald-400 uppercase">
            <span>Perf Debug</span>
            <span className="text-slate-500">F4</span>
          </div>
          <div className="space-y-0.5">
            <div className="flex justify-between gap-4">
              <span className="text-slate-400">Frame time</span>
              <span>{hud.frameMs.toFixed(1)} ms</span>
            </div>
            <div className="flex justify-between gap-4">
              <span className="text-slate-400">Draw calls</span>
              <span>{hud.drawCalls}</span>
            </div>
            <div className="flex justify-between gap-4">
              <span className="text-slate-400">Triangles</span>
              <span>{hud.triangles.toLocaleString()}</span>
            </div>
            <div className="flex justify-between gap-4">
              <span className="text-slate-400">Textures</span>
              <span>{hud.texturesInMemory}</span>
            </div>
            <div className="flex justify-between gap-4">
              <span className="text-slate-400">Tex upgrades</span>
              <span>{hud.texUpgradesInFlight} active / {hud.texUpgradesQueued} q</span>
            </div>
            <div className="flex justify-between gap-4">
              <span className="text-slate-400">Active bakes</span>
              <span>{hud.activeBakes}</span>
            </div>
            <div className="flex justify-between gap-4">
              <span className="text-slate-400">Tile downloads</span>
              <span>{hud.tileDownloadsInFlight}</span>
            </div>
            <div className="flex justify-between gap-4 border-t border-white/10 pt-1">
              <span className="text-slate-400">Quality</span>
              <span className="text-emerald-300">{hud.autoQualityLabel}</span>
            </div>
            <div className="flex justify-between gap-4">
              <span className="text-slate-400">Chunk tex cap</span>
              <span>{hud.chunkTexturesResident}/{hud.chunkTexturesCap}{hud.memoryBudgetLow ? ' (low)' : ''}</span>
            </div>
            <div className="flex justify-between gap-4">
              <span className="text-slate-400">Veg patches</span>
              <span>{hud.vegPatchesResident}/{hud.vegPatchesCap}</span>
            </div>
            <div className="flex justify-between gap-4 border-t border-white/10 pt-1">
              <span className="text-slate-400">Water T/C/K/R</span>
              <span>
                <span className="text-[#4a8fff]">{hud.waterTrusted}</span>/
                <span className="text-[#14d9eb]">{hud.waterConnected}</span>/
                <span className="text-[#2ee075]">{hud.waterKept}</span>/
                <span className="text-[#ff38b8]">{hud.waterRejected}</span>
              </span>
            </div>
            <div className="flex justify-between gap-4">
              <span className="text-slate-400">Water check</span>
              <span>{hud.waterValidatorMs.toFixed(1)} ms</span>
            </div>
            <div className="flex justify-between gap-4 border-t border-white/10 pt-1">
              <span className="text-slate-400">Shadow map</span>
              <span>{hud.shadowFrustumRadius > 0 ? `${hud.shadowFrustumRadius} m` : 'off'}</span>
            </div>
            <div className="flex justify-between gap-4">
              <span className="text-slate-400">Clipmap</span>
              <span>{hud.shadowClipmapMs.toFixed(1)} ms (#{hud.shadowClipmapCount})</span>
            </div>
          </div>
        </aside>
      )}

      {/* Locations Popover */}
      {presetsOpen && (
        <aside
          aria-label="Famous locations"
          className="fixed right-4 top-16 z-30 w-80 rounded-2xl border border-white/12 bg-slate-950/95 p-4 shadow-2xl"
        >
          <div className="mb-3 flex items-center justify-between">
            <h2 className="text-xs font-semibold text-white">Famous Earth Locations</h2>
            <button
              type="button"
              onClick={() => setPresetsOpen(false)}
              aria-label="Close locations"
              className="rounded-lg p-1 text-slate-400 hover:bg-white/5 hover:text-white"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
          <div className="max-h-72 space-y-1 overflow-y-auto pr-1">
            {LOCATION_PRESETS.map((preset) => (
              <button
                key={preset.name}
                type="button"
                onClick={() => {
                  onCoordInputChange(preset.coords);
                  onTeleport(preset.coords);
                  setPresetsOpen(false);
                }}
                className="flex w-full items-center justify-between rounded-xl px-3 py-2 text-left transition-colors hover:bg-white/8"
              >
                <div>
                  <div className="text-xs font-medium text-slate-100">{preset.name}</div>
                  <div className="text-[11px] text-slate-400">{preset.region}</div>
                </div>
                <span className="font-mono text-[10px] text-emerald-400">Go</span>
              </button>
            ))}
          </div>
        </aside>
      )}

      {/* Collapsible Bottom Control Dock */}
      <div className="pointer-events-none fixed bottom-4 left-1/2 z-20 w-full max-w-[820px] -translate-x-1/2 px-4">
        <div className="flex flex-col items-center">
          <button
            type="button"
            onClick={() => setDockOpen((v) => !v)}
            className="pointer-events-auto mb-1.5 flex items-center gap-1.5 rounded-t-xl border border-b-0 border-white/12 bg-slate-950/90 px-3.5 py-1 text-[11px] font-medium text-slate-300 transition-colors hover:text-white"
          >
            {dockOpen ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronUp className="h-3.5 w-3.5" />}
            <span>{dockOpen ? 'Hide Controls' : 'Show Controls'}</span>
          </button>

          {dockOpen && (
            <section
              aria-label="Terrain controls"
              className="pointer-events-auto w-full rounded-2xl border border-white/12 bg-slate-950/92 p-3.5 shadow-2xl"
            >
              {/* Tab Strip + Quick Chunk Status */}
              <div className="mb-3 flex flex-wrap items-center justify-between gap-2 border-b border-white/10 pb-2.5">
                <div className="flex items-center gap-1">
                  {[
                    { id: 'vegetation', label: 'Vegetation', icon: Trees },
                    { id: 'terrain', label: 'Terrain & OSM', icon: Mountain },
                    { id: 'atmosphere', label: 'Atmosphere', icon: Sun },
                    { id: 'clouds', label: 'Clouds', icon: Cloud },
                  ].map((tab) => {
                    const Icon = tab.icon;
                    const active = activeTab === tab.id;
                    return (
                      <button
                        key={tab.id}
                        type="button"
                        onClick={() => setActiveTab(tab.id as DockTab)}
                        className={`flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium whitespace-nowrap shrink-0 transition-colors ${
                          active
                            ? 'bg-emerald-600 text-white'
                            : 'text-slate-300 hover:bg-white/8 hover:text-white'
                        }`}
                      >
                        <Icon className="h-3.5 w-3.5" />
                        <span>{tab.label}</span>
                      </button>
                    );
                  })}
                </div>

                <div className="font-mono text-[11px] tabular-nums text-slate-400">
                  <span>Chunks: {hud.chunks}</span>
                  {hud.loading > 0 && (
                    <>
                      <span aria-hidden="true" className="mx-1.5 text-slate-600">·</span>
                      <span className="text-emerald-400">Loading {hud.loading}</span>
                    </>
                  )}
                  {hud.osmQueue > 0 && (
                    <>
                      <span aria-hidden="true" className="mx-1.5 text-slate-600">·</span>
                      <span>OSM {hud.osmQueue}</span>
                    </>
                  )}
                </div>
              </div>

              {/* Tab Content */}
              {activeTab === 'vegetation' && (
                <div className="space-y-2.5">
                  <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
                    <div className="sm:col-span-2">
                      <div className="mb-1.5 flex items-center justify-between text-xs">
                        <label htmlFor="veg-density" className="font-medium text-slate-200">
                          Forest & Understory Density
                        </label>
                        <span className="font-mono tabular-nums text-emerald-400">{vegDensity.toFixed(1)}x</span>
                      </div>
                      <input
                        id="veg-density"
                        type="range"
                        min="0.4"
                        max="2.2"
                        step="0.2"
                        value={vegDensity}
                        onChange={(e) => onVegDensityChange(+e.target.value)}
                        className="h-1.5 w-full cursor-pointer accent-emerald-500"
                      />
                    </div>
                    <div className="flex items-center justify-between gap-2 rounded-xl border border-white/8 bg-white/4 px-3 py-2 text-[11px] text-slate-300">
                      <div>
                        <div className="font-medium text-slate-100">Active Flora</div>
                        <div className="font-mono tabular-nums text-emerald-400">
                          {hud.vegCount.toLocaleString()} instances
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={onMaskDebugToggle}
                        aria-pressed={hud.maskDebug}
                        className={`rounded-lg border px-2.5 py-1 text-[11px] font-medium whitespace-nowrap transition-colors ${
                          hud.maskDebug
                            ? 'border-amber-400/70 bg-amber-500/20 text-amber-200'
                            : 'border-white/12 bg-slate-900 text-slate-300 hover:text-white'
                        }`}
                      >
                        {hud.maskDebugMode === 1
                          ? 'Mode: Biomes'
                          : hud.maskDebugMode === 2
                            ? 'Mode: Rockiness'
                            : hud.maskDebugMode === 3
                              ? 'Mode: Rock Types'
                              : hud.maskDebugMode === 4
                                ? 'Mode: Shadow Clipmap'
                                : 'Mask Debug'}
                      </button>
                    </div>
                  </div>
                  {hud.maskDebugMode === 1 && (
                    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-xl border border-amber-500/25 bg-slate-900/80 px-3 py-1.5 text-[11px] text-slate-300">
                      <span className="font-medium text-amber-200">Mask Legend:</span>
                      <span className="flex items-center gap-1"><span className="h-2.5 w-2.5 rounded-xs bg-[#e02424]" />Excluded</span>
                      <span className="flex items-center gap-1"><span className="h-2.5 w-2.5 rounded-xs bg-[#146bfa]" />Trusted</span>
                      <span className="flex items-center gap-1"><span className="h-2.5 w-2.5 rounded-xs bg-[#14d9eb]" />Connected</span>
                      <span className="flex items-center gap-1"><span className="h-2.5 w-2.5 rounded-xs bg-[#2ee075]" />Kept</span>
                      <span className="flex items-center gap-1"><span className="h-2.5 w-2.5 rounded-xs bg-[#ff38b8]" />Rejected</span>
                      <span className="flex items-center gap-1"><span className="h-2.5 w-2.5 rounded-xs bg-[#0f6624]" />Forest</span>
                      <span className="flex items-center gap-1"><span className="h-2.5 w-2.5 rounded-xs bg-[#75db52]" />Meadow</span>
                      <span className="flex items-center gap-1"><span className="h-2.5 w-2.5 rounded-xs bg-[#85942e]" />Shrub</span>
                      <span className="flex items-center gap-1"><span className="h-2.5 w-2.5 rounded-xs bg-[#8f949e]" />Rock</span>
                      <span className="flex items-center gap-1"><span className="h-2.5 w-2.5 rounded-xs bg-[#d6ad66]" />Arid</span>
                    </div>
                  )}
                  {hud.maskDebugMode === 2 && (
                    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-xl border border-amber-500/25 bg-slate-900/80 px-3 py-1.5 text-[11px] text-slate-300">
                      <span className="font-medium text-amber-200">Rockiness:</span>
                      <span className="flex items-center gap-1"><span className="h-2.5 w-2.5 rounded-xs bg-[#14246b]" />0%</span>
                      <span className="flex items-center gap-1"><span className="h-2.5 w-2.5 rounded-xs bg-[#1ab8e0]" />33%</span>
                      <span className="flex items-center gap-1"><span className="h-2.5 w-2.5 rounded-xs bg-[#f5d629]" />66%</span>
                      <span className="flex items-center gap-1"><span className="h-2.5 w-2.5 rounded-xs bg-[#f02e1f]" />100% Cliff</span>
                      <span className="flex items-center gap-1"><span className="h-2.5 w-2.5 rounded-xs bg-[#d6fab8]" />Scree / Talus</span>
                    </div>
                  )}
                  {hud.maskDebugMode === 3 && (
                    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-xl border border-amber-500/25 bg-slate-900/80 px-3 py-1.5 text-[11px] text-slate-300">
                      <span className="font-medium text-amber-200">Rock Types:</span>
                      {ROCK_TYPES.map((rt) => (
                        <span key={rt.key} className="flex items-center gap-1">
                          <span className="h-2.5 w-2.5 rounded-xs" style={{ backgroundColor: rt.debugHex }} />
                          {rt.label}
                        </span>
                      ))}
                    </div>
                  )}
                  {hud.maskDebugMode === 4 && (
                    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-xl border border-amber-500/25 bg-slate-900/80 px-3 py-1.5 text-[11px] text-slate-300">
                      <span className="font-medium text-amber-200">Shadow Clipmap:</span>
                      <span className="flex items-center gap-1"><span className="h-2.5 w-2.5 rounded-xs bg-[#0d1733]" />Shadowed</span>
                      <span className="flex items-center gap-1"><span className="h-2.5 w-2.5 rounded-xs bg-[#faf0cc]" />Sunlit</span>
                      <span className="flex items-center gap-1"><span className="h-2.5 w-2.5 rounded-xs bg-[#2ef273]" />Clipmap Edge</span>
                      <span className="flex items-center gap-1"><span className="h-2.5 w-2.5 rounded-xs bg-[#472457]" />Outside Coverage</span>
                    </div>
                  )}
                </div>
              )}

              {activeTab === 'terrain' && (
                <div className="space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/8 pb-2.5">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-xs font-medium text-slate-300">Graphics Preset</span>
                      <div className="flex items-center gap-1 rounded-lg bg-slate-900 p-0.5 border border-white/8">
                        <button
                          type="button"
                          onClick={() => onQualityModeChange('auto')}
                          title="Automatically adapts render scale, clouds, shadows, draw distance, and vegetation to hold smooth FPS"
                          className={`rounded-md px-2.5 py-1 text-xs font-medium whitespace-nowrap transition-colors ${
                            qualityMode === 'auto'
                              ? 'bg-emerald-600 text-white'
                              : 'text-slate-300 hover:bg-white/8 hover:text-white'
                          }`}
                        >
                          Auto
                        </button>
                        {(['potato', 'balanced', 'high'] as const).map((pid) => {
                          const p = QUALITY_PRESETS[pid];
                          const active = qualityMode === pid && qualityPreset === pid;
                          return (
                            <button
                              key={pid}
                              type="button"
                              onClick={() => onQualityPresetChange(pid)}
                              title={p.description}
                              className={`rounded-md px-2.5 py-1 text-xs font-medium whitespace-nowrap transition-colors ${
                                active
                                  ? 'bg-emerald-600 text-white'
                                  : 'text-slate-300 hover:bg-white/8 hover:text-white'
                              }`}
                            >
                              {p.label}
                            </button>
                          );
                        })}
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-4">
                      <label className="flex cursor-pointer items-center gap-2 text-xs text-slate-200">
                        <input
                          id="shadows-toggle"
                          type="checkbox"
                          checked={shadowsEnabled}
                          onChange={(e) => onShadowsToggle(e.target.checked)}
                          className="h-3.5 w-3.5 rounded accent-emerald-500"
                        />
                        <span>Terrain & Tree Shadows</span>
                      </label>

                      <label className="flex cursor-pointer items-center gap-2 text-xs text-slate-200">
                        <input
                          id="natural-ground-toggle"
                          type="checkbox"
                          checked={naturalGround}
                          onChange={(e) => onNaturalGroundToggle?.(e.target.checked)}
                          className="h-3.5 w-3.5 rounded accent-emerald-500"
                        />
                        <span>Natural ground</span>
                      </label>

                      <label className="flex cursor-pointer items-center gap-2 text-xs text-slate-200">
                        <input
                          type="checkbox"
                          checked={osmEnabled}
                          onChange={(e) => onOsmToggle(e.target.checked)}
                          className="h-3.5 w-3.5 rounded accent-emerald-500"
                        />
                        <span>3D Roads & Buildings</span>
                      </label>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 gap-4 sm:grid-cols-4">
                    <div>
                      <div className="mb-1 flex items-center justify-between text-xs">
                        <label htmlFor="relief-boost" className="text-slate-300">Relief Boost</label>
                        <span className="font-mono tabular-nums text-emerald-400">{reliefBoost.toFixed(1)}</span>
                      </div>
                      <input
                        id="relief-boost"
                        type="range"
                        min="0"
                        max="3"
                        step="0.1"
                        value={reliefBoost}
                        onChange={(e) => onReliefBoostChange(+e.target.value)}
                        onMouseUp={onReliefCommit}
                        onTouchEnd={onReliefCommit}
                        className="h-1.5 w-full cursor-pointer accent-emerald-500"
                      />
                    </div>

                    <div>
                      <div className="mb-1 flex items-center justify-between text-xs">
                        <label htmlFor="canyon-carve" className="text-slate-300">Canyon Carve</label>
                        <span className="font-mono tabular-nums text-emerald-400">{canyonCarve} m</span>
                      </div>
                      <input
                        id="canyon-carve"
                        type="range"
                        min="0"
                        max="120"
                        step="5"
                        value={canyonCarve}
                        onChange={(e) => onCanyonCarveChange(+e.target.value)}
                        onMouseUp={onCanyonCommit}
                        onTouchEnd={onCanyonCommit}
                        className="h-1.5 w-full cursor-pointer accent-emerald-500"
                      />
                    </div>

                    <div>
                      <label htmlFor="draw-dist" className="mb-1 block text-xs text-slate-300">
                        Draw Distance
                      </label>
                      <select
                        id="draw-dist"
                        value={drawDist}
                        onChange={(e) => onDrawDistChange(+e.target.value)}
                        className="w-full rounded-lg border border-white/12 bg-slate-900 px-2.5 py-1.5 text-xs text-white"
                      >
                        <option value={2}>2 chunks (~7 km)</option>
                        <option value={3}>3 chunks (~10 km)</option>
                        <option value={4}>4 chunks (~13 km)</option>
                        <option value={5}>5 chunks (~17 km)</option>
                      </select>
                    </div>

                    <div>
                      <label htmlFor="render-scale" className="mb-1 block text-xs text-slate-300">
                        Render Scale
                      </label>
                      <select
                        id="render-scale"
                        value={renderScale}
                        onChange={(e) => onRenderScaleChange(+e.target.value)}
                        className="w-full rounded-lg border border-white/12 bg-slate-900 px-2.5 py-1.5 text-xs text-white"
                      >
                        <option value={0.6}>60%</option>
                        <option value={0.75}>75%</option>
                        <option value={0.8}>80%</option>
                        <option value={1}>100%</option>
                        <option value={1.5}>150%</option>
                      </select>
                    </div>
                  </div>
                </div>
              )}

              {activeTab === 'atmosphere' && (
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                  <div className="space-y-2.5">
                    <div>
                      <div className="mb-1 flex items-center justify-between text-xs">
                        <label htmlFor="solar-time" className="font-medium text-slate-300">Solar Time</label>
                        <div className="flex items-center gap-2">
                          <span className="font-mono tabular-nums text-amber-300">{formatSolarTime(timeHours)}</span>
                          <button
                            type="button"
                            data-testid="live-clock-toggle"
                            onClick={onClockModeToggle}
                            className={`flex items-center gap-1 rounded-md border px-2 py-0.5 text-[11px] font-medium whitespace-nowrap transition-colors ${
                              clockMode === 'realtime'
                                ? 'border-emerald-500/60 bg-emerald-600/30 text-emerald-200'
                                : 'border-white/10 bg-slate-900 text-slate-300 hover:bg-slate-800'
                            }`}
                            title="Sync sky ephemeris with live real-time UTC clock"
                          >
                            <Clock className="h-3 w-3" />
                            <span>{clockMode === 'realtime' ? 'Live Clock' : 'Real-Time'}</span>
                          </button>
                        </div>
                      </div>
                      <input
                        id="solar-time"
                        type="range"
                        min="0"
                        max="23.95"
                        step="0.05"
                        value={timeHours}
                        onChange={(e) => onTimeHoursChange(+e.target.value)}
                        className="h-1.5 w-full cursor-pointer accent-amber-400"
                      />
                    </div>
                    <div className="grid grid-cols-4 gap-1.5">
                      {(
                        [
                          { id: 'dawn', label: 'Sunrise' },
                          { id: 'noon', label: 'Noon' },
                          { id: 'sunset', label: 'Sunset' },
                          { id: 'night', label: 'Night' },
                        ] as const
                      ).map((t) => (
                        <button
                          key={t.id}
                          type="button"
                          onClick={() => onTimePresetChange(t.id)}
                          className="rounded-lg border border-white/10 bg-slate-900 px-2 py-1.5 text-xs font-medium whitespace-nowrap text-slate-200 transition-colors hover:border-amber-400/50 hover:bg-slate-800"
                        >
                          {t.label}
                        </button>
                      ))}
                    </div>
                    <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
                      <div className="flex items-center gap-1">
                        <Calendar className="h-3.5 w-3.5 text-slate-400" />
                        <button
                          type="button"
                          aria-label="Previous day"
                          onClick={() => onDateIsoChange(shiftIsoDate(dateIso, -1))}
                          className="rounded-md border border-white/10 bg-slate-900 p-1 text-slate-300 transition-colors hover:bg-slate-800 hover:text-white"
                          title="Previous Day"
                        >
                          <ChevronLeft className="h-3 w-3" />
                        </button>
                        <input
                          id="sky-date"
                          aria-label="Sky date"
                          type="date"
                          value={dateIso}
                          onChange={(e) => onDateIsoChange(e.target.value)}
                          className="rounded-lg border border-white/12 bg-slate-900 px-2 py-1 font-mono text-[11px] text-white focus:border-emerald-500 focus:outline-none"
                        />
                        <button
                          type="button"
                          aria-label="Next day"
                          onClick={() => onDateIsoChange(shiftIsoDate(dateIso, 1))}
                          className="rounded-md border border-white/10 bg-slate-900 p-1 text-slate-300 transition-colors hover:bg-slate-800 hover:text-white"
                          title="Next Day"
                        >
                          <ChevronRight className="h-3 w-3" />
                        </button>
                      </div>

                      <div className="flex items-center gap-3">
                        <label className="flex cursor-pointer items-center gap-1.5 text-xs text-slate-200">
                          <input
                            id="constellations-toggle"
                            type="checkbox"
                            checked={constellationsEnabled}
                            onChange={(e) => onConstellationsToggle(e.target.checked)}
                            className="h-3.5 w-3.5 rounded accent-sky-400"
                          />
                          <Sparkles className="h-3.5 w-3.5 text-sky-400" />
                          <span>Constellations</span>
                        </label>

                        <label
                          className="flex cursor-pointer items-center gap-1.5 text-xs text-slate-200"
                          title="Optional 3.5x apparent zoom aid (off = true 0.5° angular scale)"
                        >
                          <input
                            id="moon-clarity-toggle"
                            type="checkbox"
                            checked={moonClarityAid}
                            onChange={(e) => onMoonClarityAidToggle(e.target.checked)}
                            className="h-3.5 w-3.5 rounded accent-amber-300"
                          />
                          <Eye className="h-3.5 w-3.5 text-amber-200" />
                          <span>Moon Aid</span>
                        </label>
                      </div>
                    </div>

                    <form onSubmit={applyObserverLatLon} className="flex flex-wrap items-center gap-1.5 pt-0.5">
                      <Globe className="h-3.5 w-3.5 shrink-0 text-emerald-400" />
                      <input
                        aria-label="Observer latitude"
                        type="number"
                        step="0.01"
                        min="-85"
                        max="85"
                        value={obsLatDraft}
                        onChange={(e) => setObsLatDraft(e.target.value)}
                        className="w-[74px] rounded-md border border-white/12 bg-slate-900 px-1.5 py-0.5 font-mono text-[11px] tabular-nums text-white focus:border-emerald-500 focus:outline-none"
                        title="Observer Latitude (°)"
                      />
                      <input
                        aria-label="Observer longitude"
                        type="number"
                        step="0.01"
                        min="-180"
                        max="180"
                        value={obsLonDraft}
                        onChange={(e) => setObsLonDraft(e.target.value)}
                        className="w-[78px] rounded-md border border-white/12 bg-slate-900 px-1.5 py-0.5 font-mono text-[11px] tabular-nums text-white focus:border-emerald-500 focus:outline-none"
                        title="Observer Longitude (°)"
                      />
                      <button
                        type="submit"
                        className="rounded-md bg-emerald-600/85 px-2 py-0.5 text-[11px] font-medium text-white transition-colors hover:bg-emerald-500"
                      >
                        Go
                      </button>
                      <div className="ml-auto flex items-center gap-1">
                        {OBSERVER_LAT_PRESETS.map((p) => (
                          <button
                            key={p.label}
                            type="button"
                            title={p.title}
                            onClick={() => {
                              const [latStr, lonStr] = p.coords.split(',').map((s) => s.trim());
                              setObsLatDraft(latStr);
                              setObsLonDraft(lonStr);
                              onCoordInputChange(p.coords);
                              onTeleport(p.coords);
                            }}
                            className="rounded-md border border-white/8 bg-slate-900 px-1.5 py-0.5 text-[10px] font-medium text-slate-300 transition-colors hover:border-emerald-500/50 hover:text-white"
                          >
                            {p.label}
                          </button>
                        ))}
                      </div>
                    </form>
                  </div>

                  <div className="space-y-2.5">
                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                      <div>
                        <div className="mb-1 flex items-center justify-between text-xs">
                          <label htmlFor="time-speed" className="font-medium text-slate-300">Cycle Speed</label>
                          <span className="font-mono tabular-nums text-emerald-400">
                            {timeSpeed === 0 ? 'Paused' : `${timeSpeed} m/s`}
                          </span>
                        </div>
                        <div className="flex items-center gap-1.5">
                          <input
                            id="time-speed"
                            type="range"
                            min="0"
                            max="120"
                            step="1"
                            value={timeSpeed}
                            onChange={(e) => onTimeSpeedChange(+e.target.value)}
                            className="h-1.5 flex-1 cursor-pointer accent-emerald-500"
                          />
                          {[
                            { speed: 0, label: '0' },
                            { speed: 30, label: '30m' },
                          ].map((s) => (
                            <button
                              key={s.speed}
                              type="button"
                              onClick={() => onTimeSpeedChange(s.speed)}
                              className={`rounded-md border px-1.5 py-0.5 text-[10px] font-medium whitespace-nowrap transition-colors ${
                                timeSpeed === s.speed
                                  ? 'border-emerald-500/60 bg-emerald-600/25 text-emerald-200'
                                  : 'border-white/8 bg-slate-900 text-slate-300 hover:bg-slate-800'
                              }`}
                            >
                              {s.label}
                            </button>
                          ))}
                        </div>
                      </div>

                      <div>
                        <div className="mb-1 flex items-center justify-between text-xs">
                          <label htmlFor="milky-way-intensity" className="font-medium text-slate-300">Milky Way</label>
                          <span className="font-mono tabular-nums text-sky-300">{milkyWayIntensity.toFixed(1)}x</span>
                        </div>
                        <input
                          id="milky-way-intensity"
                          type="range"
                          min="0"
                          max="2"
                          step="0.1"
                          value={milkyWayIntensity}
                          onChange={(e) => onMilkyWayIntensityChange(+e.target.value)}
                          className="h-1.5 w-full cursor-pointer accent-sky-400"
                        />
                      </div>
                    </div>

                    <div>
                      <div className="mb-1 text-xs font-medium text-slate-300">Weather</div>
                      <div className="grid grid-cols-4 gap-1.5">
                        {(
                          [
                            { id: 'clear', label: 'Clear' },
                            { id: 'overcast', label: 'Overcast' },
                            { id: 'rain', label: 'Rain' },
                            { id: 'snow', label: 'Snow' },
                          ] as const
                        ).map((w) => (
                          <button
                            key={w.id}
                            type="button"
                            onClick={() => onWeatherChange(w.id)}
                            className={`rounded-lg border px-2 py-1.5 text-xs font-medium whitespace-nowrap transition-colors ${
                              weather === w.id
                                ? 'border-emerald-500/60 bg-emerald-600/25 text-emerald-200'
                                : 'border-white/8 bg-slate-900 text-slate-300 hover:bg-slate-800'
                            }`}
                          >
                            {w.label}
                          </button>
                        ))}
                      </div>
                    </div>

                    <div
                      data-testid="astro-readout"
                      className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-white/8 bg-white/4 px-3 py-1.5 text-[11px] text-slate-300"
                    >
                      <div className="flex flex-wrap items-center gap-1.5">
                        <Moon className="h-3.5 w-3.5 text-amber-200" />
                        <span>
                          {hud.moonPhaseName} · {Math.round(hud.moonIllumination * 100)}%
                        </span>
                        <span className="font-mono text-slate-400">
                          Alt {Math.round(hud.moonAltitudeDeg)}° · Az {Math.round(hud.moonAzimuthDeg)}° · Tilt {Math.round(hud.moonParallacticAngleDeg)}°
                        </span>
                      </div>
                      <div className="flex items-center gap-2 font-mono tabular-nums">
                        {hud.visiblePlanets.length > 0 && (
                          <span className="text-amber-200/90" title="Visible planets above horizon">
                            {hud.visiblePlanets.join(', ')}
                          </span>
                        )}
                        <span className="text-sky-300">LST {formatSolarTime(hud.lstHours)}</span>
                      </div>
                    </div>
                  </div>
                </div>
              )}

              {activeTab === 'clouds' && (
                <div className="space-y-3" data-testid="clouds-panel">
                  <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/8 pb-2.5">
                    <div className="flex flex-wrap items-center gap-1">
                      {(
                        ['cumulus', 'stratocumulus', 'alpine_sea', 'overcast_storm', 'cirrus_fair'] as const
                      ).map((rid) => {
                        const r = CLOUD_REGIME_PRESETS[rid];
                        const active = cloudRegime === rid;
                        return (
                          <button
                            key={rid}
                            type="button"
                            onClick={() => onCloudRegimeChange(rid)}
                            title={r.description}
                            className={`rounded-lg border px-2.5 py-1 text-xs font-medium whitespace-nowrap transition-colors ${
                              active
                                ? 'border-sky-400/60 bg-sky-600/30 text-sky-200'
                                : 'border-white/8 bg-slate-900 text-slate-300 hover:bg-slate-800 hover:text-white'
                            }`}
                          >
                            {r.label}
                          </button>
                        );
                      })}
                    </div>

                    <div className="flex flex-wrap items-center gap-3">
                      <label className="flex cursor-pointer items-center gap-1.5 text-xs text-slate-200">
                        <input
                          id="cloud-godrays-toggle"
                          type="checkbox"
                          checked={cloudGodRays}
                          onChange={(e) => onCloudGodRaysToggle(e.target.checked)}
                          className="h-3.5 w-3.5 rounded accent-amber-400"
                        />
                        <span>God Rays</span>
                      </label>

                      <div className="flex items-center gap-1 rounded-lg border border-white/8 bg-slate-900 p-0.5">
                        {(['low', 'balanced', 'high'] as const).map((qid) => {
                          const q = CLOUD_QUALITY_PRESETS[qid];
                          const active = cloudQuality === qid;
                          return (
                            <button
                              key={qid}
                              type="button"
                              onClick={() => onCloudQualityChange(qid)}
                              title={q.description}
                              className={`rounded-md px-2 py-0.5 text-[11px] font-medium whitespace-nowrap transition-colors ${
                                active
                                  ? 'bg-emerald-600 text-white'
                                  : 'text-slate-300 hover:bg-white/8 hover:text-white'
                              }`}
                            >
                              {q.label}
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  </div>

                  <div className="grid grid-cols-2 gap-3 sm:grid-cols-5">
                    <div>
                      <div className="mb-1 flex items-center justify-between text-xs">
                        <label htmlFor="cloud-cover" className="text-slate-300">Cover</label>
                        <span className="font-mono tabular-nums text-sky-300">
                          {Math.round(cloudCoverage * 100)}%
                        </span>
                      </div>
                      <input
                        id="cloud-cover"
                        type="range"
                        min="0"
                        max="1"
                        step="0.02"
                        value={cloudCoverage}
                        onChange={(e) => onCloudCoverageChange(+e.target.value)}
                        className="h-1.5 w-full cursor-pointer accent-sky-400"
                      />
                    </div>

                    <div>
                      <div className="mb-1 flex items-center justify-between text-xs">
                        <label htmlFor="cloud-alt-offset" className="text-slate-300">Altitude</label>
                        <span className="font-mono tabular-nums text-emerald-400">
                          {cloudAltitudeOffsetM >= 0 ? '+' : ''}{cloudAltitudeOffsetM} m
                        </span>
                      </div>
                      <input
                        id="cloud-alt-offset"
                        type="range"
                        min="-1200"
                        max="2400"
                        step="50"
                        value={cloudAltitudeOffsetM}
                        onChange={(e) => onCloudAltitudeOffsetChange(+e.target.value)}
                        className="h-1.5 w-full cursor-pointer accent-emerald-500"
                      />
                    </div>

                    <div>
                      <div className="mb-1 flex items-center justify-between text-xs">
                        <label htmlFor="cloud-wind-speed" className="text-slate-300">Wind</label>
                        <span className="font-mono tabular-nums text-sky-300">{cloudWindSpeedMps} m/s</span>
                      </div>
                      <input
                        id="cloud-wind-speed"
                        type="range"
                        min="0"
                        max="45"
                        step="1"
                        value={cloudWindSpeedMps}
                        onChange={(e) => onCloudWindSpeedChange(+e.target.value)}
                        className="h-1.5 w-full cursor-pointer accent-sky-400"
                      />
                    </div>

                    <div>
                      <div className="mb-1 flex items-center justify-between text-xs">
                        <label htmlFor="cloud-wind-dir" className="text-slate-300">Heading</label>
                        <span className="font-mono tabular-nums text-slate-300">{cloudWindDirDeg}°</span>
                      </div>
                      <input
                        id="cloud-wind-dir"
                        type="range"
                        min="0"
                        max="355"
                        step="5"
                        value={cloudWindDirDeg}
                        onChange={(e) => onCloudWindDirChange(+e.target.value)}
                        className="h-1.5 w-full cursor-pointer accent-sky-400"
                      />
                    </div>

                    <div>
                      <div className="mb-1 flex items-center justify-between text-xs">
                        <label htmlFor="cloud-evol-speed" className="text-slate-300">Morph</label>
                        <span className="font-mono tabular-nums text-emerald-400">
                          {cloudEvolutionSpeed.toFixed(1)}x
                        </span>
                      </div>
                      <input
                        id="cloud-evol-speed"
                        type="range"
                        min="0"
                        max="3"
                        step="0.1"
                        value={cloudEvolutionSpeed}
                        onChange={(e) => onCloudEvolutionSpeedChange(+e.target.value)}
                        className="h-1.5 w-full cursor-pointer accent-emerald-500"
                      />
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-white/8 bg-white/4 px-3 py-1.5 text-[11px] text-slate-300">
                    <div className="flex items-center gap-1.5">
                      <Cloud className="h-3.5 w-3.5 text-sky-300" />
                      <span>
                        Deck {hud.cloudBaseM.toLocaleString()}–{hud.cloudTopM.toLocaleString()} m
                      </span>
                      <span className="text-slate-500">·</span>
                      <span className="text-slate-400">
                        Cirrus {hud.cloudCirrusM.toLocaleString()} m
                      </span>
                    </div>
                    <div className="flex items-center gap-1.5 font-mono text-slate-400">
                      <Wind className="h-3 w-3 text-sky-300" />
                      <span>{CLOUD_REGIME_PRESETS[cloudRegime].description}</span>
                    </div>
                  </div>
                </div>
              )}

            </section>
          )}
        </div>
      </div>

      {/* Coordinates Modal (Toggle with C) */}
      {coordsOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="coords-dialog-title"
          className="fixed inset-0 z-40 flex items-center justify-center bg-black/55 p-4"
          onClick={(e) => {
            if (e.target === e.currentTarget) setCoordsOpen(false);
          }}
        >
          <div className="w-full max-w-md rounded-2xl border border-white/12 bg-slate-950/95 p-5 shadow-2xl">
            <div className="mb-3 flex items-center justify-between">
              <h2 id="coords-dialog-title" className="flex items-center gap-2 text-sm font-semibold text-white">
                <MapPin className="h-4 w-4 text-emerald-400" />
                <span>Coordinates</span>
                <span className="rounded bg-white/8 px-1.5 py-0.5 font-mono text-[10px] text-slate-400">C</span>
              </h2>
              <button
                type="button"
                onClick={() => setCoordsOpen(false)}
                aria-label="Close coordinates window"
                className="rounded-lg p-1 text-slate-400 hover:bg-white/5 hover:text-white"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <form
              onSubmit={(e) => {
                e.preventDefault();
                const ok = onTeleport();
                if (ok !== false) setCoordsOpen(false);
              }}
              className="space-y-2.5"
            >
              <label htmlFor="coords-input" className="sr-only">
                Google Maps coordinates
              </label>
              <input
                ref={coordsInputRef}
                id="coords-input"
                type="text"
                value={coordInput}
                onChange={(e) => onCoordInputChange(e.target.value)}
                placeholder="Paste lat, lon, DMS, or Google Maps URL..."
                className="w-full rounded-xl border border-white/12 bg-slate-900 px-3 py-2 font-mono text-xs text-white placeholder:text-slate-500 focus:border-emerald-500 focus:outline-none"
              />
              {coordError && <p className="text-xs text-rose-400">{coordError}</p>}
              <div className="flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setCoordsOpen(false)}
                  className="rounded-xl border border-white/12 px-3.5 py-2 text-xs font-medium text-slate-300 transition-colors hover:bg-white/5 hover:text-white"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="rounded-xl bg-emerald-600 px-4 py-2 text-xs font-semibold text-white whitespace-nowrap shrink-0 transition-colors hover:bg-emerald-500"
                >
                  Load / Teleport
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Controls Guide Modal */}
      {showHelp && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="help-title"
          className="fixed inset-0 z-40 flex items-center justify-center bg-black/65 p-4"
        >
          <div className="w-full max-w-md rounded-2xl border border-white/12 bg-slate-950 p-6 shadow-2xl">
            <div className="mb-3 flex items-center justify-between">
              <h2 id="help-title" className="flex items-center gap-2 text-base font-bold text-white">
                <Compass className="h-5 w-5 text-emerald-400" />
                <span>Real Terrain Walker</span>
              </h2>
              <button
                type="button"
                onClick={() => onHelpToggle(false)}
                aria-label="Close guide"
                className="rounded-lg p-1 text-slate-400 hover:bg-white/5 hover:text-white"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <p className="mb-3 text-xs leading-relaxed text-slate-300">
              Walk or fly anywhere on Earth at 1:1 scale with real elevation data, satellite textures, multi-species procedural forests, and OpenStreetMap 3D roads and buildings.
            </p>
            <p className="mb-4 text-[11px] text-slate-400">
              Water polygons &amp; waterways: OpenFreeMap © OpenMapTiles · Data from OpenStreetMap
            </p>
            <div className="mb-5 space-y-2 rounded-xl border border-white/8 bg-slate-900/70 p-3.5 text-xs">
              <div className="flex justify-between border-b border-white/6 pb-1.5">
                <span className="text-slate-400">Look around</span>
                <span className="font-mono text-emerald-400">Click terrain (Esc to release)</span>
              </div>
              <div className="flex justify-between border-b border-white/6 pb-1.5">
                <span className="text-slate-400">Move / Sprint</span>
                <span className="font-mono text-emerald-400">WASD · Shift</span>
              </div>
              <div className="flex justify-between border-b border-white/6 pb-1.5">
                <span className="text-slate-400">Jump</span>
                <span className="font-mono text-emerald-400">Space</span>
              </div>
              <div className="flex justify-between border-b border-white/6 pb-1.5">
                <span className="text-slate-400">Toggle Fly Mode</span>
                <span className="font-mono text-emerald-400">F</span>
              </div>
              <div className="flex justify-between border-b border-white/6 pb-1.5">
                <span className="text-slate-400">Zoom (FOV)</span>
                <span className="font-mono text-emerald-400">Shift + Left-Drag ↑ / ↓</span>
              </div>
              <div className="flex justify-between border-b border-white/6 pb-1.5">
                <span className="text-slate-400">Open Coordinates Window</span>
                <span className="font-mono text-emerald-400">C</span>
              </div>
              <div className="flex justify-between border-b border-white/6 pb-1.5">
                <span className="text-slate-400">Toggle Mask Debug Overlay</span>
                <span className="font-mono text-emerald-400">F3</span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-400">Toggle Perf Debug Readout</span>
                <span className="font-mono text-emerald-400">F4</span>
              </div>
            </div>
            <button
              type="button"
              onClick={() => onHelpToggle(false)}
              className="w-full rounded-xl bg-emerald-600 py-2.5 text-xs font-semibold text-white transition-colors hover:bg-emerald-500"
            >
              Start Exploring
            </button>
          </div>
        </div>
      )}
    </>
  );
};
