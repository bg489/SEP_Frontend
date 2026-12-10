// Workflow mocks never enable a fake authenticated user. Development access
// requires an explicit setting matching the team's backend configuration.
export const isAuthApiEnabled = true;
const configuredAuthMode = (import.meta.env.VITE_AUTH_MODE ?? "Supabase").toLowerCase();
export const teamAuthMode = configuredAuthMode === "dev" ? "Dev" : configuredAuthMode === "local" ? "Local" : "Supabase";
export const isTeamDevAuth = teamAuthMode === "Dev";
export const isTeamLocalAuth = teamAuthMode === "Local";

export const authApiBaseUrl = (
  import.meta.env.VITE_API_BASE_URL ?? ""
).replace(/\/$/, "");
