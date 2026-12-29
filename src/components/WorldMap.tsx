import { cityComplete, nextCityToStudy } from '../utils/courseProgress';
import React, { useEffect, useRef, useState } from 'react';
import { useGame } from '../context/GameContext';
import { ALL_CITIES } from '../data/citiesData';
import { City } from '../types';
import {
  Lock,
  CheckCircle2,
  MapPin,
  ClipboardList,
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
  madrid: { xOffset: '52px', yOffset: '0px' },
  toledo: { xOffset: '50px', yOffset: '0px' },
  salamanca: { xOffset: '-64px', yOffset: '0px' },
  segovia: { xOffset: '0px', yOffset: '-32px' },
  sevilla: { xOffset: '-54px', yOffset: '4px' },
  granada: { xOffset: '56px', yOffset: '4px' },
  cordoba: { xOffset: '0px', yOffset: '-32px' },
  malaga: { xOffset: '0px', yOffset: '32px' },
  cadiz: { xOffset: '-52px', yOffset: '14px' },
  valencia: { xOffset: '56px', yOffset: '0px' },
  barcelona: { xOffset: '60px', yOffset: '0px' },
  zaragoza: { xOffset: '-58px', yOffset: '0px' },
  bilbao: { xOffset: '-50px', yOffset: '-16px' },
  'san-sebastian': { xOffset: '62px', yOffset: '-14px' },
  santiago: { xOffset: '0px', yOffset: '-32px' }
};

export const WorldMap: React.FC<WorldMapProps> = ({ onSelectCity, onOpenFestival }) => {
  const { progress } = useGame();

  const currentCity = nextCityToStudy(ALL_CITIES, progress) ?? ALL_CITIES[0];
  const unlockedCount = ALL_CITIES.filter(c => progress.unlockedCityIds.includes(c.id)).length;

  const [selectedCityId, setSelectedCityId] = useState<string>(currentCity.id);
  const [lockedNotice, setLockedNotice] = useState<string | null>(null);
  const [selectedModuleFilter, setSelectedModuleFilter] = useState<number | 'all'>('all');
  const scrollRef = useRef<HTMLDivElement>(null);
  const lastAutoCityRef = useRef<string>(currentCity.id);

  // Keep the next stop in view on small screens without scrolling the page.
  useEffect(() => {
    const el = scrollRef.current;
    if (el) el.scrollLeft = el.scrollWidth * currentCity.coordinates.x / 100 - el.clientWidth / 2;
  }, [currentCity.id, currentCity.coordinates.x]);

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
    const city = ALL_CITIES.find(c => c.id === cityId);
    const bossCompleted = Boolean(city && cityComplete(city, progress));
    const isCurrent = cityId === currentCity.id && !bossCompleted && isUnlocked;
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
          ? `Completa ${prevCity.name} (${prevCity.levels.length} niveles + Jefe) para desbloquear ${city.name}.`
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
    const completed = cities.filter(c => cityComplete(c, progress)).length;
    const unlocked = cities.filter(c => progress.unlockedCityIds.includes(c.id)).length;
    return { moduleIndex, cities, completed, unlocked };
  });

  const activeStatus = getCityStatus(selectedCityInfo.id);
  const visibleRailCities = selectedModuleFilter === 'all'
    ? ALL_CITIES
    : ALL_CITIES.filter(c => c.moduleIndex === selectedModuleFilter);

  return (
    <div className="w-full min-w-0 min-h-[calc(100vh-68px)] p-4 sm:p-6 max-w-7xl mx-auto flex flex-col gap-6 text-(--ink)">
      <section className="map-intro" aria-labelledby="map-title">
        <div>
          <p className="course-label"><Compass size={17} /> Spanish A1 <span /> {ALL_CITIES.length} cities</p>
          <h1 id="map-title">Explore Spain</h1>
          <p className="trip-copy">Start in Madrid. Finish each city’s lessons and boss mission to unlock the next stop on your way to <strong>La Gran Fiesta</strong>.</p>
          <ul className="map-totals">
            <li><Zap />{progress.stats.xp.toLocaleString()} XP</li>
            <li><Coins />{progress.stats.coins.toLocaleString()} Coins (Monedas)</li>
            <li><Trophy />{completedBossesCount} / {ALL_CITIES.length} Bosses (Jefes)</li>
            <li><Flag />{unlockedCount} / {ALL_CITIES.length} Cities (Ciudades)</li>
          </ul>
        </div>
        <img src="/game-art/postcard-barcelona.webp" alt="" />
      </section>

      {/* Main Map Presentation */}
      <div className="map-board min-w-0 relative flex flex-col gap-4">
        {/* Map Header & Legend */}
        <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-(--line)">
          <div className="flex items-center space-x-2.5">
            <div className="w-9 h-9 rounded-xl bg-[#eef6fa] text-(--sea) flex items-center justify-center border border-[#c8d5d9] shadow-xs">
              <MapPin className="w-4 h-4 text-(--accent)" />
            </div>
            <div>
              <h2 className="text-base sm:text-lg font-black text-(--ink) font-serif">
                Your route through Spain
              </h2>
              <p className="text-xs text-(--muted) font-medium">{ALL_CITIES.length} cities connected across 5 syllabus modules</p>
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
            <span className="flex items-center space-x-1.5 text-(--sea)">
              <span className="w-2.5 h-2.5 rounded-full bg-(--sea) shadow-xs" />
              <span>Available (Disponible)</span>
            </span>
            <span className="flex items-center space-x-1.5 text-(--muted)">
              <span className="w-2.5 h-2.5 rounded-full bg-[#a2b7bd]" />
              <span>Locked (Bloqueada)</span>
            </span>
          </div>
        </div>

        {/* 5-Module Progression Strip */}
        <div className="map-modules grid gap-2">
          {moduleSummaries.map(mod => {
            const isModuleComplete = mod.completed === mod.cities.length;
            const isModuleStarted = mod.unlocked > 0;
            return (
              <button
                key={mod.moduleIndex}
                aria-pressed={selectedModuleFilter === mod.moduleIndex}
                type="button"
                onClick={() => {
                  const nextFilter = selectedModuleFilter === mod.moduleIndex ? 'all' : mod.moduleIndex;
                  setSelectedModuleFilter(nextFilter);
                  setLockedNotice(null);
                  const firstTarget = nextCityToStudy(mod.cities, progress) || mod.cities[0];
                  if (firstTarget) setSelectedCityId(firstTarget.id);
                }}
                className={`px-3 py-2 rounded-2xl border text-left transition-all cursor-pointer ${
                  selectedModuleFilter === mod.moduleIndex
                    ? 'bg-[#FFF8EE] border-[#E05615] ring-2 ring-orange-200'
                    : isModuleComplete
                    ? 'bg-emerald-50/70 border-emerald-200 hover:border-emerald-300'
                    : isModuleStarted
                    ? 'bg-[#FAF7F2] border-(--line) hover:border-amber-300'
                    : 'bg-[#FAF7F2]/60 border-(--line) opacity-70'
                }`}
              >
                <div className="flex items-center justify-between text-[11px] font-black">
                  <span className="text-(--ink)">Module {mod.moduleIndex}</span>
                  <span className={isModuleComplete ? 'text-emerald-700' : 'text-(--sea)'}>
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

        <div ref={scrollRef} className="map-scroll" role="region" aria-label="Spain map" tabIndex={0}>
        <div className="world-map-scene relative w-full aspect-[16/9] rounded-2xl overflow-hidden flex items-center justify-center select-none">
          <img 
            src="/game-art/spain-route.svg"
            alt=""
            width={1000}
            height={563}
            className="absolute inset-0 h-full w-full object-cover" 
            draggable={false} 
          />
          {/* Connecting Travel Trails SVG */}
          <svg
            viewBox="0 0 100 100"
            preserveAspectRatio="none"
            className="absolute inset-0 w-full h-full pointer-events-none z-10"
          >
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
                  stroke={isUnlocked ? '#c93d17' : '#608395'}
                  strokeWidth={isUnlocked ? '0.49' : '0.27'}
                  strokeDasharray={isUnlocked ? '1.2 0.8' : '0.8 1.2'}
                  strokeLinecap="round"

                  className={isUnlocked ? 'transition-all duration-700' : 'opacity-60'}
                />
              );
            })}

            {/* Sea Route from Valencia / Mediterranean coast to La Gran Fiesta */}
            <path
              d="M 68 55 Q 76 56 85 53.5"
              fill="none"
              stroke={all15BossesCompleted ? '#c93d17' : '#07699e'}
              strokeWidth={all15BossesCompleted ? '0.49' : '0.27'}
              strokeDasharray="1.2 0.8"
              strokeLinecap="round"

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
                      className="pointer-events-none absolute w-10 h-10 sm:w-12 sm:h-12 rounded-full bg-(--accent)/20"
                    />
                  )}

                  {/* Pin Node Button */}
                  <button
                    type="button"
                    onClick={() => handleCityInteraction(city, true)}
                    onMouseEnter={() => {
                      setSelectedCityId(city.id);
                      if (selectedCityId !== city.id) setLockedNotice(null);
                    }}
                    aria-label={`${city.name} — ${stateLabel} (${completedLevelsCount}/${city.levels.length} niveles)`}
                    aria-description={isUnlocked ? 'Open city' : 'Show unlock requirements'}
                    className={`group relative flex items-center justify-center min-w-[32px] min-h-[32px] sm:min-w-[38px] sm:min-h-[38px] focus:outline-none transition-all duration-300 ${
                      !isUnlocked ? 'cursor-help ' : 'cursor-pointer hover:scale-120'
                    }`}
                    title={`${city.name} • ${stateLabel} (${completedLevelsCount}/${city.levels.length} niveles)`}
                  >
                    <div
                      className={`w-7 h-7 sm:w-9 sm:h-9 rounded-full flex items-center justify-center font-black text-xs sm:text-sm shadow-md border-2 transition-all ${
                        bossCompleted
                          ? 'bg-emerald-700 border-white text-white'
                          : isCurrent
                          ? 'bg-(--accent) border-white text-white'
                          : isUnlocked
                          ? 'bg-(--sea) border-white text-white'
                          : 'bg-(--paper) border-[#a2b7bd] text-(--ink)'
                      } ${isSelected ? 'ring-2 ring-(--ink) scale-105' : ''}`}
                    >
                      {bossCompleted ? (
                        <CheckCircle2 className="w-3.5 h-3.5 sm:w-4 sm:h-4 text-white" />
                      ) : isUnlocked ? (
                        <span>{city.number}</span>
                      ) : (
                        <Lock className="w-3.5 h-3.5" />
                      )}
                    </div>
                  </button>

                  {/* Anti-Crowding Label Pill (always visible on sm+; on mobile shown for selected/current/unlocked to avoid overlap) */}
                  <div
                    style={{
                      position: 'absolute',
                      transform: `translate(${offset.xOffset}, ${offset.yOffset})`
                    }}
                    className={`pointer-events-none px-2 py-0.5 rounded-full text-[9px] sm:text-[11px] font-black border shadow-xs whitespace-nowrap transition-all ${
                      isSelected || isCurrent
                        ? 'inline-flex'
                        : isUnlocked
                        ? 'hidden sm:inline-flex'
                        : 'hidden md:inline-flex'
                    } ${
                      isSelected
                        ? 'bg-(--ink) text-white border-white z-30'
                        : isCurrent
                        ? 'bg-(--accent) text-white border-white z-25'
                        : isUnlocked
                        ? 'bg-(--sea) text-white border-white'
                        : 'bg-(--paper) text-(--ink) border-[#c8d5d9]'
                    }`}
                  >
                    {city.name}
                  </div>
                </div>
              </div>
            );
          })}

          {/* Assignments on the Balearic Islands */}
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
                aria-label="Assignments and worksheets"
                className="group relative flex items-center justify-center hover:scale-115 transition-transform"
                title="Assignments & Worksheets (Tareas y Pruebas)"
              >
                <span className="grid place-items-center size-10 rounded-full bg-(--ink) text-white border-2 border-white shadow-md">
                  <ClipboardList size={19} />
                </span>
              </button>
              <div className="mt-1 px-2 py-0.5 rounded-full bg-(--ink) text-white font-bold text-[11px] pointer-events-none">
                Assignments
              </div>
            </div>
          </div>
        </div>

        </div>
        {/* Selected City Quick Inspector Card */}
        <div className="p-5 rounded-2xl bg-[#eef6fa] flex flex-wrap items-center justify-between gap-4 text-(--ink)">
          <div className="flex items-center space-x-4">
            <div className={`w-12 h-12 rounded-2xl flex items-center justify-center text-xl font-black shadow-xs border-2 shrink-0 ${
              activeStatus.bossCompleted
                ? 'bg-emerald-100 border-emerald-400 text-emerald-800'
                : activeStatus.isCurrent
                ? 'bg-[#E05615] border-amber-300 text-white'
                : activeStatus.isUnlocked
                ? 'bg-amber-100 border-amber-400 text-amber-900'
                : 'bg-[#EADFCF] border-[#D5C7B7] text-(--muted)'
            }`}>
              {activeStatus.bossCompleted ? '✓' : selectedCityInfo.number}
            </div>

            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h3 className="text-lg sm:text-xl font-black text-(--ink) font-serif">{selectedCityInfo.name}</h3>
                <span className={`text-[10px] px-2 py-0.5 rounded-full border font-black ${getModuleBadgeColor(selectedCityInfo.moduleIndex)}`}>
                  Módulo {selectedCityInfo.moduleIndex}
                </span>
                {activeStatus.isCurrent && (
                  <span className="text-[10px] px-2 py-0.5 rounded-full bg-[#E05615] text-white font-black uppercase tracking-wider">
                    Actual
                  </span>
                )}
                <span className="text-xs text-(--muted) font-medium">• {selectedCityInfo.region}</span>
              </div>
              <p className="text-xs text-(--sea) font-bold mt-0.5">
                🏛️ {selectedCityInfo.landmark}
              </p>
              <p className="text-xs text-[#6B584D] mt-0.5 font-medium">
                {activeStatus.completedLevelsCount} / {selectedCityInfo.levels.length} niveles completados • {activeStatus.bossCompleted ? '👑 Jefe superado' : '⚔️ Jefe pendiente'}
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
                  className="px-6 py-2.5 rounded-full bg-(--accent) hover:bg-[#a33114] text-white font-black text-sm shadow-md transition-transform hover:scale-105 active:scale-95 flex items-center space-x-2 cursor-pointer"
                >
                  <span>Explore {selectedCityInfo.name} (Explorar)</span>
                  <ArrowRight className="w-4 h-4" />
                </button>
              ) : (
                <div className="px-4 py-2 rounded-full bg-white border border-[#E0D5C7] text-(--muted) text-xs font-bold flex items-center space-x-1.5 shadow-xs">
                  <Lock className="w-3.5 h-3.5 text-[#665548]" />
                  <span>Complete the previous city to unlock</span>
                </div>
            )}
          </div>
        </div>

        {/* Bottom Destination Banner */}
        <div className="p-4 sm:p-5 rounded-3xl bg-(--paper) border border-(--line) flex flex-wrap items-center justify-between gap-3 shadow-sm text-(--ink)">
          <div className="flex items-center space-x-3">
            <span className="text-2xl">📝</span>
            <div>
              <p className="text-sm sm:text-base font-black text-(--ink) font-serif">
                {all15BossesCompleted
                  ? '¡La Gran Fiesta Desbloqueada! • Assignments & Final Milestone'
                  : 'Assignments & Worksheets (Tareas y Exámenes)'}
              </p>
              <p className="text-xs text-[#6B584D] font-medium">
                {all15BossesCompleted
                  ? `You have completed all ${ALL_CITIES.length} cities! Check your active assignments and surprise tests.`
                  : `Progress: ${completedBossesCount} of ${ALL_CITIES.length} bosses defeated • ${ALL_CITIES.length - completedBossesCount} remaining to complete La Gran Fiesta.`}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onOpenFestival}
            className="px-6 py-2.5 rounded-full bg-(--accent) hover:bg-[#a33114] text-white font-black text-xs sm:text-sm shadow-md transition-all flex items-center space-x-1.5 cursor-pointer"
          >
            <span>Open Assignments</span>
            <ChevronRight className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* 15 Cities Chronological Itinerary Rail */}
      <div className="p-5 sm:p-6 rounded-3xl bg-white border-2 border-(--line) shadow-sm space-y-4 text-(--ink)">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-base sm:text-lg font-black text-(--ink) font-serif flex flex-wrap items-center gap-2">
            <span>Full Traveler Itinerary ({ALL_CITIES.length} Cities)</span>
            <span className="text-xs px-2.5 py-0.5 rounded-full bg-amber-100 text-(--sea) border border-amber-300 font-black">
              {unlockedCount} / {ALL_CITIES.length} Unlocked
            </span>
          </h3>
          <div className="flex items-center gap-2">
            {selectedModuleFilter !== 'all' && (
              <button
                type="button"
                onClick={() => setSelectedModuleFilter('all')}
                className="text-xs px-2.5 py-1 rounded-full bg-[#FAF7F2] border border-(--line) text-(--accent) font-bold hover:bg-[#F2ECE1] cursor-pointer"
              >
                Show All ({ALL_CITIES.length})
              </button>
            )}
            <span className="text-xs text-(--muted) font-medium">Click any city to inspect or enter</span>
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
                aria-description={isUnlocked ? 'Open city' : 'Show unlock requirements'}
                className={`p-3.5 rounded-2xl border-2 text-left transition-all flex flex-col justify-between ${
                  isSelected
                    ? 'bg-[#FFF8EE] border-[#E05615] ring-2 ring-orange-300/40 shadow-sm scale-102'
                    : isCurrent
                    ? 'bg-[#FFF8EE]/70 border-amber-400 hover:border-[#E05615] text-(--ink) shadow-xs cursor-pointer'
                    : isUnlocked
                    ? 'bg-white hover:bg-[#FFFDF9] border-[#E8DFD5] hover:border-amber-400 text-(--ink) shadow-xs cursor-pointer'
                    : 'bg-[#FAF7F2]/90 border-[#E0D5C7] text-[#665548] cursor-help'
                }`}
              >
                <div className="flex items-center justify-between mb-1.5">
                  <span className={`w-6 h-6 rounded-full flex items-center justify-center font-black text-xs ${
                    bossCompleted
                      ? 'bg-emerald-600 text-white'
                      : isCurrent
                      ? 'bg-[#E05615] text-white'
                      : isUnlocked
                      ? 'bg-amber-100 text-(--sea) border border-amber-300'
                      : 'bg-[#EADFCF] text-[#37465a]'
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
                  <p className="text-xs font-black text-(--ink) truncate font-serif">{city.name}</p>
                  <p className="text-[10px] text-(--muted) truncate font-medium">{city.landmark.split('&')[0]}</p>
                </div>
                <div className="mt-2 pt-1.5 border-t border-[#F2ECE1] text-[10px] font-bold flex items-center justify-between text-(--sea)">
                  <span>{completedLevelsCount}/{city.levels.length} niveles</span>
                  {!isUnlocked && <Lock className="w-3 h-3 text-[#665548]" />}
                </div>
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
};
