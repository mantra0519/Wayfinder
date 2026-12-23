import { homeStage } from "../src/lib/home.ts";
import { describe, expect, it } from "vitest";
import { DriveTracker, SimulatedDrive } from "../src/lib/drive.ts";
import { gaugeModel } from "../src/lib/gauge.ts";
import { manualIntent } from "../src/lib/manual.ts";
import { pathMeters, pathUpTo, progressMeters } from "../src/lib/path.ts";
import { clock, distance, duration, nextTime } from "../src/lib/time.ts";

const zone = "America/St_Johns";
const start = { lat: 47.565, lng: -52.71 };
const stop = { lat: 47.558, lng: -52.74 };
const mall = { lat: 47.5605, lng: -52.752 };
const path = [start, stop, mall];

describe("times", () => {
  it("shows times in the trip's zone, whatever zone the browser is in", () => {
    expect(clock("2026-12-22T15:30:00Z", zone)).toBe("12:00 PM");
    expect(clock("2026-12-22T15:30:00Z", "Asia/Kolkata")).toBe("9:00 PM");
  });

  it("turns a typed time into the next such moment, with the zone's half-hour offset", () => {
    const now = new Date("2026-12-22T15:00:00Z"); // 11:30 in St. John's
    expect(nextTime("12:00", zone, now)).toBe("2026-12-22T12:00:00-03:30");
    expect(nextTime("09:15", zone, now)).toBe("2026-12-23T09:15:00-03:30");
    // Just after local midnight the UTC date is already a day ahead.
    expect(nextTime("23:59", zone, new Date("2026-12-23T01:00:00Z"))).toBe("2026-12-22T23:59:00-03:30");
  });

  it("uses the offset of the target day across a clock change", () => {
    // Clocks go forward in St. John's on 2027-03-14.
    expect(nextTime("08:00", zone, new Date("2027-03-14T01:00:00Z"))).toBe("2027-03-14T08:00:00-02:30");
  });

  it("writes short durations and distances", () => {
    expect([duration(12), duration(60), duration(95)]).toEqual(["12 min", "1 h", "1 h 35 min"]);
    expect([distance(438), distance(4321), distance(12_600)]).toEqual(["440 m", "4.3 km", "13 km"]);
  });
});

describe("arrival gauge", () => {
  const at = (time: string) => `2026-12-22T${time}:00-03:30`;
  const range = { earliest: at("11:39"), latest: at("11:52"), method: "fixed_assumptions" as const };

  it("places the estimate inside its range and the deadline after it", () => {
    const g = gaugeModel({ arriveAt: at("11:41"), arrivalRange: range, deadline: { at: at("12:00"), strength: "must", met: true } });
    expect(g.risk).toBe("none");
    expect(g.range!.from).toBeLessThan(g.arrival);
    expect(g.arrival).toBeLessThan(g.range!.to);
    expect(g.range!.to).toBeLessThan(g.deadline!);
    expect(g.ticks.length).toBeGreaterThan(1);
  });

  it("warns when only the late end passes the deadline, and says late when the estimate does", () => {
    const deadline = (time: string) => ({ at: at(time), strength: "prefer" as const, met: false });
    expect(gaugeModel({ arriveAt: at("11:41"), arrivalRange: range, deadline: deadline("11:45") }).risk).toBe("tight");
    expect(gaugeModel({ arriveAt: at("11:41"), arrivalRange: range, deadline: deadline("11:40") }).risk).toBe("late");
    // 11:52 against a deadline of 11:52 is not shown as a miss, whatever the seconds say.
    const seconds = { ...range, latest: "2026-12-22T11:52:40-03:30" };
    expect(gaugeModel({ arriveAt: at("11:41"), arrivalRange: seconds, deadline: deadline("11:52") }).risk).toBe("none");
  });

  it("leaves a far deadline off the scale instead of squashing the range", () => {
    const g = gaugeModel({ arriveAt: at("11:41"), arrivalRange: range, deadline: { at: at("18:00"), strength: "must", met: true } });
    expect(g.deadline).toBeNull();
    expect(g.range!.to - g.range!.from).toBeGreaterThan(0.4);
  });
});

describe("following a route", () => {
  it("measures along the path", () => {
    const total = pathMeters(path);
    expect(pathMeters(pathUpTo(path, total / 2))).toBeCloseTo(total / 2, 0);
    expect(pathUpTo(path, total * 2)).toEqual(path);
    expect(progressMeters(path, stop)).toBeCloseTo(pathMeters([start, stop]), 0);
  });

  it("counts the stop, then arrives, on a simulated drive", () => {
    const drive = new SimulatedDrive(path, 80);
    const tracker = new DriveTracker(path, [stop], mall);
    const visited = new Set<number>();
    for (let i = 0; i < 100 && !tracker.current().arrived; i++) visited.add(tracker.observe(drive.next()).visitedStops);
    expect([...visited]).toEqual([0, 1]);
    expect(tracker.current()).toMatchObject({ arrived: true, offRoute: false });
  });

  it("reports a wrong turn after a few fixes, not on the first one", () => {
    const drive = new SimulatedDrive(path, 80);
    const tracker = new DriveTracker(path, [stop], mall);
    for (let i = 0; i < 5; i++) tracker.observe(drive.next());
    drive.takeWrongTurn();
    const seen = Array.from({ length: 5 }, () => tracker.observe(drive.next()).offRoute);
    expect(seen[0]).toBe(false);
    expect(seen.at(-1)).toBe(true);
  });

  it("ignores a fix too vague to use", () => {
    const tracker = new DriveTracker(path, [stop], mall);
    const before = tracker.current();
    expect(tracker.observe({ position: mall, accuracyMeters: 500 })).toBe(before);
  });
});

describe("manual entry", () => {
  it("builds the same typed request the model would", () => {
    const now = new Date("2026-12-22T15:00:00Z");
    const intent = manualIntent({ destination: " Harbourview Mall ", stops: ["fuel"], arriveBy: "12:00", strength: "must" }, zone, now);
    expect(intent.destination.text).toBe("Harbourview Mall");
    expect(intent.stops[0]!.query.category).toBe("fuel");
    expect(intent.constraints).toEqual([{ kind: "arrive_by", at: "2026-12-22T12:00:00-03:30", strength: "must" }]);
  });
});

describe("the Wayfinder button", () => {
  it("shows Where to? when nothing is being driven", () => {
    expect(homeStage(null)).toBe("ask");
    expect(homeStage({ running: false, progress: 0, arrived: false })).toBe("ask"); // saved, not started
    expect(homeStage({ running: false, progress: 900, arrived: true })).toBe("ask");
  });
  it("goes back to a drive under way, even a paused one, instead of ending it", () => {
    expect(homeStage({ running: true, progress: 0, arrived: false })).toBe("drive");
    expect(homeStage({ running: false, progress: 300, arrived: false })).toBe("drive");
  });
});
