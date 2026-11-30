import React, { useEffect, useRef, useState } from 'react';
import { useGame } from '../context/GameContext';
import { ALL_CITIES } from '../data/citiesData';
import { City } from '../types';
import {
  Lock,
  CheckCircle2,
  MapPin,
  Trophy,
  ChevronRight,
  Compass,
  ArrowRight,
  Coins,
  Zap,
  Flag
} from 'lucide-react';

interface WorldMapProps {
  onSelectCity: (cityId: string) => void;
  onOpenFestival: () => void;
}

const CITY_LABEL_CONFIG: Record<string, { xOffset: string; yOffset: string }> = {
  madrid: { xOffset: '0px', yOffset: '24px' },
  toledo: { xOffset: '0px', yOffset: '24px' },
  salamanca: { xOffset: '-64px', yOffset: '0px' },
  segovia: { xOffset: '0px', yOffset: '-28px' },
  sevilla: { xOffset: '-54px', yOffset: '4px' },
  granada: { xOffset: '56px', yOffset: '4px' },
  cordoba: { xOffset: '0px', yOffset: '-28px' },
  malaga: { xOffset: '0px', yOffset: '24px' },
  cadiz: { xOffset: '-52px', yOffset: '14px' },
  valencia: { xOffset: '56px', yOffset: '0px' },
  barcelona: { xOffset: '60px', yOffset: '0px' },
  zaragoza: { xOffset: '-58px', yOffset: '0px' },
  bilbao: { xOffset: '-50px', yOffset: '-16px' },
  'san-sebastian': { xOffset: '62px', yOffset: '-14px' },
  santiago: { xOffset: '-74px', yOffset: '0px' }
};

export const WorldMap: React.FC<WorldMapProps> = ({ onSelectCity, onOpenFestival }) => {
  const { progress } = useGame();

  // First unlocked city whose boss is not yet passed (frontier city), or last city if all 15 are completed
  const currentCity =
    ALL_CITIES.find(c => progress.unlockedCityIds.includes(c.id) && !progress.completedBosses[c.id]?.passed) ||
    ALL_CITIES.find(c => progress.unlockedCityIds.includes(c.id)) ||
    ALL_CITIES[0];

  const [selectedCityId, setSelectedCityId] = useState<string>(currentCity.id);
  const [lockedNotice, setLockedNotice] = useState<string | null>(null);
  const [selectedModuleFilter, setSelectedModuleFilter] = useState<number | 'all'>('all');
  const lastAutoCityRef = useRef<string>(currentCity.id);

  // Keep inspector synced when cloud progress loads or advances to a new frontier city
  useEffect(() => {
    if (lastAutoCityRef.current !== currentCity.id) {
      lastAutoCityRef.current = currentCity.id;
      setSelectedCityId(currentCity.id);
      setLockedNotice(null);
    }
  }, [currentCity.id]);

  const selectedCityInfo: City =
    ALL_CITIES.find(c => c.id === selectedCityId) || currentCity;

  const getCityStatus = (cityId: string) => {
    const isUnlocked = progress.unlockedCityIds.includes(cityId);
    const bossCompleted = Boolean(progress.completedBosses[cityId]?.passed);
    const isCurrent = cityId === currentCity.id && !bossCompleted && isUnlocked;
    const city = ALL_CITIES.find(c => c.id === cityId);
    let completedLevelsCount = 0;
    if (city) {
      completedLevelsCount = city.levels.filter(l => Boolean(progress.completedLevels[l.id])).length;
    }
    return { isUnlocked, bossCompleted, isCurrent, completedLevelsCount };
  };

  const completedBossesCount = ALL_CITIES.filter(c => Boolean(progress.completedBosses[c.id]?.passed)).length;
  const all15BossesCompleted = completedBossesCount === ALL_CITIES.length;

  const handleCityInteraction = (city: City, shouldEnterOnUnlocked: boolean) => {
    setSelectedCityId(city.id);
    const isUnlocked = progress.unlockedCityIds.includes(city.id);
    if (!isUnlocked) {
      const cityIdx = ALL_CITIES.findIndex(c => c.id === city.id);
      const prevCity = cityIdx > 0 ? ALL_CITIES[cityIdx - 1] : null;
      setLockedNotice(
        prevCity
          ? `Completa ${prevCity.name} (10 niveles + Jefe) para desbloquear ${city.name}.`
          : `${city.name} está bloqueada.`
      );
      return;
    }
    setLockedNotice(null);
    if (shouldEnterOnUnlocked) {
      onSelectCity(city.id);
    }
  };

  // Module badge colors
  const getModuleBadgeColor = (moduleIndex: number) => {
    switch (moduleIndex) {
      case 1: return 'bg-rose-500/20 text-rose-800 border-rose-500/40';
      case 2: return 'bg-sky-500/20 text-sky-800 border-sky-500/40';
      case 3: return 'bg-purple-500/20 text-purple-800 border-purple-500/40';
      case 4: return 'bg-emerald-500/20 text-emerald-800 border-emerald-500/40';
      case 5: return 'bg-amber-500/20 text-amber-800 border-amber-500/40';
      default: return 'bg-slate-700 text-slate-300';
    }
  };

  const moduleSummaries = [1, 2, 3, 4, 5].map(moduleIndex => {
    const cities = ALL_CITIES.filter(c => c.moduleIndex === moduleIndex);
    const completed = cities.filter(c => Boolean(progress.completedBosses[c.id]?.passed)).length;
    const unlocked = cities.filter(c => progress.unlockedCityIds.includes(c.id)).length;
    return { moduleIndex, cities, completed, unlocked };
  });

  const activeStatus = getCityStatus(selectedCityInfo.id);
  const visibleRailCities = selectedModuleFilter === 'all'
    ? ALL_CITIES
    : ALL_CITIES.filter(c => c.moduleIndex === selectedModuleFilter);

  return (
    <div className="min-h-[calc(100vh-68px)] p-4 sm:p-6 max-w-7xl mx-auto flex flex-col gap-6 text-[#24140E]">
      {/* Intro banner with high-contrast readable text */}
      <div className="world-intro relative overflow-hidden rounded-3xl border-2 border-amber-400/80 p-6 sm:p-9 shadow-xl text-white">
        {/* Deep contrast gradient overlay on left side ensuring text is 100% crystal-clear and readable */}
        <div className="absolute inset-0 bg-gradient-to-r from-slate-950/92 via-slate-950/78 to-slate-900/25 z-0 pointer-events-none" />

        <div className="relative z-10 max-w-3xl">
          <div className="inline-flex items-center space-x-2 px-3.5 py-1.5 rounded-full bg-amber-400 text-slate-950 text-xs font-black uppercase tracking-wider mb-3.5 shadow-md border border-amber-300">
            <Compass className="w-3.5 h-3.5 text-[#E05615]" />
            <span>BAESP101 Learning Path • 15 Cities + La Gran Fiesta</span>
          </div>
          <h1 className="text-3xl sm:text-4xl md:text-5xl font-black text-white font-serif tracking-tight leading-tight drop-shadow-[0_2px_4px_rgba(0,0,0,0.8)]">
            Spain Traveler&apos;s Map (Mapa de España)
          </h1>
          <p className="mt-3 text-slate-100 text-sm sm:text-base leading-relaxed font-medium drop-shadow-[0_1px_2px_rgba(0,0,0,0.8)]">
            Explore the real geography of Spain in anime style. Start your route in <strong className="text-amber-300 font-black">Madrid</strong>, complete the 10 levels and boss mission of each region, and unlock the journey to <strong className="text-amber-300 font-black">La Gran Fiesta</strong> on the Mediterranean.
          </p>

          {/* Live User Progress & Economy Highlights */}
          <div className="flex flex-wrap items-center gap-2 mt-4 pt-1">
            <span className="px-3 py-1 rounded-full bg-white/15 backdrop-blur-md text-amber-200 border border-white/20 text-xs font-bold flex items-center space-x-1.5 shadow-sm">
              <Zap className="w-3.5 h-3.5 text-amber-300" />
              <span>{progress.stats.xp.toLocaleString()} XP</span>
            </span>
            <span className="px-3 py-1 rounded-full bg-white/15 backdrop-blur-md text-yellow-200 border border-white/20 text-xs font-bold flex items-center space-x-1.5 shadow-sm">
              <Coins className="w-3.5 h-3.5 text-yellow-300" />
              <span>{progress.stats.coins.toLocaleString()} Coins (Monedas)</span>
            </span>
            <span className="px-3 py-1 rounded-full bg-white/15 backdrop-blur-md text-emerald-200 border border-white/20 text-xs font-bold flex items-center space-x-1.5 shadow-sm">
              <Trophy className="w-3.5 h-3.5 text-emerald-300" />
              <span>{completedBossesCount} / 15 Bosses (Jefes)</span>
            </span>
            <span className="px-3 py-1 rounded-full bg-white/15 backdrop-blur-md text-sky-200 border border-white/20 text-xs font-bold flex items-center space-x-1.5 shadow-sm">
              <Flag className="w-3.5 h-3.5 text-sky-300" />
              <span>{progress.unlockedCityIds.length} / 15 Cities (Ciudades)</span>
            </span>
          </div>
        </div>
      </div>

      {/* Main Map Presentation */}
      <div className="rounded-3xl bg-white border-2 border-[#EADFCF] p-4 sm:p-6 shadow-sm relative overflow-hidden flex flex-col gap-4">
        {/* Map Header & Legend */}
        <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-[#EADFCF]">
          <div className="flex items-center space-x-2.5">
            <div className="w-9 h-9 rounded-xl bg-amber-50 text-amber-700 flex items-center justify-center border border-amber-300 shadow-xs">
              <MapPin className="w-4 h-4 text-[#E05615]" />
            </div>
            <div>
              <h2 className="text-base sm:text-lg font-black text-[#24140E] font-serif">
                Iberian Peninsula Route (Ruta Real)
              </h2>
              <p className="text-xs text-[#7A6B60] font-medium">15 cities connected across 5 syllabus modules</p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-xs font-bold">
            <span className="flex items-center space-x-1.5 text-emerald-800">
              <span className="w-2.5 h-2.5 rounded-full bg-emerald-500 shadow-xs" />
              <span>Completed (Superada)</span>
            </span>
            <span className="flex items-center space-x-1.5 text-[#C2410C]">
              <span className="relative flex h-2.5 w-2.5">
                <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-[#E05615] opacity-75" />
                <span className="relative inline-flex rounded-full h-2.5 w-2.5 bg-[#E05615]" />
              </span>
              <span>Current (Actual)</span>
            </span>
            <span className="flex items-center space-x-1.5 text-[#B45309]">
              <span className="w-2.5 h-2.5 rounded-full bg-amber-400 shadow-xs" />
              <span>Available (Disponible)</span>
            </span>
            <span className="flex items-center space-x-1.5 text-[#8C7A6B]">
              <span className="w-2.5 h-2.5 rounded-full bg-[#D5C7B7]" />
              <span>Locked (Bloqueada)</span>
            </span>
          </div>
        </div>

        {/* 5-Module Progression Strip */}
        <div className="grid grid-cols-2 sm:grid-cols-5 gap-2">
          {moduleSummaries.map(mod => {
            const isModuleComplete = mod.completed === mod.cities.length;
            const isModuleStarted = mod.unlocked > 0;
            return (
              <button
                key={mod.moduleIndex}
                type="button"
                onClick={() => {
                  const nextFilter = selectedModuleFilter === mod.moduleIndex ? 'all' : mod.moduleIndex;
                  setSelectedModuleFilter(nextFilter);
                  const firstTarget = mod.cities.find(c => progress.unlockedCityIds.includes(c.id)) || mod.cities[0];
                  if (firstTarget) setSelectedCityId(firstTarget.id);
                }}
                className={`px-3 py-2 rounded-2xl border text-left transition-all cursor-pointer ${
                  selectedModuleFilter === mod.moduleIndex
                    ? 'bg-[#FFF8EE] border-[#E05615] ring-2 ring-orange-200'
                    : isModuleComplete
                    ? 'bg-emerald-50/70 border-emerald-200 hover:border-emerald-300'
                    : isModuleStarted
                    ? 'bg-[#FAF7F2] border-[#EADFCF] hover:border-amber-300'
                    : 'bg-[#FAF7F2]/60 border-[#EADFCF] opacity-70'
                }`}
              >
                <div className="flex items-center justify-between text-[11px] font-black">
                  <span className="text-[#24140E]">Module {mod.moduleIndex}</span>
                  <span className={isModuleComplete ? 'text-emerald-700' : 'text-[#B45309]'}>
                    {mod.completed}/{mod.cities.length}
                  </span>
                </div>
                <div className="mt-1.5 h-1.5 w-full rounded-full bg-[#EADFCF] overflow-hidden">
                  <div
                    className={`h-full rounded-full transition-all duration-500 ${
                      isModuleComplete ? 'bg-emerald-500' : 'bg-[#E05615]'
                    }`}
                    style={{ width: `${(mod.completed / mod.cities.length) * 100}%` }}
                  />
                </div>
              </button>
            );
          })}
        </div>

        {/* 16:9 Realistic Anime RPG Map of Spain */}
        <div className="world-map-scene relative w-full aspect-[16/9] rounded-2xl border-4 border-amber-300/80 overflow-hidden shadow-2xl flex items-center justify-center select-none bg-sky-950">
          <img 
            src="/game-art/spain-anime-map.webp" 
            alt="Interactive adventure map of Spain showing 15 A1 Spanish learning cities" 
            width={1376}
            height={768}
            className="absolute inset-0 h-full w-full object-cover" 
            draggable={false} 
          />
          <div className="absolute inset-0 bg-gradient-to-t from-black/25 via-transparent to-sky-300/10 pointer-events-none" />

          {/* Connecting Travel Trails SVG */}
          <svg
            viewBox="0 0 100 100"
            preserveAspectRatio="none"
            className="absolute inset-0 w-full h-full pointer-events-none z-10"
          >
            <defs>
              <filter id="trailGlow" x="-20%" y="-20%" width="140%" height="140%">
                <feDropShadow dx="0" dy="1" stdDeviation="1" floodColor="#000000" floodOpacity="0.8" />
              </filter>
            </defs>
            {ALL_CITIES.map((city, idx) => {
              if (idx === ALL_CITIES.length - 1) return null;
              const nextCity = ALL_CITIES[idx + 1];
              const isUnlocked = progress.unlockedCityIds.includes(nextCity.id);
              return (
                <line
                  key={`line-${city.id}-${nextCity.id}`}
                  x1={city.coordinates.x}
                  y1={city.coordinates.y}
                  x2={nextCity.coordinates.x}
                  y2={nextCity.coordinates.y}
                  stroke={isUnlocked ? '#fef08a' : '#94a3b8'}
                  strokeWidth={isUnlocked ? '0.75' : '0.45'}
                  strokeDasharray={isUnlocked ? '1.2 0.8' : '0.8 1.2'}
                  strokeLinecap="round"
                  filter="url(#trailGlow)"
                  className={isUnlocked ? 'transition-all duration-700' : 'opacity-60'}
                />
              );
            })}

            {/* Sea Route from Valencia / Mediterranean coast to La Gran Fiesta */}
            <path
              d="M 68 55 Q 76 56 85 53.5"
              fill="none"
              stroke={all15BossesCompleted ? '#fbbf24' : '#cbd5e1'}
              strokeWidth={all15BossesCompleted ? '0.85' : '0.55'}
              strokeDasharray="1.2 0.8"
              strokeLinecap="round"
              filter="url(#trailGlow)"
              className={all15BossesCompleted ? 'opacity-95 transition-all duration-700' : 'opacity-65'}
            />
          </svg>

          {/* City Interactive Pins with Anti-Crowding Labels */}
          {ALL_CITIES.map(city => {
            const { isUnlocked, bossCompleted, isCurrent, completedLevelsCount } = getCityStatus(city.id);
            const isSelected = selectedCityInfo.id === city.id;
            const offset = CITY_LABEL_CONFIG[city.id] || { xOffset: '0px', yOffset: '24px' };
            const stateLabel = bossCompleted
              ? 'Superada'
              : isCurrent
              ? 'Actual'
              : isUnlocked
              ? 'Disponible'
              : 'Bloqueada';

            return (
              <div
                key={city.id}
                style={{
                  position: 'absolute',
                  left: `${city.coordinates.x}%`,
                  top: `${city.coordinates.y}%`,
                  transform: 'translate(-50%, -50%)'
                }}
                className={isSelected || isCurrent ? 'z-30' : 'z-20'}
              >
                <div className="relative flex items-center justify-center">
                  {/* Current frontier beacon */}
                  {isCurrent && (
                    <span
                      aria-hidden="true"
                      className="pointer-events-none absolute w-10 h-10 sm:w-12 sm:h-12 rounded-full bg-[#E05615]/45 animate-ping"
                    />
                  )}

                  {/* Pin Node Button */}
                  <button
                    type="button"
                    onClick={() => handleCityInteraction(city, true)}
                    onMouseEnter={() => {
                      setSelectedCityId(city.id);
                      if (isUnlocked) setLockedNotice(null);
                    }}
                    aria-label={`${city.name} — ${stateLabel} (${completedLevelsCount}/10 niveles)`}
                    aria-disabled={!isUnlocked}
                    className={`group relative flex items-center justify-center min-w-[32px] min-h-[32px] sm:min-w-[38px] sm:min-h-[38px] focus:outline-none transition-all duration-300 ${
                      !isUnlocked ? 'cursor-not-allowed opacity-75 grayscale-[25%]' : 'cursor-pointer hover:scale-120'
                    }`}
                    title={`${city.name} • ${stateLabel} (${completedLevelsCount}/10 niveles)`}
                  >
                    <div
                      className={`w-7 h-7 sm:w-9 sm:h-9 rounded-full flex items-center justify-center font-black text-xs sm:text-sm shadow-xl border-2 transition-all ${
                        bossCompleted
                          ? 'bg-gradient-to-tr from-emerald-600 to-teal-400 border-white text-white shadow-emerald-500/50'
                          : isCurrent
                          ? 'bg-gradient-to-tr from-[#E05615] via-amber-500 to-yellow-300 border-white text-white shadow-orange-500/70 ring-2 ring-amber-200'
                          : isUnlocked
                          ? 'bg-gradient-to-tr from-amber-400 to-yellow-300 border-white text-slate-950 font-black shadow-amber-500/60 ring-2 ring-amber-300/80'
                          : 'bg-slate-800/90 border-slate-500 text-slate-400 shadow-black/60'
                      } ${isSelected ? 'ring-4 ring-amber-300 scale-110' : ''}`}
                    >
                      {bossCompleted ? (
                        <CheckCircle2 className="w-3.5 h-3.5 sm:w-4 sm:h-4 text-white" />
                      ) : isUnlocked ? (
                        <span>{city.number}</span>
                      ) : (
                        <Lock className="w-3 h-3 text-slate-400" />
                      )}
                    </div>
                  </button>

                  {/* Anti-Crowding Label Pill (always visible on sm+; on mobile shown for selected/current/unlocked to avoid overlap) */}
                  <div
                    style={{
                      position: 'absolute',
                      transform: `translate(${offset.xOffset}, ${offset.yOffset})`
                    }}
                    className={`pointer-events-none px-2 py-0.5 rounded-full text-[9px] sm:text-[11px] font-black border shadow-lg whitespace-nowrap backdrop-blur-md transition-all ${
                      isSelected || isCurrent
                        ? 'inline-flex'
                        : isUnlocked
                        ? 'hidden sm:inline-flex'
                        : 'hidden md:inline-flex'
                    } ${
                      isSelected
                        ? 'bg-amber-400 text-slate-950 border-white scale-110 z-30'
                        : isCurrent
                        ? 'bg-[#E05615] text-white border-amber-200 z-25'
                        : isUnlocked
                        ? 'bg-slate-950/85 text-amber-200 border-amber-400/50'
                        : 'bg-slate-950/70 text-slate-300 border-slate-700/60'
                    }`}
                  >
                    {city.name}
                  </div>
                </div>
              </div>
            );
          })}

          {/* La Gran Fiesta Landmark on Balearic Islands */}
          <div
            style={{
              position: 'absolute',
              left: '85.0%',
              top: '53.5%',
              transform: 'translate(-50%, -50%)'
            }}
            className="z-30"
          >
            <div className="relative flex flex-col items-center">
              <button
                onClick={onOpenFestival}
                className="group relative flex items-center justify-center hover:scale-115 transition-transform"
                title="Assignments & Worksheets (Tareas y Pruebas)"
              >
                <div className="w-10 h-10 sm:w-12 sm:h-12 rounded-full bg-gradient-to-tr from-amber-300 via-orange-500 to-yellow-300 p-0.5 shadow-2xl glow-gold flex items-center justify-center border-2 border-white animate-pulse">
                  <div className="w-full h-full bg-[#7a1f26] rounded-full flex items-center justify-center text-xl sm:text-2xl">
                    📝
                  </div>
                </div>
              </button>
              
              <div className="mt-1.5 px-2.5 py-0.5 rounded-full bg-gradient-to-r from-amber-400 to-yellow-300 text-slate-950 font-black text-[9px] sm:text-[11px] shadow-lg border-2 border-white whitespace-nowrap pointer-events-none">
                Assignments
              </div>
            </div>
          </div>
        </div>

        {/* Selected City Quick Inspector Card */}
        <div className="p-5 rounded-3xl bg-[#FFF8EE] border-2 border-amber-300 shadow-sm flex flex-wrap items-center justify-between gap-4 text-[#24140E]">
          <div className="flex items-center space-x-4">
            <div className={`w-12 h-12 rounded-2xl flex items-center justify-center text-xl font-black shadow-xs border-2 shrink-0 ${
              activeStatus.bossCompleted
                ? 'bg-emerald-100 border-emerald-400 text-emerald-800'
                : activeStatus.isCurrent
                ? 'bg-[#E05615] border-amber-300 text-white'
                : activeStatus.isUnlocked
                ? 'bg-amber-100 border-amber-400 text-amber-900'
                : 'bg-[#EADFCF] border-[#D5C7B7] text-[#7A6B60]'
            }`}>
              {activeStatus.bossCompleted ? '✓' : selectedCityInfo.number}
            </div>

            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h3 className="text-lg sm:text-xl font-black text-[#24140E] font-serif">{selectedCityInfo.name}</h3>
                <span className={`text-[10px] px-2 py-0.5 rounded-full border font-black ${getModuleBadgeColor(selectedCityInfo.moduleIndex)}`}>
                  Módulo {selectedCityInfo.moduleIndex}
                </span>
                {activeStatus.isCurrent && (
                  <span className="text-[10px] px-2 py-0.5 rounded-full bg-[#E05615] text-white font-black uppercase tracking-wider">
                    Actual
                  </span>
                )}
                <span className="text-xs text-[#7A6B60] font-medium">• {selectedCityInfo.region}</span>
              </div>
              <p className="text-xs text-[#B45309] font-bold mt-0.5">
                🏛️ {selectedCityInfo.landmark}
              </p>
              <p className="text-xs text-[#6B584D] mt-0.5 font-medium">
                {activeStatus.completedLevelsCount} / 10 niveles completados • {activeStatus.bossCompleted ? '👑 Jefe superado' : '⚔️ Jefe pendiente'}
              </p>
              {lockedNotice && !activeStatus.isUnlocked && (
                <p role="status" className="text-xs text-[#C2410C] font-bold mt-1">
                  🔒 {lockedNotice}
                </p>
              )}
            </div>
          </div>

          <div className="flex items-center space-x-2">
            {activeStatus.isUnlocked ? (
                <button
                  type="button"
                  onClick={() => onSelectCity(selectedCityInfo.id)}
                  className="px-6 py-2.5 rounded-full bg-gradient-to-r from-[#E05615] via-[#EA580C] to-[#F3B33D] hover:from-[#C2410C] hover:to-[#E05615] text-white font-black text-sm shadow-md transition-transform hover:scale-105 active:scale-95 flex items-center space-x-2 cursor-pointer"
                >
                  <span>Explore {selectedCityInfo.name} (Explorar)</span>
                  <ArrowRight className="w-4 h-4" />
                </button>
              ) : (
                <div className="px-4 py-2 rounded-full bg-white border border-[#E0D5C7] text-[#7A6B60] text-xs font-bold flex items-center space-x-1.5 shadow-xs">
                  <Lock className="w-3.5 h-3.5 text-[#8C7A6B]" />
                  <span>Complete the previous city to unlock</span>
                </div>
            )}
          </div>
        </div>

        {/* Bottom Destination Banner */}
        <div className="p-4 sm:p-5 rounded-3xl bg-gradient-to-r from-[#FFF8EE] via-[#FFF3E8] to-[#FFE8D6] border-2 border-amber-300 flex flex-wrap items-center justify-between gap-3 shadow-sm text-[#24140E]">
          <div className="flex items-center space-x-3">
            <span className="text-2xl">📝</span>
            <div>
              <p className="text-sm sm:text-base font-black text-[#24140E] font-serif">
                {all15BossesCompleted
                  ? '¡La Gran Fiesta Desbloqueada! • Assignments & Final Milestone'
                  : 'Assignments & Worksheets (Tareas y Exámenes)'}
              </p>
              <p className="text-xs text-[#6B584D] font-medium">
                {all15BossesCompleted
                  ? 'You have completed all 15 cities! Check your active assignments and surprise tests.'
                  : `Progress: ${completedBossesCount} of 15 bosses defeated • ${15 - completedBossesCount} remaining to complete La Gran Fiesta.`}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onOpenFestival}
            className="px-6 py-2.5 rounded-full bg-gradient-to-r from-[#E05615] via-[#EA580C] to-[#F3B33D] hover:from-[#C2410C] hover:to-[#E05615] text-white font-black text-xs sm:text-sm shadow-md transition-all flex items-center space-x-1.5 cursor-pointer"
          >
            <span>Open Assignments</span>
            <ChevronRight className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* 15 Cities Chronological Itinerary Rail */}
      <div className="p-5 sm:p-6 rounded-3xl bg-white border-2 border-[#EADFCF] shadow-sm space-y-4 text-[#24140E]">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-base sm:text-lg font-black text-[#24140E] font-serif flex flex-wrap items-center gap-2">
            <span>Full Traveler Itinerary (15 Cities)</span>
            <span className="text-xs px-2.5 py-0.5 rounded-full bg-amber-100 text-[#B45309] border border-amber-300 font-black">
              {progress.unlockedCityIds.length} / 15 Unlocked
            </span>
          </h3>
          <div className="flex items-center gap-2">
            {selectedModuleFilter !== 'all' && (
              <button
                type="button"
                onClick={() => setSelectedModuleFilter('all')}
                className="text-xs px-2.5 py-1 rounded-full bg-[#FAF7F2] border border-[#EADFCF] text-[#E05615] font-bold hover:bg-[#F2ECE1] cursor-pointer"
              >
                Show All (15)
              </button>
            )}
            <span className="text-xs text-[#7A6B60] font-medium">Click any city to inspect or enter</span>
          </div>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-5 gap-3">
          {visibleRailCities.map(city => {
            const { isUnlocked, bossCompleted, isCurrent, completedLevelsCount } = getCityStatus(city.id);
            const isSelected = selectedCityInfo.id === city.id;
            return (
              <button
                key={city.id}
                type="button"
                onClick={() => handleCityInteraction(city, true)}
                aria-disabled={!isUnlocked}
                className={`p-3.5 rounded-2xl border-2 text-left transition-all flex flex-col justify-between ${
                  isSelected
                    ? 'bg-[#FFF8EE] border-[#E05615] ring-2 ring-orange-300/40 shadow-sm scale-102'
                    : isCurrent
                    ? 'bg-[#FFF8EE]/70 border-amber-400 hover:border-[#E05615] text-[#24140E] shadow-xs cursor-pointer'
                    : isUnlocked
                    ? 'bg-white hover:bg-[#FFFDF9] border-[#E8DFD5] hover:border-amber-400 text-[#24140E] shadow-xs cursor-pointer'
                    : 'bg-[#FAF7F2]/90 border-[#E0D5C7] text-[#8C7A6B] opacity-75 cursor-not-allowed'
                }`}
              >
                <div className="flex items-center justify-between mb-1.5">
                  <span className={`w-6 h-6 rounded-full flex items-center justify-center font-black text-xs ${
                    bossCompleted
                      ? 'bg-emerald-600 text-white'
                      : isCurrent
                      ? 'bg-[#E05615] text-white'
                      : isUnlocked
                      ? 'bg-amber-100 text-[#B45309] border border-amber-300'
                      : 'bg-[#EADFCF] text-[#7A6B60]'
                  }`}>
                    {bossCompleted ? '✓' : city.number}
                  </span>
                  <div className="flex items-center gap-1">
                    {isCurrent && (
                      <span className="text-[9px] px-1.5 py-0.2 rounded-full bg-[#E05615] text-white font-black">
                        Actual
                      </span>
                    )}
                    <span className={`text-[10px] px-1.5 py-0.2 rounded border font-black ${getModuleBadgeColor(city.moduleIndex)}`}>
                      M{city.moduleIndex}
                    </span>
                  </div>
                </div>
                <div>
                  <p className="text-xs font-black text-[#24140E] truncate font-serif">{city.name}</p>
                  <p className="text-[10px] text-[#7A6B60] truncate font-medium">{city.landmark.split('&')[0]}</p>
                </div>
                <div className="mt-2 pt-1.5 border-t border-[#F2ECE1] text-[10px] font-bold flex items-center justify-between text-[#B45309]">
                  <span>{completedLevelsCount}/10 niveles</span>
                  {!isUnlocked && <Lock className="w-3 h-3 text-[#8C7A6B]" />}
                </div>
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
};
