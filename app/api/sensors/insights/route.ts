// GET /api/sensors/insights
// Aggregated sensor data for the /sensors page: today snapshot, 28d trend, sync health.
import { NextResponse } from "next/server";

import { publicGet } from "@/lib/auth/viewer";
import { userToday } from "@/lib/date";
import {
  getSensorTrend,
  getSyncHealth,
  getTodaySensorSnapshot,
} from "@/lib/db/queries/sensors-aggregate";

export const GET = publicGet(async (_req, { userId, isOwner }) => {
  const today = userToday();

  const [snapshot, trend, syncHealth] = await Promise.all([
    getTodaySensorSnapshot(userId, today),
    getSensorTrend(userId, 28),
    getSyncHealth(userId, 10),
  ]);

  // Raw Garmin error texts are for the owner; visitors see the status only.
  const health = isOwner ? syncHealth : syncHealth.map((r) => ({ ...r, errorMessage: null }));

  return NextResponse.json({ status: "ok", snapshot, trend, syncHealth: health });
});
