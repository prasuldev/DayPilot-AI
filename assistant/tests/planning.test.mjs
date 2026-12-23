import test from "node:test";
import assert from "node:assert/strict";
import { planRequest, planSource, slotTime } from "../dave/public/planning.js";

function dataFor(start, end) {
  const data = new FormData();
  data.append("start", start);
  data.append("end", end);
  data.set("break", "10");
  return data;
}

test("manual by default, opt-in sends all windows and no credentials", () => {
  const data = dataFor("2026-03-10T09:00", "2026-03-10T12:00");
  assert.equal(planRequest(data).use_calendar, false);
  data.set("use_calendar", "on");
  data.append("start", "2026-03-11T13:00");
  data.append("end", "2026-03-11T16:00");
  assert.deepEqual(planRequest(data), {
    windows: [
      {start: new Date(2026, 2, 10, 9).toISOString(), end: new Date(2026, 2, 10, 12).toISOString()},
      {start: new Date(2026, 2, 11, 13).toISOString(), end: new Date(2026, 2, 11, 16).toISOString()},
    ],
    use_calendar: true, break_minutes: 10,
  });
});

test("spring-forward uses actual elapsed time and rejects nonexistent local times", () => {
  const previous = process.env.TZ;
  try {
    process.env.TZ = "America/New_York";
    const request = planRequest(dataFor("2026-03-08T01:30", "2026-03-08T03:30"));
    assert.deepEqual(request.windows, [{start: "2026-03-08T06:30:00.000Z", end: "2026-03-08T07:30:00.000Z"}]);
    assert.throws(() => planRequest(dataFor("2026-03-08T02:30", "2026-03-08T03:30")), /local time zone/);
  } finally {
    if (previous === undefined) delete process.env.TZ;
    else process.env.TZ = previous;
  }
});

test("old and manual plans stay visibly unchecked", () => {
  assert.equal(planSource(null), "");
  for (const plan of [{}, {calendar_checked: false}, {calendar_checked: "false"}]) {
    assert.match(planSource(plan), /Calendar not checked/);
  }
  assert.match(planSource({calendar_checked: true}), /checked when this plan was built/);
});

test("a slot crossing the autumn fold distinguishes both 01:30 instants", () => {
  const previous = process.env.TZ;
  try {
    process.env.TZ = "America/New_York";
    const label = slotTime({start: "2026-11-01T05:30:00Z", end: "2026-11-01T06:30:00Z"});
    const [start, end] = label.split(" – ");
    const offset = (iso) => new Intl.DateTimeFormat([], {timeZoneName: "shortOffset"})
      .formatToParts(new Date(iso)).find(p => p.type === "timeZoneName").value;
    assert.ok(start.includes(offset("2026-11-01T05:30:00Z")));
    assert.ok(end.includes(offset("2026-11-01T06:30:00Z")));
  } finally {
    if (previous === undefined) delete process.env.TZ;
    else process.env.TZ = previous;
  }
});
