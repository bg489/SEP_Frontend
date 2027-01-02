import { violationLabel } from "./violationLabel";
import type { Report } from "./flow4Api";

export function excludedRuns(report: Report, vi: boolean) {
  const errors = report.errorRunIds.length, missing = report.missingRunIds.length;
  if (!errors && !missing) return "";
  const reasons = [
    errors && (vi ? `${errors} lượt lỗi` : `${errors} ${errors === 1 ? "error" : "errors"}`),
    missing && (vi ? `${missing} lượt thiếu kết quả hợp lệ` : `${missing} without valid results`),
  ].filter(Boolean).join(" · ");
  return (vi ? "Không tính vào APFD" : "Excluded from APFD") + " · " + reasons;
}

export function curveCaption(vi: boolean) {
  return vi ? "X là tỷ lệ lượt chạy đã xét. Y là tỷ lệ loại vi phạm đã phát hiện."
    : "X is the share of runs evaluated. Y is the share of distinct violations detected.";
}

export function violationName(key: string | null, vi: boolean) {
  return key ? violationLabel(key, vi) : vi ? "Không có" : "None";
}

export function percent(value: number | null, vi: boolean) {
  if (value == null) return "N/A";
  return (value * 100).toLocaleString(vi ? "vi-VN" : "en-GB", { maximumFractionDigits: 2 }) + "%";
}
