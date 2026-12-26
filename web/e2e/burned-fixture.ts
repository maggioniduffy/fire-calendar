/** SYNTHETIC burned-area payload (SA8.7): invented values with the shape of `POST /burned`. */
export interface BurnedFixtureOptions {
  start?: string;
  end?: string;
  /** Month -> unmapped share; the flag and the value follow the backend's rule. */
  unmapped?: Record<string, number>;
  /** Month -> km2 (default: a seasonal shape). */
  km2?: Record<string, number>;
  landKm2?: number;
}

const index = (ym: string) => Number(ym.slice(0, 4)) * 12 + Number(ym.slice(5)) - 1;
const label = (i: number) => `${Math.floor(i / 12)}-${String((i % 12) + 1).padStart(2, "0")}`;
const SEASON = [20, 15, 10, 10, 20, 60, 180, 420, 300, 90, 30, 20];

export function burnedFixture({ start = "2005-01", end = "2016-12", unmapped = {}, km2 = {}, landKm2 = 50_000 }: BurnedFixtureOptions = {}) {
  const months = Array.from({ length: index(end) - index(start) + 1 }, (_, i) => label(index(start) + i));
  const shares = months.map((m) => unmapped[m] ?? 0);
  const flags = shares.map((s) => (s > 0.5 ? "no_value" : s > 0.1 ? "partial" : null));
  return {
    meta: {
      source: "SYNTHETIC fixture, not MCD64A1 data",
      product: "MCD64A1.061",
      doi: "10.5067/MODIS/MCD64A1.061",
      url: "https://lpdaac.usgs.gov/products/mcd64a1v061/",
      median_years: "2001-2025",
      note_es: "El área quemada y los focos de calor son mediciones distintas y no se suman. MCD64A1 no detecta los incendios chicos. Usa focos activos como insumo, así que no es una evidencia independiente de ellos.",
      note_en: "Burned area and hot spots are different measurements and are not added. MCD64A1 misses small fires. It uses active fires as an input, so it is not independent evidence of them.",
    },
    n_cells: 100,
    land_km2: landKm2,
    period: { start, end },
    km2: months.map((m, i) => (flags[i] === "no_value" ? null : (km2[m] ?? SEASON[Number(m.slice(5)) - 1] * (1 + (Number(m.slice(0, 4)) % 5))))),
    unmapped: shares,
    flags,
    median: SEASON.map((v) => v * 3),
  };
}
