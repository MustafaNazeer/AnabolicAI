import { describe, it, expect } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { finishAbandonedSessions } from "@/lib/workout/autoFinish";

type Row = {
  id: string;
  user_id: string;
  started_at: string;
  completed_at: string | null;
  routines: { name: string } | null;
  workout_sets: { logged_at: string }[];
};

// Just enough of the query builder to run the real filters against real rows,
// so a test asserts what ended up stored rather than which methods were called.
function fakeDb(rows: Row[], beforeUpdate?: () => void) {
  const query = (patch?: Partial<Row>) => {
    const filters: ((r: Row) => boolean)[] = [];
    const q = {
      select: () => q,
      eq: (k: keyof Row, v: unknown) => (filters.push((r) => r[k] === v), q),
      is: (k: keyof Row, v: unknown) => (filters.push((r) => r[k] === v), q),
      then: (resolve: (v: { data: Row[]; error: null }) => void) => {
        if (patch) beforeUpdate?.();
        const hit = rows.filter((r) => filters.every((f) => f(r)));
        if (patch) hit.forEach((r) => Object.assign(r, patch));
        resolve({ data: hit.map((r) => ({ ...r })), error: null });
      },
    };
    return q;
  };
  return {
    from: () => ({ select: () => query(), update: (p: Partial<Row>) => query(p) }),
  } as unknown as SupabaseClient;
}

const NOW = new Date("2026-12-22T14:00:00Z");
const row = (over: Partial<Row> = {}): Row => ({
  id: "s1",
  user_id: "u1",
  started_at: "2026-12-21T23:50:00Z",
  completed_at: null,
  routines: { name: "Push Day" },
  workout_sets: [{ logged_at: "2026-12-22T00:40:00Z" }],
  ...over,
});

describe("finishAbandonedSessions", () => {
  it("finishes an abandoned workout at its last set and reports it", async () => {
    const rows = [row()];
    await expect(finishAbandonedSessions(fakeDb(rows), NOW)).resolves.toEqual([
      { id: "s1", userId: "u1", routineName: "Push Day" },
    ]);
    expect(rows[0].completed_at).toBe("2026-12-22T00:40:00.000Z");
  });

  it("leaves a workout alone while sets are still being logged past midnight", async () => {
    const rows = [
      row({ workout_sets: [{ logged_at: "2026-12-22T05:50:00Z" }, { logged_at: "2026-12-22T06:05:00Z" }] }),
    ];
    const midnightish = new Date("2026-12-22T06:10:00Z");
    await expect(finishAbandonedSessions(fakeDb(rows), midnightish)).resolves.toEqual([]);
    expect(rows[0].completed_at).toBeNull();
  });

  it("never counts a workout with no sets", async () => {
    const rows = [row({ workout_sets: [] })];
    await expect(finishAbandonedSessions(fakeDb(rows), NOW)).resolves.toEqual([]);
    expect(rows[0].completed_at).toBeNull();
  });

  it("does not claim a workout someone else finished in between", async () => {
    const rows = [row()];
    const db = fakeDb(rows, () => (rows[0].completed_at = "2026-12-22T00:41:00Z"));
    await expect(finishAbandonedSessions(db, NOW)).resolves.toEqual([]);
    expect(rows[0].completed_at).toBe("2026-12-22T00:41:00Z");
  });

  // Postgres accepts "infinity" as a timestamp and JavaScript cannot parse it.
  it("is not stopped by an unreadable time in somebody else's workout", async () => {
    const rows = [
      row({ workout_sets: [{ logged_at: "infinity" }] }),
      row({ id: "s2", workout_sets: [{ logged_at: "infinity" }, { logged_at: "2026-12-22T00:40:00Z" }] }),
      row({ id: "s3", user_id: "u2" }),
    ];
    await finishAbandonedSessions(fakeDb(rows), NOW);
    expect(rows.map((r) => r.completed_at)).toEqual([
      null,
      "2026-12-22T00:40:00.000Z",
      "2026-12-22T00:40:00.000Z",
    ]);
  });

  it("can be limited to one account", async () => {
    const rows = [row(), row({ id: "s2", user_id: "u2" })];
    await finishAbandonedSessions(fakeDb(rows), NOW, "u2");
    expect(rows.map((r) => r.completed_at === null)).toEqual([true, false]);
  });
});
