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
    void Promise.resolve().then(async () => {
      if (!live) return;
      try {
        const configs = await (admin ? administrationApi(client).oracles() : operationsApi(client).listOracleConfigs());
        if (live) setResult({ client, admin, revision, configs, failed: false });
      } catch {
        if (live) setResult({ client, admin, revision, configs: [], failed: true });
      }
    });
    return () => { live = false; };
  }, [client, admin, revision]);
  const oracle = useMemo(() => scenarioOracle(current?.configs ?? []), [current]);
  return { ...oracle, loading: !current, failed: !!current?.failed, retry: () => setRevision(value => value + 1) };
}

export type ScenarioOracleState = ReturnType<typeof useScenarioOracle>;
