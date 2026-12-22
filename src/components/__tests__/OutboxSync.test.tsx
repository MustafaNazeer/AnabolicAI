import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, waitFor } from "@testing-library/react";
import { createMemoryStore } from "@/lib/offline/memoryStore";
import { logSetLocal } from "@/lib/offline/mutations";
import type { OfflineStore } from "@/lib/offline/store";

const { refresh, logSet, finishSession, ownSessions, holder } = vi.hoisted(() => ({
  refresh: vi.fn(),
  logSet: vi.fn(),
  finishSession: vi.fn(),
  ownSessions: vi.fn(),
  holder: { store: null as unknown },
}));
const router = { refresh };
vi.mock("next/navigation", () => ({ useRouter: () => router }));
vi.mock("@/lib/offline/idb", () => ({ createIdbStore: () => holder.store }));
vi.mock("@/lib/workout/actions", () => ({
  logSet,
  ownSessions,
  deleteSet: vi.fn(),
  updateSet: vi.fn(),
  finishSession,
  swapExercise: vi.fn(),
  undoSwap: vi.fn(),
}));

import { OutboxSync } from "@/components/OutboxSync";

let store: OfflineStore;
beforeEach(async () => {
  vi.clearAllMocks();
  ownSessions.mockResolvedValue(["s1"]);
  store = createMemoryStore();
  holder.store = store;
});
const queue = () =>
  logSetLocal(
    store,
    "s1",
    "e1",
    { reps: 5, weight: 100, rirLow: null, rirHigh: null },
    () => "a",
    () => new Date("2026-12-22T00:45:00Z"),
  );

describe("OutboxSync", () => {
  it("sends a set left on the device, with its real time, then refreshes", async () => {
    await queue();
    logSet.mockResolvedValue({ ok: true });
    render(<OutboxSync />);
    await waitFor(() => expect(refresh).toHaveBeenCalledTimes(1));
    expect(logSet).toHaveBeenCalledWith(
      "s1", "a", "e1", 1, 5, 100, null, null, "2026-12-22T00:45:00.000Z",
    );
    expect(await store.listOutbox()).toEqual([]);
  });

  it("keeps the set and does not refresh when the server cannot take it", async () => {
    await queue();
    logSet.mockResolvedValue({ error: "down", retryable: true });
    render(<OutboxSync />);
    await waitFor(() => expect(logSet).toHaveBeenCalled());
    await new Promise((r) => setTimeout(r, 0));
    expect(refresh).not.toHaveBeenCalled();
    expect(await store.listOutbox()).toHaveLength(1);
  });

  // Two accounts on one phone. Sent as the wrong one, a finish matches no row,
  // reads as success, and is gone.
  it("leaves another account's work on the device", async () => {
    await store.enqueue({ type: "finishSession", sessionId: "theirs", payload: {} });
    await queue();
    logSet.mockResolvedValue({ ok: true });
    render(<OutboxSync />);
    await waitFor(() => expect(refresh).toHaveBeenCalledTimes(1));
    expect(finishSession).not.toHaveBeenCalled();
    expect((await store.listOutbox()).map((op) => op.sessionId)).toEqual(["theirs"]);
  });

  it("does nothing on an ordinary load", async () => {
    const list = vi.spyOn(store, "listOutbox");
    render(<OutboxSync />);
    await waitFor(() => expect(list).toHaveBeenCalled());
    await new Promise((r) => setTimeout(r, 0));
    expect(refresh).not.toHaveBeenCalled();
  });
});
