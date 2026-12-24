import type { QuickCaptureMode } from "../utils/quickCapture";
import { tip } from "./TooltipHost";
const shapes = {
  trash: "M3 6h18M9 6V3h6v3M6 7l1 14h10l1-14M10 10v7m4-7v7",
  task: "M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0M8 12l3 3 5-6",
  note: "M6 3h8l5 5v12a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1M14 3v5h5M9 12h6m-6 4h4",
  expand: "M14 4h6v6M20 4l-7 7M4 14v6h6m-6 0 7-7",
  shrink: "M20 10h-6V4m0 6 7-7M4 14h6v6m0-6-7 7",
  x: "M6 6l12 12M18 6 6 18",
  check: "M4 12l5 5L20 6",
  arrow: "M4 12h16m-6-6 6 6-6 6",
  enter: "M20 5v8H4m5-5-5 5 5 5",
  down: "m6 9 6 6 6-6",
  add: "M4 12h16m-8-8v16",
  append: "M12 4H6a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-6M14 10l7-7m-6 0h6v6M8 13h4m-4 3h7",
  pin: "M16 3l5 5-2 2-2-1-4 4 1 5-2 2-4-4-5 5-1-1 5-5-4-4 2-2 5 1 4-4-1-2 2-2z",
  list: "M4 6h1m4 0h11M4 12h1m4 0h11M4 18h1m4 0h11",
  todo: "m3 6 2 2 3-4M11 6h10M3 14h5v5H3zM11 16h10",
  quote: "M4 5v14M9 8h11M9 12h8M9 16h10",
  link: "M10 14 14 10M9 9 7 9a5 5 0 0 0 0 10h4a4 4 0 0 0 4-4M15 15h2a5 5 0 0 0 0-10h-4a4 4 0 0 0-4 4",
  calendar: "M5 5h14a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2M8 3v4m8-4v4M3 10h18",
  search: "M18 10.5a7.5 7.5 0 1 1-15 0 7.5 7.5 0 1 1 15 0M16 16l5 5",
};
export function CaptureIcon({
  name,
  size = 15,
  filled = false,
  strokeWidth = 1.8,
}: {
  name: keyof typeof shapes;
  size?: number;
  filled?: boolean;
  strokeWidth?: number;
}) {
  return (
    <svg
      aria-hidden="true"
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill={filled ? "currentColor" : "none"}
      stroke="currentColor"
      strokeWidth={strokeWidth}
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d={shapes[name]} />
    </svg>
  );
}
export function CaptureModes({
  value,
  change,
  counts,
}: {
  value: QuickCaptureMode;
  change: (value: QuickCaptureMode) => void;
  counts?: [number, number];
}) {
  return (
    <div
      className="dw-capture-modes"
      role="group"
      aria-label={counts ? "回收站分类" : "快录类型"}
      {...(counts ? {} : tip("输入时切换任务 / 便签", { shortcut: "Tab", side: "bottom" }))}
    >
      {(["task", "note"] as const).map((m, i) => (
        <button
          key={m}
          aria-pressed={m === value}
          tabIndex={counts ? undefined : -1}
          aria-label={counts ? undefined : m === "note" ? "切换到便签快录" : "切换到任务快录"}
          type="button"
          onClick={() => change(m)}
        >
          <CaptureIcon name={m} />
          {i ? "便签" : "任务"}
          {counts && <span>{counts[i]}</span>}
        </button>
      ))}
    </div>
  );
}
