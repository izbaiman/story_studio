'use client';
import { useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { blockName, BLOCK, DAYS, FULL_DAYS, PER_DAY, type Cell } from '../lib/timing.ts';

const STEPS: [number, string][] = [[0.85, 'Well below'], [0.95, 'Below'], [1.05, 'Usual'], [1.15, 'Above'], [Infinity, 'Well above']];
const step = (lift: number) => STEPS.findIndex(([max]) => lift < max) + 1;
export const times = (lift: number) => `${lift.toFixed(2)}×`;
const short = (h: number) => `${h % 12 || 12}${h % 24 < 12 ? 'am' : 'pm'}`;

/** A chart with its title and a table of the same numbers. */
export function Figure({ title, note, head, rows, children }: { title: string; note?: string; head: string[]; rows: (string | number)[][]; children: ReactNode }) {
  return <figure className="card figure">
    <figcaption><h3>{title}</h3>{note && <p className="note">{note}</p>}</figcaption>
    {children}
    <details className="data"><summary>Show as table</summary>
      <div className="scroll"><table><thead><tr>{head.map(h => <th key={h} scope="col">{h}</th>)}</tr></thead>
        <tbody>{rows.map((r, i) => <tr key={i}>{r.map((c, j) => <td key={j}>{c}</td>)}</tr>)}</tbody></table></div>
    </details>
  </figure>;
}

export function WeekMap({ cells, top }: { cells: Cell[]; top: Cell[] }) {
  const [at, setAt] = useState<number | null>(null);
  const [tab, setTab] = useState(0);
  const grid = useRef<HTMLDivElement>(null);
  const shown = at === null ? null : cells[at];
  function move(e: KeyboardEvent) {
    const d = { ArrowRight: 1, ArrowLeft: -1, ArrowDown: PER_DAY, ArrowUp: -PER_DAY }[e.key];
    if (!d) return;
    e.preventDefault();
    const n = tab + d;
    if (n < 0 || n >= cells.length) return;
    setTab(n);
    grid.current?.querySelector<HTMLElement>(`[data-i="${n}"]`)?.focus();
  }
  return <>
    <div className="week" role="grid" aria-label="Chance of taking off by day and time" ref={grid} onKeyDown={move} onPointerLeave={() => setAt(null)}>
      <div role="row" className="weekrow"><span />{Array.from({ length: PER_DAY }, (_, b) => <span key={b} role="columnheader" className="tick">{short(b * BLOCK)}</span>)}</div>
      {DAYS.map((d, day) => <div role="row" className="weekrow" key={d}>
        <span role="rowheader" className="tick">{d}</span>
        {cells.slice(day * PER_DAY, (day + 1) * PER_DAY).map((c, b) => {
          const i = day * PER_DAY + b, rank = top.indexOf(c);
          return <div key={b} role="gridcell" data-i={i} tabIndex={i === tab ? 0 : -1} className={`cell s${step(c.lift)}`}
            aria-label={`${FULL_DAYS[day]} ${blockName(b)}: ${times(c.lift)} the usual chance, ${c.n} posts`}
            onPointerEnter={() => setAt(i)} onFocus={() => { setAt(i); setTab(i); }} onBlur={() => setAt(null)}>{rank >= 0 && <b>{rank + 1}</b>}</div>;
        })}
      </div>)}
    </div>
    <p className="readout" aria-hidden="true">{shown ? <><strong>{times(shown.lift)}</strong> the usual chance. {FULL_DAYS[shown.day]}, {blockName(shown.block)}, from {shown.n} posts.</> : 'Point at a square for details. Numbers mark the suggested times.'}</p>
    <ul className="legend" aria-label="Color key">{STEPS.map(([, name], i) => <li key={name}><i className={`s${i + 1}`} />{name}</li>)}</ul>
  </>;
}

/** Width of the element, so charts are drawn at real pixels and text never stretches. */
function useWidth() {
  const ref = useRef<HTMLDivElement>(null), [w, setW] = useState(0);
  useEffect(() => {
    const o = new ResizeObserver(([e]) => setW(Math.round(e.contentRect.width)));
    if (ref.current) o.observe(ref.current);
    return () => o.disconnect();
  }, []);
  return [ref, w] as const;
}
const nice = (max: number) => { const p = 10 ** Math.floor(Math.log10(Math.max(1, max))); return [1, 2, 2.5, 5, 10].map(m => m * p).find(v => v >= max) ?? max; };
const compact = (n: number) => (n < 10000 ? Math.round(n).toLocaleString('en') : Intl.NumberFormat('en', { notation: 'compact' }).format(n));

export function Line({ points, unit, label }: { points: { time: number; value: number; extra: string }[]; unit: string; label: string }) {
  const [ref, w] = useWidth(), [at, setAt] = useState<number | null>(null);
  const H = 210, L = 44, R = 14, T = 14, B = 26, top = nice(Math.max(1, ...points.map(p => p.value)));
  const x = (i: number) => L + i * (w - L - R) / Math.max(1, points.length - 1), y = (v: number) => T + (1 - v / top) * (H - T - B);
  const day = (t: number) => new Date(t).toLocaleDateString('en', { month: 'short', day: 'numeric' });
  const p = at === null ? null : points[at], end = points.length - 1;
  return <div ref={ref} className="plot" style={{ height: H }}>
    {w > 0 && <svg width={w} height={H} role="img" aria-label={label} tabIndex={0}
      onPointerMove={e => setAt(Math.max(0, Math.min(end, Math.round((e.clientX - e.currentTarget.getBoundingClientRect().left - L) / Math.max(1, (w - L - R) / Math.max(1, end))))))}
      onPointerLeave={() => setAt(null)} onFocus={() => setAt(end)} onBlur={() => setAt(null)}
      onKeyDown={e => { if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') { e.preventDefault(); setAt(a => Math.max(0, Math.min(end, (a ?? end) + (e.key === 'ArrowLeft' ? -1 : 1)))); } }}>
      {[0, 0.5, 1].map(f => <g key={f}><line className="gridline" x1={L} x2={w - R} y1={y(top * f)} y2={y(top * f)} /><text className="tick" x={L - 8} y={y(top * f) + 4} textAnchor="end">{compact(top * f)}</text></g>)}
      {[0, Math.round(end / 2), end].map((i, k) => <text key={k} className="tick" x={x(i)} y={H - 6} textAnchor={k === 0 ? 'start' : k === 2 ? 'end' : 'middle'}>{day(points[i].time)}</text>)}
      <polyline className="series" points={points.map((q, i) => `${x(i)},${y(q.value)}`).join(' ')} />
      {p && <line className="cross" x1={x(at!)} x2={x(at!)} y1={T} y2={H - B} />}
      <circle className="dot" cx={x(at ?? end)} cy={y((p ?? points[end]).value)} r={5} />
    </svg>}
    {p && <div className="tip" style={{ left: Math.min(Math.max(x(at!), 76), w - 76) }}><strong>{compact(p.value)} {unit}</strong><span>{day(p.time)}, {p.extra}</span></div>}
  </div>;
}

export function Columns({ bars, format, label, baseline }: { bars: { name: string; value: number; extra: string }[]; format: (v: number) => string; label: string; baseline?: number }) {
  const [ref, w] = useWidth(), [at, setAt] = useState<number | null>(null);
  const H = 200, L = 40, T = 22, B = 26, top = nice(Math.max(baseline ?? 0, ...bars.map(b => b.value), 1) * 1.02), band = Math.max(1, (w - L) / bars.length), bw = Math.min(24, band - 2);
  const y = (v: number) => T + (1 - v / top) * (H - T - B), max = bars.reduce((m, b, i) => (b.value > bars[m].value ? i : m), 0);
  const ticks = baseline === undefined ? [0, top / 2, top] : [0, baseline, top];
  return <div ref={ref} className="plot" style={{ height: H }}>
    {w > 0 && <svg width={w} height={H} role="img" aria-label={label} onPointerLeave={() => setAt(null)}>
      {[...new Set(ticks)].map(t => <g key={t}><line className="gridline" x1={L} x2={w} y1={y(t)} y2={y(t)} /><text className="tick" x={L - 8} y={y(t) + 4} textAnchor="end">{format(t)}</text></g>)}
      {bars.map((b, i) => {
        const x = L + i * band + (band - bw) / 2, h = Math.max(0, H - B - y(b.value)), r = Math.min(4, h);
        return <g key={b.name} tabIndex={0} aria-label={`${b.name}: ${format(b.value)}, ${b.extra}`} onPointerEnter={() => setAt(i)} onFocus={() => setAt(i)} onBlur={() => setAt(null)}>
          <rect x={L + i * band} y={T} width={band} height={H - T} fill="transparent" />
          {h > 0 && <path className={at === i ? 'bar on' : 'bar'} d={`M${x} ${H - B}v${r - h}q0 ${-r} ${r} ${-r}h${bw - 2 * r}q${r} 0 ${r} ${r}v${h - r}z`} />}
          {i === max && h > 0 && <text className="value" x={x + bw / 2} y={y(b.value) - 6} textAnchor="middle">{format(b.value)}</text>}
          <text className="tick" x={x + bw / 2} y={H - 8} textAnchor="middle">{b.name}</text>
        </g>;
      })}
    </svg>}
    {at !== null && <div className="tip" style={{ left: Math.min(Math.max(L + (at + 0.5) * band, 76), w - 76) }}><strong>{format(bars[at].value)}</strong><span>{bars[at].name}, {bars[at].extra}</span></div>}
  </div>;
}

export function Bars({ bars }: { bars: { name: string; value: number; extra: string; mark: boolean }[] }) {
  const top = Math.max(1, ...bars.map(b => b.value));
  return <ul className="bars">{bars.map(b => <li key={b.name} tabIndex={0} title={b.extra}>
    <span className="barname">{b.name}{b.mark && <em>in your story</em>}</span><span className="track"><i style={{ width: `${b.value / top * 100}%` }} /></span><strong>{times(b.value)}</strong>
  </li>)}</ul>;
}
