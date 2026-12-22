import {
  logSet,
  deleteSet,
  updateSet,
  finishSession,
  swapExercise,
  undoSwap,
} from "@/lib/workout/actions";
import type { Runners } from "@/lib/offline/sync";

export function buildRunners(): Runners {
  return {
    async logSet(p) {
      // A set queued by a build from before the range change carries a single
      // `rir` and no pair. Treat it as a range of one so it can still sync,
      // rather than failing forever and blocking everything behind it.
      const low = p.rirLow ?? p.rir ?? null;
      const high = p.rirHigh ?? p.rir ?? null;
      try {
        const r = await logSet(
          p.sessionId,
          p.id,
          p.exerciseId,
          p.setNumber,
          p.reps,
          p.weight,
          low,
          high,
          p.loggedAt,
        );
        if (r && "error" in r) {
          // Only client-invalid input is droppable; every server error retries.
          return { ok: false, kind: r.retryable ? "retry" : "drop" };
        }
        return { ok: true };
      } catch {
        return { ok: false, kind: "retry" };
      }
    },
    async deleteSet(p) {
      try {
        const r = await deleteSet(p.id, p.sessionId);
        return r && "error" in r ? { ok: false, kind: "retry" } : { ok: true };
      } catch {
        return { ok: false, kind: "retry" };
      }
    },
    async updateSet(p) {
      try {
        const r = await updateSet(
          p.id,
          p.sessionId,
          p.reps,
          p.weight,
          p.rirLow,
          p.rirHigh,
        );
        if (r && "error" in r) {
          // Only client-invalid input is droppable; every server error retries.
          return { ok: false, kind: r.retryable ? "retry" : "drop" };
        }
        return { ok: true };
      } catch {
        return { ok: false, kind: "retry" };
      }
    },
    async finishSession(p) {
      try {
        const r = await finishSession(p.sessionId);
        return r && "error" in r ? { ok: false, kind: "retry" } : { ok: true };
      } catch {
        return { ok: false, kind: "retry" };
      }
    },
    async swapExercise(p) {
      try {
        const r = await swapExercise(
          p.sessionId,
          p.originalExerciseId,
          p.replacementExerciseId,
        );
        if (r && "error" in r) {
          return { ok: false, kind: r.retryable ? "retry" : "drop" };
        }
        return { ok: true };
      } catch {
        return { ok: false, kind: "retry" };
      }
    },
    async undoSwap(p) {
      try {
        const r = await undoSwap(p.sessionId, p.originalExerciseId);
        if (r && "error" in r) {
          return { ok: false, kind: r.retryable ? "retry" : "drop" };
        }
        return { ok: true };
      } catch {
        return { ok: false, kind: "retry" };
      }
    },
  };
}
