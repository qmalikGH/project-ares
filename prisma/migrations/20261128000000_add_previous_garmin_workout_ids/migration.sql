-- Sprint 3.4 (#28), Nachtrag D2: keep the workout ids a re-push replaced.
--
-- pushWorkoutToGarmin replaces Workout.garminWorkoutId on every re-push, and
-- the old id was gone. A watch can still start an older copy of the workout;
-- that recording then matched no session (6 runs in Oct/Nov). Identity
-- matching now checks these ids too. Existing rows start empty — the ids
-- replaced before this migration are not recoverable.
ALTER TABLE "Workout" ADD COLUMN     "previousGarminWorkoutIds" TEXT[] DEFAULT ARRAY[]::TEXT[];
