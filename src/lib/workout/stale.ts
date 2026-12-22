import { dateKeyInZone } from "@/lib/progress/matrix";

// A workout untouched for this long is treated as abandoned. Used by both the
// in-app banner, which re-evaluates on every page load, and the daily nudge.
export const STALE_AFTER_MS = 6 * 60 * 60 * 1000;

// The newest logged set, or the session start when nothing was logged. Set
// times older than the start are ignored so a clock skew cannot make a fresh
// session look stale.
export function lastActivityAt(startedAt: string, setTimes: string[]): string {
  let newest = Date.parse(startedAt);
  let result = startedAt;
  for (const t of setTimes) {
    const ms = Date.parse(t);
    if (Number.isFinite(ms) && ms > newest) {
      newest = ms;
      result = t;
    }
  }
  return result;
}

export function isStale(lastActivity: string, now: Date): boolean {
  return now.getTime() - Date.parse(lastActivity) > STALE_AFTER_MS;
}

// The last millisecond of the calendar day `from` falls in, searched for rather
// than computed so the 23 and 25 hour days need no rule of their own.
function endOfDay(from: number, timeZone: string): number {
  const key = (ms: number) => dateKeyInZone(new Date(ms).toISOString(), timeZone);
  const day = key(from);
  let inside = from;
  let outside = from + 26 * 60 * 60 * 1000;
  while (outside - inside > 1) {
    const middle = Math.floor((inside + outside) / 2);
    if (key(middle) === day) inside = middle;
    else outside = middle;
  }
  return inside;
}

// When a workout being finished now should be recorded as having ended.
//
// An abandoned one ended at its last set, whenever the finish arrives. Either
// way it counts for the day of its first set, so an end past midnight is held
// to the last moment of that day: every reader files a workout under
// completed_at, and this keeps that the only thing they need to know.
export function finishTime(
  startedAt: string,
  setTimes: string[],
  now: Date,
  timeZone: string,
): string {
  // The database accepts "infinity" as a time and JavaScript cannot read it.
  const times = setTimes.map((t) => Date.parse(t)).filter(Number.isFinite);
  const last = lastActivityAt(startedAt, setTimes);
  const abandoned = times.length > 0 && isStale(last, now);
  const end = abandoned ? Date.parse(last) : now.getTime();
  const first =
    times.length > 0
      ? Math.max(Date.parse(startedAt), Math.min(...times))
      : Date.parse(startedAt);
  return new Date(Math.min(end, endOfDay(first, timeZone))).toISOString();
}
