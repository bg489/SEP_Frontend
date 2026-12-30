import { useEffect, useRef, useState, type CSSProperties } from "react";
import { mapChoiceIds, mapLabel } from "../data/mapNames";
import { mapImage, scenarioVehicles, scenarioPedestrians, scenarioMaps,
  type ScenarioImageOption } from "../data/scenarioImages";
import { useActionDialog } from "../hooks/useActionDialog";
import { useModalDialog } from "../hooks/useModalDialog";
import { useLocale } from "../localeContext";
import { teamObject, teamString, type TeamMap, type TeamObject } from "../services/teamContracts";
import { actorAppearance, castMembers, changeTown, chooseActor, defaultRoute, editableActors,
  fallbackVehicle, nextNpcId, npcCapacityIssue } from "../services/scenarioComposer";
import { Icon } from "./Icon";

type Picker = "ego" | "npc" | "add" | "map";
type PickersProps = {
  content: TeamObject;
  maps: TeamMap[];
  activeActor: string;
  onSelectActor: (id: string) => void;
  onChange: (content: TeamObject) => void;
  readOnly: boolean;
  locked?: boolean;
};

const actors = [...scenarioVehicles, ...scenarioPedestrians];
const actorStyle = (color: string) => ({ "--actor": color } as CSSProperties);

export function ScenarioPickers({ content, maps, activeActor, onSelectActor, onChange, readOnly, locked = false }: PickersProps) {
  const { locale } = useLocale();
  const t = (en: string, vi: string) => locale === "vi" ? vi : en;
  const [picker, setPicker] = useState<Picker | null>(null);
  const [people, setPeople] = useState(false);
  const [query, setQuery] = useState("");
  const { showDialog, dialog: actionDialog } = useActionDialog();
  const dialog = useModalDialog(!!picker, "input");
  const activeChip = useRef<HTMLDivElement>(null);
  const disabled = readOnly || locked;
  const npcs = editableActors(content);
  const npc = npcs.find(actor => actor.id === activeActor) ?? npcs[0];
  const npcId = teamString(npc?.id, nextNpcId(content));
  const current = actorAppearance(content, npcId);
  const addIssue = npcCapacityIssue(content, locale === "vi");
  const tokens = {
    ego: teamString(teamObject(content.ego_vehicle).blueprint, fallbackVehicle),
    npc: teamString(npc?.blueprint),
    add: "",
    map: teamString(teamObject(content.map).name),
  };
  const mapIds = maps.length ? maps.map(item => item.mapName) : scenarioMaps.map(item => item.id);
  const towns = mapChoiceIds(mapIds, tokens.map).map(id => ({
    id, image: mapImage(id) ?? "", name: mapLabel(id),
  }));
  const npcPicker = picker === "npc" || picker === "add";
  const choices: ScenarioImageOption[] = picker === "map" ? towns : npcPicker && people ? scenarioPedestrians : scenarioVehicles;
  const search = query.trim().toLowerCase();
  const matches = choices.filter(item => !item.previewOnly && (item.name + " " + item.id).toLowerCase().includes(search));
  const labels = {
    ego: t("Main Vehicle", "Xe chính"), npc: npc ? current.label : "NPC",
    add: t("Add NPC", "Thêm NPC"), map: t("Map", "Bản đồ"),
  };

  useEffect(() => {
    const chip = activeChip.current;
    const strip = chip?.parentElement;
    if (!strip || !chip) return;
    const bottom = chip.offsetTop + chip.offsetHeight;
    if (chip.offsetTop < strip.scrollTop) strip.scrollTop = chip.offsetTop;
    else if (bottom > strip.scrollTop + strip.clientHeight) strip.scrollTop = bottom - strip.clientHeight;
  }, [activeActor, npcs.length]);

  function open(which: Picker) {
    setPeople(which === "npc" && npc?.type === "pedestrian");
    setQuery("");
    setPicker(which === "npc" && !npc ? "add" : which);
  }

  function removeNpc(id: string) {
    if (disabled) return;
    const label = actorAppearance(content, id).label;
    showDialog({
      title: t(`Remove ${label}?`, `Xóa ${label}?`),
      message: t("This will also remove the route and related actions for this NPC.",
        "Tuyến đường và các hành động liên quan đến NPC này cũng sẽ bị xóa."),
      action: t("Remove", "Xóa"),
      onConfirm: () => {
        onChange(chooseActor(content, id, ""));
        if (activeActor === id) onSelectActor(teamString(npcs.find(item => item.id !== id)?.id, "ego"));
        setPicker(null);
      },
    });
  }

  function apply(id: string) {
    if (!picker || disabled) return;
    if (picker === "map") {
      if (tokens.map === id) return setPicker(null);
      const title = t("Cannot change map", "Không thể đổi bản đồ");
      if (castMembers(content).some(actor => !["vehicle", "pedestrian"].includes(teamString(actor.type)))) {
        return showDialog({
          title,
          message: t("This map contains a bicycle or obstacle with a fixed position. Create a new scenario to use another map.",
            "Bản đồ có xe đạp hoặc chướng ngại vật với vị trí cố định. Hãy tạo kịch bản mới để dùng bản đồ khác."),
        });
      }
      const next = changeTown(content, id, maps.find(m => m.mapName === id)?.spawnPointCount);
      const issue = npcCapacityIssue(next, locale === "vi", false);
      if (issue) return showDialog({ title, message: issue });
      const changeMap = () => {
        onChange(next);
        onSelectActor("ego");
        setPicker(null);
      };
      const initial = defaultRoute(tokens.map, maps.find(m => m.mapName === tokens.map)?.spawnPointCount);
      const route = teamObject(content.route);
      if (npcs.some(actor => actor.spawn) || Array.isArray(route.waypoints) || (Array.isArray(content.events) && content.events.length > 0)
        || teamObject(route.start).spawn_point_index !== initial.start.spawn_point_index
        || teamObject(route.goal).spawn_point_index !== initial.goal.spawn_point_index) {
        return showDialog({
          icon: "map",
          title: t(`Switch to ${mapLabel(id)}?`, `Đổi sang ${mapLabel(id)}?`),
          message: t("Changing maps will clear all routes and related actions.",
            "Khi đổi bản đồ, tất cả tuyến đường và các hành động liên quan sẽ bị xóa."),
          action: t("Change map", "Đổi bản đồ"),
          onConfirm: changeMap,
        });
      }
      return changeMap();
    }

    if (picker === "add" && addIssue) return;
    const actorId = picker === "ego" ? "ego" : picker === "add" ? nextNpcId(content) : npcId;
    const next = id === tokens[picker] ? content : chooseActor(content, actorId, id);
    const select = () => {
      if (next !== content) onChange(next);
      onSelectActor(actorId);
      setPicker(null);
    };
    if (picker === "npc" && npc && (npc.type === "pedestrian") !== id.startsWith("walker.")) {
      const issue = npcCapacityIssue(next, locale === "vi", false);
      if (issue) return showDialog({ title: t("Cannot change NPC type", "Không thể đổi loại NPC"), message: issue });
      return showDialog({
        title: t(`Change the type of ${current.label}?`, `Đổi loại ${current.label}?`),
        message: t("This will clear the route and actions for this NPC.",
          "Tuyến đường và các hành động của NPC này sẽ bị xóa."),
        action: t("Change type", "Đổi loại"),
        onConfirm: select,
      });
    }
    select();
  }

  return <>
    <div className="sc-pickers">
      {(["ego", "npc", "map"] as const).map(which => {
        const item = (which === "map" ? towns : actors).find(choice => choice.id === tokens[which]);
        const label = item?.name || tokens[which] || t("Choose NPC", "Chọn NPC");
        const active = which !== "map" && (which === "ego" ? activeActor === "ego" : activeActor === npcId);
        return <div key={which} className={`sc-picker sc-${which}${active ? " is-active" : ""}`}
          style={which === "map" ? undefined : actorStyle(which === "ego" ? actorAppearance(content, "ego").color : current.color)}>
          <button type="button" className="sc-pick-value" disabled={disabled || (which === "npc" && !npc && !!addIssue)}
            aria-label={`${labels[which]} · ${label}`} aria-haspopup="dialog" onClick={() => open(which)}>
            {item?.image ? <img alt="" src={item.image} decoding="async" /> :
              <span className="sc-model-placeholder"><Icon name={which === "map" ? "map" : "plus"} size={22} /></span>}
            <span><small>{labels[which]}</small><b>{label}</b></span>
            <Icon name="chevron" size={15} />
          </button>
          {which !== "map" && tokens[which] && <button type="button" className="sc-pick-target" aria-pressed={active}
            disabled={disabled} aria-label={t("Select ", "Chọn ") + labels[which]} title={t("Select for drawing", "Chọn để vẽ tuyến")}
            onClick={() => onSelectActor(which === "ego" ? "ego" : npcId)}><i /></button>}
        </div>;
      })}
    </div>
    {npcs.length > 0 && <div className="sc-npc-group" role="group" aria-label={t("Scenario NPCs", "NPC trong kịch bản")}>
      {!readOnly && <button type="button" className="btn btn-light sc-add-npc" aria-haspopup="dialog"
        disabled={locked || !!addIssue} onClick={() => open("add")}><Icon name="plus" size={15} />{labels.add}</button>}
      <div className="sc-npc-strip">{npcs.map(item => {
        const id = teamString(item.id);
        const { label, color } = actorAppearance(content, id);
        const model = actors.find(option => option.id === item.blueprint)?.name ?? teamString(item.blueprint);
        const pending = !item.spawn ? t("Draw route", "Vẽ tuyến") : "";
        return <div key={id} ref={activeActor === id ? activeChip : null}
          className={`sc-npc-chip${activeActor === id ? " is-active" : ""}`} style={actorStyle(color)}>
          <button type="button" className="sc-npc-select" aria-pressed={activeActor === id} aria-label={`${label} ${model} ${pending}`.trim()}
            title={model} disabled={disabled} onClick={() => onSelectActor(id)}>
            <i /><strong>{label}</strong><span>{model}</span>
            {pending && <small>{pending}</small>}
          </button>
          {!readOnly && <button type="button" className="sc-npc-remove" disabled={locked} aria-label={t(`Remove ${label}`, `Xóa ${label}`)}
            onClick={() => removeNpc(id)}><Icon name="close" size={14} /></button>}
        </div>;
      })}</div>
    </div>}
    {!readOnly && addIssue && <p className="sc-npc-limit" role="status">{addIssue}</p>}
    {picker && <dialog ref={dialog} className="sc-dialog sc-gallery" aria-labelledby="sc-gallery-heading"
      onCancel={() => setPicker(null)}>
      <div className="sc-dialog-head"><h2 id="sc-gallery-heading">{labels[picker]}</h2>
        <button type="button" aria-label={t("Close", "Đóng")} onClick={() => setPicker(null)}><Icon name="close" /></button>
      </div>
      <div className="sc-gallery-tools">
        <input type="search" aria-label={t("Search models and maps", "Tìm mẫu xe hoặc bản đồ")}
          placeholder={t("Search", "Tìm kiếm")} value={query} onChange={e => setQuery(e.target.value)} />
        {npcPicker && <div className="sc-type">
          {[false, true].map(person => <button type="button" key={String(person)} aria-pressed={people === person}
            onClick={() => { setPeople(person); setQuery(""); }}>{person ? t("Pedestrians", "Người đi bộ") : t("Vehicles", "Xe")}</button>)}
        </div>}
      </div>
      <div className="sc-model-grid">
        {matches.map(item =>
          <button type="button" key={item.id} aria-pressed={!!item.id && item.id === tokens[picker]}
            onClick={() => apply(item.id)}>
            {item.image && <img src={item.image} alt="" loading="lazy" decoding="async" />}
            <span>{item.name}</span>
          </button>)}
        {!matches.length &&
          <p>{t("No matches", "Không có kết quả")}</p>}
      </div>
      {picker === "npc" && npc && <button type="button" className="btn btn-light" onClick={() => removeNpc(npcId)}>
        {t(`Remove ${current.label}`, `Xóa ${current.label}`)}
      </button>}
    </dialog>}
    {actionDialog}
  </>;
}
