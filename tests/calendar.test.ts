import { describe, expect, it } from 'vitest';
import {
  HEAT_METRICS,
  dayScore,
  dayScoreLabel,
  dayTitle,
  heatColor,
  heatFraction,
  heatMetricById,
  monthLabel,
  monthMatrix,
  shiftMonth,
  weekDays,
  weekLabel,
  weekdayLong,
} from '../src/lib/calendar';
import type { DayMetrics } from '../src/lib/types';

describe('calendar grids', () => {
  it('monthMatrix returns 6 Monday-start weeks covering the month', () => {
    const cells = monthMatrix(2026, 11); // December 2026 starts on a Tuesday
    expect(cells).toHaveLength(42);
    expect(cells[0]).toBe('2026-11-30'); // Monday before 1 Dec
    expect(cells[1]).toBe('2026-12-01');
    expect(cells.filter((d) => d.startsWith('2026-12'))).toHaveLength(31);
    expect(cells[41]).toBe('2027-01-10');
  });

  it('monthMatrix handles a month starting on Monday (June 2026)', () => {
    const cells = monthMatrix(2026, 5);
    expect(cells[0]).toBe('2026-06-01');
    expect(cells[34]).toBe('2026-07-05');
  });

  it('weekDays returns Monday…Sunday containing the day', () => {
    // 2026-12-19 is a Saturday
    expect(weekDays('2026-12-19')).toEqual([
      '2026-12-14',
      '2026-12-15',
      '2026-12-16',
      '2026-12-17',
      '2026-12-18',
      '2026-12-19',
      '2026-12-20',
    ]);
    // a Monday is the first day of its own week
    expect(weekDays('2026-12-14')[0]).toBe('2026-12-14');
    // a Sunday belongs to the week that started the Monday before
    expect(weekDays('2026-12-20')[0]).toBe('2026-12-14');
  });

  it('shiftMonth clamps the day-of-month and crosses years', () => {
    expect(shiftMonth('2026-12-31', 1)).toBe('2027-01-31');
    expect(shiftMonth('2026-01-31', 1)).toBe('2026-02-28');
    expect(shiftMonth('2024-02-29', 12)).toBe('2025-02-28');
    expect(shiftMonth('2026-01-15', -1)).toBe('2025-12-15');
  });

  it('labels are human readable', () => {
    expect(monthLabel('2026-12-19')).toBe('December 2026');
    expect(weekdayLong('2026-12-19')).toBe('Saturday');
    expect(dayTitle('2026-12-19')).toBe('Sat, 19 Dec 2026');
    expect(weekLabel(weekDays('2026-12-19'))).toBe('14 – 20 Dec 2026');
    expect(weekLabel(weekDays('2026-12-31'))).toBe('28 Dec 2026 – 3 Jan 2027');
    expect(weekLabel(weekDays('2026-11-01'))).toBe('26 Oct – 1 Nov 2026');
  });

  it('weekdays headers start on Monday', () => {
    expect(weekDays('2026-12-14')).toHaveLength(7);
  });
});

describe('dayScore and heat metrics', () => {
  const strong: DayMetrics = { steps: 10000, sleepAsleepMin: 480, exerciseMin: 45, activeKcal: 700, restingHr: 52, hrvAvg: 70, spo2Avg: 97, daylightMin: 45 };
  const weak: DayMetrics = { steps: 2200, sleepAsleepMin: 250, exerciseMin: 2, activeKcal: 180, restingHr: 88, hrvAvg: 18 };

  it('scores a strong day high and a weak day low', () => {
    const hi = dayScore(strong)!;
    const lo = dayScore(weak)!;
    expect(hi).toBeGreaterThanOrEqual(85);
    expect(lo).toBeLessThanOrEqual(30);
    expect(dayScoreLabel(hi)).toBe('Strong day');
    expect(dayScoreLabel(lo)).toBe('Light day');
  });

  it('returns undefined when nothing scorable exists, and still scores a single metric', () => {
    expect(dayScore(undefined)).toBeUndefined();
    expect(dayScore({ weightKg: 80 })).toBeUndefined();
    expect(dayScore({})).toBeUndefined();
    expect(dayScore({ steps: 10000 })).toBe(100);
    expect(dayScore({ steps: 2500 })).toBe(0);
  });

  it('heatFraction uses goals, SpO2 scale and period max for HRV', () => {
    expect(heatFraction('steps', 8000)).toBe(1);
    expect(heatFraction('steps', 4000)).toBeCloseTo(0.5);
    expect(heatFraction('steps', 20000)).toBe(1); // clamped
    expect(heatFraction('sleep', 7.5)).toBe(1);
    expect(heatFraction('score', 50)).toBeCloseTo(0.5);
    expect(heatFraction('spo2', 97)).toBeCloseTo(0.7);
    expect(heatFraction('spo2', 89)).toBe(0);
    expect(heatFraction('hrv', 60, 80)).toBeCloseTo(0.75);
    expect(heatFraction('hrv', 60)).toBe(0);
  });

  it('heatColor steps through red → amber → teal → lime', () => {
    expect(heatColor(0.1)).toBe('var(--red)');
    expect(heatColor(0.5)).toBe('var(--amber)');
    expect(heatColor(0.7)).toBe('var(--teal)');
    expect(heatColor(0.95)).toBe('var(--lime)');
    expect(heatColor(0)).toContain('rgba');
  });

  it('every heat metric reads a well-formed value and formats it', () => {
    const ids = HEAT_METRICS.map((m) => m.id);
    expect(ids).toEqual(['score', 'steps', 'sleep', 'exercise', 'active', 'hrv', 'spo2', 'daylight']);
    for (const hm of HEAT_METRICS) {
      const v = hm.get(strong);
      expect(v, hm.id).toBeTypeOf('number');
      expect(hm.short(v!), hm.id).not.toBe('');
      expect(hm.full(v!), hm.id).not.toBe('');
    }
    expect(heatMetricById('nope').id).toBe('score');
    expect(HEAT_METRICS.find((m) => m.id === 'steps')!.short(12400)).toBe('12k');
    expect(HEAT_METRICS.find((m) => m.id === 'sleep')!.short(7.25)).toBe('7.3h');
  });
});
