import { teamObject, type TeamObject } from "./teamContracts";

export const weatherFields = [
  { key: "cloudiness", en: "Cloudiness", vi: "Độ che phủ mây", min: 0, max: 100, unit: "" },
  { key: "precipitation", en: "Rain", vi: "Cường độ mưa", min: 0, max: 100, unit: "" },
  { key: "precipitation_deposits", en: "Puddles", vi: "Mức nước đọng", min: 0, max: 100, unit: "" },
  { key: "wind_intensity", en: "Wind", vi: "Cường độ gió", min: 0, max: 100, unit: "" },
  { key: "sun_azimuth_angle", en: "Sun azimuth", vi: "Góc phương vị mặt trời", min: 0, max: 360, unit: "°" },
  { key: "sun_altitude_angle", en: "Sun altitude", vi: "Góc cao mặt trời", min: -90, max: 90, unit: "°" },
  { key: "fog_density", en: "Fog density", vi: "Mật độ sương mù", min: 0, max: 100, unit: "" },
  { key: "fog_distance", en: "Fog start distance", vi: "Khoảng cách bắt đầu có sương", min: 0, max: null, unit: " m" },
  { key: "wetness", en: "Road wetness", vi: "Độ ướt mặt đường", min: 0, max: 100, unit: "" },
] as const;

export type WeatherField = typeof weatherFields[number];
export type WeatherKey = WeatherField["key"];
export const defaultWeatherPreset = "ClearNoon";

// Nine fields in the order above, read from the CARLA 0.9.16 Python API.
const presetValues = {
  ClearNoon: [5, 0, 0, 10, -1, 45, 2, 0.75, 0],
  CloudyNoon: [60, 0, 0, 10, -1, 45, 3, 0.75, 0],
  WetNoon: [5, 0, 50, 10, -1, 45, 3, 0.75, 0],
  WetCloudyNoon: [60, 0, 50, 10, -1, 45, 3, 0.75, 0],
  SoftRainNoon: [20, 30, 50, 30, -1, 45, 3, 0.75, 0],
  MidRainyNoon: [60, 60, 60, 60, -1, 45, 3, 0.75, 0],
  HardRainNoon: [100, 100, 90, 100, -1, 45, 7, 0.75, 0],
  ClearSunset: [5, 0, 0, 10, -1, 15, 2, 0.75, 0],
  CloudySunset: [60, 0, 0, 10, -1, 15, 3, 0.75, 0],
  WetSunset: [5, 0, 50, 10, -1, 15, 2, 0.75, 0],
  WetCloudySunset: [60, 0, 50, 10, -1, 15, 2, 0.75, 0],
  SoftRainSunset: [20, 30, 50, 30, -1, 15, 2, 0.75, 0],
  MidRainSunset: [60, 60, 60, 60, -1, 15, 3, 0.75, 0],
  HardRainSunset: [100, 100, 90, 100, -1, 15, 7, 0.75, 0],
  ClearNight: [5, 0, 0, 10, -1, -90, 60, 75, 0],
  CloudyNight: [60, 0, 0, 10, -1, -90, 60, 0.75, 0],
  WetNight: [5, 0, 50, 10, -1, -90, 60, 75, 60],
  WetCloudyNight: [60, 0, 50, 10, -1, -90, 60, 0.75, 60],
  SoftRainNight: [60, 30, 50, 30, -1, -90, 60, 0.75, 60],
  MidRainyNight: [80, 60, 60, 60, -1, -90, 60, 0.75, 80],
  HardRainNight: [100, 100, 90, 100, -1, -90, 100, 0.75, 100],
} as const;

export type WeatherPreset = keyof typeof presetValues;
export const knownWeatherPresets = Object.keys(presetValues) as WeatherPreset[];
export const isWeatherPreset = (value: unknown): value is WeatherPreset =>
  typeof value === "string" && Object.hasOwn(presetValues, value);

export const isWeatherValue = (field: WeatherField, value: unknown): value is number =>
  typeof value === "number" && Number.isFinite(value) && value >= field.min && (field.max === null || value <= field.max);

export function weatherValidationIssues(content: TeamObject) {
  const weather = teamObject(content.weather);
  return weatherFields.filter(field => field.key in weather && !isWeatherValue(field, weather[field.key]));
}

export function weatherPresetDefaults(preset: WeatherPreset): Record<WeatherKey, number> {
  return Object.fromEntries(weatherFields.map((field, index) => [field.key, presetValues[preset][index]])) as Record<WeatherKey, number>;
}

export function weatherPresetOptions(preset: WeatherPreset, presets?: readonly string[]): WeatherPreset[] {
  const available = presets?.length ? presets.filter(isWeatherPreset) : knownWeatherPresets;
  return [...new Set([...available, preset])];
}

// Overrides are sparse. Compare the effective settings, including the preset's
// automatic sun direction when the azimuth input is blank.
export function matchingWeatherPreset(weather: TeamObject, options: readonly WeatherPreset[]): WeatherPreset | undefined {
  const base = isWeatherPreset(weather.preset) ? weather.preset : defaultWeatherPreset;
  return options.find(option => weatherFields.every(({ key }, index) => {
    const value = key in weather ? weather[key] : presetValues[base][index];
    return value === presetValues[option][index];
  }));
}

export function applyWeatherPreset(content: TeamObject, preset: WeatherPreset): TeamObject {
  const weather = { ...teamObject(content.weather) };
  for (const { key } of weatherFields) delete weather[key];
  return { ...content, weather: { ...weather, preset } };
}

export function normalizeScenarioWeather(content: TeamObject, presets?: readonly string[]): TeamObject {
  const weather = teamObject(content.weather);
  if (!weatherFields.some(({ key }) => key in weather) || weatherValidationIssues(content).length) return content;
  const base = isWeatherPreset(weather.preset) ? weather.preset : defaultWeatherPreset;
  const match = matchingWeatherPreset(weather, weatherPresetOptions(base, presets));
  return match ? applyWeatherPreset(content, match) : content;
}

export function setWeatherValue(content: TeamObject, field: WeatherField, value: number | undefined, presets?: readonly string[]): TeamObject {
  const weather = { ...teamObject(content.weather) };
  if (value === undefined) delete weather[field.key];
  else weather[field.key] = value;
  return normalizeScenarioWeather({ ...content, weather }, presets);
}
