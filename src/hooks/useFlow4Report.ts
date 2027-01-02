import { useEffect, useRef, useState } from "react";
import { flow4Api, type Report, type Step } from "../services/flow4Api";
import type { TeamApiClient } from "../services/teamContracts";
import { TeamApiError } from "../services/teamClient";

type Operation = "save" | "publish" | "reload";

export function useFlow4Report(client: TeamApiClient, initial: Report, userId?: string) {
  const [report, setReport] = useState(initial);
  const [step, setStep] = useState<Step>(initial.lastSavedStep ?? "proposed");
  const [saved, setSaved] = useState(false);
  const [pending, setPending] = useState<Operation>();
  const [error, setError] = useState<Error>();
  const [conflict, setConflict] = useState(false);
  const [denied, setDenied] = useState(false);
  const active = useRef(false);
  useEffect(() => {
    active.current = true;
    return () => { active.current = false; };
  }, []);

  const otherOwner = !!(report.createdBy && userId && report.createdBy !== userId);
  const readOnly = denied || otherOwner;
  const canWrite = !pending && !readOnly && !conflict && !report.blockedReason && report.status !== "published";

  function move(next: Step) {
    if (pending) return;
    setStep(next);
    setSaved(false);
  }

  async function perform(action: Operation) {
    if (pending || (action !== "reload" && !canWrite) || (action === "publish" && step !== "curve")) return;
    setSaved(false);
    setPending(action);
    setError(undefined);
    try {
      const api = flow4Api(client);
      const next = action === "reload" ? await api.open(report.campaignId)
        : action === "save" ? await api.save(report, step) : await api.publish(report);
      if (!active.current) return;
      // Keep the returned revision and exact run order for the next write.
      setReport(next);
      setStep(next.lastSavedStep ?? "proposed");
      setSaved(action === "save");
      setConflict(false);
      setDenied(false);
      return next;
    } catch (cause) {
      if (!active.current) return;
      if (cause instanceof TeamApiError) {
        if (cause.status === 409) setConflict(true);
        if (cause.status === 403) setDenied(true);
      }
      setError(cause instanceof Error ? cause : new Error(String(cause)));
    } finally {
      if (active.current) setPending(undefined);
    }
  }

  return { report, step, saved, pending, error, conflict, readOnly, canWrite, move, perform };
}
