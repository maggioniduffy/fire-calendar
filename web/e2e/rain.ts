/** SYNTHETIC rainfall payload (the shape of POST /rain and rain/{id}.json); no real data. */
export function syntheticRain(end = "2016-11", scale = 1) {
  const start = "2004-10";
  const index = (ym: string) => Number(ym.slice(0, 4)) * 12 + Number(ym.slice(5)) - 1;
  const n = index(end) - index(start) + 1;
  const mm = Array.from({ length: n }, (_, i) => Math.round(scale * (60 + 55 * Math.cos((i * Math.PI) / 6)) * 10) / 10);
  const values = Array.from({ length: n }, (_, i) => Math.round(160 * Math.sin(i / 5)) / 100);
  // Months the tests look at (by date, so that the end of the series does not move them).
  const set = (ym: string, value: number) => {
    const i = index(ym) - index(start);
    if (i >= 0 && i < n) values[i] = value;
  };
  set("2016-07", -0.3);
  set("2016-09", -2.7);
  set("2016-10", -1.5);
  const flags = (month: number) => Array.from({ length: 12 }, (_, i) => i + 1 === month);
  const index3 = { values, arid: flags(7), no_spi: Array<string | null>(12).fill(null) };
  return {
    meta: {
      source: "SYNTHETIC rainfall fixture",
      license: "synthetic, no real data",
      doi: "10.0000/synthetic",
      url: "https://example.invalid/rain",
      units: "mm",
      reference: "1991-2020",
      note_es: "Lluvia SINTÉTICA de prueba. No indica la causa de los incendios.",
      note_en: "SYNTHETIC test rainfall. It does not show the cause of fires.",
    },
    n_cells: 10,
    period: { start, end },
    mm,
    spi3: index3,
    spi6: index3,
  };
}
