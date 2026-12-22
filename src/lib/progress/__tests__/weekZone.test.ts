import { describe, it, expect, vi, beforeAll, afterAll } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";

const { rows } = vi.hoisted(() => ({ rows: { current: [] as unknown[] } }));
const db = {
  from: () => {
    const q = {
      select: () => q,
      eq: () => q,
      not: () => q,
      order: () => q,
      then: (resolve: (v: unknown) => void) => resolve({ data: rows.current, error: null }),
    };
    return q;
  },
};
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => db }));

import { getDashboardData } from "@/lib/progress/queries";
import { gatherUserSchedule } from "@/lib/notifications/cron";
import { APP_TIMEZONE, zonedNow } from "@/lib/notifications/schedule";

// The server runs on UTC and a developer's machine may not, which is how this
// went unseen: on a machine in Chicago every case here passes without the fix.
const machineZone = process.env.TZ;
beforeAll(() => {
  process.env.TZ = "UTC";
  expect(new Date("2026-12-21T00:00:00Z").getTimezoneOffset()).toBe(0);
});
afterAll(() => {
  if (machineZone === undefined) delete process.env.TZ;
  else process.env.TZ = machineZone;
});

const workout = (completedAt: string) => ({
  id: completedAt,
  completed_at: completedAt,
  routines: { id: "r", name: "Push Day" },
  workout_sets: [
    { exercise_id: "e", reps: 5, weight: 100, logged_at: completedAt, exercise: { id: "e", name: "Bench" } },
  ],
});
// 7:30pm on Sunday the 20th in Chicago, already Monday in UTC.
const SUNDAY_EVENING = "2026-12-21T01:30:00Z";

async function both(now: string) {
  const at = new Date(now);
  const home = await getDashboardData(at);
  const daily = await gatherUserSchedule(
    db as unknown as SupabaseClient,
    "u1",
    zonedNow(at, APP_TIMEZONE),
  );
  return {
    home: [home.weekly.workouts, home.weekly.sets, home.streakWeeks],
    daily: [daily.workoutsThisWeek, daily.weeklyVolume, daily.currentStreak],
  };
}

describe("the week a workout counts for, on a server in UTC", () => {
  it("keeps a Sunday evening workout out of the week that starts on Monday", async () => {
    rows.current = [workout(SUNDAY_EVENING)];
    // Monday 8am. Last week still holds the streak.
    await expect(both("2026-12-21T14:00:00Z")).resolves.toEqual({
      home: [0, 0, 1],
      daily: [0, 0, 1],
    });
  });

  it("still counts this week's workouts on Sunday evening", async () => {
    // Wednesday, then looking at the app on Sunday at 8pm.
    rows.current = [workout(SUNDAY_EVENING), workout("2026-12-16T18:00:00Z")];
    await expect(both("2026-12-21T02:00:00Z")).resolves.toEqual({
      home: [2, 2, 1],
      daily: [2, 1000, 1],
    });
  });

  it("does not let a Sunday evening workout stand in for the following week", async () => {
    // One workout on Sunday the 13th, none in the week after, one on the 21st.
    rows.current = [workout("2026-12-21T18:00:00Z"), workout("2026-12-14T01:30:00Z")];
    const { home, daily } = await both("2026-12-21T20:00:00Z");
    expect([home[2], daily[2]]).toEqual([1, 1]);
  });
});
