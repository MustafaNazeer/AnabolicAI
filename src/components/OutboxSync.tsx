"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";
import { createIdbStore } from "@/lib/offline/idb";
import { buildRunners } from "@/lib/offline/runners";
import { drainOutbox } from "@/lib/offline/sync";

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
        const before = (await store.listOutbox()).length;
        if (before === 0) return;
        await drainOutbox(store, runners);
        // The numbers on screen were read before these arrived.
        if ((await store.listOutbox()).length < before) router.refresh();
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
