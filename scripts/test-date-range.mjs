import assert from "node:assert/strict";
import { inRange, resolveRange, rangeLabel, dayKey } from "../lib/date-range.ts";

// "Now" = 9 Dec 2026, 6:30 PM Malaysia time
const now = Date.parse("2026-12-09T10:30:00Z");

assert.equal(dayKey(Date.parse("2026-12-08T16:30:00Z")), "2026-12-09", "00:30 MYT counts as 9 Dec");
assert.deepEqual(resolveRange({ preset: "7d", from: "", to: "" }, now), { from: "2026-12-03", to: "2026-12-09" });
assert.deepEqual(resolveRange({ preset: "month", from: "", to: "" }, now), { from: "2026-12-01", to: "2026-12-09" });
assert.deepEqual(resolveRange({ preset: "lastMonth", from: "", to: "" }, now), { from: "2026-11-01", to: "2026-11-30" });
assert.deepEqual(resolveRange({ preset: "custom", from: "2026-12-05", to: "2026-12-01" }, now), { from: "2026-12-01", to: "2026-12-05" }, "swapped dates");

const custom = { preset: "custom", from: "2026-12-01", to: "2026-12-05" };
assert.ok(inRange("2026-12-05T15:59:00Z", custom, now), "11:59 PM MYT on the last day is included");
assert.ok(!inRange("2026-12-05T16:00:00Z", custom, now), "midnight MYT after the last day is excluded");
assert.ok(inRange("2026-11-30T16:00:00Z", custom, now), "midnight MYT on the first day is included");
assert.ok(!inRange(null, custom, now), "no date: hidden when filtering");
assert.ok(inRange(null, { preset: "all", from: "", to: "" }, now), "no date: shown under Any date");
assert.ok(inRange("2026-12-03T01:00:00Z", { preset: "custom", from: "2026-12-03", to: "" }, now), "open-ended range");
assert.equal(rangeLabel(custom, now), "1 Dec 2026 – 5 Dec 2026");
console.log("date-range: all checks passed");
