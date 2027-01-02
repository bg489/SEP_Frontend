import { useEffect, useMemo, useState } from "react";
import { administrationApi } from "../services/teamAdministration";
import type { TeamApiClient } from "../services/teamContracts";
import { operationsApi, type OracleConfig } from "../services/teamOperations";
import { scenarioOracle } from "../services/teamScenarioOracle";

type Response = { client: TeamApiClient; admin: boolean; revision: number; configs: OracleConfig[]; failed: boolean };

export function useScenarioOracle(client: TeamApiClient, admin = false) {
  const [revision, setRevision] = useState(0);
  const [result, setResult] = useState<Response>();
  const current = result?.client === client && result.admin === admin && result.revision === revision ? result : undefined;
  useEffect(() => {
    let live = true;
    let pending = false;
    async function refresh() {
      if (!live || pending || document.hidden) return;
      pending = true;
      try {
        const configs = await (admin ? administrationApi(client).oracles() : operationsApi(client).listOracleConfigs());
        if (!Array.isArray(configs)) throw new Error("Invalid Oracle response");
        // Keep the same rules object on unchanged polls so playback continues.
        if (live) setResult(previous => previous?.client === client && previous.admin === admin &&
          previous.revision === revision && !previous.failed && JSON.stringify(previous.configs) === JSON.stringify(configs)
          ? previous : { client, admin, revision, configs, failed: false });
      } catch {
        if (live) setResult({ client, admin, revision, configs: [], failed: true });
      } finally {
        pending = false;
      }
    }
    void Promise.resolve().then(refresh);
    const timer = window.setInterval(refresh, 15000);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      live = false;
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [client, admin, revision]);
  const oracle = useMemo(() => scenarioOracle(current?.configs ?? []), [current]);
  return { ...oracle, loading: !current, failed: !!current?.failed, retry: () => setRevision(value => value + 1) };
}

export type ScenarioOracleState = ReturnType<typeof useScenarioOracle>;
