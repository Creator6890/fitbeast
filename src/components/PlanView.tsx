import { useEffect, useMemo, useState } from 'react';
import type { Report } from '../lib/types';
import { RefChips } from './ui';

function weekKey(d = new Date()): string {
  const dt = new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()));
  const day = dt.getUTCDay() || 7;
  dt.setUTCDate(dt.getUTCDate() - day + 1);
  return dt.toISOString().slice(0, 10);
}

const KIND_LABEL: Record<string, string> = {
  medical: 'Medical',
  cardio: 'Cardio',
  strength: 'Strength',
  steps: 'Movement',
  sleep: 'Sleep',
  nutrition: 'Nutrition',
  recovery: 'Recovery',
  light: 'Circadian',
  hearing: 'Hearing',
};

export default function PlanView({ report }: { report: Report }) {
  const key = useMemo(() => `fitbeast:plan:${weekKey()}`, []);
  const [done, setDone] = useState<string[]>([]);

  useEffect(() => {
    try {
      const raw = localStorage.getItem(key);
      if (raw) setDone(JSON.parse(raw));
    } catch {
      /* ignore */
    }
  }, [key]);

  const toggle = (id: string) => {
    setDone((prev) => {
      const next = prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id];
      try {
        localStorage.setItem(key, JSON.stringify(next));
      } catch {
        /* ignore */
      }
      return next;
    });
  };

  const doneCount = report.actions.filter((a) => done.includes(a.id)).length;
  const total = report.actions.length;
  const pct = total ? Math.round((doneCount / total) * 100) : 0;

  return (
    <div className="stack">
      <section className="card plan-hero">
        <div>
          <div className="eyebrow">Weekly plan · resets Monday</div>
          <h1>Your next 7 days</h1>
          <p className="lede">
            Each item is generated from a specific pattern in your data. Tick things off as you do them — the list is stored on this device only. Consistency in these
            few actions is what moves the score.
          </p>
        </div>
        <div className="plan-progress">
          <div className="plan-progress-num">
            {doneCount}
            <span>/{total}</span>
          </div>
          <div className="progress-track">
            <div className="progress-fill" style={{ width: `${pct}%` }} />
          </div>
          <div className="plan-progress-label">{pct === 100 ? 'Week complete — excellent.' : `${pct}% of the plan done`}</div>
        </div>
      </section>

      <div className="plan-cards">
        {report.actions.map((a, i) => {
          const isDone = done.includes(a.id);
          return (
            <article key={a.id} className={`plan-card ${isDone ? 'plan-card-done' : ''}`}>
              <button className="check" aria-label={isDone ? 'Mark as not done' : 'Mark as done'} onClick={() => toggle(a.id)}>
                {isDone ? (
                  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3.2" strokeLinecap="round" strokeLinejoin="round">
                    <path d="m5 12.5 4.2 4.2L19 7" />
                  </svg>
                ) : (
                  <span className="check-num">{i + 1}</span>
                )}
              </button>
              <div className="plan-card-body">
                <div className="plan-card-top">
                  <span className={`kind kind-${a.kind}`}>{KIND_LABEL[a.kind] ?? a.kind}</span>
                </div>
                <h3>{a.title}</h3>
                <p className="plan-detail">{a.detail}</p>
                <p className="plan-why">
                  <strong>Why: </strong>
                  {a.why}
                </p>
                <RefChips ids={a.refs} />
              </div>
            </article>
          );
        })}
      </div>

      <div className="card tip-card">
        <h3>How to make it stick</h3>
        <ul>
          <li>Put the cardio sessions in your calendar now as 40-minute blocks — decided in advance, they happen.</li>
          <li>Attach the walks to meals you already eat; after lunch and after dinner beats "sometime today".</li>
          <li>Strength work is 2 sessions, not 5. Full body, 30 minutes, same two days each week.</li>
          <li>Re-import a fresh export at the start of each month to see what moved.</li>
        </ul>
      </div>
    </div>
  );
}
