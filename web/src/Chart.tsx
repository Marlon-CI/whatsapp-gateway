import { useState } from 'react';

interface Day {
  day: string;
  sent: number;
  received: number;
}

/**
 * Messages per day for the last 14 days: grouped bars, sent and received.
 * One axis, legend with labels, hover tooltip per day, and a table view for screen readers.
 */
export function DailyChart({ daily }: { daily: { day: string; direction: string; count: number }[] }) {
  const days: Day[] = [];
  for (let i = 13; i >= 0; i--) {
    const d = new Date(Date.now() - i * 86400_000).toISOString().slice(0, 10);
    days.push({
      day: d,
      sent: daily.find((r) => r.day === d && r.direction === 'outbound')?.count ?? 0,
      received: daily.find((r) => r.day === d && r.direction === 'inbound')?.count ?? 0,
    });
  }
  const max = Math.max(1, ...days.flatMap((d) => [d.sent, d.received]));
  const niceMax = niceCeil(max);
  const [hover, setHover] = useState<number | null>(null);
  const W = 640, H = 180, padL = 36, padB = 22, padT = 8;
  const plotW = W - padL, plotH = H - padB - padT;
  const groupW = plotW / days.length;
  const barW = Math.min(14, (groupW - 8) / 2);
  const y = (v: number) => padT + plotH - (v / niceMax) * plotH;
  const ticks = [0, niceMax / 2, niceMax];
  const fmtDay = (d: string) => new Date(`${d}T00:00:00`).toLocaleDateString(undefined, { day: 'numeric', month: 'short' });

  return (
    <div className="viz-root">
      <div className="legend">
        <span><i className="swatch s1" /> Sent</span>
        <span><i className="swatch s2" /> Received</span>
      </div>
      <div className="chart-wrap">
        <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label="Messages sent and received per day, last 14 days" onMouseLeave={() => setHover(null)}>
          {ticks.map((t) => (
            <g key={t}>
              <line x1={padL} x2={W} y1={y(t)} y2={y(t)} className="grid" />
              <text x={padL - 6} y={y(t) + 4} className="axis" textAnchor="end">{t}</text>
            </g>
          ))}
          {days.map((d, i) => {
            const x0 = padL + i * groupW + (groupW - barW * 2 - 2) / 2;
            return (
              <g key={d.day} onMouseEnter={() => setHover(i)}>
                <rect x={padL + i * groupW} y={padT} width={groupW} height={plotH} fill="transparent" />
                {hover === i && <rect x={padL + i * groupW} y={padT} width={groupW} height={plotH} className="hover-band" />}
                <Bar x={x0} w={barW} top={y(d.sent)} base={y(0)} cls="s1" />
                <Bar x={x0 + barW + 2} w={barW} top={y(d.received)} base={y(0)} cls="s2" />
                {(i % 2 === 1 || days.length <= 7) && (
                  <text x={padL + i * groupW + groupW / 2} y={H - 6} className="axis" textAnchor="middle">{fmtDay(d.day)}</text>
                )}
              </g>
            );
          })}
        </svg>
        {hover !== null && (
          <div className="tooltip" style={{ left: `${((padL + hover * groupW + groupW / 2) / W) * 100}%` }}>
            <strong>{fmtDay(days[hover]!.day)}</strong>
            <div><i className="swatch s1" /> Sent {days[hover]!.sent}</div>
            <div><i className="swatch s2" /> Received {days[hover]!.received}</div>
          </div>
        )}
      </div>
      <details className="table-view">
        <summary>Show as table</summary>
        <table>
          <thead><tr><th>Day</th><th>Sent</th><th>Received</th></tr></thead>
          <tbody>{days.map((d) => <tr key={d.day}><td>{d.day}</td><td>{d.sent}</td><td>{d.received}</td></tr>)}</tbody>
        </table>
      </details>
    </div>
  );
}

function Bar({ x, w, top, base, cls }: { x: number; w: number; top: number; base: number; cls: string }) {
  const h = base - top;
  if (h <= 0) return null;
  const r = Math.min(4, h, w / 2);
  // Rounded at the data end, square at the baseline.
  const d = `M${x},${base} V${top + r} Q${x},${top} ${x + r},${top} H${x + w - r} Q${x + w},${top} ${x + w},${top + r} V${base} Z`;
  return <path d={d} className={`bar ${cls}`} />;
}

function niceCeil(v: number): number {
  const p = 10 ** Math.floor(Math.log10(v));
  for (const m of [1, 2, 5, 10]) if (m * p >= v) return Math.max(2, m * p);
  return v;
}
