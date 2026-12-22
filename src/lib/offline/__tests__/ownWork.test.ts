import { describe, it, expect, vi, beforeEach } from "vitest";
import { createMemoryStore } from "@/lib/offline/memoryStore";
import { forgetSession } from "@/lib/offline/mutations";
import { createOwnDrain } from "@/lib/offline/ownWork";
import type { OfflineStore } from "@/lib/offline/store";
import type { Runners } from "@/lib/offline/sync";

const finishSession = vi.fn(async () => ({ ok: true }) as const);
const runners = { finishSession } as unknown as Runners;
let store: OfflineStore;
const finish = (sessionId: string) =>
  store.enqueue({ type: "finishSession", sessionId, payload: {} });
const left = async () => (await store.listOutbox()).map((op) => op.sessionId);

beforeEach(() => {
  vi.clearAllMocks();
  store = createMemoryStore();
});

describe("createOwnDrain", () => {
  it("sends this account's work and leaves another's queued, wherever it sits", async () => {
    await finish("theirs");
    await finish("mine");
    const drain = createOwnDrain(store, runners, async () => ["mine"]);
    await expect(drain()).resolves.toBe(true);
    expect(finishSession.mock.calls).toEqual([[{ sessionId: "mine" }]]);
    expect(await left()).toEqual(["theirs"]);
  });

  it("asks once about a workout it already knows is this account's", async () => {
    const own = vi.fn(async (ids: string[]) => ids);
    const drain = createOwnDrain(store, runners, own);
    await finish("mine");
    await drain();
    await finish("mine");
    await drain();
    expect(own).toHaveBeenCalledTimes(1);
    expect(await left()).toEqual([]);
  });

  it("does not ask at all when nothing is queued", async () => {
    const own = vi.fn(async (ids: string[]) => ids);
    await expect(createOwnDrain(store, runners, own)()).resolves.toBe(false);
    expect(own).not.toHaveBeenCalled();
  });

  it("sends nothing when it cannot ask, and tries again next time", async () => {
    const own = vi
      .fn<(ids: string[]) => Promise<string[]>>()
      .mockRejectedValueOnce(new Error("offline"))
      .mockImplementation(async (ids) => ids);
    const drain = createOwnDrain(store, runners, own);
    await finish("mine");
    await expect(drain()).resolves.toBe(false);
    expect(await left()).toEqual(["mine"]);
    await expect(drain()).resolves.toBe(true);
    expect(await left()).toEqual([]);
  });
});

describe("forgetSession", () => {
  it("drops one workout's queued work and nothing else", async () => {
    await finish("gone");
    await finish("kept");
    await forgetSession(store, "gone");
    expect(await left()).toEqual(["kept"]);
  });
});
