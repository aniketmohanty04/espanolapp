import { useDialogFocus } from '../hooks/useDialogFocus';
import React, { useState } from 'react';
import { useGame, useLifeCountdown } from '../context/GameContext';
import { PlayerAvatar } from './PlayerAvatar';
import { 
  Coins, 
  Sparkles,
  Map as MapIcon, 
  BookOpen, 
  Calendar, 
  Award, 
  Trophy, 
  ClipboardList, 
  Settings, 
  Menu,
  X,
  ChevronRight,
  MessagesSquare,
  Home,
  LogOut,
  Heart,
} from 'lucide-react';
import { formatLifeTimer } from './OutOfLivesModal';
import { ALL_CITIES } from '../data/citiesCore';

interface NavbarProps {
  onSignOut: () => void;
  onOpenHub?: () => void;
  onOpenMap: () => void;
  onOpenNotebook: () => void;
  onOpenStudyPlan: () => void;
  onOpenSyllabus: () => void;
  onOpenAchievements: () => void;
  onOpenSettings: () => void;
  onOpenFestival: () => void;
  onOpenLivesModal?: () => void;
}

export const Navbar: React.FC<NavbarProps> = ({
  onSignOut,
  onOpenHub,
  onOpenMap,
  onOpenNotebook,
  onOpenStudyPlan,
  onOpenSyllabus,
  onOpenAchievements,
  onOpenSettings,
  onOpenFestival,
  onOpenLivesModal
}) => {
  const { progress, currentUserEmail, setIsChatbotOpen } = useGame();
  const secondsUntilNextLife = useLifeCountdown();
  const [drawerOpen, setDrawerOpen] = useState(false);

  const panel = useDialogFocus(drawerOpen);
  const mistakeCount = Object.values(progress.incorrectQuestions).filter(q => !q.mastered).length;
  const playerName = (progress.profile?.displayName && progress.profile.displayName !== 'Viajero' && progress.profile.displayName !== 'years')
    ? progress.profile.displayName
    : (progress.profile?.character?.name && progress.profile.character.name !== 'Alex' && progress.profile.character.name !== 'Viajero' && progress.profile.character.name !== 'years')
    ? progress.profile.character.name
    : currentUserEmail
    ? currentUserEmail.split('@')[0]
    : progress.profile?.displayName || 'Aventurero';
  const totalLevelsAll = ALL_CITIES.reduce((sum, city) => sum + city.levels.length, 0);
  const completedLevelsCount = ALL_CITIES.reduce(
    (sum, city) => sum + city.levels.filter(l => Boolean(progress.completedLevels[l.id])).length,
    0
  );
  const remainingLevelsCount = Math.max(0, totalLevelsAll - completedLevelsCount);
  const overallProgressPercent = totalLevelsAll > 0
    ? completedLevelsCount === totalLevelsAll ? 100 : Math.min(99, Math.round((completedLevelsCount / totalLevelsAll) * 100))
    : 0;

  const handleNavClick = (callback: () => void) => {
    callback();
    setDrawerOpen(false);
  };

  return (
    <>
      {/* Top Game HUD in Warm Editorial Cream Palette */}
      <header className="trip-nav sticky top-0 z-40 px-3 sm:px-6 py-3">
        <div className="max-w-7xl mx-auto flex items-center justify-between gap-2 sm:gap-4">
          
          {/* Left: Brand Logo & Compass */}
          <div className="flex items-center space-x-2 sm:space-x-3">
            <button
              onClick={onOpenHub || onOpenMap}
              className="aventura-brand" aria-label="Aventura Española home"
              title="Go to Home"
            >
              <img src="/favicon.svg" width="42" height="40" alt="" />
              <span translate="no">Aventura Española</span>
            </button>

            {/* Quick Navigation Buttons */}
            <div className="trip-nav-links hidden xl:flex items-center pl-2">
              {onOpenHub && (
                <>
                  <button
                    onClick={onOpenHub}
                    className="flex items-center space-x-1 px-3 py-1.5 rounded-full bg-white hover:bg-[#F2ECE1] text-[#24140E] text-xs font-bold border border-[#E0D5C7] transition-all shadow-xs"
                    title="Home / Journey Hub (Inicio)"
                  >
                    <Home className="w-3.5 h-3.5 text-[#E05615]" />
                    <span>Home</span>
                  </button>

                  <button
                    onClick={() => setIsChatbotOpen(true)}
                    className="flex items-center space-x-1.5 px-3 py-1.5 rounded-full bg-emerald-50 hover:bg-emerald-100 text-emerald-900 border border-emerald-300 text-xs font-bold transition-all shadow-xs cursor-pointer"
                    title="Ask Camino AI (Your Spanish Teacher / Profesor de Español)"
                  >
                    <MessagesSquare size={16} />
                    <span>Camino AI</span>
                  </button>
                </>
              )}

              <a
                href="/map"
                onClick={(e) => {
                  e.preventDefault();
                  onOpenMap();
                }}
                className="flex items-center space-x-1 px-3 py-1.5 rounded-full bg-white hover:bg-[#F2ECE1] text-[#24140E] text-xs font-bold border border-[#E0D5C7] transition-all shadow-xs"
                title="Spain Map (Mapa de España)"
              >
                <MapIcon className="w-3.5 h-3.5 text-[#E05615]" />
                <span>Map</span>
              </a>

              <a
                href="/quiz"
                onClick={(e) => {
                  e.preventDefault();
                  onOpenFestival();
                }}
                className="flex items-center space-x-1 px-3 py-1.5 rounded-full bg-gradient-to-r from-[#E05615] to-[#EA580C] text-white text-xs font-black shadow-xs hover:scale-105 transition-transform"
                title="Assignments, Worksheets & Surprise Tests (Tareas)"
              >
                <ClipboardList className="w-3.5 h-3.5 text-amber-200" />
                <span>Assignments</span>
              </a>

              <a
                href="/learn?view=syllabus"
                onClick={(e) => {
                  e.preventDefault();
                  onOpenSyllabus();
                }}
                className="flex items-center space-x-1 px-3 py-1.5 rounded-full bg-white hover:bg-[#F2ECE1] text-[#24140E] text-xs font-bold border border-[#E0D5C7] transition-all shadow-xs"
                title="BAESP101 A1 Syllabus (Sílabo)"
              >
                <BookOpen className="w-3.5 h-3.5 text-[#E05615]" />
                <span>Syllabus</span>
              </a>
            </div>
          </div>

          {/* Right: Stats and User Profile */}
          <div className="trip-stats">
            
            {/* Coins Badge */}
            <div className="flex items-center space-x-1.5 px-3 py-1.5 rounded-full bg-white border border-[#E8DFD5] shadow-xs text-[#24140E]" title="Coins (Monedas de oro)">
              <Coins size={17} color="#b87503" />
              <span>{progress.stats.coins.toLocaleString()}</span>
              <span className="text-[10px] text-[#8C7A6B] hidden sm:inline font-bold">Coins</span>
            </div>

            {/* XP Badge */}
            <div className="flex items-center space-x-1.5 px-3 py-1.5 rounded-full bg-white border border-[#E8DFD5] shadow-xs text-[#2563EB]" title="Experience Points (Puntos de experiencia)">
              <Sparkles className="w-4 h-4 text-[#38BDF8] fill-[#38BDF8]" />
              <span>{progress.stats.xp.toLocaleString()} XP</span>
            </div>

            {/* Lives / Hearts Badge */}
            <button
              onClick={onOpenLivesModal}
              className={`flex items-center space-x-1.5 px-3 py-1.5 rounded-full border shadow-xs text-xs font-black transition-all hover:scale-105 active:scale-95 cursor-pointer ${
                (progress.stats.lives ?? 3) === 0 
                  ? 'border-rose-400 bg-rose-50 text-rose-700 animate-pulse' 
                  : 'bg-white hover:bg-rose-50/50 border-[#E8DFD5] text-rose-700'
              }`} 
              title={(progress.stats.lives ?? 3) < 3 && secondsUntilNextLife ? `Lives: ${progress.stats.lives}/3 (Next free life in ${formatLifeTimer(secondsUntilNextLife)}). Click to refill.` : `Lives: ${progress.stats.lives}/3 (Vidas). Click to refill.`}
            >
              <Heart className={`w-4 h-4 fill-rose-500 text-rose-500 ${(progress.stats.lives ?? 3) > 0 ? 'animate-pulse' : 'opacity-40'}`} />
              <span>{progress.stats.lives ?? 3}/3</span>
              {(progress.stats.lives ?? 3) < 3 && secondsUntilNextLife && (
                <span className="text-[10px] text-slate-500 font-mono hidden md:inline ml-0.5">
                  ⏱️ {formatLifeTimer(secondsUntilNextLife)}
                </span>
              )}
            </button>

            {/* Traveler Avatar Badge */}
            <div
              className="flex items-center space-x-1.5 focus:outline-none"
              title={`Adventurer: ${playerName}`}
            >
              <PlayerAvatar character={progress.profile?.character} size={28} />
              <span className="font-bold text-[#24140E] text-xs hidden lg:inline max-w-[90px] truncate">
                {playerName}
              </span>
            </div>

            {/* Menu / Drawer Toggle */}
            <button
              onClick={() => setDrawerOpen(true)}
              className="trip-menu relative flex items-center justify-center p-3 rounded-full text-white transition-all active:scale-95"
              aria-expanded={drawerOpen} aria-haspopup="dialog" aria-label="Open tools and menu" title="Open tools & drawer"
            >
              <Menu className="w-4 h-4" />
              {mistakeCount > 0 && (
                <span className="absolute -top-1.5 -right-1.5 px-1.5 py-0.2 bg-[#E05615] text-white text-[10px] font-black rounded-full animate-bounce shadow">
                  {mistakeCount}
                </span>
              )}
            </button>
          </div>
        </div>
      </header>

      {/* Slide-out Game Drawer / Pause Menu */}
      {drawerOpen && (
        <div className="fixed inset-0 z-50 overflow-hidden animate-fadeIn">
          {/* Backdrop */}
          <div 
            onClick={() => setDrawerOpen(false)}
            className="absolute inset-0 bg-black/50 backdrop-blur-xs transition-opacity"
          />

          {/* Drawer Panel */}
          <div ref={panel} role="dialog" aria-modal="true" aria-label="Travel menu" className="absolute top-0 right-0 bottom-0 w-84 max-w-[88vw] bg-[#FAF7F2] border-l-2 border-[#EADFCF] shadow-2xl flex flex-col justify-between overflow-y-auto animate-slideInRight text-[#24140E]">
            
            {/* Drawer Header & Profile Card */}
            <div className="p-5 border-b border-[#EADFCF] space-y-4 bg-white">
              <div className="flex items-center justify-between">
                <span className="text-xs font-black tracking-wider uppercase text-[#E05615] flex items-center space-x-1.5 font-serif">
                  <Sparkles className="w-3.5 h-3.5" />
                  <span>Travel Notebook</span>
                </span>
                <button
                  data-dismiss aria-label="Close menu"
                  onClick={() => setDrawerOpen(false)}
                  className="p-1.5 rounded-xl bg-[#FAF7F2] text-[#6B584D] hover:text-[#24140E] hover:bg-[#F2ECE1] border border-[#EADFCF] transition-colors"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>

              {/* Traveler Card */}
              <div className="flex items-center space-x-3.5 p-3.5 rounded-2xl bg-[#FFF8EE] border-2 border-amber-300 shadow-xs">
                <PlayerAvatar character={progress.profile?.character} size={46} />
                <div className="flex-1 min-w-0">
                  <div className="flex items-center justify-between gap-1">
                    <h3 className="text-sm font-black text-[#24140E] truncate font-serif">{playerName}</h3>
                    {currentUserEmail ? (
                      <span className="text-[9px] px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800 font-black border border-emerald-300 shrink-0">
                        Active Account
                      </span>
                    ) : (
                      <span className="text-[9px] px-2 py-0.5 rounded-full bg-amber-100 text-amber-800 font-bold border border-amber-300 shrink-0">
                        Guest
                      </span>
                    )}
                  </div>
                  {currentUserEmail && (
                    <p className="text-[10px] text-[#7A6B60] truncate font-mono mt-0.5">{currentUserEmail}</p>
                  )}
                  <div className="flex items-center space-x-2 text-[11px] text-[#B45309] font-bold mt-0.5">
                    <span>{completedLevelsCount}/{totalLevelsAll} done</span>
                    <span>•</span>
                    <span>{remainingLevelsCount} to go</span>
                    <span>•</span>
                    <span className="text-[#8C7A6B]">{progress.stats.xp} XP</span>
                  </div>
                  {/* Overall course progress bar (completed vs remaining) */}
                  <div className="w-full bg-[#EADFCF] rounded-full h-1.5 mt-1.5 overflow-hidden">
                    <div 
                      className="bg-gradient-to-r from-[#E05615] to-[#F3B33D] h-full rounded-full transition-all"
                      style={{ width: `${overallProgressPercent}%` }}
                    />
                  </div>
                  <div className="flex items-center justify-between text-[10px] text-[#7A6B60] font-semibold mt-1">
                    <span>{overallProgressPercent}% completed</span>
                    <span>{100 - overallProgressPercent}% remaining</span>
                  </div>
                </div>
              </div>
            </div>

            {/* Navigation Options List */}
            <div className="p-4 space-y-2 flex-1">
              
              {/* Lives / Corazones Card */}
              {onOpenLivesModal && (
                <button
                  onClick={() => handleNavClick(onOpenLivesModal)}
                  className={`w-full flex items-center justify-between p-3 rounded-2xl border-2 transition-all group text-left shadow-xs cursor-pointer ${
                    (progress.stats.lives ?? 3) === 0
                      ? 'bg-rose-50 border-rose-300 hover:bg-rose-100'
                      : 'bg-white hover:bg-rose-50/40 border-[#E8DFD5]'
                  }`}
                >
                  <div className="flex items-center space-x-3">
                    <div className="w-8 h-8 rounded-xl bg-rose-50 text-rose-600 border border-rose-200 flex items-center justify-center font-bold">
                      <Heart className="w-4 h-4 fill-rose-500" />
                    </div>
                    <div>
                      <span className="text-sm font-black text-[#24140E] group-hover:text-rose-700 transition-colors block font-serif">
                        Vidas: {progress.stats.lives ?? 3} / 3 ❤️
                      </span>
                      <span className="text-[11px] text-[#7A6B60]">
                        {(progress.stats.lives ?? 3) < 3 && secondsUntilNextLife
                          ? `Regenera en ${formatLifeTimer(secondsUntilNextLife)} o recarga 500 🪙`
                          : 'Vidas al máximo (3/3)'}
                      </span>
                    </div>
                  </div>
                  <ChevronRight className="w-4 h-4 text-[#8C7A6B] group-hover:text-rose-500 transition-colors" />
                </button>
              )}

              {/* Camino AI Chatbot */}
              {onOpenHub && (
                <button
                  type="button"
                  onClick={() => handleNavClick(() => setIsChatbotOpen(true))}
                  className="w-full flex items-center justify-between p-3 rounded-2xl bg-emerald-50/80 hover:bg-emerald-100/80 border-2 border-emerald-300 hover:border-emerald-400 transition-all group text-left shadow-xs"
                >
                  <div className="flex items-center space-x-3">
                    <div className="w-8 h-8 rounded-xl bg-white border border-emerald-300 text-emerald-700 flex items-center justify-center font-bold text-base shadow-xs">
                      🤖
                    </div>
                    <div>
                      <div className="flex items-center space-x-2">
                        <span className="text-sm font-black text-[#24140E] group-hover:text-emerald-950 transition-colors font-serif">
                          Camino AI Guide
                        </span>
                        <span className="px-1.5 py-0.5 rounded-full bg-[#E05615] text-white text-[9px] font-black uppercase tracking-wider">
                          AI Tutor
                        </span>
                      </div>
                      <span className="text-[11px] text-emerald-800 font-medium">Ask Spanish questions live</span>
                    </div>
                  </div>
                  <ChevronRight className="w-4 h-4 text-emerald-600" />
                </button>
              )}

              {/* Mapa de España */}
              <a
                href="/map"
                onClick={(e) => {
                  e.preventDefault();
                  handleNavClick(onOpenMap);
                }}
                className="w-full flex items-center justify-between p-3 rounded-2xl bg-white hover:bg-[#FFFDF9] border-2 border-[#E8DFD5] hover:border-amber-400 transition-all group text-left shadow-xs"
              >
                <div className="flex items-center space-x-3">
                  <div className="w-8 h-8 rounded-xl bg-amber-50 text-amber-700 border border-amber-200 flex items-center justify-center font-bold">
                    <MapIcon className="w-4 h-4" />
                  </div>
                  <div>
                    <span className="text-sm font-black text-[#24140E] group-hover:text-[#E05615] transition-colors block font-serif">
                      Spain Map (Mapa)
                    </span>
                    <span className="text-[11px] text-[#7A6B60]">15 cities & {totalLevelsAll} levels</span>
                  </div>
                </div>
                <ChevronRight className="w-4 h-4 text-[#8C7A6B] group-hover:text-amber-500 transition-colors" />
              </a>

              {/* Assignments & Worksheets */}
              <a
                href="/quiz"
                onClick={(e) => {
                  e.preventDefault();
                  handleNavClick(onOpenFestival);
                }}
                className="w-full flex items-center justify-between p-3 rounded-2xl bg-gradient-to-r from-[#FFF8EE] to-[#FFF1EB] hover:from-[#FFF3E2] hover:to-[#FFE9DE] border-2 border-amber-300 transition-all group text-left shadow-xs"
              >
                <div className="flex items-center space-x-3">
                  <div className="w-8 h-8 rounded-xl bg-rose-50 text-rose-600 border border-rose-200 flex items-center justify-center font-bold">
                    <ClipboardList className="w-4 h-4" />
                  </div>
                  <div>
                    <span className="text-sm font-black text-[#24140E] group-hover:text-[#E05615] transition-colors block font-serif">
                      Assignments &amp; Quizzes
                    </span>
                    <span className="text-[11px] text-[#B45309] font-medium">Worksheets & Surprise Tests</span>
                  </div>
                </div>
                <ChevronRight className="w-4 h-4 text-[#E05615]" />
              </a>

              {/* Cuaderno de Repaso */}
              <a
                href="/vocabulary"
                onClick={(e) => {
                  e.preventDefault();
                  handleNavClick(onOpenNotebook);
                }}
                className="w-full flex items-center justify-between p-3 rounded-2xl bg-white hover:bg-[#FFFDF9] border-2 border-[#E8DFD5] hover:border-rose-400 transition-all group text-left shadow-xs"
              >
                <div className="flex items-center space-x-3">
                  <div className="w-8 h-8 rounded-xl bg-rose-50 text-rose-600 border border-rose-200 flex items-center justify-center font-bold">
                    <BookOpen className="w-4 h-4" />
                  </div>
                  <div>
                    <div className="flex items-center space-x-2">
                      <span className="text-sm font-black text-[#24140E] group-hover:text-rose-700 transition-colors font-serif">
                        Vocabulary &amp; Notebook
                      </span>
                      {mistakeCount > 0 && (
                        <span className="px-1.5 py-0.2 bg-rose-600 text-white text-[10px] font-black rounded-full">
                          {mistakeCount}
                        </span>
                      )}
                    </div>
                    <span className="text-[11px] text-[#7A6B60]">Spaced mistake review</span>
                  </div>
                </div>
                <ChevronRight className="w-4 h-4 text-[#8C7A6B] group-hover:text-rose-500 transition-colors" />
              </a>

              {/* Plan de Estudio (35 Días) */}
              <a
                href="/verbs"
                onClick={(e) => {
                  e.preventDefault();
                  handleNavClick(onOpenStudyPlan);
                }}
                className="w-full flex items-center justify-between p-3 rounded-2xl bg-white hover:bg-[#FFFDF9] border-2 border-[#E8DFD5] hover:border-emerald-400 transition-all group text-left shadow-xs"
              >
                <div className="flex items-center space-x-3">
                  <div className="w-8 h-8 rounded-xl bg-emerald-50 text-emerald-700 border border-emerald-200 flex items-center justify-center font-bold">
                    <Calendar className="w-4 h-4" />
                  </div>
                  <div>
                    <span className="text-sm font-black text-[#24140E] group-hover:text-emerald-700 transition-colors block font-serif">
                      Verbs &amp; 35-Day Study Plan
                    </span>
                    <span className="text-[11px] text-[#7A6B60]">Guided syllabus path</span>
                  </div>
                </div>
                <ChevronRight className="w-4 h-4 text-[#8C7A6B] group-hover:text-emerald-500 transition-colors" />
              </a>

              {/* Matriz del Sílabo BAESP101 */}
              <a
                href="/learn?view=syllabus"
                onClick={(e) => {
                  e.preventDefault();
                  handleNavClick(onOpenSyllabus);
                }}
                className="w-full flex items-center justify-between p-3 rounded-2xl bg-white hover:bg-[#FFFDF9] border-2 border-[#E8DFD5] hover:border-amber-400 transition-all group text-left shadow-xs"
              >
                <div className="flex items-center space-x-3">
                  <div className="w-8 h-8 rounded-xl bg-amber-50 text-amber-700 border border-amber-200 flex items-center justify-center font-bold">
                    <Award className="w-4 h-4" />
                  </div>
                  <div>
                    <span className="text-sm font-black text-[#24140E] group-hover:text-[#E05615] transition-colors block font-serif">
                      A1 Syllabus (15 Cities)
                    </span>
                    <span className="text-[11px] text-[#7A6B60]">5 A1 modules coverage</span>
                  </div>
                </div>
                <ChevronRight className="w-4 h-4 text-[#8C7A6B] group-hover:text-amber-500 transition-colors" />
              </a>

              {/* Logros */}
              <button
                onClick={() => handleNavClick(onOpenAchievements)}
                className="w-full flex items-center justify-between p-3 rounded-2xl bg-white hover:bg-[#FFFDF9] border-2 border-[#E8DFD5] hover:border-yellow-500 transition-all group text-left shadow-xs"
              >
                <div className="flex items-center space-x-3">
                  <div className="w-8 h-8 rounded-xl bg-yellow-50 text-yellow-700 border border-yellow-200 flex items-center justify-center font-bold">
                    <Trophy className="w-4 h-4" />
                  </div>
                  <div>
                    <span className="text-sm font-black text-[#24140E] group-hover:text-yellow-800 transition-colors block font-serif">
                      Achievements & Trophies
                    </span>
                    <span className="text-[11px] text-[#7A6B60]">Challenges & Spain medals</span>
                  </div>
                </div>
                <ChevronRight className="w-4 h-4 text-[#8C7A6B] group-hover:text-yellow-600 transition-colors" />
              </button>


              {/* Ajustes */}
              <a
                href="/settings"
                onClick={(e) => {
                  e.preventDefault();
                  handleNavClick(onOpenSettings);
                }}
                className="w-full flex items-center justify-between p-3 rounded-2xl bg-white hover:bg-[#FFFDF9] border-2 border-[#E8DFD5] hover:border-amber-400 transition-all group text-left shadow-xs"
              >
                <div className="flex items-center space-x-3">
                  <div className="w-8 h-8 rounded-xl bg-[#FAF7F2] text-[#6B584D] border border-[#E0D5C7] flex items-center justify-center font-bold">
                    <Settings className="w-4 h-4" />
                  </div>
                  <div>
                    <span className="text-sm font-black text-[#24140E] group-hover:text-[#E05615] transition-colors block font-serif">
                      Settings & Data
                    </span>
                    <span className="text-[11px] text-[#7A6B60]">Save data & tutorial</span>
                  </div>
                </div>
                <ChevronRight className="w-4 h-4 text-[#8C7A6B] group-hover:text-[#24140E] transition-colors" />
              </a>

              {/* Public Course Guides */}
              <div className="pt-2 flex flex-wrap gap-2 text-xs font-bold text-[#7A6B60]">
                <a href="/guide" className="px-3 py-1.5 rounded-xl bg-white border border-[#E0D5C7] hover:border-[#E05615] hover:text-[#E05615]">Study Guide</a>
                <a href="/about" className="px-3 py-1.5 rounded-xl bg-white border border-[#E0D5C7] hover:border-[#E05615] hover:text-[#E05615]">About &amp; Author</a>
                <a href="/faq" className="px-3 py-1.5 rounded-xl bg-white border border-[#E0D5C7] hover:border-[#E05615] hover:text-[#E05615]">FAQ</a>
              </div>

              {/* Cerrar Sesión / Cambiar Cuenta */}
              <button
                onClick={() => {
                  setDrawerOpen(false);
                  onSignOut();
                }}
                className="w-full flex items-center justify-between p-3 rounded-2xl bg-rose-50/50 hover:bg-rose-100/60 border-2 border-rose-200/80 hover:border-rose-300 transition-all group text-left shadow-xs cursor-pointer"
              >
                <div className="flex items-center space-x-3">
                  <div className="w-8 h-8 rounded-xl bg-white text-rose-600 border border-rose-200 flex items-center justify-center font-bold">
                    <LogOut className="w-4 h-4" />
                  </div>
                  <div>
                    <span className="text-sm font-black text-rose-900 group-hover:text-rose-950 transition-colors block font-serif">
                      {currentUserEmail ? 'Sign Out' : 'Exit to Main Menu'}
                    </span>
                    <span className="text-[11px] text-rose-700 font-medium">
                      {currentUserEmail ? 'Save progress & switch account' : 'Return to welcome screen'}
                    </span>
                  </div>
                </div>
                <ChevronRight className="w-4 h-4 text-rose-400 group-hover:text-rose-600 transition-colors" />
              </button>
            </div>

            {/* Drawer Footer */}
            <div className="p-4 border-t border-[#EADFCF] bg-white space-y-2 text-center">
              <p className="text-[10px] text-[#7A6B60] leading-tight font-medium">
                ¡Aventura Española! • Based on the official <strong>BAESP101 Spanish Level I</strong> syllabus &amp; <strong>Nuevo Español sin Fronteras</strong>.
              </p>
            </div>

          </div>
        </div>
      )}
    </>
  );
};
