import { useMemo, useState } from 'react';
import type { DayMetrics } from '../lib/types';
import { SERIES, movingAvg, recentVsPrior, seriesById, seriesPoints, type Point } from '../lib/series';
import { LineChart, longDay } from './ui';
import { clockFromMin } from '../lib/series';

const RANGES: { id: string; label: string; n?: number }[] = [
  { id: '30', label: '30 days', n: 30 },
  { id: '90', label: '90 days', n: 90 },
  { id: '365', label: '1 year', n: 365 },
  { id: 'all', label: 'All' },
];

export default function Trends({ days, initialId }: { days: Record<string, DayMetrics>; initialId?: string }) {
  const available = useMemo(() => {
    const counts = new Map<string, number>();
    for (const def of SERIES) counts.set(def.id, seriesPoints(days, def).filter((p) => p.value !== undefined).length);
    return counts;
  }, [days]);
  const firstAvailable = SERIES.find((s) => (available.get(s.id) ?? 0) >= 2)?.id ?? 'resting_hr';
  const [seriesId, setSeriesId] = useState<string>(initialId && (available.get(initialId) ?? 0) > 0 ? initialId : firstAvailable);
  const [rangeId, setRangeId] = useState<string>('90');

  const def = seriesById(seriesId);
  const range = RANGES.find((r) => r.id === rangeId) ?? RANGES[1];
  const all = seriesPoints(days, def);
  const points: Point[] = range.n ? all.slice(-range.n) : all;
  const avg = movingAvg(points, 7);
  const rv = recentVsPrior(all, 30);

  const inRange = points.map((p) => p.value).filter((v): v is number => v !== undefined);
  const valid = all.filter((p) => p.value !== undefined);
  const latest = valid.length ? valid[valid.length - 1] : undefined;
  const min = inRange.length ? Math.min(...inRange) : undefined;
  const max = inRange.length ? Math.max(...inRange) : undefined;
  const avgAll = inRange.length ? inRange.reduce((a, b) => a + b, 0) / inRange.length : undefined;
  const change = rv.recent !== undefined && rv.prior !== undefined ? rv.recent - rv.prior : undefined;
  const changePct = change !== undefined && rv.prior ? (change / Math.abs(rv.prior)) * 100 : undefined;
  const DECIMAL_SERIES = new Set(['resting_hr', 'hr_avg', 'hrv', 'resp_rate', 'breathing_dist', 'vo2max', 'sleep_hours', 'weight', 'body_fat']);
  const tickFmt = (v: number) => {
    if (def.id === 'bedtime') return clockFromMin(v);
    if (def.id === 'steps') return v >= 1000 ? `${v >= 10000 ? Math.round(v / 1000) : (v / 1000).toFixed(1)}k` : String(Math.round(v));
    if (DECIMAL_SERIES.has(def.id)) return v.toFixed(1);
    return String(Math.round(v));
  };

  const groups: { id: string; label: string }[] = [
    { id: 'vitals', label: 'Heart & fitness' },
    { id: 'resp', label: 'Breathing' },
    { id: 'sleep', label: 'Sleep' },
    { id: 'activity', label: 'Activity' },
    { id: 'body', label: 'Body' },
  ];

  return (
    <div className="stack">
      <section className="card trends-head">
        <div>
          <div className="eyebrow">Trends · {all.length} days of data</div>
          <h1>{def.label}</h1>
          <p className="lede">
            {latest ? (
              <>
                Latest reading on {longDay(latest.day)}: <strong>{def.fmt(latest.value!)}</strong>. 7-day average shown as the bold line; dots are daily readings.
              </>
            ) : (
              'No readings for this metric yet.'
            )}
          </p>
        </div>
        <div className="range-toggle">
          {RANGES.map((r) => (
            <button key={r.id} className={r.id === rangeId ? 'active' : ''} onClick={() => setRangeId(r.id)}>
              {r.label}
            </button>
          ))}
        </div>
      </section>

      <div className="trends-grid">
        <section className="card chart-card">
          <div className="chart-legend">
            <span>
              <i style={{ background: 'var(--lime)' }} /> 7-day average
            </span>
            <span>
              <i className="dot" /> daily
            </span>
          </div>
          <LineChart points={points} avg={avg.length > 6 ? avg : undefined} fmt={def.fmt} tickFmt={tickFmt} />
        </section>

        <aside className="card trend-stats">
          <h3>Range summary</h3>
          <div className="kv">
            <span>Average</span>
            <strong>{avgAll !== undefined ? def.fmt(avgAll) : '—'}</strong>
          </div>
          <div className="kv">
            <span>Lowest</span>
            <strong>{min !== undefined ? def.fmt(min) : '—'}</strong>
          </div>
          <div className="kv">
            <span>Highest</span>
            <strong>{max !== undefined ? def.fmt(max) : '—'}</strong>
          </div>
          <div className="kv">
            <span>Readings</span>
            <strong>{inRange.length}</strong>
          </div>
          <hr />
          <h3>Last 30 days vs previous 30</h3>
          {rv.recent !== undefined ? (
            <>
              <div className="kv">
                <span>This month</span>
                <strong>{def.fmt(rv.recent)}</strong>
              </div>
              <div className="kv">
                <span>Previous month</span>
                <strong>{rv.prior !== undefined ? def.fmt(rv.prior) : '—'}</strong>
              </div>
              {change !== undefined && (
                <div className={`big-delta ${changePct !== undefined && Math.abs(changePct) < 2 ? 'flat' : change > 0 ? 'up' : 'down'}`}>
                  {change > 0 ? '▲' : change < 0 ? '▼' : '•'} {def.fmt(Math.abs(change))}
                  {changePct !== undefined && <span> ({changePct > 0 ? '+' : ''}{changePct.toFixed(1)}%)</span>}
                </div>
              )}
            </>
          ) : (
            <p className="muted">Not enough readings in the last 30 days.</p>
          )}
        </aside>
      </div>

      <section>
        <h2 className="picker-title">Pick a metric</h2>
        {groups.map((g) => {
          const items = SERIES.filter((s) => s.group === g.id && (available.get(s.id) ?? 0) > 0);
          if (!items.length) return null;
          return (
            <div className="picker-group" key={g.id}>
              <div className="picker-label">{g.label}</div>
              <div className="picker-chips">
                {items.map((s) => (
                  <button key={s.id} className={`pick-chip ${s.id === seriesId ? 'active' : ''}`} onClick={() => setSeriesId(s.id)}>
                    {s.label}
                    <span className="pick-count">{available.get(s.id)}</span>
                  </button>
                ))}
              </div>
            </div>
          );
        })}
      </section>
    </div>
  );
}
