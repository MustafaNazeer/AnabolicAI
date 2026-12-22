"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { celebrateIfPr } from "@/lib/notifications/pr";
import { evaluateGoalOnLog } from "@/lib/notifications/goal";
import { Client } from "@upstash/qstash";
import { toNotBeforeSeconds } from "@/lib/notifications/restPush";
import { requireUser, getVerifiedUser } from "@/lib/auth/user";
import { APP_TIMEZONE } from "@/lib/notifications/schedule";
import { getActiveSession } from "@/lib/workout/queries";
import { finishTime } from "@/lib/workout/stale";
import { resolveLoggedAt } from "@/lib/workout/loggedAt";

export async function startSession(routineId: string) {
  const supabase = await createClient();
  const user = await requireUser();

  const active = await getActiveSession();
  if (active) redirect(`/log/${active.id}`);

  const { data, error } = await supabase
    .from("workout_sessions")
    .insert({ user_id: user.id, routine_id: routineId })
    .select("id")
    .single();
  if (error || !data) redirect("/log");
  redirect(`/log/${data.id}`);
}

// Older than this on arrival means the set waited on the device.
const LATE_SYNC_MS = 60_000;

export async function logSet(
  sessionId: string,
  id: string,
  exerciseId: string,
  setNumber: number,
  reps: number,
  weight: number,
  rirLow: number | null,
  rirHigh: number | null,
  // When the device logged it. Absent on a set queued by an older build.
  claimedAt?: string,
) {
  // retryable:false marks input that can never succeed, so the sync engine
  // drops it instead of retrying forever. Server errors below are retryable so
  // a queued set is never silently lost to an auth/RLS/transient failure.
  if (!Number.isFinite(reps) || reps < 1)
    return { error: "Reps must be at least 1.", retryable: false };
  if (!Number.isFinite(weight) || weight < 0)
    return { error: "Weight cannot be negative.", retryable: false };
  if (rirLow !== null && (!Number.isInteger(rirLow) || rirLow < 0 || rirLow > 5))
    return { error: "RIR must be 0 to 5.", retryable: false };
  if (
    rirHigh !== null &&
    (!Number.isInteger(rirHigh) || rirHigh < 0 || rirHigh > 5)
  )
    return { error: "RIR must be 0 to 5.", retryable: false };
  if (rirLow !== null && rirHigh !== null && rirLow > rirHigh)
    return { error: "RIR range must go from low to high.", retryable: false };
  if ((rirLow === null) !== (rirHigh === null))
    return { error: "RIR needs both ends or neither.", retryable: false };

  const supabase = await createClient();
  const now = new Date();
  let loggedAt: string | null = null;
  // A set logged just now takes the database's own time, which costs no extra
  // read on the path every online set goes through.
  if (claimedAt && now.getTime() - Date.parse(claimedAt) > LATE_SYNC_MS) {
    const { data: session, error: readError } = await supabase
      .from("workout_sessions")
      .select("started_at")
      .eq("id", sessionId)
      .maybeSingle();
    if (readError) return { error: readError.message, retryable: true };
    if (session) loggedAt = resolveLoggedAt(claimedAt, session.started_at, now);
  }
  // Upsert on the client-generated id so replaying a queued offline op can
  // never double-insert. ignoreDuplicates returns no row for a replay, so the
  // PR celebration below only fires on a genuinely new set.
  const { data, error } = await supabase
    .from("workout_sets")
    .upsert(
      {
        id,
        session_id: sessionId,
        exercise_id: exerciseId,
        set_number: setNumber,
        reps,
        weight,
        rir_low: rirLow,
        rir_high: rirHigh,
        ...(loggedAt ? { logged_at: loggedAt } : {}),
      },
      { onConflict: "id", ignoreDuplicates: true },
    )
    .select("id");
  if (error) return { error: error.message, retryable: true };
  revalidatePath(`/log/${sessionId}`);
  if (data && data.length > 0) {
    try {
      await celebrateIfPr(exerciseId, reps, weight);
    } catch {
      // A push failure must never break logging.
    }
    try {
      await evaluateGoalOnLog(exerciseId);
    } catch {
      // Goal evaluation must never break logging.
    }
  }
  return { ok: true };
}

export async function deleteSet(setId: string, sessionId: string) {
  const supabase = await createClient();
  const { error } = await supabase.from("workout_sets").delete().eq("id", setId);
  revalidatePath(`/log/${sessionId}`);
  if (error) return { error: error.message };
  return { ok: true };
}

export async function updateSet(
  setId: string,
  sessionId: string,
  reps: number,
  weight: number,
  rirLow: number | null,
  rirHigh: number | null,
) {
  // Same retryable contract as logSet: false means the input can never succeed
  // and the sync engine should drop it, true means retry.
  if (!Number.isFinite(reps) || reps < 1)
    return { error: "Reps must be at least 1.", retryable: false };
  if (!Number.isFinite(weight) || weight < 0)
    return { error: "Weight cannot be negative.", retryable: false };
  if (rirLow !== null && (!Number.isInteger(rirLow) || rirLow < 0 || rirLow > 5))
    return { error: "RIR must be 0 to 5.", retryable: false };
  if (
    rirHigh !== null &&
    (!Number.isInteger(rirHigh) || rirHigh < 0 || rirHigh > 5)
  )
    return { error: "RIR must be 0 to 5.", retryable: false };
  if (rirLow !== null && rirHigh !== null && rirLow > rirHigh)
    return { error: "RIR range must go from low to high.", retryable: false };
  if ((rirLow === null) !== (rirHigh === null))
    return { error: "RIR needs both ends or neither.", retryable: false };

  const supabase = await createClient();
  // The workout_sets UPDATE policy scopes this to the owner, so ownership needs
  // no check here. Set number and exercise are deliberately not writable, and a
  // correction never re-runs the personal record or goal checks: detection is
  // derived from workout_sets, so the corrected value still shows as a record
  // without sending a push that cannot be un-sent.
  const { error } = await supabase
    .from("workout_sets")
    .update({ reps, weight, rir_low: rirLow, rir_high: rirHigh })
    .eq("id", setId);
  revalidatePath(`/log/${sessionId}`);
  if (error) return { error: error.message, retryable: true };
  return { ok: true };
}

export async function swapExercise(
  sessionId: string,
  originalExerciseId: string,
  replacementExerciseId: string,
) {
  // Same retryable contract as logSet: false means the input can never succeed
  // and the sync engine should drop it, true means retry.
  if (originalExerciseId === replacementExerciseId) {
    return { error: "That is already the exercise.", retryable: false };
  }

  const supabase = await createClient();

  // Refuse a replacement already present in this session. Two cards for one
  // exercise would compute colliding set numbers, since set numbering is
  // derived per exercise from the logged sets.
  const { data: session } = await supabase
    .from("workout_sessions")
    .select("routine_id")
    .eq("id", sessionId)
    .single();
  if (!session) return { error: "Workout not found.", retryable: false };

  const { data: inRoutine } = await supabase
    .from("routine_exercises")
    .select("exercise_id")
    .eq("routine_id", (session as unknown as { routine_id: string }).routine_id);

  const { data: swapped } = await supabase
    .from("session_exercise_swaps")
    .select("original_exercise_id, replacement_exercise_id")
    .eq("session_id", sessionId);

  const present = new Set<string>();
  for (const r of (inRoutine ?? []) as { exercise_id: string }[]) {
    present.add(r.exercise_id);
  }
  for (const s of (swapped ?? []) as {
    original_exercise_id: string;
    replacement_exercise_id: string;
  }[]) {
    present.delete(s.original_exercise_id);
    present.add(s.replacement_exercise_id);
  }
  present.delete(originalExerciseId);

  if (present.has(replacementExerciseId)) {
    return { error: "That exercise is already in this workout.", retryable: false };
  }

  const { error } = await supabase.from("session_exercise_swaps").upsert(
    {
      session_id: sessionId,
      original_exercise_id: originalExerciseId,
      replacement_exercise_id: replacementExerciseId,
    },
    { onConflict: "session_id,original_exercise_id" },
  );
  if (error) return { error: error.message, retryable: true };
  revalidatePath(`/log/${sessionId}`);
  return { ok: true };
}

export async function undoSwap(sessionId: string, originalExerciseId: string) {
  const supabase = await createClient();
  const { error } = await supabase
    .from("session_exercise_swaps")
    .delete()
    .eq("session_id", sessionId)
    .eq("original_exercise_id", originalExerciseId);
  if (error) return { error: error.message, retryable: true };
  revalidatePath(`/log/${sessionId}`);
  return { ok: true };
}

// Deletes the session outright. Its sets go with it through the cascade on
// workout_sets.session_id. This exists so a stale workout can be cleared
// without finishing it, which would otherwise record a phantom workout in the
// dashboard count, the streak and the weekly recap.
export async function discardSession(sessionId: string) {
  const supabase = await createClient();
  const { error } = await supabase
    .from("workout_sessions")
    .delete()
    .eq("id", sessionId);
  if (error) return { error: error.message };
  revalidatePath("/");
  revalidatePath("/log");
  return { ok: true };
}

// Which of these workouts belong to the account signed in now. Row level
// security does the deciding. Throws rather than answering "none" on a failed
// read, so a bad moment is not mistaken for somebody else's work.
export async function ownSessions(ids: string[]): Promise<string[]> {
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("workout_sessions")
    .select("id")
    .in("id", ids);
  if (error) throw new Error(error.message);
  return (data ?? []).map((s) => s.id as string);
}

export async function finishSession(sessionId: string) {
  const supabase = await createClient();
  const { data: session, error: readError } = await supabase
    .from("workout_sessions")
    .select("started_at, workout_sets(logged_at)")
    .eq("id", sessionId)
    .maybeSingle();
  if (readError) return { error: readError.message };
  // Discarded since. Nothing to finish, and an error would retry forever.
  if (!session) return { ok: true };

  const times = (session.workout_sets ?? []) as { logged_at: string }[];
  // Only an open workout is finished, so a tap that syncs late cannot move one
  // that was already filed under its own day.
  const { error } = await supabase
    .from("workout_sessions")
    .update({
      completed_at: finishTime(
        session.started_at,
        times.map((t) => t.logged_at),
        new Date(),
        APP_TIMEZONE,
      ),
    })
    .eq("id", sessionId)
    .is("completed_at", null);
  if (error) return { error: error.message };
  revalidatePath("/");
  return { ok: true };
}

export async function setRestDuration(seconds: number) {
  // The column is CHECK (rest_timer_seconds > 0 AND <= 3600). Guard here so a
  // bad value is a friendly no-op rather than a constraint violation.
  if (!Number.isInteger(seconds) || seconds < 1 || seconds > 3600) {
    return { error: "That is not a usable rest duration." };
  }

  const supabase = await createClient();
  const user = await getVerifiedUser();
  if (!user) return { error: "Not signed in." };

  const { error } = await supabase
    .from("user_settings")
    .upsert(
      { user_id: user.id, rest_timer_seconds: seconds },
      { onConflict: "user_id" },
    );
  if (error) return { error: error.message };
  return { ok: true };
}

export async function scheduleRestPush(sessionId: string, deadlineMs: number) {
  // The integration provisions these with a STORAGE_ prefix. The SDK reads
  // bare QSTASH_* names by default and would find nothing, so they are passed
  // explicitly. They are absent from the Development environment, so this
  // returns an error on localhost, which is the same path a dead spot takes.
  const token = process.env.STORAGE_QSTASH_TOKEN;
  const baseUrl = process.env.STORAGE_QSTASH_URL;
  // QStash calls an absolute URL, so the deployed origin has to be known. The
  // explicit variable wins; the Vercel system variable is a convenience so a
  // fresh environment still works without one more manual step.
  const host =
    process.env.NEXT_PUBLIC_SITE_URL ??
    (process.env.VERCEL_PROJECT_PRODUCTION_URL
      ? `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}`
      : undefined);
  if (!token || !baseUrl || !host) {
    return { error: "Notification scheduling is not configured." };
  }

  const supabase = await createClient();
  const user = await getVerifiedUser();
  if (!user) return { error: "Not signed in." };

  const restToken = crypto.randomUUID();

  // Written before publishing. If the publish then fails, the session simply
  // holds a token no message will ever carry, which is harmless.
  const { error } = await supabase
    .from("workout_sessions")
    .update({
      rest_ends_at: new Date(deadlineMs).toISOString(),
      rest_token: restToken,
    })
    .eq("id", sessionId);
  if (error) return { error: error.message };

  try {
    const client = new Client({ baseUrl, token });
    await client.publishJSON({
      url: `${host}/api/rest/complete`,
      body: { sessionId, token: restToken },
      notBefore: toNotBeforeSeconds(deadlineMs),
      deduplicationId: restToken,
    });
  } catch {
    return { error: "Could not schedule the notification." };
  }

  return { ok: true };
}
