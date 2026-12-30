import { useGame } from '../context/GameContext';
import { useDialogFocus } from '../hooks/useDialogFocus';
import React, { useState } from 'react';
import { SYLLABUS_MODULES } from '../data/syllabusData';
import { getCityById } from '../data/citiesData';
import { 
  X, 
  Award, 
  CheckCircle2, 
  Clock, 
} from 'lucide-react';

interface SyllabusCoverageModalProps {
  onClose: () => void;
  onGoToCity?: (cityId: string) => void;
}

export const SyllabusCoverageModal: React.FC<SyllabusCoverageModalProps> = ({
  onClose,
  onGoToCity
}) => {
  const panel = useDialogFocus(true);
  const { progress } = useGame();
  const [selectedModuleNum, setSelectedModuleNum] = useState<number>(1);

  const activeModule = SYLLABUS_MODULES.find(m => m.moduleNumber === selectedModuleNum) || SYLLABUS_MODULES[0];

  const totalTopics = SYLLABUS_MODULES.reduce((acc, m) => acc + m.topics.length, 0);
  const coveredTopics = SYLLABUS_MODULES.reduce(
    (acc, m) => acc + m.topics.filter(t => t.coveredInCityIds.length > 0).length,
    0
  );

  return (
    <div ref={panel} role="dialog" aria-label="Syllabus" aria-modal="true" className="study-dialog fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-black/60 backdrop-blur-sm animate-fadeIn overflow-y-auto">
      <div className="relative w-full max-w-4xl bg-[#FAF7F2] border-2 border-[#EADFCF] rounded-3xl shadow-2xl overflow-hidden my-auto max-h-[90vh] flex flex-col text-[#24140E]">
        {/* Modal Header */}
        <div className="px-6 py-4 border-b border-[#EADFCF] flex items-center justify-between bg-white shrink-0">
          <div className="flex items-center space-x-3">
            <div className="w-10 h-10 rounded-2xl bg-amber-50 text-amber-700 flex items-center justify-center border border-amber-300">
              <Award className="w-5 h-5 text-[#E05615]" />
            </div>
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-lg font-black text-[#24140E] font-serif">BAESP101 Syllabus Coverage Matrix</h2>
                <span className="text-xs px-2.5 py-0.5 rounded-full bg-emerald-100 text-emerald-800 font-black border border-emerald-300 flex items-center space-x-1">
                  <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" />
                  <span>{totalTopics ? Math.round(100 * coveredTopics / totalTopics) : 0}% Covered ({coveredTopics}/{totalTopics} Topics)</span>
                </span>
              </div>
              <p className="text-xs text-[#7A6B60] font-medium">
                Course: Spanish Level I • Total 15 lecture hours mapped across all 15 cities (15 ciudades).
              </p>
            </div>
          </div>

          <button
            data-dismiss aria-label="Close syllabus"
            onClick={onClose}
            className="p-2 rounded-xl bg-[#FAF7F2] text-[#6B584D] hover:text-[#24140E] hover:bg-[#F2ECE1] border border-[#EADFCF] transition-colors"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Module Selector Tabs */}
        <div className="px-6 py-2.5 bg-[#F5EDE2] border-b border-[#EADFCF] study-tabs grid grid-cols-5 gap-1 text-xs font-bold shrink-0">
          {SYLLABUS_MODULES.map(mod => (
            <button
              key={mod.moduleNumber}
              aria-pressed={selectedModuleNum === mod.moduleNumber}
              onClick={() => setSelectedModuleNum(mod.moduleNumber)}
              className={`px-3 py-1.5 rounded-full transition-colors flex items-center space-x-1.5 ${
                selectedModuleNum === mod.moduleNumber
                  ? 'bg-[#A83A0B] text-white font-black shadow-xs'
                  : 'bg-white text-[#7A6B60] border border-[#E0D5C7] hover:border-amber-400 hover:text-[#24140E]'
              }`}
            >
              <span><span className="sr-only sm:not-sr-only">Module </span>{mod.moduleNumber}</span>
              <span className="hidden md:inline text-xs">({mod.hours}h)</span>
            </button>
          ))}
        </div>

        {/* Module Details & Topics List */}
        <div className="p-5 sm:p-6 overflow-y-auto space-y-4 grow">
          {/* Active Module Summary Box */}
          <div className="p-4 sm:p-5 rounded-2xl bg-white border-2 border-amber-300 shadow-xs space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-base font-black text-[#24140E] font-serif">
                Module {activeModule.moduleNumber}: {activeModule.title}
              </h3>
              <span className="text-xs px-2.5 py-0.5 rounded-full bg-amber-50 text-[#B45309] font-mono border border-amber-200 flex items-center space-x-1 font-bold">
                <Clock className="w-3 h-3 text-[#E05615]" />
                <span>{activeModule.hours} lecture hours</span>
              </span>
            </div>
            <p className="text-xs text-[#6B584D] leading-relaxed font-medium">
              {activeModule.summary}
            </p>
          </div>

          {/* Topics Table / Cards */}
          <div className="space-y-2.5">
            <h4 className="text-xs font-black text-[#B45309] uppercase tracking-wider">
              Mapped Objectives & Topics ({activeModule.topics.length} topics):
            </h4>

            {activeModule.topics.map(topic => (
              <div
                key={topic.id}
                className="p-4 rounded-2xl bg-white border-2 border-[#E8DFD5] hover:border-amber-400 shadow-xs transition-all flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-left"
              >
                <div className="space-y-1 max-w-xl">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-xs font-black text-[#B45309] font-mono">
                      {topic.code}
                    </span>
                    <span className="text-sm font-black text-[#24140E] font-serif">
                      {topic.title}
                    </span>
                    <span className="text-[10px] px-2 py-0.5 rounded-full bg-[#FAF7F2] text-[#7A6B60] border border-[#E0D5C7] font-bold">
                      {topic.category === 'Vocabulario'
                        ? 'Vocabulary (Vocabulario)'
                        : topic.category === 'Gramática'
                        ? 'Grammar (Gramática)'
                        : topic.category === 'Comunicación'
                        ? 'Communication (Comunicación)'
                        : 'Culture (Cultura)'}
                    </span>
                  </div>
                  <p className="text-xs text-[#6B584D] font-medium">
                    {topic.description}
                  </p>
                </div>

                {/* Cities where topic is covered */}
                <div className="flex flex-wrap items-center gap-1.5 min-w-0 self-start sm:self-center">
                  <span className="text-[11px] text-[#7A6B60] font-bold mr-1">Covered in:</span>
                  {topic.coveredInCityIds.map(cityId => {
                    const c = getCityById(cityId);
                    const canVisit = c && onGoToCity && progress.unlockedCityIds.includes(cityId);
                    return canVisit ? (
                      <button key={cityId} type="button" onClick={() => onGoToCity(cityId)}
                        className="rounded-full bg-sky-50 px-3 py-1 text-xs text-sky-900 font-bold underline underline-offset-2 hover:bg-sky-100">
                        {c.name}
                      </button>
                    ) : (
                      <span
                        key={cityId}
                        className="px-2.5 py-0.5 rounded-full bg-[#FFF8EE] text-[#B45309] border border-amber-300 text-xs font-black"
                      >
                        {c ? c.name : cityId}
                      </span>
                    );
                  })}
                  <CheckCircle2 className="w-4 h-4 text-emerald-600 ml-1" />
                </div>
              </div>
            ))}
          </div>

          {/* Academic References Note */}
          <div className="mt-4 p-4 rounded-2xl bg-white border-2 border-[#EADFCF] text-xs text-[#7A6B60] space-y-1 shadow-xs font-medium">
            <p className="font-black text-[#24140E]">Official Mapped Academic Sources:</p>
            <p>1. <strong>BAESP101 Spanish Level I Syllabus</strong> (Board of Studies approved, 15 Lecture Hours).</p>
            <p>2. <strong>Nuevo Español sin Fronteras ESF 1</strong> (Sánchez Lobato, Moreno García et al., SGEL / Aula Internacional 1 Goyal Publishers).</p>
          </div>
        </div>
      </div>
    </div>
  );
};
