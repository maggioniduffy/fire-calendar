import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import es from "./es";
import en from "./en";
import { formatNumber, periodMonths } from ".";

function keys(obj: object, prefix = ""): string[] {
  return Object.entries(obj).flatMap(([k, v]) =>
    typeof v === "string" ? [`${prefix}${k}`] : keys(v as object, `${prefix}${k}.`),
  );
}

function values(obj: object): string[] {
  return Object.values(obj).flatMap((v) => (typeof v === "string" ? [v] : values(v as object)));
}

function tsxFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return tsxFiles(path);
    return name.endsWith(".tsx") && !name.endsWith(".test.tsx") ? [path] : [];
  });
}

describe("i18n catalogues", () => {
  it("es and en have the same keys", () => {
    expect(keys(en).sort()).toEqual(keys(es).sort());
  });

  it("no message is empty", () => {
    for (const v of [...values(es), ...values(en)]) expect(v.trim()).not.toBe("");
  });

  it("no UI string is hard-coded in components", () => {
    const src = join(__dirname, "..");
    const offenders: string[] = [];
    for (const file of tsxFiles(src)) {
      const code = readFileSync(file, "utf8");
      // Text between JSX tags that contains a letter, e.g. <p>Hola</p>.
      for (const m of code.matchAll(/(?<!=)>([^<>{}`]*\p{L}[^<>{}`]*)</gu)) {
        if (!/[=;(]|=>/.test(m[1])) offenders.push(`${file}: ${m[1].trim()}`);
      }
      // Literal accessible names and tooltips.
      for (const m of code.matchAll(/\b(aria-label|title|placeholder|alt)="([^"]*\p{L}[^"]*)"/gu)) {
        offenders.push(`${file}: ${m[1]}="${m[2]}"`);
      }
    }
    expect(offenders).toEqual([]);
  });
});

describe("UI numbers and periods", () => {
  it("groups thousands in both languages, also with four digits", () => {
    expect([formatNumber(5422, "es"), formatNumber(5422, "en")]).toEqual(["5.422", "5,422"]);
    expect(formatNumber(165864.2, "es", 0)).toBe("165.864");
    expect(formatNumber(105.54, "es")).toBe("105,5");
  });

  it("shortens a payload period to its months", () => {
    expect(periodMonths("2000-11-01/2026-11-30")).toEqual({ start: "2000-11", end: "2026-11" });
  });
});
