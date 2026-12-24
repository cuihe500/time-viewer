import { useEffect, useSyncExternalStore } from "react";
import { checkHolidayUpdates, getHolidayCalendar } from "./api/client";
import {
  getHolidayCalendarSnapshot,
  holidayDataKey,
  installHolidayCalendarSnapshot,
  subscribeHolidayCalendar,
} from "./official-holiday-calendar";

let updateEventVersion = 0;

export const useHolidayCalendar = () =>
  useSyncExternalStore(
    subscribeHolidayCalendar,
    getHolidayCalendarSnapshot,
    getHolidayCalendarSnapshot,
  );

export async function requestHolidayUpdate(years: number[] = [], force = false) {
  const eventVersion = ++updateEventVersion;
  const previous = getHolidayCalendarSnapshot();
  installHolidayCalendarSnapshot({ ...previous, checking: true, lastError: null });
  try {
    const loaded = await checkHolidayUpdates(
      years.filter((year) => year >= 1900 && year <= 2200),
      force,
    );
    if (eventVersion === updateEventVersion) {
      installHolidayCalendarSnapshot(loaded);
    }
  } catch (reason) {
    if (eventVersion !== updateEventVersion) return;
    const latest = getHolidayCalendarSnapshot();
    installHolidayCalendarSnapshot({
      ...latest,
      checking: false,
      lastError: `节假日更新未完成：${String(reason)}`,
    });
  }
}

export function useHolidayCalendarSync() {
  const snapshot = useHolidayCalendar();
  useEffect(() => {
    let disposed = false;
    const version = updateEventVersion;
    void getHolidayCalendar()
      .then((loaded) => {
        if (!disposed && version === updateEventVersion) {
          installHolidayCalendarSnapshot(loaded);
        }
      })
      .catch((reason) => {
        if (!disposed && version === updateEventVersion) {
          installHolidayCalendarSnapshot({
            ...getHolidayCalendarSnapshot(),
            checking: false,
            lastError: `节假日状态未载入：${String(reason)}`,
          });
        }
      });
    return () => {
      disposed = true;
    };
  }, []);
  return holidayDataKey(snapshot);
}
