import assert from "node:assert/strict";
import test from "node:test";

const { formatDateTime, formatDateTimeSeconds, formatTime, formatTimeSeconds } = await import(
  "../src/lib/format.ts"
);

// 09:05:07 UTC is 12:05:07 in Istanbul.
const ISO = "2026-12-28T09:05:07.000Z";

test("second formats add seconds and leave the minute formats alone", () => {
  assert.equal(formatTime(ISO), "12:05");
  assert.equal(formatTimeSeconds(ISO), "12:05:07");
  assert.match(formatDateTime(ISO), /12:05$/);
  assert.equal(formatDateTimeSeconds(ISO), `${formatDateTime(ISO)}:07`);
});
