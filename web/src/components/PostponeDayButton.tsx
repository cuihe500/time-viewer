import { formatDateShortCn, shiftDate } from "../utils/dateUtils";
import { tip } from "./TooltipHost";

export function PostponeTomorrowIcon() {
  return (
    <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" aria-hidden="true">
      <path strokeLinecap="round" strokeLinejoin="round" d="M5 12h11M12 7l5 5-5 5M20 6v12" />
    </svg>
  );
}

export function PostponeDayButton({ date, className, onPostpone }: {
  date: string;
  className?: string;
  onPostpone: () => void;
}) {
  return (
    <button
      type="button"
      className={`dw-return-pool-btn${className ? ` ${className}` : ""}`}
      aria-label="推迟一天"
      onMouseDown={(e) => e.stopPropagation()}
      onKeyDown={(e) => {
        if (e.key === "Enter" || e.key === " ") e.stopPropagation();
      }}
      onClick={(e) => {
        e.stopPropagation();
        onPostpone();
      }}
      {...tip(`推迟一天（${formatDateShortCn(shiftDate(date, 1))}）`, { side: "top" })}
    >
      <PostponeTomorrowIcon />
    </button>
  );
}
