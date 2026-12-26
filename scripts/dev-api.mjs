import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { loadEnv } from "vite";

// Only this child process needs the key. Never expose it through VITE_* or CLI arguments.
const { ASX_SUPABASE_ANON_KEY, ASX_LOCAL_API_PORT, VITE_AUTH_MODE } = loadEnv("development", process.cwd(), ["ASX_", "VITE_AUTH_MODE"]);
const project = fileURLToPath(new URL("../../Backend/backend/AutoScenarioX.Api/AutoScenarioX.Api.csproj", import.meta.url));
if (!existsSync(project)) {
  console.error("Expected the Backend checkout next to Frontend. See README.md.");
  process.exit(1);
}
if (VITE_AUTH_MODE?.toLowerCase() === "dev" || !ASX_SUPABASE_ANON_KEY?.trim()) {
  console.error("Set VITE_AUTH_MODE=Supabase and ASX_SUPABASE_ANON_KEY in .env.development.local.");
  process.exit(1);
}

const args = ["run", "--project", project, "--launch-profile", "http", ...process.argv.slice(2)];
if (ASX_LOCAL_API_PORT && !args.includes("--urls")) {
  if (!/^\d{1,5}$/.test(ASX_LOCAL_API_PORT) || Number(ASX_LOCAL_API_PORT) < 1 || Number(ASX_LOCAL_API_PORT) > 65535)
    throw new Error("Invalid ASX_LOCAL_API_PORT.");
  if (!args.includes("--")) args.push("--");
  args.push("--urls", "http://127.0.0.1:" + ASX_LOCAL_API_PORT);
}
const api = spawn("dotnet", args, {
  stdio: "inherit",
  env: { ...process.env, Auth__Mode: "Supabase", Auth__AnonKey: ASX_SUPABASE_ANON_KEY.trim() },
});
api.on("error", (error) => {
  console.error("Failed to start the .NET API.", error.message);
  process.exitCode = 1;
});
api.on("exit", (code) => { process.exitCode = code ?? 1; });
