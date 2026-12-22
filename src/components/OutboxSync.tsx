"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";
import { createIdbStore } from "@/lib/offline/idb";
import { buildRunners } from "@/lib/offline/runners";
import { drainOutbox } from "@/lib/offline/sync";
import { ownSessions } from "@/lib/workout/actions";

// Sends whatever the workout screen left on the device. A workout can be
// finished on the server while this phone still holds sets for it, and the
// screen that used to send them is then never opened again.
export function OutboxSync() {
  const router = useRouter();
  useEffect(() => {
    const store = createIdbStore();
    const runners = buildRunners();
    const send = async () => {
      if (!navigator.onLine) return;
      try {
        const queued = await store.listOutbox();
        if (queued.length === 0) return;
        // The queue belongs to the phone, not to an account. Work left by
        // someone who signed out stays put: sent as anyone else, a finish or
        // an edit matches no row, reads as success, and is lost.
        const own = new Set(
          await ownSessions([...new Set(queued.map((op) => op.sessionId))]),
        );
        const mine = {
          ...store,
          listOutbox: async () =>
            (await store.listOutbox()).filter((op) => own.has(op.sessionId)),
        };
        const before = (await mine.listOutbox()).length;
        if (before === 0) return;
        await drainOutbox(mine, runners);
        // The numbers on screen were read before these arrived.
        if ((await mine.listOutbox()).length < before) router.refresh();
      } catch {
        // Storage refused, as in a private window. Nothing is lost by waiting.
      }
    };
    void send();
    const onOnline = () => void send();
    window.addEventListener("online", onOnline);
    return () => window.removeEventListener("online", onOnline);
  }, [router]);
  return null;
}
