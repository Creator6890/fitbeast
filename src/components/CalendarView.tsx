import { useMemo, useState } from 'react';
import type { DayMetrics } from '../lib/types';
import { addDays, sum, sortedDays, workoutLabel } from '../lib/metrics';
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
  weekdayHeaders,
  weekdayLetter,
  weekdayLong,
  type HeatMetric,
  type HeatMetricId,
} from '../lib/calendar';
import { clockFromMin } from '../lib/series';
import { ScoreRing, longDay } from './ui';

type Mode = 'month' | 'week' | 'day';

interface Props {
  days: Record<string, DayMetrics>;
  initialDay?: string;
}

interface StatRow {
  key: string;
  label: string;
  value: string;
  delta?: number;
  goodWhenDown?: boolean;
}

/** 7-day average (days before `day`) for a metric getter. */
function priorAvg(days: Record<string, DayMetrics>, day: string, get: (m: DayMetrics) => number | undefined): number | undefined {
  const vals: number[] = [];
  for (let i = 1; i <= 7; i++) {
    const dm = days[addDays(day, -i)];
    if (!dm) continue;
    const v = get(dm);
    if (v !== undefined && isFinite(v)) vals.push(v);
  }
  return vals.length ? sum(vals) / vals.length : undefined;
}

function buildStats(m: DayMetrics, days: Record<string, DayMetrics>, day: string): StatRow[] {
  const rows: StatRow[] = [];
  const n = (v: number) => Math.round(v).toLocaleString('en-US');
  const add = (key: string, label: string, v: number | undefined, fmt: (v: number) => string, get: (x: DayMetrics) => number | undefined, goodWhenDown = false) => {
    if (v === undefined || !isFinite(v)) return;
    const base = priorAvg(days, day, get);
    const delta = base !== undefined && base !== 0 ? ((v - base) / Math.abs(base)) * 100 : undefined;
    rows.push({ key, label, value: fmt(v), delta, goodWhenDown });
  };
  add('steps', 'Steps', m.steps, (v) => n(v), (x) => x.steps);
  add('sleep', 'Sleep', m.sleepAsleepMin, (v) => `${(v / 60).toFixed(1)} h`, (x) => x.sleepAsleepMin);
  add('recovery', 'Recovery', m.recoveryPct, (v) => `${Math.round(v)} %`, (x) => x.recoveryPct);
  add('rhr', 'Resting HR', m.restingHr, (v) => `${Math.round(v)} bpm`, (x) => x.restingHr, true);
  add('hrv', 'HRV', m.hrvAvg, (v) => `${Math.round(v)} ms`, (x) => x.hrvAvg);
  add('exercise', 'Exercise', m.exerciseMin, (v) => `${Math.round(v)} min`, (x) => x.exerciseMin);
  add('active', 'Active energy', m.activeKcal, (v) => `${Math.round(v)} kcal`, (x) => x.activeKcal);
  add('distance', 'Distance', m.distanceKm, (v) => `${v.toFixed(1)} km`, (x) => x.distanceKm);
  add('stand', 'Stand hours', m.stoodHours, (v) => `${Math.round(v)} h`, (x) => x.stoodHours);
  add('daylight', 'Daylight', m.daylightMin, (v) => `${Math.round(v)} min`, (x) => x.daylightMin);
  add('spo2', 'Blood oxygen', m.spo2Avg, (v) => `${v.toFixed(1)} %`, (x) => x.spo2Avg);
  add('resp', 'Respiratory rate', m.respRate, (v) => `${v.toFixed(1)} /min`, (x) => x.respRate);
  add('breath', 'Breathing disturbances', m.breathingDisturbances, (v) => `${v.toFixed(1)} /hr`, (x) => x.breathingDisturbances, true);
  add('wrist', 'Wrist temperature', m.wristTempC, (v) => `${v.toFixed(1)} °C`, (x) => x.wristTempC);
  add('vo2', 'VO₂max', m.vo2max, (v) => `${v.toFixed(1)}`, (x) => x.vo2max);
  add('weight', 'Weight', m.weightKg, (v) => `${v.toFixed(1)} kg`, (x) => x.weightKg);
  add('audio', 'Environmental sound', m.audioEnvDb, (v) => `${Math.round(v)} dB`, (x) => x.audioEnvDb, true);
  return rows;
}

function DayRing({ frac, color }: { frac: number; color: string }) {
  const r = 14;
  const c = 2 * Math.PI * r;
  const f = Math.max(0, Math.min(1, frac));
  return (
    <svg className="cal-ring" viewBox="0 0 34 34" aria-hidden="true">
      <circle cx="17" cy="17" r={r} fill="none" stroke="rgba(255,255,255,0.08)" strokeWidth="3.6" />
      {f > 0 && (
        <circle
          cx="17"
          cy="17"
          r={r}
          fill="none"
          stroke={color}
          strokeWidth="3.6"
          strokeLinecap="round"
          strokeDasharray={`${Math.max(0.03, f) * c} ${c}`}
          transform="rotate(-90 17 17)"
        />
      )}
    </svg>
  );
}

function periodSummary(days: Record<string, DayMetrics>, list: string[]) {
  const scores: number[] = [];
  let steps = 0;
  let stepsDays = 0;
  let exercise = 0;
  let exerciseDays = 0;
  const sleeps: number[] = [];
  let workouts = 0;
  for (const d of list) {
    const m = days[d];
    if (!m) continue;
    const s = dayScore(m);
    if (s !== undefined) scores.push(s);
    if (m.steps !== undefined) {
      steps += m.steps;
      stepsDays++;
    }
    if (m.exerciseMin !== undefined) {
      exercise += m.exerciseMin;
      exerciseDays++;
    }
    if (m.sleepAsleepMin) sleeps.push(m.sleepAsleepMin / 60);
    workouts += (m.workouts || []).length;
  }
  return {
    scoreAvg: scores.length ? Math.round(sum(scores) / scores.length) : undefined,
    stepsTotal: stepsDays ? steps : undefined,
    stepsDays,
    exerciseTotal: exerciseDays ? Math.round(exercise) : undefined,
    exerciseDays,
    sleepAvg: sleeps.length ? sum(sleeps) / sleeps.length : undefined,
    sleepDays: sleeps.length,
    workouts,
  };
}

export default function CalendarView({ days, initialDay }: Props) {
  const entries = useMemo(() => sortedDays(days), [days]);
  const anchor = entries.length ? entries[entries.length - 1][0] : '';

  const [mode, setMode] = useState<Mode>(initialDay ? 'day' : 'month');
  const [selected, setSelected] = useState(initialDay || anchor);
  const [metricId, setMetricId] = useState<HeatMetricId>('score');

  if (!anchor) {
    return (
      <div className="card">
        <h2>No data to show in the calendar</h2>
        <p className="muted" style={{ marginTop: 8 }}>
          Import an Apple Health export to browse your days, weeks and months here.
        </p>
      </div>
    );
  }

  const metric: HeatMetric = heatMetricById(metricId);
  const [year, monthNum] = [Number(selected.slice(0, 4)), Number(selected.slice(5, 7)) - 1];
  const monthKey = selected.slice(0, 7);
  const cells = monthMatrix(year, monthNum);
  const week = weekDays(selected);
  const weekKey = week[0];

  const rawValue = (d: string): number | undefined => {
    const m = days[d];
    if (!m) return undefined;
    const v = metric.get(m);
    return v === undefined || !isFinite(v) ? undefined : v;
  };

  // Max within the visible period, used to scale metrics without a goal (HRV).
  let periodMax = 0;
  const scan = mode === 'week' ? week : cells.filter((d) => d.slice(0, 7) === monthKey);
  for (const d of scan) {
    const v = rawValue(d);
    if (v !== undefined && v > periodMax) periodMax = v;
  }

  const shift = (delta: number) => {
    if (mode === 'month') setSelected(shiftMonth(selected, delta));
    else if (mode === 'week') setSelected(addDays(selected, delta * 7));
    else setSelected(addDays(selected, delta));
  };

  const title = mode === 'month' ? monthLabel(selected) : mode === 'week' ? weekLabel(week) : dayTitle(selected);
  const m = days[selected];
  const score = dayScore(m);
  const stats = m ? buildStats(m, days, selected) : [];

  // Period summary (month grid or week) and comparison period.
  const monthList = cells.filter((d) => d.slice(0, 7) === monthKey);
  const curSummary = periodSummary(days, mode === 'week' ? week : monthList);
  const prevSummary = periodSummary(days, mode === 'week' ? weekDays(addDays(week[0], -7)) : []);
  const daysWithDataInMonth = monthList.filter((d) => days[d] !== undefined).length;

  const sleepStages = (() => {
    if (!m || !m.sleepAsleepMin) return [];
    const deep = m.sleepDeepMin ?? 0;
    const core = m.sleepCoreMin ?? 0;
    const rem = m.sleepRemMin ?? 0;
    const other = Math.max(0, m.sleepAsleepMin - (deep + core + rem));
    return [
      { key: 'deep', label: 'Deep', min: deep, color: '#6fbcff' },
      { key: 'core', label: 'Core', min: core, color: '#9d8cff' },
      { key: 'rem', label: 'REM', min: rem, color: '#3ee6b0' },
      { key: 'other', label: 'Asleep', min: other, color: '#c6ff3d' },
    ].filter((s) => s.min > 0);
  })();
  const sleepTotalForBar = sum(sleepStages.map((s) => s.min)) + (m?.sleepAwakeMin ?? 0); // asleep + awake

  const events = (() => {
    if (!m) return [];
    const ev: { label: string; tone: 'red' | 'amber' }[] = [];
    if (m.irregularRhythmEvents) ev.push({ label: `Irregular rhythm notification ×${m.irregularRhythmEvents}`, tone: 'red' });
    if (m.afibEvents) ev.push({ label: `AFib notification ×${m.afibEvents}`, tone: 'red' });
    if (m.highHrEvents) ev.push({ label: `High heart rate notification ×${m.highHrEvents}`, tone: 'amber' });
    if (m.lowHrEvents) ev.push({ label: `Low heart rate notification ×${m.lowHrEvents}`, tone: 'amber' });
    if (m.falls) ev.push({ label: `Fall recorded ×${m.falls}`, tone: 'amber' });
    return ev;
  })();

  const daySentence = (() => {
    if (!m || stats.length === 0) return '';
    const bits: string[] = [];
    if (m.steps !== undefined) bits.push(`${Math.round(m.steps).toLocaleString('en-US')} steps`);
    if (m.sleepAsleepMin) bits.push(`${(m.sleepAsleepMin / 60).toFixed(1)} h sleep`);
    if (m.exerciseMin !== undefined) bits.push(`${Math.round(m.exerciseMin)} exercise minutes`);
    if (m.activeKcal !== undefined) bits.push(`${Math.round(m.activeKcal)} active kcal`);
    if (!bits.length) return '';
    return `${bits.slice(0, 3).join(' · ')}.`;
  })();

  const deltaText = (delta: number | undefined): string => {
    if (delta === undefined || !isFinite(delta)) return '';
    if (Math.abs(delta) < 1.5) return 'steady';
    return `${delta > 0 ? '▲' : '▼'} ${Math.abs(delta).toFixed(0)}% vs 7-day avg`;
  };

  // ---------- compact selected-day strip (under the month / week views) ----------
  const strip = (
    <section className="card cal-strip">
      <div className="cal-strip-head">
        <div>
          <div className="eyebrow">{weekdayLong(selected)}</div>
          <h3>{longDay(selected)}</h3>
        </div>
        <button className="ghost-btn" onClick={() => setMode('day')}>
          Day detail →
        </button>
      </div>
      {m ? (
        <div className="cal-strip-body">
          <div className="cal-strip-score">
            {score !== undefined ? <ScoreRing score={score} label={dayScoreLabel(score)} size={96} /> : <div className="cal-score-none">—</div>}
          </div>
          <div className="cal-strip-stats">
            {stats.slice(0, 6).map((s) => (
              <div className="cal-kv" key={s.key}>
                <span>{s.label}</span>
                <strong>{s.value}</strong>
              </div>
            ))}
          </div>
        </div>
      ) : (
        <div className="cal-empty-day">No health data recorded on this day.</div>
      )}
    </section>
  );

  return (
    <div className="stack cal">
      <section className="card cal-head">
        <div className="cal-head-row">
          <div>
            <div className="eyebrow">Calendar</div>
            <h1 className="cal-title">{title}</h1>
          </div>
          <div className="seg cal-seg" role="tablist" aria-label="Calendar period">
            {(['month', 'week', 'day'] as const).map((k) => (
              <button key={k} role="tab" aria-selected={mode === k} className={mode === k ? 'active' : ''} onClick={() => setMode(k)}>
                {k[0].toUpperCase() + k.slice(1)}
              </button>
            ))}
          </div>
        </div>
        <div className="cal-nav-row">
          <button className="icon-btn" onClick={() => shift(-1)} aria-label={`Previous ${mode}`}>
            ‹
          </button>
          <button className="icon-btn" onClick={() => shift(1)} aria-label={`Next ${mode}`}>
            ›
          </button>
          <button className="ghost-btn cal-latest-btn" onClick={() => setSelected(anchor)}>
            Latest
          </button>
          <span className="cal-hint muted small">
            {mode === 'month'
              ? `${daysWithDataInMonth} day${daysWithDataInMonth === 1 ? '' : 's'} with data`
              : mode === 'week'
                ? `${week.filter((d) => days[d]).length} days with data`
                : selected === anchor
                  ? 'Latest day with data'
                  : `Latest ${longDay(anchor)}`}
          </span>
        </div>
        {mode !== 'day' && (
          <div className="cal-metric-row">
            <span className="cal-metric-label">Colour by</span>
            <div className="cal-metric-chips">
              {HEAT_METRICS.map((hm) => (
                <button key={hm.id} className={`pick-chip ${metricId === hm.id ? 'active' : ''}`} onClick={() => setMetricId(hm.id)}>
                  {hm.label}
                </button>
              ))}
            </div>
          </div>
        )}
      </section>

      {mode === 'month' && (
        <>
          <section className="card cal-grid-card">
            <div className="cal-weekdays">
              {weekdayHeaders().map((w) => (
                <span key={w}>{w}</span>
              ))}
            </div>
            <div className="cal-grid">
              {cells.map((d) => {
                const v = rawValue(d);
                const inMonth = d.slice(0, 7) === monthKey;
                const isSel = d === selected;
                const isFutureEmpty = d > anchor;
                const frac = v !== undefined ? heatFraction(metric.id, v, periodMax) : 0;
                return (
                  <button
                    key={d}
                    className={`cal-cell ${inMonth ? '' : 'out'} ${isSel ? 'sel' : ''} ${v === undefined ? 'void' : ''} ${isFutureEmpty ? 'future' : ''}`}
                    onClick={() => setSelected(d)}
                    aria-label={`${dayTitle(d)}${v !== undefined ? `, ${metric.full(v)}` : ', no data'}`}
                    aria-pressed={isSel}
                  >
                    <span className="cal-cell-day">{Number(d.slice(8, 10))}</span>
                    {v !== undefined ? (
                      <>
                        <DayRing frac={frac} color={heatColor(frac)} />
                        <span className="cal-cell-val">{metric.short(v)}</span>
                      </>
                    ) : (
                      <span className="cal-cell-empty">·</span>
                    )}
                  </button>
                );
              })}
            </div>
            <div className="cal-legend">
              <span>
                {metric.label}
                {metric.goal ? ` · goal ${metric.full(metric.goal)}` : ''}
              </span>
              <span className="cal-legend-scale">
                low
                <i />
                high
              </span>
            </div>
            <div className="cal-month-summary">
              <div>
                <span>Avg day score</span>
                <strong>{curSummary.scoreAvg ?? '—'}</strong>
              </div>
              <div>
                <span>Steps total</span>
                <strong>{curSummary.stepsTotal !== undefined ? curSummary.stepsTotal.toLocaleString('en-US') : '—'}</strong>
              </div>
              <div>
                <span>Avg sleep</span>
                <strong>{curSummary.sleepAvg !== undefined ? `${curSummary.sleepAvg.toFixed(1)} h` : '—'}</strong>
              </div>
              <div>
                <span>Workouts</span>
                <strong>{curSummary.workouts}</strong>
              </div>
            </div>
          </section>
          {strip}
        </>
      )}

      {mode === 'week' && (
        <>
          <section className="card cal-week-card">
            <div className="cal-week-head">
              <span className="eyebrow" style={{ margin: 0 }}>
                {metric.label} · this week
              </span>
              <span className="muted small">Tap a day</span>
            </div>
            <div className="wk-bars">
              {week.map((d) => {
                const v = rawValue(d);
                const frac = v !== undefined ? heatFraction(metric.id, v, periodMax) : 0;
                const isSel = d === selected;
                return (
                  <button key={d} className={`wk-col ${isSel ? 'sel' : ''} ${v === undefined ? 'empty' : ''}`} onClick={() => setSelected(d)} aria-pressed={isSel} aria-label={`${dayTitle(d)}${v !== undefined ? `, ${metric.full(v)}` : ', no data'}`}>
                    <span className="wk-val">{v !== undefined ? metric.short(v) : '–'}</span>
                    <span className="wk-track">
                      <span className="wk-fill" style={{ height: `${v !== undefined ? Math.max(9, frac * 100) : 5}%`, background: v !== undefined ? heatColor(frac) : 'rgba(255,255,255,0.14)' }} />
                    </span>
                    <span className="wk-day">{weekdayLetter(d)}</span>
                    <span className="wk-date">{Number(d.slice(8, 10))}</span>
                  </button>
                );
              })}
            </div>
            <div className="cal-legend">
              <span>
                {metric.label}
                {metric.goal ? ` · goal ${metric.full(metric.goal)}` : ''}
              </span>
              <span className="cal-legend-scale">
                low
                <i />
                high
              </span>
            </div>
          </section>

          <section className="card cal-week-summary">
            <h3>Week at a glance</h3>
            <div className="cal-month-summary">
              <div>
                <span>Avg day score</span>
                <strong>{curSummary.scoreAvg ?? '—'}</strong>
                {curSummary.scoreAvg !== undefined && prevSummary.scoreAvg !== undefined && (
                  <em className={curSummary.scoreAvg >= prevSummary.scoreAvg ? 'up' : 'down'}>
                    {curSummary.scoreAvg >= prevSummary.scoreAvg ? '▲' : '▼'} {Math.abs(curSummary.scoreAvg - prevSummary.scoreAvg)} vs last week
                  </em>
                )}
              </div>
              <div>
                <span>Steps total</span>
                <strong>{curSummary.stepsTotal !== undefined ? curSummary.stepsTotal.toLocaleString('en-US') : '—'}</strong>
                {curSummary.stepsTotal !== undefined && prevSummary.stepsTotal !== undefined && (
                  <em className={curSummary.stepsTotal >= prevSummary.stepsTotal ? 'up' : 'down'}>
                    {curSummary.stepsTotal >= prevSummary.stepsTotal ? '▲' : '▼'} {Math.abs(Math.round(((curSummary.stepsTotal - prevSummary.stepsTotal) / prevSummary.stepsTotal) * 100))}% vs last week
                  </em>
                )}
              </div>
              <div>
                <span>Exercise</span>
                <strong>{curSummary.exerciseTotal !== undefined ? `${curSummary.exerciseTotal} min` : '—'}</strong>
                {curSummary.exerciseTotal !== undefined && prevSummary.exerciseTotal !== undefined && (
                  <em className={curSummary.exerciseTotal >= prevSummary.exerciseTotal ? 'up' : 'down'}>
                    {curSummary.exerciseTotal >= prevSummary.exerciseTotal ? '▲' : '▼'} {Math.abs(Math.round(((curSummary.exerciseTotal - prevSummary.exerciseTotal) / Math.max(1, prevSummary.exerciseTotal)) * 100))}% vs last week
                  </em>
                )}
              </div>
              <div>
                <span>Avg sleep</span>
                <strong>{curSummary.sleepAvg !== undefined ? `${curSummary.sleepAvg.toFixed(1)} h` : '—'}</strong>
                {curSummary.sleepAvg !== undefined && prevSummary.sleepAvg !== undefined && (
                  <em className={curSummary.sleepAvg >= prevSummary.sleepAvg ? 'up' : 'down'}>
                    {curSummary.sleepAvg >= prevSummary.sleepAvg ? '▲' : '▼'} {Math.abs(curSummary.sleepAvg - prevSummary.sleepAvg).toFixed(1)} h vs last week
                  </em>
                )}
              </div>
            </div>
          </section>
          {strip}
        </>
      )}

      {mode === 'day' && (
        <>
          <section className="card cal-day-hero">
            <div className="cal-day-hero-copy">
              <div className="eyebrow">{weekdayLong(selected)} · daily summary</div>
              <h1>{score !== undefined ? dayScoreLabel(score) : 'No data recorded'}</h1>
              {daySentence ? <p className="lede">{daySentence}</p> : <p className="lede">Nothing from Apple Health was recorded on this day.</p>}
              {events.length > 0 && (
                <div className="cal-events">
                  {events.map((e) => (
                    <span key={e.label} className={`ev-chip ev-${e.tone}`}>
                      {e.label}
                    </span>
                  ))}
                </div>
              )}
            </div>
            <div className="cal-day-hero-score">
              {score !== undefined ? <ScoreRing score={score} label="Day score" size={132} /> : <div className="cal-score-none big">No score</div>}
            </div>
          </section>

          {stats.length > 0 && (
            <section>
              <div className="section-head">
                <div>
                  <h2>Key numbers</h2>
                  <p>Everything recorded on {dayTitle(selected)} · arrows compare with the 7-day average before this day.</p>
                </div>
              </div>
              <div className="cal-stat-grid">
                {stats.map((s) => (
                  <div className="cal-stat" key={s.key}>
                    <span className="cal-stat-label">{s.label}</span>
                    <strong className="cal-stat-value">{s.value}</strong>
                    {s.delta !== undefined && (
                      <span className={`cal-stat-delta ${Math.abs(s.delta) < 1.5 ? 'flat' : (s.delta > 0) !== !!s.goodWhenDown ? 'up' : 'down'}`}>{deltaText(s.delta)}</span>
                    )}
                  </div>
                ))}
              </div>
            </section>
          )}

          {m && m.sleepAsleepMin !== undefined && m.sleepAsleepMin > 0 && (
            <section className="card cal-sleep">
              <div className="cal-sleep-head">
                <h3>Sleep</h3>
                <div className="cal-sleep-times">
                  {m.sleepStartMin !== undefined && <span>Bed {clockFromMin(m.sleepStartMin)}</span>}
                  {m.sleepEndMin !== undefined && <span>Wake {clockFromMin(m.sleepEndMin)}</span>}
                  <span>{((m.sleepAsleepMin / 60).toFixed(1))} h asleep</span>
                </div>
              </div>
              {sleepStages.length > 0 && sleepTotalForBar > 0 && (
                <>
                  <div className="sleep-bar" role="img" aria-label="Sleep stages">
                    {sleepStages.map((s) => (
                      <span key={s.key} style={{ width: `${(s.min / sleepTotalForBar) * 100}%`, background: s.color }} />
                    ))}
                    {m.sleepAwakeMin ? <span style={{ width: `${(m.sleepAwakeMin / sleepTotalForBar) * 100}%`, background: 'rgba(255,255,255,0.18)' }} /> : null}
                  </div>
                  <div className="sleep-legend">
                    {sleepStages.map((s) => (
                      <span key={s.key}>
                        <i style={{ background: s.color }} />
                        {s.label} {Math.round(s.min)}m
                      </span>
                    ))}
                    {m.sleepAwakeMin ? (
                      <span>
                        <i style={{ background: 'rgba(255,255,255,0.3)' }} />
                        Awake {Math.round(m.sleepAwakeMin)}m
                      </span>
                    ) : null}
                  </div>
                </>
              )}
            </section>
          )}

          {m?.workouts && m.workouts.length > 0 && (
            <section className="card cal-workouts">
              <h3>Workouts</h3>
              <div className="cal-workout-list">
                {m.workouts.map((w, i) => (
                  <div className="cal-workout" key={i}>
                    <strong>{workoutLabel(w.type)}</strong>
                    <span>{Math.round(w.min)} min</span>
                    {w.kcal !== undefined && <span>{Math.round(w.kcal)} kcal</span>}
                    {w.km !== undefined && <span>{w.km.toFixed(1)} km</span>}
                  </div>
                ))}
              </div>
            </section>
          )}

          {(!m || (stats.length === 0 && !m.workouts?.length && !m.sleepAsleepMin)) && (
            <div className="card cal-empty-day">
              No Apple Health records were found for {dayTitle(selected)}. Use ‹ › to step to a day with data, or press Latest to jump to {longDay(anchor)}.
            </div>
          )}
        </>
      )}
    </div>
  );
}
