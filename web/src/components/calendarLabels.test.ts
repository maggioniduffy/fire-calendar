import { describe, expect, it } from "vitest";
import { MONTH_LABEL_PITCH, monthLabelStep, YEAR_LABEL_PITCH, yearLabels } from "./calendarModel";

describe("calendar labels", () => {
  it("shows every month when rows fit a label, else every 2nd or 3rd", () => {
    expect([20, 12, 11, 6, 5.9, 3].map(monthLabelStep)).toEqual([1, 1, 2, 2, 3, 3]);
    for (const pitch of [4, 6, 9, 14]) expect(monthLabelStep(pitch) * pitch).toBeGreaterThanOrEqual(MONTH_LABEL_PITCH);
  });

  it.each([
    [27, 40],
    [27, 27],
    [27, 20],
    [27, 9],
    [27, 3],
    [12, 18],
  ])("keeps %d year labels apart at %d px and always the last one", (n, pitch) => {
    const shown = yearLabels(n, pitch).flatMap((on, i) => (on ? [i] : []));
    expect(shown.at(-1)).toBe(n - 1);
    for (let i = 1; i < shown.length; i++) expect((shown[i] - shown[i - 1]) * pitch).toBeGreaterThanOrEqual(YEAR_LABEL_PITCH);
  });

  it("2025 and 2026 at 1024 px: only the last is kept", () => {
    const labels = yearLabels(27, 24);
    expect(labels[25]).toBe(false);
    expect(labels[26]).toBe(true);
  });
});
