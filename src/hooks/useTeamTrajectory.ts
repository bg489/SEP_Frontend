import { useEffect, useMemo, useRef, useState } from "react";
import { teamObject, teamString, type TeamObject } from "../services/teamContracts";
import { schemaUpdate } from "../services/teamSchemaEditor";
import type { TeamSpawnPoint } from "../services/teamReferenceData";
import { defaultEgoBlueprint, maxTrajectoryPoints, readTrajectory, readTrajectorySpeed, saveTrajectory,
  setNpcBlueprint, setTrajectorySpeed, trajectoryNpcIndex, type TrajectoryVehicle } from "../services/teamTrajectoryDraft";
import { trajectoryDuration, trajectoryPosition } from "../services/teamTrajectoryPreview";

export const trajectoryVehicles = ["ego", "npc"] as const;
export const minTrajectorySpeed = (vehicle: TrajectoryVehicle) => vehicle === "ego" ? 5 : 0;

export function useTeamTrajectory(content: TeamObject, spawnPoints: TeamSpawnPoint[], onChange?: (content: TeamObject) => void) {
  const [vehicle, setVehicle] = useState<TrajectoryVehicle>("ego");
  const [drawing, setDrawing] = useState<{ vehicle: TrajectoryVehicle; points: TeamSpawnPoint[] } | null>(null);
  const [speedVehicle, setSpeedVehicle] = useState<TrajectoryVehicle | null>(null);
  const [speedText, setSpeedText] = useState("");
  const [playing, setPlaying] = useState(false);
  const [elapsed, setElapsed] = useState(0);
  const positionInTime = useRef(0);
  const npcIndex = trajectoryNpcIndex(content);
  const npc = teamObject(Array.isArray(content.actors) ? content.actors[npcIndex] : undefined);
  const egoBlueprint = teamString(teamObject(content.ego_vehicle).blueprint) || defaultEgoBlueprint;
  const npcBlueprint = teamString(npc.blueprint);
  const routes = useMemo(() => ({
    ego: readTrajectory(content, "ego", spawnPoints),
    npc: readTrajectory(content, "npc", spawnPoints),
  }), [content, spawnPoints]);
  const speeds = { ego: readTrajectorySpeed(content, "ego"), npc: readTrajectorySpeed(content, "npc") };
  const duration = Math.max(trajectoryDuration(routes.ego, speeds.ego), trajectoryDuration(routes.npc, speeds.npc));
  const time = Math.min(elapsed, duration);
  const positions = {
    ego: trajectoryPosition(routes.ego, speeds.ego, time),
    npc: trajectoryPosition(routes.npc, speeds.npc, time),
  };

  useEffect(() => {
    if (!playing || !duration) return;
    let previous: number | undefined;
    let frame: number;
    const animate = (now: number) => {
      const delta = previous === undefined ? 0 : (now - previous) / 1000;
      previous = now;
      const next = Math.min(duration, positionInTime.current + delta);
      positionInTime.current = next;
      setElapsed(next);
      if (next >= duration) setPlaying(false);
      else frame = requestAnimationFrame(animate);
    };
    frame = requestAnimationFrame(animate);
    return () => cancelAnimationFrame(frame);
  }, [playing, duration]);

  function seek(seconds: number) {
    positionInTime.current = seconds;
    setElapsed(seconds);
  }

  function togglePlaying() {
    if (!duration) return;
    if (!playing && time >= duration) seek(0);
    setSpeedVehicle(null);
    setPlaying(!playing);
  }

  function selectBlueprint(target: TrajectoryVehicle, blueprint: string) {
    const next = target === "ego"
      ? schemaUpdate(content, ["ego_vehicle", "blueprint"], blueprint)
      : setNpcBlueprint(content, blueprint, spawnPoints);
    if (next === content) return false;
    setVehicle(target);
    setSpeedVehicle(null);
    onChange?.(next);
    return true;
  }

  function startDrawing() {
    setPlaying(false);
    setSpeedVehicle(null);
    setDrawing({ vehicle, points: [] });
  }

  function addPoint(point: TeamSpawnPoint) {
    setDrawing(current => {
      if (!current || current.points.length >= maxTrajectoryPoints || current.points.at(-1)?.index === point.index) return current;
      if (current.vehicle === "npc" && current.points.length === 2) {
        const start = current.points[0];
        return start.index === point.index ? current : { ...current, points: [start, point] };
      }
      return { ...current, points: [...current.points, point] };
    });
  }

  function undoPoint() {
    setDrawing(current => current && { ...current, points: current.points.slice(0, -1) });
  }

  function canFinish() {
    if (!drawing || drawing.points.length < 2) return false;
    return drawing.vehicle === "npc" || drawing.points[0].index !== drawing.points.at(-1)?.index;
  }

  function finishDrawing() {
    if (!drawing || !canFinish()) return;
    onChange?.(saveTrajectory(content, drawing.vehicle, drawing.points));
    setDrawing(null);
    seek(0);
  }

  function changeMap(name: string) {
    setPlaying(false);
    setDrawing(null);
    setSpeedVehicle(null);
    seek(0);
    onChange?.(schemaUpdate(content, ["map", "name"], name));
  }

  function openSpeed(target: TrajectoryVehicle) {
    setPlaying(false);
    setVehicle(target);
    setSpeedText(String(speeds[target]));
    setSpeedVehicle(target);
  }

  function updateSpeed(value = speedText) {
    if (!speedVehicle) return;
    const number = value.trim() === "" ? NaN : Number(value);
    const speed = Number.isFinite(number) ? Math.min(130, Math.max(minTrajectorySpeed(speedVehicle), number)) : speeds[speedVehicle];
    setSpeedText(String(speed));
    if (speed !== speeds[speedVehicle]) onChange?.(setTrajectorySpeed(content, speedVehicle, speed));
  }

  return { vehicle, setVehicle, drawing, setDrawing, speedVehicle, setSpeedVehicle, speedText, setSpeedText,
    playing, time, duration, routes, speeds, positions, npcBlueprint, egoBlueprint, npcId: teamString(npc.id),
    seek, togglePlaying, selectBlueprint, startDrawing, addPoint, undoPoint, canFinish, finishDrawing, changeMap, openSpeed, updateSpeed };
}
