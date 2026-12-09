import type { TeamApiClient, TeamPage } from "./teamContracts";
import type { OracleConfig } from "./teamOperations";

export interface ManagedUser { id: string; displayName: string; email: string; role: string; isActive: boolean }
export const managedUserRoles = ["SCENARIO_ENGINEER", "TEST_ENGINEER", "TEST_REVIEWER", "ADMIN"];
export type UserProfileInput = Pick<ManagedUser, "displayName" | "email" | "role" | "isActive">;
export interface ManagedWorker {
  id: string; name: string; host: string; rpcPort: number; capacity: number; activeRuns: number;
  availableCapacity: number; enabled: boolean; health: string; quality: string; carlaVersion: string;
  maps: string[]; configuredMaps?: string[] | null; lastHeartbeatAt: string | null; lastError: string | null;
}
export type WorkerConfiguration = Pick<ManagedWorker, "host" | "rpcPort" | "carlaVersion" | "maps" | "capacity">;
export type WorkerRegistration = WorkerConfiguration & Pick<ManagedWorker, "name">;
type WorkerUpdate = Pick<ManagedWorker, "enabled" | "capacity"> & Partial<WorkerConfiguration>;
export interface WorkerConnectionTest {
  id: string; workerId: string; requestedAt: string; timeoutSeconds: number;
  status: "pending" | "ok" | "failed" | "timed_out"; finishedAt: string | null;
  reason: string | null; version: string | null; map: string | null; currentRunId: string | null;
}
export interface AdminOracle extends OracleConfig {
  isActive: boolean;
  disabledChecks?: readonly string[];
  enabledChecks?: readonly string[] | null;
}
export type OracleInput = Pick<OracleConfig, "name" | "description" | "speedingToleranceKmh" | "speedingMinDurationS" | "freezingMaxStillS" | "ttcThresholdS" | "routeGoalToleranceM"> & {
  disabledChecks?: readonly string[];
  enabledChecks?: readonly string[];
};
export interface SystemSettings {
  similarityWarningPercent: number; similarityBlockPercent: number; retentionDays: number; retentionEnabled: boolean;
  activeOracleConfigId: string | null; updatedAt: string; retentionNotice?: string;
}
export interface AuditEntry { id: number; action: string; entityType: string; entityId: string; actorId: string | null; createdAt: string; details: unknown }
export interface AdminDashboard {
  from: string;
  asOf: string;
  verdicts: { pass: number; fail: number; error: number; total: number };
  violationsByRule: { rule: string; count: number }[];
  workers: Pick<ManagedWorker, "id" | "name" | "health" | "activeRuns" | "capacity" | "availableCapacity" | "lastHeartbeatAt">[];
  recentActivity: Omit<AuditEntry, "details">[];
}

export function administrationApi(client: TeamApiClient) {
  const write = (method: string, body: unknown): RequestInit => ({ method, body: JSON.stringify(body) });
  const id = encodeURIComponent;
  return {
    users: (query = "", page = 1) => client.request<TeamPage<ManagedUser>>(`/api/v1/admin/users?search=${id(query)}&page=${page}&pageSize=25`),
    createUser: (body: UserProfileInput & { password: string }) => client.request<ManagedUser>("/api/v1/admin/users", write("POST", body)),
    updateUser: (userId: string, patch: Partial<UserProfileInput>) => client.request<ManagedUser>(`/api/v1/admin/users/${id(userId)}`, write("PATCH", patch)),
    workers: () => client.request<ManagedWorker[]>("/api/v1/workers"),
    registerWorker: (body: WorkerRegistration) => client.request<ManagedWorker>("/api/v1/workers", write("POST", body)),
    updateWorker: (workerId: string, body: WorkerUpdate) => client.request<ManagedWorker>(`/api/v1/workers/${id(workerId)}`, write("PATCH", body)),
    checkWorker: (workerId: string, body: WorkerUpdate) =>
      client.request<{ valid: boolean }>(`/api/v1/workers/${id(workerId)}/check`, write("POST", body)),
    requestWorkerConnectionTest: (workerId: string) =>
      client.request<WorkerConnectionTest>(`/api/v1/workers/${id(workerId)}/connection-tests`, write("POST", {})),
    latestWorkerConnectionTest: (workerId: string) =>
      client.request<WorkerConnectionTest>(`/api/v1/workers/${id(workerId)}/connection-tests/latest`),
    recoverLost: () => client.request<unknown>("/api/v1/workers/recover-lost", { method: "POST" }),
    oracles: () => client.request<AdminOracle[]>("/api/v1/admin/oracle-configs"),
    createOracle: (body: OracleInput) => client.request<AdminOracle>("/api/v1/admin/oracle-configs", write("POST", body)),
    activateOracle: (oracleId: string) => client.request<SystemSettings>(`/api/v1/admin/oracle-configs/${id(oracleId)}/activate`, { method: "POST" }),
    dashboard: () => client.request<AdminDashboard>("/api/v1/admin/dashboard"),
    settings: () => client.request<SystemSettings>("/api/v1/admin/settings"),
    saveSettings: (body: SystemSettings) => client.request<SystemSettings>("/api/v1/admin/settings", write("PUT", body)),
    audit: (page = 1) => client.request<AuditEntry[]>(`/api/v1/admin/audit?page=${page}&pageSize=50`),
  };
}
