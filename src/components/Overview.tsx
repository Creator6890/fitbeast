import type { DayMetrics, Report } from '../lib/types';
import { SERIES, recentVsPrior, seriesPoints, type Point, type SeriesDef } from '../lib/series';
import { RefChips, ScoreRing, SeverityBadge, Sparkline, longDay } from './ui';

const headline = (score: number) => (score >= 80 ? "You're in optimal shape. Protect it." : score >= 65 ? 'Good shape. A few levers to go optimal.' : score >= 50 ? 'A decent base — with clear levers to pull.' : 'Your data says it is time to act.');

const TILE_IDS = ['resting_hr', 'hrv', 'sleep_hours', 'steps', 'vo2max', 'active_kcal', 'breathing_dist', 'spo2'];

export default function Overview({ report, days, onNavigate }: { report: Report; days: Record<string, DayMetrics>; onNavigate: (v: string) => void }) {
  const flagged = report.findings;
  const urgentOrDiscuss = flagged.filter((f) => f.severity !== 'watch');

  const tiles: { def: SeriesDef; points: Point[]; recent?: number; prior?: number; recentN: number }[] = [];
  for (const id of TILE_IDS) {
    const def = SERIES.find((s) => s.id === id);
    if (!def) continue;
    const all = seriesPoints(days, def);
    const rv = recentVsPrior(all, 30);
    if (rv.recent === undefined) continue;
    tiles.push({ def, points: all.slice(-60), recent: rv.recent, prior: rv.prior, recentN: rv.recentN });
  }

  return (
    <div className="stack">
      <section className="hero card">
        <div className="hero-head">
          <div className="eyebrow">FitBeast report · {longDay(report.stats.firstDay)} → {longDay(report.stats.lastDay)}</div>
          <h1>{headline(report.score)}</h1>
        </div>
        <div className="hero-score">
          <ScoreRing score={report.score} label={report.scoreLabel} />
          <div className="pillars">
            {report.pillars.map((p) => (
              <div className="pillar" key={p.id} title={p.note}>
                <div className="pillar-head">
                  <span>{p.label}</span>
                  <span className="mono">{p.score}</span>
                </div>
                <div className="pillar-bar">
                  <div
                    className="pillar-fill"
                    style={{ width: `${p.score}%`, background: p.score >= 80 ? 'var(--lime)' : p.score >= 65 ? 'var(--teal)' : p.score >= 50 ? 'var(--amber)' : 'var(--red)' }}
                  />
                </div>
                <div className="pillar-note">{p.note}</div>
              </div>
            ))}
          </div>
        </div>
        <div className="hero-foot">
          <p className="lede">{report.summary}</p>
          <div className="hero-chips">
            <span className="chip">{report.stats.days} days tracked</span>
            {report.stats.ageYears && <span className="chip">age {report.stats.ageYears}</span>}
            <span className="chip">{urgentOrDiscuss.length ? `${urgentOrDiscuss.length} doctor-level flag${urgentOrDiscuss.length > 1 ? 's' : ''}` : 'no doctor-level flags'}</span>
            <span className="chip">{report.focus.length} focus area{report.focus.length === 1 ? '' : 's'}</span>
          </div>
        </div>
      </section>

      <section>
        <div className="section-head">
          <div>
            <h2>Medical signs to act on</h2>
            <p>Patterns in your raw Apple Health data that a clinician should look at. Nothing here is a diagnosis — it is a reason to ask.</p>
          </div>
          {flagged.length > 0 && <span className="count-badge">{flagged.length} found</span>}
        </div>

        {flagged.length === 0 ? (
          <div className="clear-card">
            <div className="clear-icon">✓</div>
            <div>
              <h3>No red or amber medical patterns in this data</h3>
              <p>We checked for irregular-rhythm and high/low heart-rate notifications, AFib burden, persistently high or rising resting heart rate, low blood oxygen, sleep-apnea breathing disturbances, stage-1/2 blood pressure, high or low glucose, rapid weight loss, very low fitness, gait instability, falls, slow heart-rate recovery and temperature shifts. None crossed their thresholds.</p>
            </div>
          </div>
        ) : (
          <div className="findings">
            {flagged.map((f) => (
              <article key={f.id} className={`finding finding-${f.severity}`}>
                <div className="finding-top">
                  <SeverityBadge severity={f.severity} />
                  <span className="finding-cat">{f.category}</span>
                </div>
                <h3>{f.title}</h3>
                <p className="evidence">{f.evidence}</p>
                <p className="guidance">
                  <strong>What to do: </strong>
                  {f.guidance}
                </p>
                <RefChips ids={f.refs} />
              </article>
            ))}
          </div>
        )}
      </section>

      <section>
        <div className="section-head">
          <div>
            <h2>Your focus areas</h2>
            <p>Lifestyle levers ranked by how much they would move your health right now.</p>
          </div>
          {report.focus.length > 0 && <span className="count-badge">{report.focus.length}</span>}
        </div>
        {report.focus.length === 0 ? (
          <div className="clear-card">
            <div className="clear-icon">✓</div>
            <div>
              <h3>You are meeting every lifestyle target we track</h3>
              <p>Steps, aerobic minutes, strength sessions, sleep duration and consistency, fitness percentile, body composition, daylight and noise exposure are all in range. Keep the routine and re-import monthly to watch the trend.</p>
            </div>
          </div>
        ) : (
          <div className="focus-grid">
            {report.focus.map((f, i) => (
              <article className="focus-card" key={f.id}>
                <div className="focus-num">{String(i + 1).padStart(2, '0')}</div>
                <h3>{f.title}</h3>
                <p className="evidence">{f.evidence}</p>
                <p className="target">
                  <span>Target</span>
                  {f.target}
                </p>
                <RefChips ids={f.refs} />
              </article>
            ))}
          </div>
        )}
      </section>

      {tiles.length > 0 && (
        <section>
          <div className="section-head">
            <div>
              <h2>Key numbers</h2>
              <p>Last 30 days versus the 30 before. Tap through to Trends for the full history.</p>
            </div>
            <button className="ghost-btn" onClick={() => onNavigate('trends')}>
              Open trends →
            </button>
          </div>
          <div className="tile-grid">
            {tiles.map(({ def, points, recent, prior, recentN }) => {
              const delta = recent !== undefined && prior !== undefined ? ((recent - prior) / Math.abs(prior || 1)) * 100 : undefined;
              return (
                <button className="tile" key={def.id} onClick={() => onNavigate(`trends:${def.id}`)}>
                  <div className="tile-label">{def.label}</div>
                  <div className="tile-value">{recent !== undefined ? def.fmt(recent) : '—'}</div>
                  <div className="tile-bottom">
                    <Sparkline values={points.map((p) => p.value)} />
                    <div className="tile-side">
                      {delta !== undefined && (
                        <span className={`tile-delta ${Math.abs(delta) < 2 ? 'flat' : delta > 0 ? 'up' : 'down'}`}>
                          {delta > 0 ? '▲' : '▼'} {Math.abs(delta).toFixed(0)}%
                        </span>
                      )}
                      <span className="tile-sub">{recentN >= 10 ? `${recentN}d avg` : `${recentN} reading${recentN === 1 ? '' : 's'}`}</span>
                    </div>
                  </div>
                </button>
              );
            })}
          </div>
        </section>
      )}

      <section className="plan-preview">
        <div className="section-head">
          <div>
            <h2>This week's plan</h2>
            <p>Specific, doable actions generated from your findings — with the reasoning attached.</p>
          </div>
          <button className="solid-btn" onClick={() => onNavigate('plan')}>
            Open the plan →
          </button>
        </div>
        <ol className="action-list">
          {report.actions.slice(0, 4).map((a, i) => (
            <li key={a.id} className={`action-row kind-${a.kind}`}>
              <span className="action-idx">{i + 1}</span>
              <div>
                <div className="action-title">{a.title}</div>
                <div className="action-why">{a.why}</div>
              </div>
            </li>
          ))}
        </ol>
      </section>

      <p className="disclaimer">
        FitBeast is a wellness tool, not a medical device. It reads the raw Apple Health export on your device and applies published guideline thresholds. Measurements
        can be wrong (sensor error, poor fit, illness, medication). Always discuss symptoms and concerning readings with a qualified clinician; call emergency services for
        chest pain, fainting or severe breathlessness.
      </p>
    </div>
  );
}
