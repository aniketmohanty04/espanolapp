import React, { useState } from 'react';
import { useGame } from '../context/GameContext';
import { ALL_CITIES } from '../data/citiesData';
import {
  X,
  BookOpen,
  CheckCircle2,
  Circle,
  Lock,
  Trophy,
  ArrowRight
} from 'lucide-react';

interface StudyPlanModalProps {
  onClose: () => void;
  onGoToCity: (cityId: string) => void;
  onGoToFestival: () => void;
}

const MODULE_TITLES: Record<number, string> = {
  1: 'Module 1: Foundations, Greetings, Numbers & SER',
  2: 'Module 2: Space, Family, ESTAR vs SER & Regular Verbs',
  3: 'Module 3: Time, Weather, Likes (GUSTAR) & HAY',
  4: 'Module 4: Daily Routines, Reflexive Verbs & SABER',
  5: 'Module 5: Food, City Places, IR, QUERER & PODER',
};

export const StudyPlanModal: React.FC<StudyPlanModalProps> = ({
  onClose,
  onGoToCity,
  onGoToFestival
}) => {
  const { progress } = useGame();
  const [selectedModule, setSelectedModule] = useState<number | 'all'>('all');

  const moduleNumbers = [1, 2, 3, 4, 5];
  const visibleModules = selectedModule === 'all' ? moduleNumbers : [selectedModule];

  const totalCities = ALL_CITIES.length;
  const completedCitiesCount = ALL_CITIES.filter(
    c => Boolean(progress.completedBosses[c.id]?.passed)
  ).length;
  const totalLevels = ALL_CITIES.reduce((sum, c) => sum + c.levels.length, 0);
  const completedLevelsCount = ALL_CITIES.reduce(
    (sum, c) => sum + c.levels.filter(l => Boolean(progress.completedLevels[l.id])).length,
    0
  );

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-black/60 backdrop-blur-sm animate-fadeIn overflow-y-auto">
      <div className="relative w-full max-w-4xl bg-[#FAF7F2] border-2 border-[#EADFCF] rounded-3xl shadow-2xl overflow-hidden my-auto max-h-[90vh] flex flex-col text-[#24140E]">
        {/* Modal Header */}
        <div className="px-6 py-4 border-b border-[#EADFCF] flex items-center justify-between bg-white shrink-0">
          <div className="flex items-center space-x-3">
            <div className="w-10 h-10 rounded-2xl bg-emerald-50 text-emerald-700 flex items-center justify-center border border-emerald-300">
              <BookOpen className="w-5 h-5" />
            </div>
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-lg font-black text-[#24140E] font-serif">
                  Module Study Plan (Plan por Módulos)
                </h2>
                <span className="text-xs px-2.5 py-0.5 rounded-full bg-emerald-100 text-emerald-800 font-black border border-emerald-300">
                  {completedLevelsCount} / {totalLevels} Levels • {completedCitiesCount} / {totalCities} Cities
                </span>
              </div>
              <p className="text-xs text-[#7A6B60] font-medium">
                Topics are automatically checked off by the system as you complete levels and boss missions.
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Close (Cerrar)"
            className="p-2 rounded-xl bg-[#FAF7F2] text-[#6B584D] hover:text-[#24140E] hover:bg-[#F2ECE1] border border-[#EADFCF] transition-colors cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Module Filter Pills */}
        <div className="px-6 py-2.5 bg-[#F5EDE2] border-b border-[#EADFCF] flex flex-wrap items-center gap-1.5 text-xs font-bold shrink-0">
          <button
            type="button"
            onClick={() => setSelectedModule('all')}
            className={`px-3 py-1.5 rounded-full transition-colors cursor-pointer ${
              selectedModule === 'all'
                ? 'bg-[#E05615] text-white font-black shadow-xs'
                : 'bg-white text-[#7A6B60] border border-[#E0D5C7] hover:border-amber-400 hover:text-[#24140E]'
            }`}
          >
            All Modules (5)
          </button>
          {moduleNumbers.map(modNum => (
            <button
              key={modNum}
              type="button"
              onClick={() => setSelectedModule(modNum)}
              className={`px-3 py-1.5 rounded-full transition-colors cursor-pointer ${
                selectedModule === modNum
                  ? 'bg-[#E05615] text-white font-black shadow-xs'
                  : 'bg-white text-[#7A6B60] border border-[#E0D5C7] hover:border-amber-400 hover:text-[#24140E]'
              }`}
            >
              Module {modNum} (Módulo {modNum})
            </button>
          ))}
        </div>

        {/* Module-Wise Topics Covered (System-Tracked Only) */}
        <div className="p-5 sm:p-6 overflow-y-auto space-y-5 grow">
          {visibleModules.map(modNum => {
            const modCities = ALL_CITIES.filter(c => c.moduleIndex === modNum);
            const modBossesPassed = modCities.filter(c => Boolean(progress.completedBosses[c.id]?.passed)).length;

            return (
              <div
                key={modNum}
                className="rounded-2xl border-2 border-[#EADFCF] bg-white overflow-hidden shadow-xs"
              >
                {/* Module Header */}
                <div className="px-5 py-3.5 bg-[#FFF8EE] border-b border-[#EADFCF] flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h3 className="text-sm sm:text-base font-black text-[#24140E] font-serif">
                      {MODULE_TITLES[modNum] || `Module ${modNum}`}
                    </h3>
                    <p className="text-[11px] text-[#7A6B60] font-medium">
                      {modCities.map(c => c.name).join(' • ')}
                    </p>
                  </div>
                  <span
                    className={`text-xs px-2.5 py-1 rounded-full border font-black ${
                      modBossesPassed === modCities.length
                        ? 'bg-emerald-100 text-emerald-800 border-emerald-300'
                        : 'bg-amber-100 text-[#B45309] border-amber-300'
                    }`}
                  >
                    {modBossesPassed} / {modCities.length} Completed (Completado)
                  </span>
                </div>

                {/* Cities & Topics within Module */}
                <div className="divide-y divide-[#F2ECE1]">
                  {modCities.map(city => {
                    const isUnlocked = progress.unlockedCityIds.includes(city.id);
                    const bossPassed = Boolean(progress.completedBosses[city.id]?.passed);
                    const cityLevelsDone = city.levels.filter(l => Boolean(progress.completedLevels[l.id])).length;

                    return (
                      <div key={city.id} className="p-4 sm:p-5 space-y-3">
                        <div className="flex flex-wrap items-center justify-between gap-3">
                          <div className="flex items-center space-x-3">
                            <span
                              aria-label={bossPassed ? 'Completed (Completado)' : 'In progress or locked'}
                              className="shrink-0"
                            >
                              {bossPassed ? (
                                <CheckCircle2 className="w-5 h-5 text-emerald-600" />
                              ) : isUnlocked ? (
                                <Circle className="w-5 h-5 text-amber-500" />
                              ) : (
                                <Lock className="w-5 h-5 text-[#8C7A6B]" />
                              )}
                            </span>
                            <div>
                              <div className="flex flex-wrap items-center gap-2">
                                <span className="text-sm sm:text-base font-black text-[#24140E] font-serif">
                                  {city.number}. {city.name}
                                </span>
                                <span className="text-[11px] px-2 py-0.5 rounded-full bg-[#FAF7F2] border border-[#E0D5C7] text-[#6B584D] font-bold">
                                  {cityLevelsDone} / {city.levels.length} Levels • {bossPassed ? 'Boss Passed ✓' : 'Boss Pending'}
                                </span>
                              </div>
                              <p className="text-xs text-[#6B584D] mt-0.5">{city.moduleName}</p>
                            </div>
                          </div>

                          {isUnlocked ? (
                            <button
                              type="button"
                              onClick={() => {
                                onClose();
                                onGoToCity(city.id);
                              }}
                              className="px-4 py-1.5 rounded-full bg-[#FAF7F2] hover:bg-[#E05615] text-[#24140E] hover:text-white border border-[#E0D5C7] font-bold text-xs flex items-center space-x-1 transition-colors cursor-pointer"
                            >
                              <span>Go to {city.name}</span>
                              <ArrowRight className="w-3.5 h-3.5" />
                            </button>
                          ) : (
                            <span className="px-3 py-1 rounded-full bg-[#FAF7F2] border border-[#E0D5C7] text-[#8C7A6B] text-xs font-bold flex items-center space-x-1">
                              <Lock className="w-3 h-3" />
                              <span>Locked (Bloqueada)</span>
                            </span>
                          )}
                        </div>

                        {/* System-Checked Topics Grid */}
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 pl-8">
                          {city.levels.map(lvl => {
                            const lvlDone = Boolean(progress.completedLevels[lvl.id]);
                            return (
                              <div
                                key={lvl.id}
                                className={`px-3 py-1.5 rounded-xl border text-xs flex items-center space-x-2 ${
                                  lvlDone
                                    ? 'bg-emerald-50/70 border-emerald-200 text-emerald-900 font-semibold'
                                    : 'bg-[#FAF7F2]/70 border-[#EADFCF] text-[#6B584D]'
                                }`}
                              >
                                {lvlDone ? (
                                  <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                                ) : (
                                  <Circle className="w-3.5 h-3.5 text-[#D5C7B7] shrink-0" />
                                )}
                                <span className="truncate">
                                  L{lvl.levelNumber}: {lvl.title}
                                </span>
                              </div>
                            );
                          })}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            );
          })}

          {/* Final Milestone Card */}
          <div className="p-4 sm:p-5 rounded-2xl border-2 border-amber-300 bg-[#FFF8EE] flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center space-x-3">
              <Trophy className="w-6 h-6 text-[#E05615] shrink-0" />
              <div>
                <p className="text-sm font-black text-[#24140E] font-serif">
                  Final Milestone: Assignments &amp; La Gran Fiesta
                </p>
                <p className="text-xs text-[#6B584D]">
                  {completedCitiesCount === totalCities
                    ? 'All 15 cities completed! Proceed to Assignments & Final Assessment.'
                    : `${completedCitiesCount} / ${totalCities} cities completed across all 5 modules.`}
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => {
                onClose();
                onGoToFestival();
              }}
              className="px-4 py-2 rounded-full bg-gradient-to-r from-[#E05615] via-[#EA580C] to-[#F3B33D] hover:from-[#C2410C] hover:to-[#E05615] text-white font-black text-xs flex items-center space-x-1 shadow-sm cursor-pointer"
            >
              <span>Open Assignments</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
