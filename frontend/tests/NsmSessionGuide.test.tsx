// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { NsmSessionGuide } from "@/app/workout/_components/NsmSessionGuide";
import { RunLockOverlay } from "@/app/workout/_components/RunLockOverlay";
import { buildNsmLog } from "@/app/workout/workoutNsmLog";
import { startNsmReps, reconcileNsmWorkout, skipNsmRep, type NsmWorkout } from "@/lib/nsmSessionProgress";
import { en } from "@/lib/i18n/locales/en";

vi.mock("@/lib/i18n", () => ({ useLocale: () => ({ t: en, locale: "en" }) }));
vi.mock("@/lib/UnitContext", () => ({ useUnit: () => ({ unit: "mi" }) }));

const prescription: NsmWorkout = {
  startDay: "2026-12-12",
  session: {
    day: 5, kind: "SHORT", isSubT: true, reps: 6, repAmount: 3, repUnit: "min",
    restSec: 60, targetPaceSec: 300,
  },
  reps: [],
};

afterEach(cleanup);

it("never counts skipped work as completed and shows partial completion after the last skip", () => {
  let workout = startNsmReps(prescription, 0, 0);
  for (let rep = 0; rep < 6; rep++) {
    workout = skipNsmRep(workout, rep * 60);
    workout = reconcileNsmWorkout(workout, (rep + 1) * 60, 0);
  }
  expect(buildNsmLog(workout)).toMatchObject({ repsDone: 0, repsPlanned: 6, completed: false });
  render(<NsmSessionGuide workout={workout} distanceM={0} elapsedSec={300} paceWindow={null} running />);
  expect(screen.getByText("0/6 reps completed")).toBeTruthy();
  expect(screen.queryByText(/Session complete!/)).toBeNull();
});

it("prevents paused actions and displays miles for both target and measured pace", () => {
  const onRepAction = vi.fn();
  const props = { distanceM: 100, elapsedSec: 30, paceWindow: null, onRepAction };
  const { rerender } = render(<NsmSessionGuide {...props} workout={prescription} running={false} />);
  const start = screen.getByRole("button", { name: en.nsm_guide_start }) as HTMLButtonElement;
  expect(start.disabled).toBe(true);
  expect(screen.getByText(/Target 8'03"\/mi/)).toBeTruthy();
  fireEvent.click(start);

  const workout = startNsmReps(prescription, 0, 0);
  rerender(<NsmSessionGuide {...props} workout={workout} running={false} />);
  const skip = screen.getByRole("button", { name: en.nsm_next_rep }) as HTMLButtonElement;
  expect(skip.disabled).toBe(true);
  fireEvent.click(skip);
  expect(onRepAction).not.toHaveBeenCalled();

  const fix = { baseSec: 0, baseDist: 0, fixAt: Date.now(), fixElapsedSec: 30 };
  rerender(<NsmSessionGuide {...props} workout={workout} paceWindow={fix} running />);
  expect(screen.getAllByText('8\'03"/mi')).toHaveLength(2);
  expect(screen.getByText(en.nsm_cue_ok)).toBeTruthy();

  rerender(<NsmSessionGuide {...props} workout={workout} elapsedSec={60}
    paceWindow={{ ...fix, fixAt: Date.now() - 30_000 }} running />);
  expect(screen.getByText(en.nsm_guide_pace_unavailable)).toBeTruthy();
  expect(screen.getByText(en.nsm_remain_sec(120))).toBeTruthy();
  expect(screen.queryByText(en.nsm_cue_slow)).toBeNull();
});

it("does not grant an entire next rep after a long unobserved period", () => {
  const workout = startNsmReps(prescription, 0, 0);
  const resumed = reconcileNsmWorkout(workout, 500, 100);
  expect(resumed.reps).toMatchObject([
    { baseSec: 0, end: { elapsedSec: 180, completed: true } },
    { baseSec: 500 },
  ]);
  expect(buildNsmLog(resumed)?.repsDone).toBe(1);
});

it("shows the live guide in the lock dialog without rep controls and unlocks after a hold", () => {
  vi.useFakeTimers();
  try {
    const onUnlock = vi.fn();
    const workout = startNsmReps(prescription, 0, 0);
    render(<RunLockOverlay elapsedLabel="00:30" distanceM={100} paceLabel="8 min/mi" onUnlock={onUnlock}
      guide={<NsmSessionGuide workout={workout} distanceM={100} elapsedSec={30} paceWindow={null} running />} />);
    const dialog = within(screen.getByRole("dialog", { name: en.run_lock_locked }));
    expect(dialog.getByText(en.nsm_remain_sec(150))).toBeTruthy();
    expect(dialog.getAllByRole("button")).toHaveLength(1);
    const unlock = dialog.getByRole("button", { name: en.run_lock_hold });
    fireEvent.keyDown(unlock, { key: " " });
    act(() => { vi.advanceTimersByTime(500); });
    fireEvent.keyUp(unlock, { key: " " });
    expect(onUnlock).not.toHaveBeenCalled();
    fireEvent.keyDown(unlock, { key: " " });
    act(() => { vi.advanceTimersByTime(1600); });
    expect(onUnlock).toHaveBeenCalledOnce();
  } finally {
    cleanup();
    vi.useRealTimers();
  }
});
