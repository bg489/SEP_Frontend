export const presets = ["today", "week", "month", "year"] as const;
type Preset = typeof presets[number];
export type DateRange = { from: string; to: string; preset: Preset | "custom" };

// Keep calendar dates in local time, even when the UTC date differs.
export function dateKey(date: Date) {
  const year = String(date.getFullYear()).padStart(4, "0");
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

export const localDate = (key: string) => new Date(`${key}T12:00:00`);
export const mondayIndex = (date: Date) => (date.getDay() + 6) % 7;

export function presetRange(preset: Preset, today = new Date()): DateRange {
  const year = today.getFullYear();
  const month = today.getMonth();
  const key = (m: number, d: number) => dateKey(new Date(year, m, d));
  const monday = today.getDate() - mondayIndex(today);
  switch (preset) {
    case "today": return { preset, from: dateKey(today), to: dateKey(today) };
    case "week": return { preset, from: key(month, monday - 7), to: key(month, monday - 1) };
    case "month": return { preset, from: key(month - 1, 1), to: key(month, 0) };
    case "year": return { preset, from: `${year - 1}-01-01`, to: `${year - 1}-12-31` };
  }
}
