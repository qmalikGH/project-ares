// Sprint 3.4 (#28, D2): a re-push or removal keeps the replaced workout id,
// so an older copy started on the watch still matches its session.
import { beforeEach, describe, expect, it, vi } from "vitest";

const workoutFindUnique = vi.hoisted(() => vi.fn());
const workoutUpdate = vi.hoisted(() => vi.fn());
const deleteWorkout = vi.hoisted(() => vi.fn());
const rawDelete = vi.hoisted(() => vi.fn());

vi.mock("@/lib/db/client", () => ({
  db: { workout: { findUnique: workoutFindUnique, update: workoutUpdate } },
}));
vi.mock("@/lib/garmin/client", () => ({
  getGarminClient: vi.fn(async () => ({
    deleteWorkout,
    addWorkout: vi.fn(),
    client: { get: vi.fn(), post: vi.fn(), delete: rawDelete },
  })),
}));

import {
  PREVIOUS_WORKOUT_IDS_CAP,
  removeWorkoutFromGarmin,
  withPreviousWorkoutId,
} from "@/lib/garmin/workout-sync";

beforeEach(() => {
  vi.clearAllMocks();
  deleteWorkout.mockResolvedValue({});
  rawDelete.mockResolvedValue({});
  workoutUpdate.mockResolvedValue({});
});

describe("withPreviousWorkoutId", () => {
  it("appends the replaced id, newest last, without duplicates", () => {
    expect(withPreviousWorkoutId(["a"], "b", "c")).toEqual(["a", "b"]);
    expect(withPreviousWorkoutId(["a", "b"], "a", "c")).toEqual(["b", "a"]);
  });

  it("keeps the list when nothing was replaced or the id stays the same", () => {
    expect(withPreviousWorkoutId(["a"], null, "c")).toEqual(["a"]);
    expect(withPreviousWorkoutId(["a"], "c", "c")).toEqual(["a"]);
    expect(withPreviousWorkoutId(undefined, undefined)).toEqual([]);
  });

  it("is capped", () => {
    const many = Array.from({ length: PREVIOUS_WORKOUT_IDS_CAP }, (_, i) => `id${i}`);
    const out = withPreviousWorkoutId(many, "newest", "x");
    expect(out).toHaveLength(PREVIOUS_WORKOUT_IDS_CAP);
    expect(out.at(-1)).toBe("newest");
    expect(out[0]).toBe("id1");
  });
});

describe("removeWorkoutFromGarmin", () => {
  it("keeps the removed id matchable", async () => {
    workoutFindUnique.mockResolvedValue({
      garminWorkoutId: "w-2",
      garminScheduledWorkoutId: null,
      previousGarminWorkoutIds: ["w-1"],
    });
    const r = await removeWorkoutFromGarmin("row1");
    expect(r.removed).toBe(true);
    expect(workoutUpdate.mock.calls[0][0].data).toMatchObject({
      garminWorkoutId: null,
      previousGarminWorkoutIds: ["w-1", "w-2"],
    });
  });
});
