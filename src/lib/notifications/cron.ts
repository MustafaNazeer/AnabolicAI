import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { setVolume } from "@/lib/progress/strength";
import { APP_TIMEZONE, zonedNow } from "@/lib/notifications/schedule";
import { isInCurrentWeek, currentStreakWeeks } from "@/lib/progress/week";

type Row = {
  completed_at: string | null;
  workout_sets: { reps: number; weight: number }[] | null;
};

export async function gatherUserSchedule(
  admin: SupabaseClient,
  userId: string,
  zoned: Date,
): Promise<{
  workoutsThisWeek: number;
  currentStreak: number;
  weeklyVolume: number;
}> {
  const { data } = await admin
    .from("workout_sessions")
    .select("completed_at, workout_sets(reps, weight)")
    .eq("user_id", userId)
    .not("completed_at", "is", null);

  const sessions = (data ?? []) as Row[];
  // In the same zone as `zoned`, or a Sunday evening workout counts for the
  // week that starts on Monday.
  const endedAt = (s: Row) => zonedNow(new Date(s.completed_at as string), APP_TIMEZONE);
  const dates = sessions.map(endedAt);
  const thisWeek = sessions.filter((s) => isInCurrentWeek(endedAt(s), zoned));
  let weeklyVolume = 0;
  for (const s of thisWeek) {
    for (const st of s.workout_sets ?? [])
      weeklyVolume += setVolume(st.weight, st.reps);
  }
  return {
    workoutsThisWeek: thisWeek.length,
    currentStreak: currentStreakWeeks(dates, zoned),
    weeklyVolume,
  };
}
