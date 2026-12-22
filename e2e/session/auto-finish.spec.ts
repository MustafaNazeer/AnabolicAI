import { test, expect } from "@playwright/test";
import { createClient } from "@supabase/supabase-js";
import { supabaseDemoDb } from "@/lib/demo/reset";
import { dateKeyInZone } from "@/lib/progress/matrix";
import { APP_TIMEZONE } from "@/lib/notifications/schedule";
import { resolveE2eAccount, type E2eProject } from "../setup/accounts";

const HOUR = 60 * 60 * 1000;
const ago = (hours: number) => new Date(Date.now() - hours * HOUR).toISOString();

// Real rows rather than a mock, because what matters is that the filters, the
// embedded sets and row level security agree with the database.
test("finishes an abandoned workout on its own day and leaves the others open", async ({
  page,
}, testInfo) => {
  const { email } = resolveE2eAccount(process.env, testInfo.project.name as E2eProject);
  const admin = createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_SERVICE_ROLE_KEY!,
    { auth: { persistSession: false, autoRefreshToken: false } },
  );
  const userId = await supabaseDemoDb(admin).findUserIdByEmail(email);
  expect(userId).not.toBeNull();
  const { data: routine } = await admin
    .from("routines")
    .select("id, routine_exercises(exercise_id)")
    .eq("user_id", userId!)
    .limit(1)
    .single();
  const exerciseId = routine!.routine_exercises[0].exercise_id;

  const ids: string[] = [];
  const open = async (startedAt: string, setAt?: string) => {
    const { data } = await admin
      .from("workout_sessions")
      .insert({ user_id: userId, routine_id: routine!.id, started_at: startedAt })
      .select("id")
      .single();
    ids.push(data!.id);
    if (setAt) {
      const { error } = await admin.from("workout_sets").insert({
        session_id: data!.id,
        exercise_id: exerciseId,
        set_number: 1,
        reps: 5,
        weight: 100,
        logged_at: setAt,
      });
      expect(error).toBeNull();
    }
    return data!.id as string;
  };
  const completedAt = async (id: string) =>
    (await admin.from("workout_sessions").select("completed_at").eq("id", id).single()).data!
      .completed_at as string | null;

  try {
    const lastSet = ago(30);
    const abandoned = await open(ago(30.5), lastSet);
    const active = await open(ago(8), ago(1));
    const empty = await open(ago(30));

    await page.goto("/");
    await expect(page.getByRole("heading", { name: "Your week so far" })).toBeVisible();

    const end = await completedAt(abandoned);
    expect(end).not.toBeNull();
    expect(Date.parse(end!)).toBeLessThanOrEqual(Date.parse(lastSet));
    // One set, so the day it started is the day of that set.
    expect(dateKeyInZone(end!, APP_TIMEZONE)).toBe(dateKeyInZone(lastSet, APP_TIMEZONE));
    expect(await completedAt(active)).toBeNull();
    expect(await completedAt(empty)).toBeNull();
  } finally {
    // An open session would be resumed by whichever spec runs next.
    await admin.from("workout_sessions").delete().in("id", ids);
  }
});
