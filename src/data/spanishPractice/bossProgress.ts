import type { BossMission, PlayerProgress } from '../../types';

export type BossAnswer = { id: string; answer: string };

export function bossKey(owner: string, mission: BossMission) {
  const email = owner.trim().toLowerCase();
  return email && email !== 'guest'
    ? ['aventura_boss_v1', encodeURIComponent(email), mission.cityId, mission.id].join('::')
    : '';
}

export function answerMatches(candidate: string, expected: string | string[]) {
  const value = candidate.trim().toLowerCase();
  return !!value && [expected].flat().some(answer => answer.trim().toLowerCase() === value);
}

// Resume only a matching prefix of this mission. Never accept a stored score.
export function readBossAnswers(key: string, mission: BossMission): BossAnswer[] {
  if (!key) return [];
  try {
    const rows = JSON.parse(localStorage.getItem(key) || '[]');
    if (!Array.isArray(rows) || rows.length >= mission.questions.length) return [];
    return rows.every((row, index) => row?.id === mission.questions[index].id &&
      typeof row.answer === 'string' && row.answer.trim()) ? rows : [];
  } catch { return []; }
}

export function bossAnswers(progress: PlayerProgress, mission: BossMission, legacyKey: string): BossAnswer[] {
  const saved = progress.bossCheckpoints?.[mission.cityId];
  if (!saved) {
    // A device-only draft predating the last verdict must not restart a finished run.
    return progress.completedBosses[mission.cityId] ? [] : readBossAnswers(legacyKey, mission);
  }
  const rows = saved.answers;
  if (saved.missionId !== mission.id || !Array.isArray(rows) || rows.length > mission.questions.length) return [];
  return rows.every((row, index) => row?.id === mission.questions[index].id &&
    typeof row.answer === 'string' && row.answer.trim()) ? rows : [];
}

export function saveBossAnswers(key: string, rows: BossAnswer[]) {
  if (!key) return false;
  try {
    if (rows.length) localStorage.setItem(key, JSON.stringify(rows));
    else localStorage.removeItem(key);
    return true;
  } catch { return false; }
}
