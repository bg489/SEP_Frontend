import { violationLabel } from "./violationLabel";

export function violationName(key: string | null, vi: boolean) {
  return key ? violationLabel(key, vi) : vi ? "Không có" : "None";
}

export function percent(value: number | null, vi: boolean) {
  if (value == null) return "N/A";
  return (value * 100).toLocaleString(vi ? "vi-VN" : "en-GB", { maximumFractionDigits: 2 }) + "%";
}
