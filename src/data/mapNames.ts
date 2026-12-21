import type { Locale } from "../localeContext";

export const demoMapIds = ["Town01", "Town02", "Town03", "Town04", "Town05", "Town06", "Town07", "Town10HD"];

// Keep CARLA identifiers intact in drafts, worker configuration and API requests.
export function baseMapName(name: string) {
  return name.replace(/_Opt$/i, "");
}

export function isStandardMap(name: string) {
  return name === baseMapName(name);
}

export function mapLabel(name: string | null | undefined) {
  return baseMapName(name ?? "").replace(/^Town10HD$/, "Town10").replace(/^Town0?(\d+)$/, "Town $1");
}

// Workers and coverage reports distinguish the two variants of a town.
export function mapVariantLabel(name: string, locale: Locale) {
  const label = mapLabel(name);
  if (isStandardMap(name)) return label;
  return locale === "vi" ? `${label} (tối ưu)` : `${label} (optimized)`;
}

export function mapChoiceIds(names: string[], current?: string) {
  const choices = [...new Set(names.filter(isStandardMap))];
  // An existing optimized draft uses different spawn indices. Reselecting the
  // same town must leave the saved variant and route untouched.
  if (current && !choices.includes(current)) {
    const index = choices.indexOf(baseMapName(current));
    if (index === -1) choices.unshift(current);
    else choices[index] = current;
  }
  return choices;
}
