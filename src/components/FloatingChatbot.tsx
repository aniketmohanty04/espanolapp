import { caminoHistory } from '../services/caminoConversation';
import React, { useState, useEffect, useRef } from 'react';
import { useGame, ActiveQuizState } from '../context/GameContext';
import { askCaminoGemini, CaminoResponse, CaminoContext } from '../services/geminiService';
import { speakSpanish } from '../services/spanishSpeechService';
import { getSpanishCardHeading } from '../services/caminoKnowledgeService';
import { getCityById } from '../data/citiesData';
import { sanitizeText } from '../utils/securitySanitizer';
import { 
  Bot, 
  Send, 
  X, 
  Minus, 
  Volume2, 
  Lock, 
  CheckCircle2, 
  AlertCircle, 
  RotateCcw, 
  GripHorizontal
} from 'lucide-react';

export interface ChatMessage {
  id: string;
  sender: 'user' | 'tutor';
  text: string;
  spanishText?: string;
  pronunciation?: string;
  englishText?: string;
  correctionNotice?: string;
  practicePrompt?: string;
  timestamp: string;
  isReviewContext?: boolean;
  failed?: boolean;
  queryPrompt?: string;
}

const INITIAL_MESSAGES: ChatMessage[] = [
  {
    id: 'welcome-msg',
    sender: 'tutor',
    text: "¡Hola! I'm Camino, your personal Spanish tutor in ¡Aventura Española! 🇪🇸",
    spanishText: '¿En qué puedo ayudarte hoy?',
    pronunciation: 'ehn keh PWEH-doh ah-yoo-DAHR-teh oy',
    englishText: 'How can I help you today? Ask me about Spanish words, grammar rules, verb conjugations, or pronunciation!',
    practicePrompt: 'Try asking me: "¿Cómo se dice gracias en español?" or "Why ser vs estar?"',
    timestamp: 'Ahora'
  }
];

export function formatTeacherText(content: string): React.ReactNode {
  if (!content) return null;

  // 1. Normalize inline bullets and section markers onto their own lines
  const normalized = content
    // Convert inline bullets (preceded by anything other than newline) to newlines with bullet
    .replace(/([^\n])\s*[•●▪\u2022\u25cf\u25aa\u2023\u2043\u2219]\s*/g, '$1\n• ')
    // Convert numbered lists like " 1. ", " 2. " onto newlines
    .replace(/([^\n])\s+(\d+\.\s+)/g, '$1\n$2')
    // Split section markers onto their own line
    .replace(/([^\n])\s*(Rule:|Regla:|Note:|Nota:|Grammar Rule:|Example:|Ejemplo:)/gi, '$1\n\n$2');

  const lines = normalized.split('\n');

  return lines.map((line, lineIdx) => {
    const trimmed = line.trim();
    if (!trimmed) {
      return <div key={lineIdx} className="h-1.5" />;
    }

    const isDefinitionBullet = /^\*\*[^*]+\*\*\s*(\(|-|:)/.test(trimmed);
    const isIndentedItem = /^\s{2,}\*\*/.test(line);
    const isBullet = trimmed.startsWith('•') || trimmed.startsWith('- ') || trimmed.startsWith('* ') || isDefinitionBullet || isIndentedItem;
    const isNumbered = /^\d+\.\s+/.test(trimmed);
    const isHeading = /^#{1,4}\s+/.test(trimmed);

    // Strip leading bullet symbol or heading for custom stylish rendering
    const displayText = (trimmed.startsWith('•') || trimmed.startsWith('- ') || trimmed.startsWith('* '))
      ? trimmed.replace(/^[•\-*]\s*/, '')
      : isNumbered
      ? trimmed.replace(/^\d+\.\s*/, '')
      : isHeading
      ? trimmed.replace(/^#{1,4}\s+/, '')
      : trimmed;

    const parts: React.ReactNode[] = [];
    const tokenRegex = /(\*\*[^*]+\*\*|\*[^*]+\*|`[^`]+`)/g;
    let lastIndex = 0;
    let match: RegExpExecArray | null;

    while ((match = tokenRegex.exec(displayText)) !== null) {
      if (match.index > lastIndex) {
        parts.push(displayText.substring(lastIndex, match.index));
      }
      const token = match[0];
      if (token.startsWith('**') && token.endsWith('**')) {
        parts.push(
          <strong key={`${lineIdx}-${match.index}`} className="font-bold text-[#1F1610]">
            {token.slice(2, -2)}
          </strong>
        );
      } else if (token.startsWith('*') && token.endsWith('*')) {
        parts.push(
          <em key={`${lineIdx}-${match.index}`} className="italic text-[#4A3B32]">
            {token.slice(1, -1)}
          </em>
        );
      } else if (token.startsWith('`') && token.endsWith('`')) {
        parts.push(
          <code key={`${lineIdx}-${match.index}`} className="px-1.5 py-0.5 rounded bg-orange-100/70 text-[#C2410C] font-mono text-xs font-semibold">
            {token.slice(1, -1)}
          </code>
        );
      }
      lastIndex = tokenRegex.lastIndex;
    }

    if (lastIndex < displayText.length) {
      parts.push(displayText.substring(lastIndex));
    }

    const contentNodes = parts.length > 0 ? parts : displayText;

    if (isHeading) {
      return (
        <h4 key={lineIdx} className="font-extrabold text-xs sm:text-sm text-[#8B2500] mt-2 mb-1 uppercase tracking-wide">
          {contentNodes}
        </h4>
      );
    }

    if (isBullet) {
      return (
        <div key={lineIdx} className="flex items-start space-x-2 py-0.5 pl-1.5">
          <span className="text-[#E05615] font-black text-sm leading-tight select-none shrink-0">•</span>
          <div className="flex-1 leading-snug text-[#24140E]">{contentNodes}</div>
        </div>
      );
    }

    if (isNumbered) {
      const numMatch = trimmed.match(/^(\d+\.)\s*/);
      const numberPrefix = numMatch ? numMatch[1] : '1.';
      return (
        <div key={lineIdx} className="flex items-start space-x-2 py-0.5 pl-1.5">
          <span className="text-[#C2410C] font-black text-xs leading-tight select-none shrink-0">{numberPrefix}</span>
          <div className="flex-1 leading-snug text-[#24140E]">{contentNodes}</div>
        </div>
      );
    }

    // Check if section header
    const isHeader = /^(Rule:|Regla:|Note:|Nota:|Grammar Rule:|Example:|Ejemplo:)/i.test(trimmed);

    return (
      <p
        key={lineIdx}
        className={`leading-relaxed py-0.5 ${isHeader ? 'font-bold text-[#8B2500] mt-1.5' : 'text-[#24140E]'}`}
      >
        {contentNodes}
      </p>
    );
  });
}

export interface FloatingChatbotProps {
  quizContextOverride?: ActiveQuizState | null;
}

export const FloatingChatbot: React.FC<FloatingChatbotProps> = ({ quizContextOverride }) => {
  const { 
    currentScreen, 
    currentUserEmail, 
    activeCityId, 
    activeQuizState: contextQuizState,
    isChatbotOpen,
    setIsChatbotOpen,
    progress 
  } = useGame();

  const activeQuizState = quizContextOverride !== undefined ? quizContextOverride : contextQuizState;

  // Quiz Lock evaluation (STRICT: Unanswered active quiz questions lock the tutor)
  const isQuizActive = Boolean(activeQuizState?.isActive);
  const isQuizAnswered = Boolean(activeQuizState?.isAnswered);
  const isLocked = isQuizActive && !isQuizAnswered;

  // Panel state (synchronized globally via GameContext)
  const isOpen = isChatbotOpen;
  const setIsOpen = setIsChatbotOpen;
  const [isMinimized, setIsMinimized] = useState<boolean>(false);
  const [showLockedToast, setShowLockedToast] = useState<boolean>(false);

  // Chat conversation state (ephemeral — cleared when chat is closed)
  const [messages, setMessages] = useState<ChatMessage[]>(INITIAL_MESSAGES);

  const [inputValue, setInputValue] = useState<string>('');
  const [isLoading, setIsLoading] = useState<boolean>(false);
  const pending = useRef<symbol | null>(null);
  const toastTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const panel = useRef<HTMLDivElement>(null);

  // Dragging state for Picture-in-Picture window
  const [position, setPosition] = useState<{ x: number; y: number }>({ x: 0, y: 0 });
  const [isDragging, setIsDragging] = useState<boolean>(false);
  const dragStartRef = useRef<{ mouseX: number; mouseY: number; initialX: number; initialY: number }>({
    mouseX: 0,
    mouseY: 0,
    initialX: 0,
    initialY: 0
  });

  const messagesEndRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);

  // Clear any legacy stored chat history and reset when chat is closed
  useEffect(() => {
    try {
      sessionStorage.removeItem('camino_chat_history');
    } catch {
      // ignore
    }
    if (!isOpen) {
      setMessages(INITIAL_MESSAGES);
      setInputValue('');
      pending.current = null;
      setIsLoading(false);
      setPosition({ x: 0, y: 0 });
      setIsMinimized(false);
    }
  }, [isOpen]);

  // When question becomes active and unanswered, close/hide chat and disable input
  useEffect(() => {
    if (isLocked) {
      if (isOpen) {
        setIsOpen(false);
        setIsMinimized(false);
      }
    }
  }, [isLocked, isOpen, setIsOpen]);

  // Scroll to bottom on new message
  useEffect(() => {
    if (isOpen && !isMinimized) {
      const log = messagesEndRef.current?.parentElement;
      if (log) log.scrollTop = log.scrollHeight;
    }
  }, [messages, isOpen, isMinimized, isLoading]);

  useEffect(() => () => {
    pending.current = null;
    clearTimeout(toastTimer.current);
  }, []);

  useEffect(() => {
    if (!isOpen || isMinimized) return;
    const restore = document.activeElement;
    const resetPosition = () => {
      setPosition({ x: 0, y: 0 });
      const log = messagesEndRef.current?.parentElement;
      if (log) log.scrollTop = log.scrollHeight;
    };
    const close = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !event.defaultPrevented) setIsOpen(false);
    };
    inputRef.current?.focus({ preventScroll: true });
    window.addEventListener('resize', resetPosition);
    window.addEventListener('keydown', close);
    return () => {
      window.removeEventListener('resize', resetPosition);
      window.removeEventListener('keydown', close);
      if (restore instanceof HTMLElement) restore.focus({ preventScroll: true });
    };
  }, [isOpen, isMinimized, setIsOpen]);

  // Clamp the entire panel, including its controls, to the viewport.
  const movePanel = (dx: number, dy: number) => {
    const rect = panel.current?.getBoundingClientRect();
    if (!rect) return;
    const right = window.innerWidth >= 640 ? 24 : 16;
    const bottom = window.innerHeight <= 480 ? 8 : 80;
    setPosition({
      x: Math.max(rect.width + right - window.innerWidth, Math.min(right, dragStartRef.current.initialX + dx)),
      y: Math.max(rect.height + bottom - window.innerHeight, Math.min(bottom, dragStartRef.current.initialY + dy))
    });
  };

  // Draggable PiP handler
  const handleMouseDown = (e: React.MouseEvent) => {
    // Only drag from header, ignore buttons
    if ((e.target as HTMLElement).closest('button')) return;
    setIsDragging(true);
    dragStartRef.current = {
      mouseX: e.clientX,
      mouseY: e.clientY,
      initialX: position.x,
      initialY: position.y
    };
  };

  useEffect(() => {
    const handleMouseMove = (e: MouseEvent) => {
      if (!isDragging) return;
      const dx = e.clientX - dragStartRef.current.mouseX;
      const dy = e.clientY - dragStartRef.current.mouseY;
      movePanel(dx, dy);
    };

    const handleMouseUp = () => {
      if (isDragging) setIsDragging(false);
    };

    if (isDragging) {
      window.addEventListener('mousemove', handleMouseMove);
      window.addEventListener('mouseup', handleMouseUp);
    }
    return () => {
      window.removeEventListener('mousemove', handleMouseMove);
      window.removeEventListener('mouseup', handleMouseUp);
    };
  }, [isDragging]);

  // Touch drag support for mobile
  const handleTouchStart = (e: React.TouchEvent) => {
    if ((e.target as HTMLElement).closest('button')) return;
    const touch = e.touches[0];
    setIsDragging(true);
    dragStartRef.current = {
      mouseX: touch.clientX,
      mouseY: touch.clientY,
      initialX: position.x,
      initialY: position.y
    };
  };

  useEffect(() => {
    const handleTouchMove = (e: TouchEvent) => {
      if (!isDragging) return;
      const touch = e.touches[0];
      const dx = touch.clientX - dragStartRef.current.mouseX;
      const dy = touch.clientY - dragStartRef.current.mouseY;
      movePanel(dx, dy);
    };

    const handleTouchEnd = () => {
      if (isDragging) setIsDragging(false);
    };

    if (isDragging) {
      window.addEventListener('touchmove', handleTouchMove);
      window.addEventListener('touchend', handleTouchEnd);
      window.addEventListener('touchcancel', handleTouchEnd);
    }
    return () => {
      window.removeEventListener('touchmove', handleTouchMove);
      window.removeEventListener('touchend', handleTouchEnd);
      window.removeEventListener('touchcancel', handleTouchEnd);
    };
  }, [isDragging]);

  // Screen exclusion rule: Never render on landing page / auth screen (evaluated after all hooks)
  if (currentScreen === 'welcome' || currentScreen === 'auth' || !currentUserEmail) {
    return null;
  }

  // Send message
  const handleSendMessage = async (customText?: string) => {
    // STRICT LOCK CHECK: Never send or process if locked!
    if (isLocked) {
      triggerLockedToast();
      return;
    }

    const rawQuery = (customText ?? inputValue).trim();
    if (!rawQuery || pending.current) return;
    const query = sanitizeText(rawQuery, 500);
    if (!query) return;

    const request = Symbol();
    pending.current = request;
    const userMsg: ChatMessage = {
      id: `user-${Date.now()}`,
      sender: 'user',
      text: query,
      timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
      isReviewContext: Boolean(isQuizActive && isQuizAnswered)
    };

    setMessages(prev => [...prev, userMsg]);
    if (!customText) setInputValue('');
    setIsLoading(true);


    // Build pedagogical context and conversational history
    const currentCity = activeCityId ? getCityById(activeCityId) : null;
    const chatHistory = caminoHistory(messages);

    const context: CaminoContext = {
      cityName: activeQuizState?.cityName || currentCity?.name || 'España',
      cityId: activeCityId || undefined,
      playerName: progress.profile?.displayName || progress.profile?.character?.name || 'Estudiante',
      streak: progress.stats?.streak || 1,
      syllabusTopic: activeQuizState?.syllabusTopic,
      levelTitle: activeQuizState?.levelTitle,
      chatHistory
    };

    // ONLY provide review question & submitted answer context if question was SUBMITTED (Never prior!)
    if (isQuizActive && isQuizAnswered && activeQuizState) {
      context.questionPrompt = activeQuizState.questionPrompt;
      context.submittedAnswer = activeQuizState.submittedAnswer;
      context.isCorrect = activeQuizState.isCorrect;
      context.explanation = activeQuizState.explanation;
    }

    try {
      const response: CaminoResponse = await askCaminoGemini(query, context);

      if (pending.current !== request) return;
      const tutorMsg: ChatMessage = {
        failed: response.retryable,
        id: `tutor-${Date.now()}`,
        sender: 'tutor',
        text: response.text,
        spanishText: response.spanishText,
        pronunciation: response.pronunciation,
        englishText: response.englishText,
        correctionNotice: response.correctionNotice,
        practicePrompt: response.practicePrompt,
        queryPrompt: query,
        timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
        isReviewContext: Boolean(isQuizActive && isQuizAnswered)
      };

      setMessages(prev => [...prev, tutorMsg]);
    } catch {
      if (pending.current !== request) return;
      const errorMsg: ChatMessage = {
        id: `err-${Date.now()}`,
        sender: 'tutor',
        text: '¡Vaya! Hubo un problema al conectar con el servicio. ¿Quieres intentarlo de nuevo?',
        timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
        queryPrompt: query,
        failed: true
      };
      setMessages(prev => [...prev, errorMsg]);
    } finally {
      if (pending.current === request) {
        pending.current = null;
        setIsLoading(false);
      }
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      if (!isLocked) {
        handleSendMessage();
      } else {
        triggerLockedToast();
      }
    }
  };

  const triggerLockedToast = () => {
    setShowLockedToast(true);
    clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => setShowLockedToast(false), 3000);
  };

  const handleIconClick = () => {
    if (isLocked) {
      triggerLockedToast();
      return;
    }

    if (!isOpen) {
      setIsOpen(true);
      setIsMinimized(false);
    } else if (isMinimized) {
      setIsMinimized(false);
    } else {
      setIsOpen(false);
    }
  };

  const currentCity = activeCityId ? getCityById(activeCityId) : null;
  const locationLabel = activeQuizState?.levelTitle || (currentCity ? `${currentCity.name}` : 'España');

  return (
    <>
      {/* Toast alert when clicking while locked */}
      {showLockedToast && (
        <div 
          data-testid="locked-toast"
          className="fixed bottom-24 right-5 sm:bottom-24 sm:right-6 z-[90] bg-[#24140E] text-white px-4 py-2.5 rounded-2xl shadow-2xl border border-amber-500/40 text-xs sm:text-sm font-semibold flex items-center space-x-2 animate-bounce"
        >
          <Lock className="w-4 h-4 text-amber-400 shrink-0" />
          <span>🔒 Consulta al tutor bloqueada durante la pregunta activa. ¡Responde primero!</span>
        </div>
      )}

      {/* Floating Picture-in-Picture Chat Panel */}
      {isOpen && (
        <div
          ref={panel} role="dialog" aria-label="Camino AI" data-testid="pip-chatbot-window"
          style={{
            transform: `translate3d(${position.x}px, ${position.y}px, 0)`,
            transition: isDragging ? 'none' : 'transform 0.15s ease-out'
          }}
          className={`fixed bottom-20 right-4 sm:bottom-20 sm:right-6 z-[80] w-[92vw] max-w-[390px] sm:max-w-[420px] bg-[#FAF7F2] border-2 ${
            isLocked ? 'border-amber-400/80' : isQuizActive && isQuizAnswered ? 'border-emerald-500' : 'border-[#E0D5C7]'
          } rounded-3xl shadow-2xl overflow-hidden flex flex-col font-sans transition-all duration-200 animate-caminoSlideDown ${
            isMinimized ? 'h-14 overflow-hidden' : 'h-[520px] max-h-[78vh]'
          }`}
        >
          {/* Draggable PiP Header */}
          <div
            onMouseDown={handleMouseDown}
            onTouchStart={handleTouchStart}
            className={`px-4 py-3 cursor-grab active:cursor-grabbing select-none flex items-center justify-between border-b ${
              isLocked 
                ? 'bg-gradient-to-r from-amber-600 to-amber-700 text-white border-amber-700' 
                : isQuizActive && isQuizAnswered
                ? 'bg-gradient-to-r from-emerald-600 to-teal-700 text-white border-emerald-700'
                : 'bg-gradient-to-r from-[#C2410C] to-[#E05615] text-white border-[#A33408]'
            }`}
          >
            <div className="flex items-center space-x-2.5 overflow-hidden">
              <div className="w-8 h-8 rounded-full bg-white/20 border border-white/30 flex items-center justify-center shrink-0">
                {isLocked ? (
                  <Lock className="w-4 h-4 text-amber-200" />
                ) : (
                  <Bot className="w-4 h-4 text-white" />
                )}
              </div>
              <div className="min-w-0">
                <div className="flex items-center space-x-1.5">
                  <h3 className="font-extrabold text-sm tracking-tight truncate">Camino • Tutor IA</h3>
                  <span className="w-2 h-2 rounded-full bg-emerald-300 animate-pulse shrink-0" />
                </div>
                <p className="text-[10px] text-white/80 font-medium truncate flex items-center space-x-1">
                  <span>📍 {locationLabel}</span>
                  {isQuizActive && isQuizAnswered && (
                    <span className="bg-emerald-800/80 px-1.5 py-0.2 rounded-full text-[9px] font-bold">Modo Revisión</span>
                  )}
                </p>
              </div>
            </div>

            {/* Window control buttons */}
            <div className="flex items-center space-x-1 shrink-0">
              <GripHorizontal className="w-4 h-4 text-white/50 mr-1 hidden sm:block" />
              <button
                data-testid="minimize-chatbot-btn"
                onClick={() => { setPosition({ x: 0, y: 0 }); setIsMinimized(prev => !prev); }}
                title={isMinimized ? 'Expandir' : 'Minimizar'}
                className="w-7 h-7 rounded-full bg-white/10 hover:bg-white/20 flex items-center justify-center text-white text-xs transition cursor-pointer"
              >
                <Minus className="w-3.5 h-3.5" />
              </button>
              <button
                data-testid="close-chatbot-btn"
                onClick={() => {
                  setIsOpen(false);
                }}
                title="Cerrar ventana"
                className="w-7 h-7 rounded-full bg-white/10 hover:bg-white/20 flex items-center justify-center text-white text-xs transition cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>

          {/* Body when not minimized */}
          {!isMinimized && (
            <>
              {/* Context Warning / Review Banner */}
              {isLocked ? (
                <div 
                  data-testid="quiz-locked-indicator"
                  className="bg-amber-100 border-b border-amber-300 px-3.5 py-2 text-xs text-amber-900 font-semibold flex items-center space-x-2"
                >
                  <Lock className="w-4 h-4 text-amber-700 shrink-0" />
                  <span>🔒 Tutor bloqueado durante la pregunta activa. Responde para consultar dudas.</span>
                </div>
              ) : isQuizActive && isQuizAnswered ? (
                <div 
                  data-testid="quiz-review-indicator"
                  className="bg-emerald-100 border-b border-emerald-300 px-3.5 py-2 text-xs text-emerald-950 font-semibold flex items-center space-x-2"
                >
                  <CheckCircle2 className="w-4 h-4 text-emerald-700 shrink-0" />
                  <span>✓ Modo Revisión activo: Pregunta a Camino por qué fue correcta o tus dudas de gramática.</span>
                </div>
              ) : null}

              {/* Scrollable Conversation Area */}
              <div role="log" aria-label="Camino conversation" className="camino-log min-h-0 flex-1 overflow-y-auto p-3.5 space-y-3 bg-[#FAF7F2]">
                {messages.map((msg) => (
                  <div
                    key={msg.id}
                    className={`flex flex-col ${msg.sender === 'user' ? 'items-end' : 'items-start'}`}
                  >
                    <div
                      className={`max-w-[88%] rounded-2xl p-3 shadow-xs text-xs sm:text-sm ${
                        msg.sender === 'user'
                          ? 'bg-[#17344a] text-white rounded-br-xs'
                          : 'bg-white border border-[#E0D5C7] text-[#24140E] rounded-bl-xs'
                      }`}
                    >
                      {/* Teacher primary text */}
                      <div className="leading-relaxed">
                        {msg.sender === 'user' ? (
                          <p className="whitespace-pre-line">{msg.text}</p>
                        ) : (
                          formatTeacherText(msg.text)
                        )}
                      </div>

                      {/* Spanish phrase box with audio playback */}
                      {msg.spanishText && (
                        <div className="mt-2 p-2 bg-[#F6F0E6] border border-[#E6DAC8] rounded-xl flex items-start justify-between space-x-2 text-[#24140E]">
                          <div className="space-y-1" lang="es">
                            {(() => {
                              const heading = getSpanishCardHeading(msg.queryPrompt, msg.spanishText, msg.englishText);
                              return (
                                <span className="text-[10px] font-bold uppercase tracking-wider text-[#C2410C] flex items-center space-x-1">
                                  <span>{heading.icon}</span>
                                  <span>{heading.title}</span>
                                </span>
                              );
                            })()}
                            <div className="font-bold text-xs sm:text-sm text-[#8B2500] leading-snug">
                              {formatTeacherText(msg.spanishText)}
                            </div>
                            {msg.pronunciation && (
                              <p className="text-xs text-[#625348] leading-relaxed"><strong>Pronunciation</strong> {msg.pronunciation}</p>
                            )}
                          </div>
                          <div className="flex items-center space-x-1 shrink-0">
                            <button
                              onClick={() => msg.spanishText && speakSpanish(msg.spanishText)}
                              title="Escuchar pronunciación en español"
                              className="p-1.5 rounded-lg bg-white hover:bg-amber-100 text-[#C2410C] shadow-xs transition hover:scale-110 cursor-pointer"
                            >
                              <Volume2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </div>
                      )}

                      {/* English explanation */}
                      {msg.englishText && (
                        <div className="mt-1.5 text-xs text-[#52443B] bg-white/70 p-2 rounded-lg border border-[#EFE5D8]">
                          <div className="flex items-start space-x-1.5">
                            <span className="font-bold">Meaning</span>
                            <div className="flex-1 font-medium leading-relaxed" lang="en">
                              {formatTeacherText(msg.englishText)}
                            </div>
                          </div>
                        </div>
                      )}

                      {/* Grammar correction notice if student made a typo */}
                      {msg.correctionNotice && (
                        <div className="mt-1.5 text-[11px] text-amber-900 bg-amber-50 border border-amber-200 p-2 rounded-lg flex items-start space-x-1.5">
                          <AlertCircle className="w-3.5 h-3.5 text-amber-600 shrink-0 mt-0.5" />
                          <div className="flex-1">
                            <strong className="text-amber-950 font-bold">Corrección: </strong>
                            <div className="inline">{formatTeacherText(msg.correctionNotice)}</div>
                          </div>
                        </div>
                      )}

                      {/* Practice challenge prompt */}
                      {msg.practicePrompt && (
                        <div className="mt-2 text-[11px] text-emerald-900 bg-emerald-50 border border-emerald-200 p-2 rounded-lg flex items-start space-x-1.5">
                          <span className="shrink-0 select-none">🎯</span>
                          <div className="flex-1 font-medium">
                            <strong className="text-emerald-950 font-bold">Reto: </strong>
                            <div className="inline">{formatTeacherText(msg.practicePrompt)}</div>
                          </div>
                        </div>
                      )}

                      {/* Failed retry button */}
                      {msg.failed && msg.queryPrompt && (
                        <button
                          disabled={isLocked || isLoading}
                          onClick={() => handleSendMessage(msg.queryPrompt)}
                          className="mt-2 px-3 py-1 bg-[#E05615] text-white rounded-lg text-xs font-bold flex items-center space-x-1 hover:bg-[#C2410C] transition cursor-pointer"
                        >
                          <RotateCcw className="w-3 h-3" />
                          <span>Reintentar</span>
                        </button>
                      )}
                    </div>

                    <span className="text-[11px] text-[#665548] mt-1 px-1">
                      {msg.timestamp}
                    </span>
                  </div>
                ))}

                {/* Loading typing indicator */}
                {isLoading && (
                  <div role="status" className="flex items-center space-x-2 bg-white border border-[#E0D5C7] rounded-2xl p-2.5 max-w-[200px] shadow-xs">
                    <Bot className="w-4 h-4 text-[#E05615] animate-spin" />
                    <span className="text-xs text-[#7A6B60] font-medium animate-pulse">Camino está pensando...</span>
                  </div>
                )}
                <div ref={messagesEndRef} />
              </div>

              {/* Quick suggestion chips (Contextual) */}
              <div className="px-3 py-1.5 bg-[#F2ECE1] border-t border-[#E6DAC8] flex items-center space-x-1.5 overflow-x-auto text-[11px] no-scrollbar">
                {isQuizActive && isQuizAnswered ? (
                  <>
                    <button
                      disabled={isLocked || isLoading}
                      onClick={() => handleSendMessage('¿Por qué es correcta o incorrecta mi respuesta?')}
                      className="px-2.5 py-1 rounded-full bg-white hover:bg-emerald-50 border border-emerald-300 text-emerald-900 font-medium whitespace-nowrap transition cursor-pointer disabled:opacity-50"
                    >
                      ¿Por qué mi respuesta?
                    </button>
                    <button
                      disabled={isLocked || isLoading}
                      onClick={() => handleSendMessage('Explícame la regla gramatical de esta pregunta')}
                      className="px-2.5 py-1 rounded-full bg-white hover:bg-emerald-50 border border-emerald-300 text-emerald-900 font-medium whitespace-nowrap transition cursor-pointer disabled:opacity-50"
                    >
                      Explica la regla
                    </button>
                    <button
                      disabled={isLocked || isLoading}
                      onClick={() => handleSendMessage('Dame otro ejemplo similar')}
                      className="px-2.5 py-1 rounded-full bg-white hover:bg-emerald-50 border border-emerald-300 text-emerald-900 font-medium whitespace-nowrap transition cursor-pointer disabled:opacity-50"
                    >
                      Otro ejemplo
                    </button>
                  </>
                ) : (
                  <>
                    <button
                      disabled={isLocked || isLoading}
                      onClick={() => handleSendMessage('¿Cuál es la diferencia entre ser y estar?')}
                      className="px-2.5 py-1 rounded-full bg-white hover:bg-[#FAF7F2] border border-[#E0D5C7] text-[#52443B] font-medium whitespace-nowrap transition cursor-pointer disabled:opacity-50"
                    >
                      Ser vs Estar
                    </button>
                    <button
                      disabled={isLocked || isLoading}
                      onClick={() => handleSendMessage('¿Cómo se dice "Where is the train station" en español?')}
                      className="px-2.5 py-1 rounded-full bg-white hover:bg-[#FAF7F2] border border-[#E0D5C7] text-[#52443B] font-medium whitespace-nowrap transition cursor-pointer disabled:opacity-50"
                    >
                      ¿Dónde está la estación?
                    </button>
                    <button
                      disabled={isLocked || isLoading}
                      onClick={() => handleSendMessage('Dame un consejo para conjugar verbos regulares')}
                      className="px-2.5 py-1 rounded-full bg-white hover:bg-[#FAF7F2] border border-[#E0D5C7] text-[#52443B] font-medium whitespace-nowrap transition cursor-pointer disabled:opacity-50"
                    >
                      Verbos regulares
                    </button>
                  </>
                )}
              </div>

              {/* Chat Input Bar */}
              <div className="p-3 bg-white border-t border-[#EADFCF] flex items-center space-x-2">
                <input
                  ref={inputRef}
                  data-testid="chatbot-input" aria-label="Ask Camino" maxLength={500}
                  type="text"
                  disabled={isLocked} readOnly={isLoading}
                  value={inputValue}
                  onChange={(e) => setInputValue(e.target.value)}
                  onKeyDown={handleKeyDown}
                  placeholder={
                    isLocked 
                      ? '🔒 Responde la pregunta para consultar...' 
                      : 'Pregunta sobre vocabulario o gramática...'
                  }
                  className="min-w-0 flex-1 bg-[#FAF7F2] border border-[#E0D5C7] rounded-xl px-3 py-2 text-xs sm:text-sm text-[#24140E] placeholder:text-[#94877D] focus:outline-hidden focus:border-[#E05615] focus:ring-1 focus:ring-[#E05615] disabled:bg-gray-100 disabled:cursor-not-allowed disabled:text-gray-400"
                />
                <button
                  data-testid="chatbot-send-btn" aria-label="Send message"
                  disabled={isLocked || isLoading || !inputValue.trim()}
                  onClick={() => handleSendMessage()}
                  className="p-2.5 rounded-xl bg-gradient-to-r from-[#C2410C] to-[#E05615] hover:from-[#A33408] hover:to-[#C2410C] text-white shadow-md disabled:opacity-40 disabled:cursor-not-allowed transition hover:scale-105 active:scale-95 cursor-pointer shrink-0"
                  title={isLocked ? 'Bloqueado durante pregunta activa' : 'Enviar mensaje'}
                >
                  <Send className="w-4 h-4" />
                </button>
              </div>
            </>
          )}
        </div>
      )}

      {/* Floating Chatbot Trigger Button (Fixed in visible viewport near bottom-right) */}
      <div 
        className={`camino-toggle fixed z-[70] select-none transition-all duration-300 ${
          isQuizActive
            ? 'bottom-5 right-5 sm:bottom-6 sm:right-6'
            : 'bottom-6 right-6 sm:bottom-8 sm:right-8'
        }`}
        title={isLocked ? '🔒 Consulta al tutor bloqueada durante la pregunta activa' : 'Pregunta al tutor Camino (IA)'}
      >
        <button
          data-testid="floating-chatbot-btn"
          aria-label={isLocked ? 'Tutor bloqueado' : 'Pregunta al tutor Camino'}
          aria-disabled={isLocked}
          onClick={handleIconClick}
          className={`relative group p-3.5 sm:p-4 rounded-full shadow-2xl transition-all duration-300 transform cursor-pointer ${
            isLocked
              ? 'bg-gradient-to-br from-amber-600 to-amber-800 text-amber-200 border-2 border-amber-400/70 hover:scale-105 opacity-90'
              : 'bg-gradient-to-br from-[#C2410C] via-[#E05615] to-[#F59E0B] text-white border-2 border-amber-200/80 hover:scale-110 active:scale-95 hover:shadow-amber-500/30'
          }`}
        >
          {/* Subtle glow / pulse animation */}
          {!isLocked && (
            <span className="absolute -inset-1 rounded-full bg-amber-400/30 blur-sm group-hover:bg-amber-400/50 animate-pulse pointer-events-none" />
          )}

          {/* Icon: Lock or Robot Tutor */}
          <div className="relative flex items-center justify-center">
            {isLocked ? (
              <Lock className="w-6 h-6 sm:w-7 sm:h-7 text-amber-100" />
            ) : (
              <Bot className="w-6 h-6 sm:w-7 sm:h-7 text-white" />
            )}
          </div>

          {/* Online green indicator badge */}
          {!isLocked && (
            <span className="absolute top-0 right-0 w-3.5 h-3.5 bg-emerald-400 border-2 border-white rounded-full shadow-xs animate-ping" />
          )}
          {!isLocked && (
            <span className="absolute top-0 right-0 w-3.5 h-3.5 bg-emerald-500 border-2 border-white rounded-full shadow-xs" />
          )}

          {/* Lock badge if locked */}
          {isLocked && (
            <span className="absolute -top-1 -right-1 bg-amber-900 border border-amber-300 text-[10px] text-amber-200 rounded-full px-1 font-bold shadow-xs">
              🔒
            </span>
          )}

          {/* Hover Tooltip */}
          <div className="absolute right-full mr-3 top-1/2 -translate-y-1/2 hidden group-hover:flex items-center px-3 py-1.5 bg-[#24140E] text-white text-xs font-bold rounded-xl shadow-xl whitespace-nowrap pointer-events-none border border-amber-500/30 animate-fadeIn">
            <span>{isLocked ? '🔒 Tutor bloqueado en pregunta' : 'Pregunta al tutor Camino (IA)'}</span>
            <span className="absolute left-full top-1/2 -translate-y-1/2 border-4 border-transparent border-l-[#24140E]" />
          </div>
        </button>
      </div>
    </>
  );
};
