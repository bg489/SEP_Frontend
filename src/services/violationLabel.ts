const checks: Record<string, [string, string]> = {
  collision: ["Collision", "Va chạm"], freezing: ["Vehicle freezing", "Xe đứng yên"],
  lane_invasion: ["Lane invasion", "Lấn làn"], red_light: ["Red light", "Vượt đèn đỏ"],
  speeding: ["Speeding", "Quá tốc độ"], route_incomplete: ["Route incomplete", "Chưa hết lộ trình"],
  ttc: ["TTC", "TTC"],
};

export function violationLabel(key: string, vi: boolean) {
  return checks[key.toLowerCase()]?.[vi ? 1 : 0] ?? key;
}
