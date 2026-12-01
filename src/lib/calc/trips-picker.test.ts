import assert from "node:assert/strict";
import test from "node:test";
import { groupTripsForPicker } from "./trips.ts";
import type { Trip } from "../types.ts";

function trip(id: string, start: string, end: string, status: Trip["status"] = "booked"): Trip {
  return {
    id,
    name: id,
    nameZh: id,
    destination: "",
    start,
    end,
    status,
    cashBudget: 0,
    cashSaved: 0,
    milesTarget: 0,
    milesSaved: 0,
    monthlyCash: 0,
  };
}

test("trip picker groups by phase and sorts each group by start date descending", () => {
  const groups = groupTripsForPicker(
    [
      trip("old", "2025-06-01", "2025-06-10"),
      trip("newer-past", "2025-12-01", "2025-12-10"),
      trip("now", "2026-11-28", "2026-12-05"),
      trip("soon", "2026-12-18", "2026-12-28"),
      trip("later", "2027-03-01", "2027-03-08"),
      trip("cancelled", "2026-12-01", "2026-12-08", "cancelled"),
    ],
    "2026-12-01",
  );
  assert.deepEqual(groups.on.map((t) => t.id), ["now"]);
  assert.deepEqual(groups.upcoming.map((t) => t.id), ["later", "soon"]);
  assert.deepEqual(groups.past.map((t) => t.id), ["newer-past", "old"]);
});
