import { Achievement } from '../types';

export const INITIAL_ACHIEVEMENTS: Achievement[] = [
  {
    id: 'first_steps',
    title: 'First Steps (¡Primeros Pasos!)',
    description: 'Complete your first level in Madrid and greet people like a local.',
    icon: '👟',
    unlocked: false,
    criteria: 'complete_1_level'
  },
  {
    id: 'ser_master',
    title: 'Master of SER (Maestro de SER)',
    description: 'Master the full conjugation of the verb SER across the first three cities.',
    icon: '👑',
    unlocked: false,
    criteria: 'master_ser'
  },
  {
    id: 'first_boss',
    title: 'Concierge Conqueror (Vencedor del Conserje)',
    description: 'Pass the Madrid boss mission with a score of 80% or higher.',
    icon: '🏆',
    unlocked: false,
    criteria: 'complete_boss_madrid'
  },
  {
    id: 'module1_graduate',
    title: 'Module 1 Graduate (Graduado del Módulo 1)',
    description: 'Complete Salamanca and master the first module of the A1 syllabus.',
    icon: '🎓',
    unlocked: false,
    criteria: 'complete_module_1'
  },
  {
    id: 'ser_vs_estar',
    title: 'SER vs ESTAR (El Gran Dilema)',
    description: 'Complete Segovia by distinguishing identity/essence (SER) from location/state (ESTAR).',
    icon: '⚖️',
    unlocked: false,
    criteria: 'master_ser_estar'
  },
  {
    id: 'flamenco_family',
    title: 'Sevillian Heart (Corazón Sevillano)',
    description: 'Introduce family members and use the verb TENER in Sevilla.',
    icon: '💃',
    unlocked: false,
    criteria: 'complete_city_sevilla'
  },
  {
    id: 'alhambra_guide',
    title: 'Albaicín Guide (Guía del Albaicín)',
    description: 'Navigate the Alhambra challenge using prepositions and directions.',
    icon: '🗝️',
    unlocked: false,
    criteria: 'complete_boss_granada'
  },
  {
    id: 'module2_graduate',
    title: 'Module 2 Graduate (Graduado del Módulo 2)',
    description: 'Master regular verbs, family vocabulary, the house, and directions.',
    icon: '📜',
    unlocked: false,
    criteria: 'complete_module_2'
  },
  {
    id: 'clock_master',
    title: 'Timekeeper (Amo del Tiempo)',
    description: 'Tell the time and state exact dates accurately in Córdoba.',
    icon: '⌛',
    unlocked: false,
    criteria: 'complete_city_cordoba'
  },
  {
    id: 'sun_navigator',
    title: 'Sun Navigator (Marinero de la Luz)',
    description: 'Master weather expressions with the verb HACER in Málaga.',
    icon: '☀️',
    unlocked: false,
    criteria: 'complete_city_malaga'
  },
  {
    id: 'very_much',
    title: 'MUY vs MUCHO Master (Maestro de MUY y MUCHO)',
    description: 'Distinguish MUY (with adjectives) from MUCHO (with nouns) in Cádiz.',
    icon: '🎭',
    unlocked: false,
    criteria: 'master_muy_mucho'
  },
  {
    id: 'module3_graduate',
    title: 'Module 3 Graduate (Graduado del Módulo 3)',
    description: 'Complete Module 3: telling time, weather, likes (GUSTAR), HAY, and HACER.',
    icon: '🌟',
    unlocked: false,
    criteria: 'complete_module_3'
  },
  {
    id: 'morning_runner',
    title: 'Early Riser (Madrugador)',
    description: 'Master reflexive verbs and daily routines in Valencia.',
    icon: '🌅',
    unlocked: false,
    criteria: 'complete_city_valencia'
  },
  {
    id: 'campus_scholar',
    title: 'Campus Scholar (Estudiante)',
    description: 'Organize class schedules and city transit routes in Barcelona.',
    icon: '🏛️',
    unlocked: false,
    criteria: 'complete_city_barcelona'
  },
  {
    id: 'noble_friend',
    title: 'True Friend (Amigo)',
    description: 'Describe physical traits, personality, and skills with SABER in Zaragoza.',
    icon: '🤝',
    unlocked: false,
    criteria: 'complete_city_zaragoza'
  },
  {
    id: 'module4_graduate',
    title: 'Module 4 Graduate (Graduado del Módulo 4)',
    description: 'Complete Module 4: daily routines, reflexive verbs, university life, and descriptions.',
    icon: '🎖️',
    unlocked: false,
    criteria: 'complete_module_4'
  },
  {
    id: 'pintxo_master',
    title: 'Pintxo Master (Rey de los Pintxos)',
    description: 'Order food at the counter and master the irregular verb IR + AL in Bilbao.',
    icon: '🍢',
    unlocked: false,
    criteria: 'complete_city_bilbao'
  },
  {
    id: 'michelin_diner',
    title: 'Gourmet Diner (Comensal Gourmet)',
    description: 'Order a full restaurant menu and use the verb QUERER in San Sebastián.',
    icon: '🍷',
    unlocked: false,
    criteria: 'complete_city_san_sebastian'
  },
  {
    id: 'camino_conqueror',
    title: 'Victorious Pilgrim (Peregrino Victorioso)',
    description: 'Reach Plaza del Obradoiro in Santiago and master the verb PODER.',
    icon: '🐚',
    unlocked: false,
    criteria: 'complete_all_15_cities'
  },
  {
    id: 'fiesta_legend',
    title: 'La Gran Fiesta Legend (¡Leyenda!)',
    description: 'Complete all festival milestones and pass the official BAESP101 assessment.',
    icon: '🎉',
    unlocked: false,
    criteria: 'pass_final_assessment'
  },
  {
    id: 'gold_hoarder',
    title: 'Gold Collector (Ahorrador de Oro)',
    description: 'Collect more than 3,000 gold coins (monedas) in your travel pouch.',
    icon: '💰',
    unlocked: false,
    criteria: 'reach_3000_coins'
  },
  {
    id: 'streak_hero',
    title: 'Consistent Traveler (Viajero Constante)',
    description: 'Keep a 5-day learning streak or complete 5 days of your study plan.',
    icon: '🔥',
    unlocked: false,
    criteria: 'study_5_days'
  }
];
