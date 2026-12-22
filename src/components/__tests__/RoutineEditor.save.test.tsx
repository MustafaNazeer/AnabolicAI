import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { RoutineDetail } from "@/lib/data/types";

const { replace, saveRoutine, getRoutines } = vi.hoisted(() => ({
  replace: vi.fn(),
  saveRoutine: vi.fn(),
  getRoutines: vi.fn(),
}));
vi.mock("next/navigation", () => ({ useRouter: () => ({ replace }) }));
vi.mock("@/lib/data/actions", () => ({
  saveRoutine,
  createRoutine: vi.fn(),
  duplicateRoutine: vi.fn(),
  deleteRoutine: vi.fn(),
  createExercise: vi.fn(),
  updateExercise: vi.fn(),
}));
vi.mock("@/lib/data/queries", () => ({ getRoutines }));

import { RoutineEditor } from "@/components/RoutineEditor";
import RoutinesPage from "@/app/routines/page";

const routine = {
  id: "r1",
  name: "Push Day",
  items: [
    {
      default_sets: 3,
      exercise: { id: "bench", name: "Bench Press", muscle_group: "chest", equipment: null, is_default: true },
    },
  ],
} as unknown as RoutineDetail;

beforeEach(() => {
  vi.clearAllMocks();
  getRoutines.mockResolvedValue([{ id: "r1", name: "Push Day" }]);
});

describe("saving a routine", () => {
  it("returns to the list with the changes saved", async () => {
    saveRoutine.mockResolvedValue({ ok: true });
    render(<RoutineEditor routine={routine} library={[]} />);
    await userEvent.click(screen.getByRole("button", { name: "More sets" }));
    await userEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(replace).toHaveBeenCalledWith("/routines?saved=r1"));
    expect(saveRoutine).toHaveBeenCalledWith("r1", "Push Day", [
      { exerciseId: "bench", defaultSets: 4 },
    ]);
  });

  it("stays put with the edits and the error when the save fails", async () => {
    saveRoutine.mockResolvedValue({ error: "Give the routine a name." });
    render(<RoutineEditor routine={routine} library={[]} />);
    await userEvent.click(screen.getByRole("button", { name: "More sets" }));
    await userEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(await screen.findByText("Give the routine a name.")).toBeInTheDocument();
    expect(screen.getByText("4 sets")).toBeInTheDocument();
    expect(replace).not.toHaveBeenCalled();
  });
});

describe("the routines list after a save", () => {
  const show = async (saved?: string) =>
    render(await RoutinesPage({ searchParams: Promise.resolve({ saved }) }));

  it("says which routine was saved, once", async () => {
    window.history.replaceState(null, "", "/routines?saved=r1");
    await show("r1");
    expect(screen.getByRole("status")).toHaveTextContent("Your changes to Push Day were saved.");
    // A reload would otherwise say it again.
    expect(window.location.search).toBe("");
  });

  it.each([undefined, "someone-else"])("says nothing for %s", async (saved) => {
    await show(saved);
    expect(screen.queryByRole("status")).toBeNull();
  });
});
