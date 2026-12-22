import { teamObject, type TeamObject } from "./teamContracts";

export const defaultWeatherPreset = "ClearNoon";

// The editor hides weather. Keep weather from existing drafts and imports
// within the backend scenario schema without exposing a required form field.
const presets = new Set([
  "ClearNoon", "CloudyNoon", "WetNoon", "WetCloudyNoon", "SoftRainNoon", "MidRainyNoon", "HardRainNoon",
  "ClearSunset", "CloudySunset", "WetSunset", "WetCloudySunset", "SoftRainSunset", "MidRainSunset", "HardRainSunset",
  "ClearNight", "CloudyNight", "WetNight", "WetCloudyNight", "SoftRainNight", "MidRainyNight", "HardRainNight",
]);

const limits: Record<string, [number, number]> = {
  cloudiness: [0, 100],
  precipitation: [0, 100],
  precipitation_deposits: [0, 100],
  wind_intensity: [0, 100],
  sun_azimuth_angle: [0, 360],
  sun_altitude_angle: [-90, 90],
  fog_density: [0, 100],
  fog_distance: [0, Infinity],
  wetness: [0, 100],
};

export function scenarioWeather(content: TeamObject): TeamObject {
  const weather = teamObject(content.weather);
  const preset = typeof weather.preset === "string" && presets.has(weather.preset) ? weather.preset : defaultWeatherPreset;
  const result: TeamObject = { preset };
  for (const [key, [min, max]] of Object.entries(limits)) {
    const value = weather[key];
    if (typeof value === "number" && Number.isFinite(value) && value >= min && value <= max) result[key] = value;
  }
  return result;
}
