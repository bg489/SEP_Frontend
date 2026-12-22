import { useState } from "react";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { ScenarioPickers } from "../components/ScenarioPickers";
import { LocaleContext } from "../localeContext";
import { actorAppearance, castMembers, changeTown, chooseActor, editableActors, nextNpcId, npcCapacityIssue } from "../services/scenarioComposer";
import type { TeamObject } from "../services/teamContracts";
import { applyCanvasRoute, canvasActors, changeCanvasSpeed } from "../services/scenarioRoutes";

const model = "vehicle.ford.mustang";
const person = "walker.pedestrian.0001";
const initial = {
  ego_vehicle: { blueprint: "vehicle.tesla.model3" },
  route: { start: { spawn_point_index: 0 }, goal: { spawn_point_index: 1 } },
  map: { name: "Town01" },
  extensions: { oracle_config_id: "keep" },
};

function picker(initialContent: TeamObject = initial, options: { locale?: "vi" | "en"; readOnly?: boolean; locked?: boolean } = {}) {
  let latest = initialContent;
  function Example() {
    const [content, update] = useState(initialContent);
    const [active, select] = useState("ego");
    return <ScenarioPickers content={content} activeActor={active} maps={[]} readOnly={!!options.readOnly}
      locked={options.locked} onSelectActor={select} onChange={next => { latest = next; update(next); }} />;
  }
  const { container } = render(<LocaleContext.Provider value={{ locale: options.locale ?? "en", setLocale: vi.fn() }}>
    <Example />
  </LocaleContext.Provider>);
  const changeModel = () => fireEvent.click(container.querySelector(".sc-npc .sc-pick-value")!);
  return { getContent: () => latest, changeModel };
}

const button = (name: string | RegExp) => screen.getByRole("button", { name });
function selectOption(name: string, people = false) {
  const dialog = within(screen.getByRole("dialog"));
  if (people) fireEvent.click(dialog.getByRole("button", { name: "Pedestrians" }));
  fireEvent.change(dialog.getByRole("searchbox"), { target: { value: name } });
  fireEvent.click(dialog.getByRole("button", { name }));
}

describe("Multiple NPCs", () => {
  it("adds two copies of one model plus a pedestrian and changes only the selected copy", () => {
    const editor = picker();
    editor.changeModel();
    selectOption("Ford Mustang");
    fireEvent.click(button("Add NPC"));
    selectOption("Ford Mustang");
    fireEvent.click(button("Add NPC"));
    selectOption("Adult 1 · Variant 1", true);
    expect(castMembers(editor.getContent())).toEqual([
      { id: "npc_1", type: "vehicle", blueprint: model },
      { id: "npc_2", type: "vehicle", blueprint: model },
      { id: "npc_3", type: "pedestrian", blueprint: person },
    ]);
    expect(button(/^Select NPC 3$/)).toHaveAttribute("aria-pressed", "true");
    fireEvent.click(button(/^NPC 2 Ford Mustang Draw route/));
    editor.changeModel();
    selectOption("Audi TT");
    expect(castMembers(editor.getContent()).map(a => a.blueprint)).toEqual([model, "vehicle.audi.tt", person]);
    expect(editor.getContent().ego_vehicle).toEqual(initial.ego_vehicle);
  });

  it("confirms removal and retains the selected NPC when a different one is removed", () => {
    const draft = chooseActor(chooseActor(initial, "npc_1", model), "npc_2", person);
    const editor = picker(draft);
    fireEvent.click(button(/^NPC 2 Adult/));
    fireEvent.click(button("Remove NPC 1"));
    expect(screen.getByRole("alertdialog")).toHaveAccessibleName("Remove NPC 1?");
    fireEvent.click(button("Cancel"));
    expect(editor.getContent()).toBe(draft);
    fireEvent.click(button("Remove NPC 1"));
    fireEvent.click(button("Remove"));
    expect(button("Select NPC 2")).toHaveAttribute("aria-pressed", "true");
    expect(nextNpcId(editor.getContent())).toBe("npc_1");
    fireEvent.click(button("Remove NPC 2"));
    fireEvent.click(button("Remove"));
    expect(button("Select Main Vehicle")).toHaveAttribute("aria-pressed", "true");
    expect(screen.queryByRole("group", { name: "Scenario NPCs" })).toBeNull();
  });

  it("does not change the NPC type on a backdrop click and applies only after confirmation", () => {
    const draft = chooseActor(initial, "npc_1", model);
    const editor = picker(draft);
    editor.changeModel();
    selectOption("Adult 1 · Variant 1", true);
    const prompt = screen.getByRole("alertdialog", { name: "Change the type of NPC 1?" });
    fireEvent.click(prompt);
    expect(editor.getContent()).toBe(draft);
    expect(screen.getByRole("dialog")).toBeVisible();
    selectOption("Adult 1 · Variant 1");
    fireEvent.click(button("Change type"));
    expect(editableActors(editor.getContent())[0]).toMatchObject({ id: "npc_1", type: "pedestrian" });
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("preserves the other NPC’s route, speed and event when switching type or removing", () => {
    const points = Array.from({ length: 8 }, (_, index) => ({ index, x: index * 12, y: 0, z: 0, yaw: 0 }));
    const a = chooseActor(chooseActor(initial, "npc_1", model), "npc_2", model);
    const b = applyCanvasRoute(a, canvasActors(a, points)[1], points.slice(2, 5));
    const c = applyCanvasRoute(b, canvasActors(b, points)[2], points.slice(5));
    const d = changeCanvasSpeed(c, canvasActors(c, points)[2], 37);
    const old = canvasActors(d, points);
    const edited = chooseActor(d, "npc_1", person);
    expect(editableActors(edited).map(npc => npc.id)).toEqual(["npc_1", "npc_2"]);
    expect(edited.events).toMatchObject([{ actor_ref: "npc_2", params: { speed_kmh: 37 } }]);
    expect(edited.extensions).toMatchObject({ oracle_config_id: "keep" });
    const remaining = chooseActor(edited, "npc_1", "");
    expect(canvasActors(remaining, points)[1]).toMatchObject({ speed: 37, path: old[2].path });
    expect(actorAppearance(remaining, "npc_2")).toEqual(actorAppearance(c, "npc_2"));
    expect(remaining.route).toEqual(initial.route);
    expect(castMembers(changeTown(remaining, "Town03"))).toEqual([{ id: "npc_2", type: "vehicle", blueprint: model, behavior: "scripted" }]);
  });

  it("reserves event slots before drawing and counts imported static actors against the schema cap", () => {
    const pending = chooseActor({ ...initial, events: Array.from({ length: 19 }, () => ({})) }, "npc_1", model);
    expect(npcCapacityIssue(pending, false)).toContain("20 events");
    expect(chooseActor(pending, "npc_2", person)).toBe(pending);
    picker(pending, { locale: "vi" });
    expect(button("Thêm NPC")).toBeDisabled();
    expect(screen.getByRole("status")).toHaveTextContent("20 sự kiện");
    const full = { actors: Array.from({ length: 50 }, (_, i) => ({ id: "object_" + i, type: "static_obstacle" })) };
    expect(npcCapacityIssue(full, false)).toContain("50 actors");
    expect(chooseActor(full, "npc_1", person)).toBe(full);
    expect(npcCapacityIssue(chooseActor(pending, "npc_1", ""), false)).toBeNull();
  });

  it("identifies generated, imported and ego actors separately", () => {
    const draft = chooseActor(chooseActor(initial, "lead", model), "npc_1", model);
    const ids = ["ego", "lead", "npc_1", "npc_2"];
    expect(ids.map(id => actorAppearance(draft, id).label)).toEqual(["Ego", "lead", "NPC 1", "NPC 2"]);
    expect(new Set(ids.map(id => actorAppearance(draft, id).color)).size).toBe(4);
    expect(nextNpcId({ actors: [{ id: "npc_1", type: "static_obstacle" }] })).toBe("npc_2");
  });

  it("locks addition, selection and deletion for a route in progress", () => {
    picker(chooseActor(initial, "npc_1", model), { locked: true });
    expect(button("Add NPC")).toBeDisabled();
    expect(button("Select NPC 1")).toBeDisabled();
    expect(button("Remove NPC 1")).toBeDisabled();
  });

  it("hides modification controls for published scenarios", () => {
    picker(chooseActor(initial, "npc_1", model), { readOnly: true });
    expect(screen.queryByRole("button", { name: "Add NPC" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Remove NPC 1" })).toBeNull();
    expect(button("Select NPC 1")).toBeDisabled();
  });
});
