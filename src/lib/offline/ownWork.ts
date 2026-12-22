import type { OfflineStore } from "@/lib/offline/store";
import { drainOutbox, type Runners } from "@/lib/offline/sync";

// Drain only the work that belongs to the account signed in now.
//
// The queue belongs to the phone, not to an account, so it can hold work left
// by someone who has signed out. Sent as anyone else, a finish, an edit or a
// delete matches no row, reads as success, and is lost. So it stays put until
// its owner is back.
//
// `own` answers which workouts are this account's, and only the server can. A
// yes is remembered for as long as the caller lives, so logging a set costs one
// question per workout and not one per set. A no is not, because an expired
// sign in answers no to everything.
//
// Resolves to whether anything was sent.
export function createOwnDrain(
  store: OfflineStore,
  runners: Runners,
  own: (sessionIds: string[]) => Promise<string[]>,
): () => Promise<boolean> {
  const mine = new Set<string>();
  const ownStore: OfflineStore = {
    ...store,
    listOutbox: async () =>
      (await store.listOutbox()).filter((op) => mine.has(op.sessionId)),
  };
  return async () => {
    const queued = await store.listOutbox();
    const unknown = [...new Set(queued.map((op) => op.sessionId))].filter(
      (id) => !mine.has(id),
    );
    if (unknown.length > 0) {
      try {
        for (const id of await own(unknown)) mine.add(id);
      } catch {
        // No answer, so nothing new is known to be ours. The next trigger asks
        // again, the same as any other request that did not get through.
      }
    }
    const before = (await ownStore.listOutbox()).length;
    if (before === 0) return false;
    await drainOutbox(ownStore, runners);
    return (await ownStore.listOutbox()).length < before;
  };
}
