import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { loadEnv } from "vite";

// Only this child process needs the key. Never expose it through VITE_* or CLI arguments.
const { ASX_SUPABASE_ANON_KEY, VITE_AUTH_MODE } = loadEnv("development", process.cwd(), ["ASX_", "VITE_AUTH_MODE"]);
const project = fileURLToPath(new URL("../../Backend/backend/AutoScenarioX.Api/AutoScenarioX.Api.csproj", import.meta.url));
if (!existsSync(project)) {
  console.error("Expected the Backend checkout next to Frontend. See README.md.");
  process.exit(1);
}
if (VITE_AUTH_MODE?.toLowerCase() === "dev" || !ASX_SUPABASE_ANON_KEY?.trim()) {
  console.error("Set VITE_AUTH_MODE=Supabase and ASX_SUPABASE_ANON_KEY in .env.development.local.");
  process.exit(1);
}

const api = spawn("dotnet", ["run", "--project", project, "--launch-profile", "http", ...process.argv.slice(2)], {
  stdio: "inherit",
  env: { ...process.env, Auth__Mode: "Supabase", Auth__AnonKey: ASX_SUPABASE_ANON_KEY.trim() },
});
api.on("error", (error) => {
  console.error("Failed to start the .NET API.", error.message);
  process.exitCode = 1;
});
api.on("exit", (code) => { process.exitCode = code ?? 1; });
