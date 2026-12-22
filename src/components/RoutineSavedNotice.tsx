"use client";

import { useEffect } from "react";
import { Check } from "lucide-react";

// Shown once, on the list the editor returns to after a save.
export function RoutineSavedNotice({ name }: { name: string }) {
  // The save is carried here in the address, so it is taken back out or a
  // reload would announce it again.
  useEffect(() => {
    window.history.replaceState(null, "", window.location.pathname);
  }, []);

  return (
    <p
      role="status"
      className="flex items-center gap-2 text-sm px-4 py-3 mb-4"
      style={{
        background: "var(--surface-sunken)",
        border: "1px solid var(--surface-border)",
        borderRadius: "var(--radius-tile)",
        color: "var(--text)",
      }}
    >
      <Check size={16} aria-hidden style={{ color: "var(--accent)" }} />
      <span className="min-w-0 break-words">Your changes to {name} were saved.</span>
    </p>
  );
}
