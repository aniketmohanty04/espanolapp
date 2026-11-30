import { describe, it, expect, vi, beforeEach } from 'vitest';
import React from 'react';
import { renderToString } from 'react-dom/server';
import { ALL_CITIES, reconcileProgression } from '../data/citiesData';
import { INITIAL_PROGRESS } from '../services/storageService';
import { PlayerProgress } from '../types';

const mockUseGame = vi.fn();

vi.mock('../context/GameContext', () => ({
  useGame: () => mockUseGame(),
}));

import { WorldMap } from '../components/WorldMap';

function makeProgress(overrides: Partial<PlayerProgress> = {}): PlayerProgress {
  return {
    ...INITIAL_PROGRESS,
    stats: {
      ...INITIAL_PROGRESS.stats,
      ...(overrides.stats || {}),
    },
    unlockedCityIds: overrides.unlockedCityIds || ['madrid'],
    completedLevels: overrides.completedLevels || {},
    completedBosses: overrides.completedBosses || {},
  };
}

describe('WorldMap (15-City Spain Map)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('renders all 15 Spanish cities across 5 modules with XP, coins, and legend states', () => {
    const progress = makeProgress({
      stats: { ...INITIAL_PROGRESS.stats, xp: 450, coins: 120 },
      unlockedCityIds: ['madrid', 'toledo'],
      completedBosses: {
        madrid: { scorePercent: 100, passed: true, completedAt: '2026-01-01T00:00:00.000Z' },
      },
    });

    mockUseGame.mockReturnValue({ progress, isLoading: false });

    const html = renderToString(
      <WorldMap onSelectCity={vi.fn()} onOpenFestival={vi.fn()} />
    ).replace(/<!-- -->/g, '');

    expect(ALL_CITIES).toHaveLength(15);
    for (const city of ALL_CITIES) {
      expect(html).toContain(city.name);
    }

    // 5 module strip cards
    for (let m = 1; m <= 5; m++) {
      expect(html).toContain(`Module ${m}`);
    }

    // Live XP, Coins, Bosses, and Cities counters
    expect(html).toContain('450');
    expect(html).toContain('XP');
    expect(html).toContain('120');
    expect(html).toContain('Coins (Monedas)');
    expect(html).toContain('1 / 15 Bosses (Jefes)');
    expect(html).toContain('2 / 15 Cities (Ciudades)');

    // All 4 legend states
    expect(html).toContain('Completed (Superada)');
    expect(html).toContain('Current (Actual)');
    expect(html).toContain('Available (Disponible)');
    expect(html).toContain('Locked (Bloqueada)');
  });

  it('marks Madrid as Actual on fresh progress and locks the remaining 14 cities', () => {
    const progress = reconcileProgression(makeProgress());
    mockUseGame.mockReturnValue({ progress });

    const html = renderToString(
      <WorldMap onSelectCity={vi.fn()} onOpenFestival={vi.fn()} />
    ).replace(/<!-- -->/g, '');

    expect(progress.unlockedCityIds).toEqual(['madrid']);
    expect(html).toContain('Madrid — Actual (0/10 niveles)');
    expect(html).toContain('Toledo — Bloqueada (0/10 niveles)');
    expect(html).toContain('Santiago de Compostela — Bloqueada (0/10 niveles)');
    expect(html).toContain('Explore Madrid (Explorar)');
  });

  it('shows La Gran Fiesta unlocked milestone when all 15 bosses are defeated', () => {
    const completedBosses: PlayerProgress['completedBosses'] = {};
    for (const city of ALL_CITIES) {
      completedBosses[city.id] = {
        scorePercent: 100,
        passed: true,
        completedAt: '2026-01-01T00:00:00.000Z',
      };
    }

    const progress = reconcileProgression(
      makeProgress({
        stats: { ...INITIAL_PROGRESS.stats, xp: 9500, coins: 1500 },
        unlockedCityIds: ALL_CITIES.map(c => c.id),
        completedBosses,
      })
    );
    mockUseGame.mockReturnValue({ progress });

    const html = renderToString(
      <WorldMap onSelectCity={vi.fn()} onOpenFestival={vi.fn()} />
    ).replace(/<!-- -->/g, '');

    expect(html).toContain('15 / 15 Bosses (Jefes)');
    expect(html).toContain('15 / 15 Cities (Ciudades)');
    expect(html).toContain('¡La Gran Fiesta Desbloqueada!');
  });
});
