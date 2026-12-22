import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

const { state } = vi.hoisted(() => ({
  state: {
    session: null as null | Record<string, unknown>,
    updates: [] as { patch: Record<string, unknown>; onlyOpen: boolean }[],
    upserts: [] as Record<string, unknown>[],
  },
}));

vi.mock("@/lib/supabase/server", () => ({
  createClient: vi.fn(async () => ({
    from: () => ({
      select: () => ({
        eq: () => ({ maybeSingle: async () => ({ data: state.session, error: null }) }),
      }),
      update: (patch: Record<string, unknown>) => ({
        eq: () => ({
          is: async (column: string, value: unknown) => {
            state.updates.push({ patch, onlyOpen: column === "completed_at" && value === null });
            return { error: null };
          },
        }),
      }),
      upsert: (row: Record<string, unknown>) => {
        state.upserts.push(row);
        return { select: async () => ({ data: [], error: null }) };
      },
    }),
  })),
}));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/lib/auth/user", () => ({ requireUser: vi.fn(), getVerifiedUser: vi.fn() }));
vi.mock("@/lib/notifications/pr", () => ({ celebrateIfPr: vi.fn() }));
vi.mock("@/lib/notifications/goal", () => ({ evaluateGoalOnLog: vi.fn() }));

import { finishSession, logSet } from "@/lib/workout/actions";

beforeEach(() => {
  vi.useFakeTimers({ now: new Date("2026-12-22T14:00:00Z") });
  state.updates = [];
  state.upserts = [];
  state.session = {
    started_at: "2026-12-21T23:50:00Z",
    workout_sets: [{ logged_at: "2026-12-22T00:40:00Z" }],
  };
});
afterEach(() => vi.useRealTimers());

describe("finishSession", () => {
  it("files a late finish under the day of the workout, and only while it is open", async () => {
    await expect(finishSession("s1")).resolves.toEqual({ ok: true });
    expect(state.updates).toEqual([
      { patch: { completed_at: "2026-12-22T00:40:00.000Z" }, onlyOpen: true },
    ]);
  });

  it("succeeds on a workout already discarded, so the queue cannot wedge", async () => {
    state.session = null;
    await expect(finishSession("s1")).resolves.toEqual({ ok: true });
    expect(state.updates).toEqual([]);
  });
});

describe("logSet and the time a set was logged", () => {
  const log = (at?: string) => logSet("s1", "a", "e1", 1, 5, 100, null, null, at);

  it("stores the real time of a set that synced late", async () => {
    await log("2026-12-22T00:45:00.000Z");
    expect(state.upserts[0].logged_at).toBe("2026-12-22T00:45:00.000Z");
  });

  it.each([
    ["logged just now", "2026-12-22T13:59:58.000Z"],
    ["queued by an older build", undefined],
    ["from a clock running ahead", "2026-12-23T00:00:00.000Z"],
  ])("lets the database stamp a set %s", async (_, at) => {
    await log(at);
    expect(state.upserts[0]).not.toHaveProperty("logged_at");
  });
});
