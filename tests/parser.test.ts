import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { HealthAggregator, parseHealthXml } from '../src/lib/parser';

const read = (f: string) => readFileSync(new URL(`../samples/${f}`, import.meta.url), 'utf8');

describe('parser: healthy sample', () => {
  const xml = read('sample-healthy.xml');
  const res = parseHealthXml(xml);

  it('captures profile characteristics', () => {
    expect(res.profile.sex).toBe('male');
    expect(res.profile.birthDate).toBe('1992-04-18');
    expect(res.profile.heightCm).toBe(178);
  });

  it('rolls up the full date range', () => {
    expect(res.stats.firstDay).toBe('2026-08-22');
    expect(res.stats.lastDay).toBe('2026-12-19');
    expect(res.stats.days).toBe(120);
    expect(res.stats.records).toBeGreaterThan(15000);
  });

  it('computes daily values correctly', () => {
    const d = res.days['2026-12-19'];
    expect(d).toBeDefined();
    expect(d.steps).toBeGreaterThan(6500);
    expect(d.steps).toBeLessThan(16000);
    expect(d.sleepAsleepMin).toBeGreaterThan(425); // 450 minus the day's bedtime jitter (0-15 min)
    expect(d.sleepAsleepMin).toBeLessThanOrEqual(450);
    expect(d.sleepInBedMin).toBeGreaterThan(455);
    expect(d.sleepInBedMin).toBeLessThan(500);
    expect(d.sleepDeepMin).toBe(60);
    expect(d.sleepRemMin).toBe(90);
    expect(d.sleepStartMin).toBeLessThan(-30); // ~22:40-23:10 the previous evening
    expect(d.restingHr).toBeGreaterThan(50);
    expect(d.restingHr).toBeLessThan(63);
    expect(d.hrvAvg).toBeGreaterThan(45);
    expect(d.hrAvg).toBeGreaterThan(50);
    expect(d.hrMax).toBeGreaterThanOrEqual(d.hrAvg!);
    expect(d.spo2Avg).toBeGreaterThan(95);
    expect(d.breathingDisturbances).toBeGreaterThan(0);
    expect(d.breathingDisturbances).toBeLessThan(6);
    const vo2Days = Object.entries(res.days).filter(([, m]) => m.vo2max !== undefined);
    expect(vo2Days.length).toBeGreaterThan(10);
    expect(vo2Days[vo2Days.length - 1][1].vo2max).toBeGreaterThan(43);
  });

  it('does not double count steps recorded by iPhone and Watch in the same hour', () => {
    // Build a minimal export: both devices report in hour 10 on the same day.
    const header = '<?xml version="1.0"?><HealthData>';
    const mk = (src: string, v: number) =>
      `<Record type="HKQuantityTypeIdentifierStepCount" sourceName="${src}" unit="count" startDate="2026-01-10 10:05:00 +0530" endDate="2026-01-10 10:35:00 +0530" value="${v}"/>`;
    const xml2 = header + mk('Apple Watch', 600) + mk('iPhone', 300) + '</HealthData>';
    const r = parseHealthXml(xml2);
    expect(r.days['2026-01-10'].steps).toBe(600);
  });

  it('sums single-source additive metrics normally', () => {
    const header = '<?xml version="1.0"?><HealthData>';
    const mk = (hour: string, v: number) =>
      `<Record type="HKQuantityTypeIdentifierStepCount" sourceName="Apple Watch" unit="count" startDate="2026-01-10 ${hour}:05:00 +0530" endDate="2026-01-10 ${hour}:35:00 +0530" value="${v}"/>`;
    const r = parseHealthXml(header + mk('09', 400) + mk('10', 600) + '</HealthData>');
    expect(r.days['2026-01-10'].steps).toBe(1000);
  });
});

describe('parser: chunk boundaries', () => {
  const xml = read('sample-healthy.xml');

  it('gives identical results for whole-string and 7-char chunked feeding', () => {
    const whole = parseHealthXml(xml);
    const agg = new HealthAggregator();
    for (let i = 0; i < xml.length; i += 7) agg.feed(xml.slice(i, i + 7));
    const chunked = agg.finish();
    expect(JSON.stringify(chunked.days)).toBe(JSON.stringify(whole.days));
    expect(chunked.stats.parsed).toBe(whole.stats.parsed);
  });

  it('handles records split across chunk boundaries and CRLF line endings', () => {
    const agg = new HealthAggregator();
    const x = read('sample-healthy.xml').replace(/\n/g, '\r\n');
    const sizes = [1, 3, 4096, 17, 9000, 2, 100000];
    let pos = 0;
    let k = 0;
    while (pos < x.length) {
      const n = sizes[k++ % sizes.length];
      agg.feed(x.slice(pos, pos + n));
      pos += n;
    }
    const r = agg.finish();
    expect(r.stats.days).toBe(120);
    expect(r.days['2026-12-19'].sleepAsleepMin).toBe(437);
  });
});

describe('parser: units and conversions', () => {
  const x = `<?xml version="1.0"?><HealthData>
  <Record type="HKQuantityTypeIdentifierDistanceWalkingRunning" sourceName="iPhone" unit="mi" startDate="2026-02-01 09:00:00 +0530" endDate="2026-02-01 10:00:00 +0530" value="2"/>
  <Record type="HKQuantityTypeIdentifierActiveEnergyBurned" sourceName="Watch" unit="kJ" startDate="2026-02-01 09:00:00 +0530" endDate="2026-02-01 09:30:00 +0530" value="418.4"/>
  <Record type="HKQuantityTypeIdentifierBodyMass" sourceName="Health" unit="lb" startDate="2026-02-01 07:00:00 +0530" endDate="2026-02-01 07:00:00 +0530" value="176.37"/>
  <Record type="HKQuantityTypeIdentifierOxygenSaturation" sourceName="Watch" unit="%" startDate="2026-02-01 03:00:00 +0530" endDate="2026-02-01 03:00:00 +0530" value="0.97"/>
  <Record type="HKQuantityTypeIdentifierBloodGlucose" sourceName="Health" unit="mmol/L" startDate="2026-02-01 07:00:00 +0530" endDate="2026-02-01 07:00:00 +0530" value="5.5"/>
  <Record type="HKQuantityTypeIdentifierHeartRate" sourceName="Watch" unit="count/min" startDate="2026-02-01 07:00:00 +0530" endDate="2026-02-01 07:00:00 +0530" value="300"/>
  <Record type="HKQuantityTypeIdentifierHeartRate" sourceName="Watch" unit="count/min" startDate="2026-02-01 08:00:00 +0530" endDate="2026-02-01 08:00:00 +0530" value="60"/>
  </HealthData>`;
  const r = parseHealthXml(x);
  const d = r.days['2026-02-01'];

  it('converts distance, energy, mass, SpO2 and glucose to canonical units', () => {
    expect(d.distanceKm).toBeCloseTo(3.22, 2);
    expect(d.activeKcal).toBe(100);
    expect(d.weightKg).toBeCloseTo(80, 1);
    expect(d.spo2Avg).toBe(97);
    expect(d.glucoseAvg).toBe(99);
  });

  it('drops physiologically impossible heart-rate readings', () => {
    expect(d.hrAvg).toBe(60);
    expect(d.hrMax).toBe(60);
    expect(d.hrCount).toBe(1);
  });

  it('ignores unknown record types without failing', () => {
    const y = `<?xml version="1.0"?><HealthData><Record type="HKQuantityTypeIdentifierNotARealMetric" sourceName="X" unit="x" startDate="2026-02-01 09:00:00 +0530" endDate="2026-02-01 09:00:00 +0530" value="5"/></HealthData>`;
    const rr = parseHealthXml(y);
    expect(rr.stats.skipped).toBe(1);
    expect(Object.keys(rr.days)).toHaveLength(0);
  });
});
