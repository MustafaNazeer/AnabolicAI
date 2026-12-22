// The device's own time for a set, so one logged offline keeps the moment it
// happened rather than the moment it synced. Null means let the database stamp
// it, which is right for an op queued by an older build and for a phone clock
// running ahead. A time before the workout started is held to the start, so a
// badly wrong clock cannot move the workout to another day.
export function resolveLoggedAt(
  claimed: string | undefined,
  startedAt: string,
  now: Date,
): string | null {
  const ms = Date.parse(claimed ?? "");
  if (!Number.isFinite(ms) || ms > now.getTime()) return null;
  return new Date(Math.max(ms, Date.parse(startedAt))).toISOString();
}
