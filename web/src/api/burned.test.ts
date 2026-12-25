import { afterEach, describe, expect, it, vi } from "vitest";
import { burnedFixture } from "../../e2e/burned-fixture";
import { createBurnedStore, fetchBurned, type BurnedData } from "./burned";

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
const signal = () => new AbortController().signal;
const tick = () => new Promise((r) => setTimeout(r, 0));

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.resetModules();
});

describe("fetchBurned (API mode)", () => {
  it("posts the area and returns the payload", async () => {
    const fetchFn = vi.fn(async () => json(burnedFixture()));
    vi.stubGlobal("fetch", fetchFn);
    const out = await fetchBurned({ preset: "cordoba" }, signal());
    expect(out.status).toBe("ready");
    expect(fetchFn).toHaveBeenCalledWith("/api/burned", expect.objectContaining({ method: "POST", body: '{"preset":"cordoba"}' }));
  });

  it.each([503, 404])("reads %i as not published", async (status) => {
    vi.stubGlobal("fetch", async () => json({ detail: "x" }, status));
    expect(await fetchBurned({ preset: "cordoba" }, signal())).toEqual({ status: "unpublished" });
  });

  it("fails on any other error", async () => {
    vi.stubGlobal("fetch", async () => json({ detail: "x" }, 500));
    await expect(fetchBurned({ preset: "cordoba" }, signal())).rejects.toThrow("API 500");
  });
});

describe("fetchBurned (static mode)", () => {
  const load = async (routes: Record<string, () => Response>) => {
    vi.stubEnv("VITE_DATA_URL", "/data");
    const asked: string[] = [];
    vi.stubGlobal("fetch", async (url: string) => {
      asked.push(url);
      return (routes[url] ?? (() => new Response("", { status: 404 })))();
    });
    vi.resetModules();
    const mod = await import("./burned");
    return { asked, run: () => mod.fetchBurned({ region: "p-cordoba" }, signal()) };
  };
  const manifest = () => json({ version: 1, burned: { available: true } });

  it("reads burned/{id}.json when the manifest declares it", async () => {
    const { asked, run } = await load({ "/data/manifest.json": manifest, "/data/burned/p-cordoba.json": () => json(burnedFixture()) });
    expect((await run()).status).toBe("ready");
    expect(asked).toEqual(["/data/manifest.json", "/data/burned/p-cordoba.json"]);
  });

  it("asks for no file when the manifest has no burned block", async () => {
    const { asked, run } = await load({ "/data/manifest.json": () => json({ version: 1 }) });
    expect(await run()).toEqual({ status: "unpublished" });
    expect(asked).toEqual(["/data/manifest.json"]);
  });

  it("reads a missing file, or an HTML answer, as not published", async () => {
    const missing = await load({ "/data/manifest.json": manifest });
    expect(await missing.run()).toEqual({ status: "unpublished" });
    const html = await load({ "/data/manifest.json": manifest, "/data/burned/p-cordoba.json": () => new Response("<!doctype html>", { headers: { "Content-Type": "text/html" } }) });
    expect(await html.run()).toEqual({ status: "unpublished" });
  });
});

describe("burned store", () => {
  const A = JSON.stringify({ preset: "a" });
  const B = JSON.stringify({ preset: "b" });
  const setup = () => {
    const calls: { signal: AbortSignal; resolve: (d: BurnedData) => void; reject: (e: unknown) => void }[] = [];
    const load = vi.fn((_area: unknown, s: AbortSignal) => new Promise<BurnedData>((resolve, reject) => calls.push({ signal: s, resolve, reject })));
    return { calls, load, store: createBurnedStore(load as typeof fetchBurned) };
  };

  it("loads once per area for any number of views and keeps the answer", async () => {
    const { calls, load, store } = setup();
    const offRow = store.subscribe(A, () => {});
    const offChart = store.subscribe(A, () => {});
    expect(load).toHaveBeenCalledTimes(1);
    expect(store.get(A).status).toBe("loading");
    calls[0].resolve({ status: "unpublished" });
    await tick();
    expect(store.get(A).status).toBe("unpublished");
    offRow();
    offChart();
    await tick();
    store.subscribe(A, () => {});
    expect(load).toHaveBeenCalledTimes(1);
  });

  it("aborts the pending request when the area changes, and not on a re-subscription", async () => {
    const { calls, load, store } = setup();
    const off = store.subscribe(A, () => {});
    off();
    const again = store.subscribe(A, () => {}); // same tick: React StrictMode
    await tick();
    expect(load).toHaveBeenCalledTimes(1);
    expect(calls[0].signal.aborted).toBe(false);
    again();
    store.subscribe(B, () => {});
    await tick();
    expect(calls[0].signal.aborted).toBe(true);
    expect(calls[1].signal.aborted).toBe(false);
  });

  it("reports an error and asks again when the area is chosen again", async () => {
    const { calls, load, store } = setup();
    const listener = vi.fn();
    const off = store.subscribe(A, listener);
    calls[0].reject(new Error("x"));
    await tick();
    expect(store.get(A).status).toBe("error");
    expect(listener).toHaveBeenCalled();
    off();
    await tick();
    store.subscribe(A, () => {});
    expect(load).toHaveBeenCalledTimes(2);
  });
});
