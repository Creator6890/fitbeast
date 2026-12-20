import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type { Severity } from '../lib/types';
import { REFS } from '../lib/citations';
import type { Point } from '../lib/series';

export const scoreColor = (s: number) => (s >= 80 ? 'var(--lime)' : s >= 65 ? 'var(--teal)' : s >= 50 ? 'var(--amber)' : 'var(--red)');

export function ScoreRing({ score, label, size = 176 }: { score: number; label: string; size?: number }) {
  const stroke = Math.max(8, size * 0.065);
  const r = (size - stroke) / 2;
  const c = 2 * Math.PI * r;
  const dash = (Math.max(0, Math.min(100, score)) / 100) * c;
  const col = scoreColor(score);
  return (
    <div className="score-ring" style={{ width: size, height: size }}>
      <svg width="100%" height="100%" viewBox={`0 0 ${size} ${size}`} role="img" aria-label={`Health score ${score} out of 100, ${label}`}>
        <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke="rgba(255,255,255,0.08)" strokeWidth={stroke} />
        <circle
          cx={size / 2}
          cy={size / 2}
          r={r}
          fill="none"
          stroke={col}
          strokeWidth={stroke}
          strokeLinecap="round"
          strokeDasharray={`${dash} ${c - dash}`}
          transform={`rotate(-90 ${size / 2} ${size / 2})`}
          style={{ transition: 'stroke-dasharray .8s cubic-bezier(.2,.8,.2,1)' }}
        />
      </svg>
      <div className="score-ring-inner">
        <div className="score-num" style={{ color: col }}>
          {score}
        </div>
        <div className="score-den">/ 100</div>
        <div className="score-label" style={{ color: col }}>
          {label}
        </div>
      </div>
    </div>
  );
}

export function Sparkline({ values, color = 'var(--lime)', width = 132, height = 38 }: { values: (number | undefined)[]; color?: string; width?: number; height?: number }) {
  const good = values.filter((v): v is number => v !== undefined);
  if (good.length < 2) return <div className="spark-empty" style={{ width, height }} />;
  const min = Math.min(...good);
  const max = Math.max(...good);
  const span = max - min || 1;
  const pad = 4;
  const stepX = (width - pad * 2) / Math.max(1, values.length - 1);
  const y = (v: number) => pad + (1 - (v - min) / span) * (height - pad * 2);
  const pts: string[] = [];
  let started = false;
  for (let i = 0; i < values.length; i++) {
    const v = values[i];
    if (v === undefined) continue;
    pts.push(`${started ? 'L' : 'M'}${(pad + i * stepX).toFixed(1)},${y(v).toFixed(1)}`);
    started = true;
  }
  const id = useMemo(() => `sg-${Math.random().toString(36).slice(2, 8)}`, []);
  const area = `${pts.join(' ')} L${width - pad},${height} L${pad},${height} Z`;
  return (
    <svg width={width} height={height} viewBox={`0 0 ${width} ${height}`} className="spark" aria-hidden="true">
      <defs>
        <linearGradient id={id} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor={color} stopOpacity="0.28" />
          <stop offset="100%" stopColor={color} stopOpacity="0" />
        </linearGradient>
      </defs>
      <path d={area} fill={`url(#${id})`} />
      <path d={pts.join(' ')} fill="none" stroke={color} strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" />
    </svg>
  );
}

/** Measures the rendered width of a box so SVG charts can draw at 1:1 pixel scale (crisp text on phones). */
function useBoxWidth(): [React.RefObject<HTMLDivElement>, number] {
  const ref = useRef<HTMLDivElement>(null);
  const [w, setW] = useState(0);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const update = () => {
      const width = Math.round(el.getBoundingClientRect().width);
      setW((prev) => (prev === width ? prev : width));
    };
    update();
    if (typeof ResizeObserver !== 'undefined') {
      const ro = new ResizeObserver(update);
      ro.observe(el);
      return () => ro.disconnect();
    }
    window.addEventListener('resize', update);
    return () => window.removeEventListener('resize', update);
  }, []);
  return [ref, w];
}

export function LineChart({
  points,
  avg,
  color = 'var(--lime)',
  height,
  fmt,
  tickFmt,
}: {
  points: Point[];
  avg?: Point[];
  color?: string;
  height?: number;
  fmt: (v: number) => string;
  tickFmt?: (v: number) => string;
}) {
  const tfmt = tickFmt ?? fmt;
  const [hover, setHover] = useState<number | null>(null);
  const [ref, measured] = useBoxWidth();
  // Ref + effect must be declared before the early returns below (rules of hooks).
  const hideTimer = useRef<number | null>(null);
  const lastTouch = useRef(0); // touch devices synthesise mouse events right after a tap
  useEffect(
    () => () => {
      if (hideTimer.current !== null) window.clearTimeout(hideTimer.current);
    },
    [],
  );
  const compact = measured > 0 && measured < 520;
  const H = height ?? (compact ? 220 : 260);

  const all = [...points.map((p) => p.value), ...(avg ? avg.map((p) => p.value) : [])].filter((v): v is number => v !== undefined);
  if (points.length < 2 || !all.length) {
    return <div className="chart-empty">Not enough data in this range to draw this chart yet.</div>;
  }
  if (!measured) {
    // First pass: attach the ref so we can measure, then draw at true pixel width.
    return <div className="chart" ref={ref} style={{ height: H }} />;
  }

  const W = Math.max(280, measured);
  const padL = 4;
  const padR = compact ? 42 : 50; // room for y-axis labels outside the plot area
  const padT = 18;
  const padB = 26;

  let min = Math.min(...all);
  let max = Math.max(...all);
  if (min === max) {
    min -= 1;
    max += 1;
  }
  const padY = (max - min) * 0.12;
  min -= padY;
  max += padY;
  const x = (i: number) => padL + (i / (points.length - 1)) * (W - padL - padR);
  const y = (v: number) => padT + (1 - (v - min) / (max - min)) * (H - padT - padB);

  const path = (arr: Point[]) => {
    let d = '';
    let pen = false;
    arr.forEach((p, i) => {
      if (p.value === undefined) {
        pen = false;
        return;
      }
      d += `${pen ? 'L' : 'M'}${x(i).toFixed(1)},${y(p.value).toFixed(1)} `;
      pen = true;
    });
    return d;
  };

  const ticks = 4;
  const gridVals = Array.from({ length: ticks + 1 }, (_, i) => min + ((max - min) * i) / ticks);
  const maxLabels = compact ? 4 : 6;
  const labelEvery = Math.max(1, Math.ceil(points.length / maxLabels));

  const onMove = (clientX: number) => {
    const el = ref.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const rel = (clientX - rect.left) / rect.width;
    const i = Math.round(Math.max(0, Math.min(1, rel)) * (points.length - 1));
    setHover(i);
  };
  // Touch: keep the tooltip on screen after a tap/drag ends, then auto-hide.
  const cancelHide = () => {
    if (hideTimer.current !== null) {
      window.clearTimeout(hideTimer.current);
      hideTimer.current = null;
    }
  };
  const touchStart = (clientX: number) => {
    lastTouch.current = Date.now();
    cancelHide();
    onMove(clientX);
  };
  const touchEnd = () => {
    lastTouch.current = Date.now();
    cancelHide();
    hideTimer.current = window.setTimeout(() => setHover(null), 3500);
  };
  const ghostMouse = () => Date.now() - lastTouch.current < 900;
  const hp = hover !== null ? points[hover] : null;
  const tipLeft = hover !== null ? Math.min(W - 74, Math.max(74, x(hover))) : 0;

  return (
    <div
      className="chart"
      ref={ref}
      onMouseMove={(e) => {
        if (!ghostMouse()) onMove(e.clientX);
      }}
      onMouseLeave={() => {
        if (!ghostMouse()) setHover(null);
      }}
      onTouchStart={(e) => touchStart(e.touches[0].clientX)}
      onTouchMove={(e) => {
        lastTouch.current = Date.now();
        onMove(e.touches[0].clientX);
      }}
      onTouchEnd={touchEnd}
      onTouchCancel={() => {
        cancelHide();
        setHover(null);
      }}
    >
      <svg viewBox={`0 0 ${W} ${H}`} width={W} height={H} role="img" aria-label="Trend chart">
        {gridVals.map((g, i) => (
          <g key={i}>
            <line x1={padL} x2={W - padR} y1={y(g)} y2={y(g)} stroke="rgba(255,255,255,0.06)" strokeWidth="1" />
            <text x={W - 1} y={y(g) - 5} textAnchor="end" fontSize="11" fill="var(--muted)" className="mono">
              {tfmt(g)}
            </text>
          </g>
        ))}
        {points.map((p, i) => {
          if (i % labelEvery !== 0) return null;
          const nearEnd = x(i) > W - padR - 18;
          return (
            <text
              key={p.day}
              x={nearEnd ? W - padR - 2 : x(i)}
              y={H - 6}
              textAnchor={i === 0 ? 'start' : nearEnd ? 'end' : 'middle'}
              fontSize="11"
              fill="var(--muted)"
              className="mono"
            >
              {shortDay(p.day)}
            </text>
          );
        })}
        {avg && <path d={path(avg)} fill="none" stroke={color} strokeWidth="2.5" strokeLinejoin="round" strokeLinecap="round" />}
        {!avg && <path d={path(points)} fill="none" stroke={color} strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" />}
        {avg &&
          points.map((p, i) =>
            p.value !== undefined && points.length <= 200 ? <circle key={p.day} cx={x(i)} cy={y(p.value)} r="2" fill={color} opacity="0.45" /> : null,
          )}
        {hover !== null && (
          <g>
            <line x1={x(hover)} x2={x(hover)} y1={padT} y2={H - padB} stroke="rgba(255,255,255,0.28)" strokeWidth="1" />
            {hp?.value !== undefined && <circle cx={x(hover)} cy={y(hp.value)} r="4.5" fill={color} stroke="#07090b" strokeWidth="2" />}
          </g>
        )}
      </svg>
      {hover !== null && hp && (
        <div className="chart-tip" style={{ left: tipLeft }}>
          <span className="mono">{longDay(hp.day)}</span>
          <strong>{hp.value !== undefined ? fmt(hp.value) : 'no reading'}</strong>
        </div>
      )}
    </div>
  );
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
export function shortDay(day: string): string {
  const [, m, d] = day.split('-').map(Number);
  return `${d} ${MONTHS[m - 1]}`;
}
export function longDay(day: string): string {
  const [y, m, d] = day.split('-').map(Number);
  return `${d} ${MONTHS[m - 1]} ${y}`;
}

export function RefChips({ ids }: { ids: string[] }) {
  if (!ids.length) return null;
  return (
    <div className="refs">
      {Array.from(new Set(ids)).map((id) => {
        const r = REFS[id];
        if (!r) return null;
        return (
          <a key={id} href={r.url} target="_blank" rel="noreferrer noopener" className="ref-chip" title={r.text}>
            {r.short} ↗
          </a>
        );
      })}
    </div>
  );
}

export function SeverityBadge({ severity }: { severity: Severity }) {
  const label = severity === 'urgent' ? 'See a doctor soon' : severity === 'discuss' ? 'Discuss with a doctor' : 'Keep an eye on';
  return <span className={`sev sev-${severity}`}>{label}</span>;
}

export function Pill({ children, tone = 'neutral' }: { children: ReactNode; tone?: 'neutral' | 'lime' | 'red' | 'amber' }) {
  return <span className={`pill pill-${tone}`}>{children}</span>;
}

export function Delta({ value, unit = '', goodWhenDown = false, suffix }: { value: number | undefined; unit?: string; goodWhenDown?: boolean; suffix?: string }) {
  if (value === undefined || !isFinite(value)) return null;
  const up = value > 0;
  const good = goodWhenDown ? value < 0 : value > 0;
  if (Math.abs(value) < 0.05) return <span className="delta delta-flat">no change</span>;
  return (
    <span className={`delta ${good ? 'delta-good' : 'delta-bad'}`}>
      {up ? '▲' : '▼'} {Math.abs(value).toFixed(Math.abs(value) < 10 ? 1 : 0)}
      {suffix ?? unit}
    </span>
  );
}

export function Stat({ label, value, hint }: { label: string; value: ReactNode; hint?: string }) {
  return (
    <div className="mini-stat">
      <div className="mini-stat-label">{label}</div>
      <div className="mini-stat-value">{value}</div>
      {hint && <div className="mini-stat-hint">{hint}</div>}
    </div>
  );
}
