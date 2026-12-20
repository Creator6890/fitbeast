import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { parseHealthXml } from '../src/lib/parser';
import { analyze } from '../src/lib/engine';
import { vo2Percentile } from '../src/lib/metrics';
import type { DayMetrics } from '../src/lib/types';

const sample = (f: string) => parseHealthXml(readFileSync(new URL(`../samples/${f}`, import.meta.url), 'utf8'));

describe('engine: healthy profile', () => {
  const parsed = sample('sample-healthy.xml');
  const rep = analyze(parsed.days, parsed.profile);

  it('score is strong and there are no doctor-level flags', () => {
    expect(rep.score).toBeGreaterThanOrEqual(70);
    expect(rep.scoreLabel).toBe('Optimal');
    expect(rep.findings.filter((f) => f.severity === 'urgent' || f.severity === 'discuss')).toHaveLength(0);
  });

  it('builds all five pillars', () => {
    expect(rep.pillars.map((p) => p.id).sort()).toEqual(['activity', 'body', 'cardio', 'recovery', 'sleep']);
    for (const p of rep.pillars) expect(p.score).toBeGreaterThanOrEqual(50);
  });

  it('has no lifestyle focus areas and recommends maintenance', () => {
    expect(rep.focus).toHaveLength(0);
    expect(rep.actions.map((a) => a.id)).toContain('maintain');
  });

  it('anchors on the last day of data, not today', () => {
    expect(rep.anchorDay).toBe('2026-12-19');
    expect(rep.stats.days).toBe(120);
    expect(rep.stats.ageYears).toBe(34);
  });
});

describe('engine: concerning profile', () => {
  const parsed = sample('sample-risk.xml');
  const rep = analyze(parsed.days, parsed.profile);
  const ids = rep.findings.map((f) => f.id);
  const sev = (id: string) => rep.findings.find((f) => f.id === id)?.severity;

  it('flags the medical signals present in the data', () => {
    for (const id of [
      'irregular_rhythm',
      'breathing_disturbances',
      'spo2_low',
      'bp_stage2',
      'glucose_high',
      'resting_hr_high',
      'vo2max_very_low',
      'walking_steadiness_low',
      'weight_loss',
      'wrist_temp_high',
      'high_hr_event',
      'low_hr_event',
      'walking_asymmetry',
    ]) {
      expect(ids, `missing finding ${id}`).toContain(id);
    }
    expect(sev('irregular_rhythm')).toBe('urgent');
    expect(sev('breathing_disturbances')).toBe('discuss');
    expect(sev('bp_stage2')).toBe('discuss');
  });

  it('does not invent flags', () => {
    expect(ids).not.toContain('hr_recovery_low');
    expect(ids).not.toContain('falls');
    expect(ids).not.toContain('afib_burden');
  });

  it('flags lifestyle levers', () => {
    const fids = rep.focus.map((f) => f.id);
    for (const id of ['steps', 'cardio_volume', 'strength', 'sleep_duration', 'sleep_consistency', 'vo2max', 'bmi', 'daylight', 'hearing', 'sedentary']) {
      expect(fids, `missing focus ${id}`).toContain(id);
    }
  });

  it('score is low and actions prioritise a doctor visit', () => {
    expect(rep.score).toBeLessThan(50);
    expect(rep.scoreLabel).toBe('Priority');
    const aids = rep.actions.map((a) => a.id);
    expect(aids).toContain('book-checkup');
    expect(aids).toContain('sleep-study');
    expect(aids).toContain('afib-workup');
    expect(aids).toContain('strength2');
    expect(aids[0]).toBe('book-checkup');
    expect(rep.actions.length).toBeLessThanOrEqual(7);
  });

  it('every finding carries evidence with real numbers and guidance', () => {
    for (const f of rep.findings) {
      expect(f.evidence.length).toBeGreaterThan(40);
      expect(f.guidance.length).toBeGreaterThan(40);
    }
  });
});

describe('engine: edge cases', () => {
  it('returns an empty report for no data', () => {
    const rep = analyze({}, {});
    expect(rep.score).toBe(0);
    expect(rep.findings).toHaveLength(0);
    expect(rep.summary).toMatch(/Import an Apple Health export/);
  });

  it('handles a single day without crashing and emits no false alarms', () => {
    const days: Record<string, DayMetrics> = {
      '2026-05-01': { steps: 8200, restingHr: 58, sleepAsleepMin: 450, exerciseMin: 30, activeKcal: 520, hrAvg: 68, hrvAvg: 60 },
    };
    const rep = analyze(days, { sex: 'female', birthDate: '1990-01-01' });
    expect(rep.score).toBeGreaterThan(0);
    expect(rep.findings.filter((f) => f.severity === 'urgent')).toHaveLength(0);
    expect(rep.focus.map((f) => f.id)).toContain('strength');
  });

  it('does not flag resting-HR rise for a normal fluctuation', () => {
    const days: Record<string, DayMetrics> = {};
    for (let i = 0; i < 100; i++) {
      const d = new Date(Date.UTC(2026, 0, 1 + i)).toISOString().slice(0, 10);
      days[d] = { restingHr: 58 + (i % 2), steps: 9000 };
    }
    days['2026-04-10'] = { restingHr: 61, steps: 9000 };
    const rep = analyze(days, {});
    expect(rep.findings.map((f) => f.id)).not.toContain('resting_hr_rise');
  });

  it('flags resting-HR rise when the 14-day average is 7+ bpm above baseline', () => {
    const days: Record<string, DayMetrics> = {};
    for (let i = 0; i < 104; i++) {
      const d = new Date(Date.UTC(2026, 0, 1 + i)).toISOString().slice(0, 10);
      days[d] = { restingHr: i >= 90 ? 58 + 9 : 58, steps: 9000 };
    }
    const rep = analyze(days, {});
    expect(rep.findings.map((f) => f.id)).toContain('resting_hr_rise');
  });

  it('VO2max percentile interpolates against FRIEND norms', () => {
    // 30–39 male: 25th=35.9, 50th=42.4
    expect(vo2Percentile(35.9, 34, 'male')).toBe(25);
    expect(vo2Percentile(42.4, 34, 'male')).toBe(50);
    expect(vo2Percentile(20, 34, 'male')!).toBeLessThan(10);
    expect(vo2Percentile(60, 34, 'male')!).toBeGreaterThan(90);
    // women are held to women's norms
    expect(vo2Percentile(42.4, 34, 'female')!).toBeGreaterThan(80);
  });
});
