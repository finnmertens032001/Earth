import React, { useState } from 'react';
import {
  Calendar,
  Camera,
  ChevronDown,
  ChevronUp,
  Clock,
  Compass,
  Feather,
  Footprints,
  HelpCircle,
  MapPin,
  Moon,
  Mountain,
  Sliders,
  Sparkles,
  Sun,
  Trees,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import { formatSolarTime, QUALITY_PRESETS } from '../terrain/atmosphere';
import type {
  HudSnapshot,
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
  { name: 'Transylvanian Carpathians', region: 'Romania', coords: '46.6535098, 25.0293113' },
  { name: 'Matterhorn Ridge', region: 'Swiss Alps', coords: '45.9763, 7.6586' },
  { name: 'Yosemite Valley', region: 'California, USA', coords: '37.7425, -119.5890' },
  { name: 'Grand Canyon Rim', region: 'Arizona, USA', coords: '36.1069, -112.1129' },
  { name: 'Mount Fuji Foothills', region: 'Honshu, Japan', coords: '35.3606, 138.7274' },
  { name: 'Dolomites Peaks', region: 'South Tyrol, Italy', coords: '46.5401, 11.8540' },
  { name: 'Scottish Highlands', region: 'Glencoe, UK', coords: '56.6826, -5.1023' },
  { name: 'Norwegian Fjords', region: 'Geiranger, Norway', coords: '62.1008, 7.2059' },
];

type DockTab = 'vegetation' | 'terrain' | 'atmosphere' | 'teleport';

interface ControlsOverlayProps {
  hud: HudSnapshot;
  coordInput: string;
  coordError: string | null;
  vegDensity: number;
  drawDist: number;
  qualityPreset: QualityPresetId;
  shadowsEnabled: boolean;
  renderScale: number;
  reliefBoost: number;
  canyonCarve: number;
  osmEnabled: boolean;
  timeHours: number;
  dateIso: string;
  clockMode: SkyClockMode;
  timeSpeed: number;
  constellationsEnabled: boolean;
  weather: WeatherType;
  audioEnabled: boolean;
  showHelp: boolean;
  onCoordInputChange: (val: string) => void;
  onTeleport: (coords?: string) => void;
  onVegDensityChange: (val: number) => void;
  onDrawDistChange: (val: number) => void;
  onQualityPresetChange: (preset: QualityPresetId) => void;
  onShadowsToggle: (val: boolean) => void;
  onRenderScaleChange: (val: number) => void;
  onReliefBoostChange: (val: number) => void;
  onReliefCommit: () => void;
  onCanyonCarveChange: (val: number) => void;
  onCanyonCommit: () => void;
  onOsmToggle: (val: boolean) => void;
  onTimeHoursChange: (hours: number) => void;
  onTimePresetChange: (preset: TimePresetId) => void;
  onDateIsoChange: (dateIso: string) => void;
  onClockModeToggle: () => void;
  onTimeSpeedChange: (speed: number) => void;
  onConstellationsToggle: (enabled: boolean) => void;
  onWeatherChange: (val: WeatherType) => void;
  onAudioToggle: () => void;
  onFlyToggle: () => void;
  onSnapshot: () => void;
  onHelpToggle: (show: boolean) => void;
}

export const ControlsOverlay: React.FC<ControlsOverlayProps> = ({
  hud,
  coordInput,
  coordError,
  vegDensity,
  drawDist,
  qualityPreset,
  shadowsEnabled,
  renderScale,
  reliefBoost,
  canyonCarve,
  osmEnabled,
  timeHours,
  dateIso,
  clockMode,
  timeSpeed,
  constellationsEnabled,
  weather,
  audioEnabled,
  showHelp,
  onCoordInputChange,
  onTeleport,
  onVegDensityChange,
  onDrawDistChange,
  onQualityPresetChange,
  onShadowsToggle,
  onRenderScaleChange,
  onReliefBoostChange,
  onReliefCommit,
  onCanyonCarveChange,
  onCanyonCommit,
  onOsmToggle,
  onTimeHoursChange,
  onTimePresetChange,
  onDateIsoChange,
  onClockModeToggle,
  onTimeSpeedChange,
  onConstellationsToggle,
  onWeatherChange,
  onAudioToggle,
  onFlyToggle,
  onSnapshot,
  onHelpToggle,
}) => {
  const [dockOpen, setDockOpen] = useState(true);
  const [activeTab, setActiveTab] = useState<DockTab>('vegetation');
  const [presetsOpen, setPresetsOpen] = useState(false);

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
                    { id: 'teleport', label: 'Coordinates', icon: Sliders },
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
                  <div className="flex flex-col justify-center rounded-xl border border-white/8 bg-white/4 px-3 py-2 text-[11px] text-slate-300">
                    <div className="font-medium text-slate-100">Active Flora Layer</div>
                    <div className="font-mono tabular-nums text-emerald-400">
                      {hud.vegCount.toLocaleString()} trees, shrubs & grass
                    </div>
                  </div>
                </div>
              )}

              {activeTab === 'terrain' && (
                <div className="space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/8 pb-2.5">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-xs font-medium text-slate-300">Graphics Preset</span>
                      <div className="flex items-center gap-1 rounded-lg bg-slate-900 p-0.5 border border-white/8">
                        {(['potato', 'balanced', 'high'] as const).map((pid) => {
                          const p = QUALITY_PRESETS[pid];
                          const active = qualityPreset === pid;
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
                    <div className="flex flex-wrap items-center justify-between gap-3 pt-0.5">
                      <label htmlFor="sky-date" className="flex items-center gap-1.5 text-xs text-slate-300">
                        <Calendar className="h-3.5 w-3.5 text-slate-400" />
                        <span>Date</span>
                        <input
                          id="sky-date"
                          type="date"
                          value={dateIso}
                          onChange={(e) => onDateIsoChange(e.target.value)}
                          className="rounded-lg border border-white/12 bg-slate-900 px-2 py-1 font-mono text-[11px] text-white focus:border-emerald-500 focus:outline-none"
                        />
                      </label>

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
                    </div>
                  </div>

                  <div className="space-y-2.5">
                    <div>
                      <div className="mb-1 flex items-center justify-between text-xs">
                        <label htmlFor="time-speed" className="font-medium text-slate-300">Cycle Speed</label>
                        <span className="font-mono tabular-nums text-emerald-400">
                          {timeSpeed === 0 ? 'Paused' : `${timeSpeed} min/s`}
                        </span>
                      </div>
                      <div className="flex items-center gap-2">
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
                        <div className="flex items-center gap-1">
                          {[
                            { speed: 0, label: 'Pause' },
                            { speed: 5, label: '5m/s' },
                            { speed: 30, label: '30m/s' },
                          ].map((s) => (
                            <button
                              key={s.speed}
                              type="button"
                              onClick={() => onTimeSpeedChange(s.speed)}
                              className={`rounded-md border px-1.5 py-0.5 text-[11px] font-medium whitespace-nowrap transition-colors ${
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
                      <div className="flex items-center gap-1.5">
                        <Moon className="h-3.5 w-3.5 text-amber-200" />
                        <span>
                          {hud.moonPhaseName} · {Math.round(hud.moonIllumination * 100)}%
                        </span>
                        <span className="font-mono text-slate-400">
                          (Alt {Math.round(hud.moonAltitudeDeg)}°)
                        </span>
                      </div>
                      <div className="font-mono tabular-nums text-sky-300">
                        LST {formatSolarTime(hud.lstHours)}
                      </div>
                    </div>
                  </div>
                </div>
              )}

              {activeTab === 'teleport' && (
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    onTeleport();
                  }}
                  className="space-y-2"
                >
                  <div className="flex flex-col gap-2 sm:flex-row">
                    <label htmlFor="coords-input" className="sr-only">
                      Google Maps coordinates
                    </label>
                    <input
                      id="coords-input"
                      type="text"
                      value={coordInput}
                      onChange={(e) => onCoordInputChange(e.target.value)}
                      placeholder="Paste lat, lon, DMS, or Google Maps URL..."
                      className="flex-1 rounded-xl border border-white/12 bg-slate-900 px-3 py-2 font-mono text-xs text-white placeholder:text-slate-500 focus:border-emerald-500 focus:outline-none"
                    />
                    <button
                      type="submit"
                      className="rounded-xl bg-emerald-600 px-4 py-2 text-xs font-semibold text-white whitespace-nowrap shrink-0 transition-colors hover:bg-emerald-500"
                    >
                      Load / Teleport
                    </button>
                  </div>
                  {coordError && <p className="text-xs text-rose-400">{coordError}</p>}
                </form>
              )}
            </section>
          )}
        </div>
      </div>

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
            <p className="mb-4 text-xs leading-relaxed text-slate-300">
              Walk or fly anywhere on Earth at 1:1 scale with real elevation data, satellite textures, multi-species procedural forests, and OpenStreetMap 3D roads and buildings.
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
              <div className="flex justify-between">
                <span className="text-slate-400">Toggle Fly Mode</span>
                <span className="font-mono text-emerald-400">F</span>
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
