import { useId, useMemo, useState } from "react";
import type { RecurringOccurrence, Tag, Task } from "../types/timeviewer";
import { buildFocusReview, focusDuration, type FocusGroup } from "../utils/focusStats";
import { useFocusHistory, SessionList } from "./FocusHistory";
import { tip } from "./TooltipHost";

interface ReviewProps {
  from: string;
  to: string;
  tasks: Task[];
  occurrences: RecurringOccurrence[];
  tags: Tag[];
}

export function FocusReview({ from, to, tasks, occurrences, tags }: ReviewProps) {
  const [heatmap, setHeatmap] = useState(false);
  const [byTag, setByTag] = useState(false);
  const scope = useMemo(() => ({ kind: "period", from, to } as const), [from, to]);
  const { sessions, status } = useFocusHistory(scope);
  const data = useMemo(() => sessions && buildFocusReview(sessions, from, to, tasks, occurrences, tags),
    [sessions, from, to, tasks, occurrences, tags]);
  if (!sessions || !data) return status;
  if (!sessions.length) return (
    <section className="dw-insights-viz-card dw-focus-empty">
      <h3 className="dw-insights-list-title">这段时间还没有完成的番茄</h3>
      <p>从任务或顶栏番茄专注面板开始专注，倒计时结束后就能在这里查看记录。</p>
    </section>
  );
  return <>
    <section className="dw-insights-viz-card dw-focus-review" aria-label="番茄专注统计">
      <div className="dw-insights-viz-head">
        <div className="dw-focus-summary">
          <div>专注时长<strong>{focusDuration(data.seconds)}</strong></div>
          <div>完成番茄<strong>{sessions.length} 次</strong></div>
          <div>专注天数<strong>{data.days.filter(day => day.count).length} 天</strong></div>
        </div>
        <div className="dw-tab-group" role="group" aria-label="专注图表">
          <button type="button" aria-pressed={!heatmap} onClick={() => setHeatmap(false)}
            className={`dw-tab-btn${!heatmap ? " is-active" : ""}`}>每日趋势</button>
          <button type="button" aria-pressed={heatmap} onClick={() => setHeatmap(true)}
            className={`dw-tab-btn${heatmap ? " is-active" : ""}`}>时段热力图</button>
        </div>
      </div>
      {heatmap ? <FocusSlots slots={data.slots} /> : <DailyTrend key={`${from}:${to}`} days={data.days} />}
    </section>
    <section className="dw-insights-list-card dw-focus-review" aria-label="专注时长分布">
      <div className="dw-insights-list-head">
        <div className="dw-insights-list-title-wrap">
          <h3 className="dw-insights-list-title">{byTag ? "标签分布" : "任务专注排行"}</h3>
          <span className="dw-focus-note">{byTag ? "按可查询到的任务标签归类" : "含子任务，展开查看每次专注"}</span>
        </div>
        <div className="dw-tab-group" role="group" aria-label="专注分组">
          <button type="button" className={`dw-tab-btn${!byTag ? " is-active" : ""}`}
            aria-pressed={!byTag} onClick={() => setByTag(false)}>按任务</button>
          <button type="button" className={`dw-tab-btn${byTag ? " is-active" : ""}`}
            aria-pressed={byTag} onClick={() => setByTag(true)}>按标签</button>
        </div>
      </div>
      <FocusRanking key={String(byTag)} groups={byTag ? data.tags : data.tasks} total={data.seconds} />
    </section>
  </>;
}

const Y_TICK_STEPS = [5, 10, 15, 20, 25, 30, 40, 50, 60, 80, 100, 120, 150, 200, 250, 300];

function buildYScale(maxSeconds: number) {
  const maxMin = maxSeconds / 60;
  const step = Y_TICK_STEPS.find(s => s * 3 >= Math.max(15, maxMin)) ?? Math.ceil(maxMin / 180) * 60;
  return {
    ceiling: step * 3,
    ticks: [
      { pos: 0, value: step * 3 },
      { pos: 1 / 3, value: step * 2 },
      { pos: 2 / 3, value: step },
      { pos: 1, value: 0 },
    ],
  };
}

function smoothTrendPath(points: [number, number][]): string {
  if (points.length === 0) return "";
  if (points.length === 1) return `M ${points[0][0]} ${points[0][1]}`;
  let d = `M ${points[0][0]} ${points[0][1]}`;
  for (let i = 0; i < points.length - 1; i++) {
    const [x0, y0] = points[i];
    const [x1, y1] = points[i + 1];
    const cx = (x0 + x1) / 2;
    d += ` C ${cx} ${y0}, ${cx} ${y1}, ${x1} ${y1}`;
  }
  return d;
}

function DailyTrend({ days }: { days: ReturnType<typeof buildFocusReview>["days"] }) {
  const gradId = useId();
  const [cursor, setCursor] = useState<number>();
  const last = Math.max(0, days.length - 1);
  const { maxSeconds, peakDay, totalSeconds, activeDays, lastActiveIndex } = useMemo(() => {
    let maxS = 0;
    let peak = days[0];
    let totalS = 0;
    let active = 0;
    let lastActive = 0;
    for (let i = 0; i < days.length; i++) {
      const d = days[i];
      totalS += d.seconds;
      if (d.count) {
        active++;
        lastActive = i;
      }
      if (d.seconds > maxS) {
        maxS = d.seconds;
        peak = d;
      }
    }
    return { maxSeconds: maxS, peakDay: peak, totalSeconds: totalS, activeDays: active, lastActiveIndex: lastActive };
  }, [days]);
  const { ceiling, ticks: yTicks } = useMemo(() => buildYScale(maxSeconds), [maxSeconds]);
  const index = Math.max(0, Math.min(last, cursor ?? lastActiveIndex));
  const day = days[index];
  const x = (i: number) => last ? i / last : 0.5;
  const y = (i: number) => 1 - days[i].seconds / (ceiling * 60);
  const value = `${day.date}，${focusDuration(day.seconds)}，${day.count} 次`;
  const xTickCount = Math.min(5, last);
  const points = useMemo<[number, number][]>(
    () => days.map((_, i) => [x(i) * 1000, y(i) * 160]),
    [days, ceiling, last],
  );
  const linePath = useMemo(() => smoothTrendPath(points), [points]);
  const areaPath = points.length > 1
    ? `${linePath} L ${points[points.length - 1][0]} 160 L ${points[0][0]} 160 Z`
    : "";
  const avgSeconds = activeDays ? Math.round(totalSeconds / activeDays) : 0;
  const displayAvgSeconds = avgSeconds >= 60 ? Math.round(avgSeconds / 60) * 60 : avgSeconds;
  const showPassiveDots = days.length <= 45;
  return <div className="dw-focus-trend">
    <div className="dw-focus-readout-row">
      <div className="dw-focus-readout">
        <span className={`dw-focus-readout-dot${day.seconds ? " is-active" : ""}`} aria-hidden="true" />
        <span className="dw-focus-readout-date">{day.date}</span>
        <span className="dw-focus-readout-sep" aria-hidden="true">·</span>
        <strong className={`dw-focus-readout-dur${day.seconds ? " is-active" : ""}`}>{focusDuration(day.seconds)}</strong>
        <span className="dw-focus-readout-sep" aria-hidden="true">·</span>
        <span>{day.count} 次</span>
      </div>
      {activeDays > 0 && peakDay && (
        <div className="dw-focus-readout-meta">
          <span>峰值 {focusDuration(peakDay.seconds)}（{peakDay.date.slice(5).replace("-", "/")}）</span>
          {activeDays > 1 && <>
            <span className="dw-focus-readout-sep" aria-hidden="true">·</span>
            <span>专注日均 {focusDuration(displayAvgSeconds)}</span>
          </>}
        </div>
      )}
    </div>
    <div className="dw-focus-plot">
      {yTicks.map(({ pos, value: tickMin }) => (
        <div key={pos} className={`dw-focus-gridline${pos === 1 ? " is-base" : ""}`} style={{ top: `${pos * 100}%` }}>
          <span>{tickMin} 分</span>
        </div>
      ))}
      <svg viewBox="0 0 1000 160" preserveAspectRatio="none" aria-hidden="true">
        <defs>
          <linearGradient id={gradId} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="var(--w-accent-ink)" stopOpacity="0.22" />
            <stop offset="76%" stopColor="var(--w-accent-ink)" stopOpacity="0.05" />
            <stop offset="100%" stopColor="var(--w-accent-ink)" stopOpacity="0" />
          </linearGradient>
        </defs>
        {areaPath && <path d={areaPath} fill={`url(#${gradId})`} />}
        {points.length > 1 && (
          <path d={linePath} stroke="currentColor" strokeWidth="2.2" strokeLinecap="round"
            strokeLinejoin="round" fill="none" vectorEffect="non-scaling-stroke" />
        )}
      </svg>
      {showPassiveDots && days.map((d, i) => d.seconds > 0 && i !== index ? (
        <span key={d.date} className="dw-focus-dot" aria-hidden="true"
          style={{ left: `${100 * x(i)}%`, top: `${100 * y(i)}%` }} />
      ) : null)}
      <div className="dw-focus-marker" style={{ left: `${100 * x(index)}%` }}>
        <span className={day.seconds ? "is-active" : undefined} style={{ top: `${100 * y(index)}%` }} />
      </div>
      {last > 0 && <input type="range" min={0} max={last} value={index} aria-label="查看每日专注时长"
        aria-valuetext={value} onChange={e => setCursor(e.currentTarget.valueAsNumber)}
        onPointerMove={e => {
          const rect = e.currentTarget.getBoundingClientRect();
          if (!rect.width) return;
          setCursor(Math.max(0, Math.min(last, Math.round((e.clientX - rect.left) / rect.width * last))));
        }} />}
      {Array.from({ length: xTickCount + 1 }, (_, i) => {
        const n = xTickCount ? Math.round(i * last / xTickCount) : 0;
        const alignClass = last === 0 ? " is-only" : i === 0 ? " is-start" : i === xTickCount ? " is-end" : "";
        return <span key={n} className={`dw-focus-date${alignClass}`} style={{ left: `${100 * x(n)}%` }}>
          {days[n].date.slice(5).replace("-", "/")}
        </span>;
      })}
    </div>
  </div>;
}

function FocusSlots({ slots }: { slots: number[] }) {
  const peak = Math.max(...slots);
  const [picked, setPicked] = useState(slots.indexOf(peak));
  const label = (i: number) => `周${"一二三四五六日"[Math.floor(i / 24)]} ${i % 24}:00–${i % 24 + 1}:00，${slots[i]} 次`;
  return <div className="dw-focus-slots">
    <div className="dw-focus-readout">按开始时段统计　{label(picked)}</div>
    <div className="dw-focus-matrix">
      <span />
      {Array.from({ length: 24 }, (_, i) => <span key={i}>{i % 3 ? "" : i + "时"}</span>)}
      {slots.map((count, i) => <div className="dw-focus-hour" key={i}>
        {i % 24 === 0 && <span>周{"一二三四五六日"[i / 24]}</span>}
        <span role="img" tabIndex={count ? 0 : undefined} aria-label={label(i)}
          onPointerEnter={() => setPicked(i)} onFocus={() => setPicked(i)}
          style={{ background: count ? `color-mix(in srgb, var(--w-accent-ink) ${25 + count / peak * 75}%, var(--w-subtle))` : "var(--w-subtle)" }} />
      </div>)}
    </div>
  </div>;
}

function FocusRanking({ groups, total }: { groups: FocusGroup[]; total: number }) {
  return <div className="dw-focus-ranking">
    {groups.map(group => <RankingRow key={JSON.stringify(group.key)} group={group} total={total} />)}
  </div>;
}

function RankingRow({ group, total }: { group: FocusGroup; total: number }) {
  const [open, setOpen] = useState(false);
  const percent = total ? group.seconds / total * 100 : 0;
  return <div className="dw-focus-group">
    <button type="button" aria-expanded={open} onClick={() => setOpen(v => !v)}>
      <svg width="14" height="14" viewBox="0 0 16 16" aria-hidden="true"><path d={open ? "M3 6l5 5 5-5" : "M6 3l5 5-5 5"} fill="none" stroke="currentColor" strokeWidth="1.5" /></svg>
      <span className="dw-focus-label" {...tip(group.title)}>{group.title}</span>
      <span className="dw-focus-track"><span style={{ transform: `scaleX(${percent / 100})` }} /></span>
      <span>{percent > 0 && percent < 1 ? "<1" : Math.round(percent)}%</span>
      <span>{group.sessions.length} 次</span>
      <strong>{focusDuration(group.seconds)}</strong>
    </button>
    {open && <SessionList sessions={group.sessions} />}
  </div>;
}
