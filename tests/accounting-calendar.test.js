import test from "node:test";
import assert from "node:assert/strict";
import { months, boundary, fiscalYearFor, indiaDay } from "../src/lib/accounting/calendar.ts";

test("Indian year boundary and January through March", () => {
  assert.equal(fiscalYearFor(new Date("2027-01-01T00:00Z")), "2026-27");
  assert.equal(fiscalYearFor(new Date("2027-03-31T18:29:59.999Z")), "2026-27");
  assert.equal(fiscalYearFor(new Date("2027-03-31T18:30Z")), "2027-28");
  assert.throws(() => months("2026-28"));
});

test("twelve contiguous monthly periods include leap day and last paise posting instant", () => {
  const year = months("2023-24");
  assert.equal(year.length, 12);
  assert.deepEqual(year[0].startDate, boundary("2023-04-01"));
  assert.equal(indiaDay(year[10].endDate), "2024-02-29");
  assert.deepEqual(year[11].endDate, boundary("2024-03-31", true));
  for (let i = 1; i < year.length; i++) {
    assert.equal(+year[i].startDate, +year[i - 1].endDate + 1);
  }
});
