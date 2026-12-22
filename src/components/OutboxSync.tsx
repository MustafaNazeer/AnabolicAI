"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";
import { createIdbStore } from "@/lib/offline/idb";
import { buildRunners } from "@/lib/offline/runners";
import { createOwnDrain } from "@/lib/offline/ownWork";
import { ownSessions } from "@/lib/workout/actions";

// Sends whatever the workout screen left on the device. A workout can be
// finished on the server while this phone still holds sets for it, and the
// screen that used to send them is then never opened again.
export function OutboxSync() {
  const router = useRouter();
  useEffect(() => {
    const drain = createOwnDrain(createIdbStore(), buildRunners(), ownSessions);
    const send = async () => {
      if (!navigator.onLine) return;
      try {
        // The numbers on screen were read before these arrived.
        if (await drain()) router.refresh();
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
