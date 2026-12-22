import type { SupabaseClient } from "@supabase/supabase-js";
import { APP_TIMEZONE } from "@/lib/notifications/schedule";
import { finishTime, isStale, lastActivityAt } from "@/lib/workout/stale";

export type FinishedSession = { id: string; userId: string; routineName: string };

// Finish every open workout nobody has logged a set in for six hours.
//
// Inactivity rather than midnight, so somebody training at midnight is never
// cut off: each set starts the six hours again. A workout with no sets is left
// for its owner, since finishing it would record a gym day that never happened.
//
// Row level security scopes this to the caller; only the daily job, which runs
// as admin, reaches every account.
export async function finishAbandonedSessions(
  db: SupabaseClient,
  now: Date,
  userId?: string,
): Promise<FinishedSession[]> {
  let query = db
    .from("workout_sessions")
    .select("id, user_id, started_at, routines(name), workout_sets(logged_at)")
    .is("completed_at", null);
  if (userId) query = query.eq("user_id", userId);
  const { data } = await query;

  const open = (data ?? []) as unknown as {
    id: string;
    user_id: string;
    started_at: string;
    routines: { name: string } | null;
    workout_sets: { logged_at: string }[] | null;
  }[];

  const finished: FinishedSession[] = [];
  for (const s of open) {
    const times = (s.workout_sets ?? [])
      .map((w) => w.logged_at)
      // One unreadable time must not stop the run for every other account.
      .filter((t) => Number.isFinite(Date.parse(t)));
    if (times.length === 0) continue;
    if (!isStale(lastActivityAt(s.started_at, times), now)) continue;

    // Conditional, so a finish that lands in between wins and is not reported.
    const { data: claimed } = await db
      .from("workout_sessions")
      .update({ completed_at: finishTime(s.started_at, times, now, APP_TIMEZONE) })
      .eq("id", s.id)
      .is("completed_at", null)
      .select("id");
    if (!claimed || claimed.length === 0) continue;
    finished.push({
      id: s.id,
      userId: s.user_id,
      routineName: s.routines?.name ?? "Your workout",
    });
  }
  return finished;
}
