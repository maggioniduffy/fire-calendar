import { describe, expect, it } from "vitest";
import type { CalendarPayload } from "../api/types";
import { createCalendarStore } from "./areaCalendars";

const payload = (id: string) => ({ area: id }) as unknown as CalendarPayload;
const tick = () => new Promise((r) => setTimeout(r, 0));
const ids = Array.from({ length: 10 }, (_, i) => `p${i}`);

/** A fetcher whose requests are answered by hand. */
function manual() {
  const open = new Map<string, { ok: () => void; fail: () => void }>();
  const asked: string[] = [];
  const store = createCalendarStore((id, _scale, signal) => {
    asked.push(id);
    return new Promise((resolve, reject) => {
      const done = () => open.delete(id);
      open.set(id, { ok: () => (done(), resolve(payload(id))), fail: () => (done(), reject(new Error("boom"))) });
      signal.addEventListener("abort", () => (done(), reject(signal.reason)));
    });
  }, 6);
  return { store, open, asked };
}

describe("calendar store", () => {
  it("runs at most 6 at a time, caches, and one failure does not stop the rest", async () => {
    const { store, open, asked } = manual();
    const ctl = new AbortController();
    const results = ids.map((id) => store.load(id, "viirs_eq", ctl.signal).then(() => "ok", () => "failed"));
    await tick();
    expect(open.size).toBe(6);
    open.get("p0")!.fail();
    await tick();
    expect(open.size).toBe(6);
    while (open.size) {
      expect(open.size).toBeLessThanOrEqual(6);
      [...open.values()][0].ok();
      await tick();
    }
    expect(await Promise.all(results)).toEqual(["failed", ...Array<string>(9).fill("ok")]);
    await store.load("p1", "viirs_eq", ctl.signal);
    expect(asked.filter((id) => id === "p1")).toHaveLength(1);
    expect(store.peek("p0", "viirs_eq")).toBeUndefined();
  });

  it("aborting stops what is in flight, starts nothing more and leaves the slots free", async () => {
    const { store, open, asked } = manual();
    const ctl = new AbortController();
    const results = ids.map((id) => store.load(id, "viirs_eq", ctl.signal).catch(() => "aborted"));
    await tick();
    ctl.abort();
    expect(await Promise.all(results)).toEqual(Array<string>(10).fill("aborted"));
    expect(asked).toHaveLength(6);
    expect(open.size).toBe(0);
    void store.load("p9", "viirs_eq", new AbortController().signal);
    await tick();
    expect([...open.keys()]).toEqual(["p9"]);
  });
});
