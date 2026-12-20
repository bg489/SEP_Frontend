import { carlaVehicles } from "../data/carlaVehicles";
import { useLocale } from "../localeContext";
import type { TeamMap } from "../services/teamContracts";
import type { TrajectoryVehicle } from "../services/teamTrajectoryDraft";
import egoImage from "../assets/scenario-ego.webp";
import npcImage from "../assets/scenario-npc.webp";
import mapImage from "../assets/scenario-map.webp";

type Props = {
  vehicle: TrajectoryVehicle;
  ego: string;
  npc: string;
  mapName: string;
  maps: TeamMap[];
  locked: boolean;
  npcAvailable: boolean;
  onVehicle: (vehicle: TrajectoryVehicle) => void;
  onBlueprint: (vehicle: TrajectoryVehicle, value: string) => void;
  onMap: (name: string) => void;
};

export function TeamTrajectoryControls({ vehicle, ego, npc, mapName, maps, locked, npcAvailable, onVehicle, onBlueprint, onMap }: Props) {
  const { locale } = useLocale();
  const t = (en: string, vi: string) => locale === "vi" ? vi : en;
  const cards = [
    { id: "ego", name: t("Main Vehicle (Ego)", "Xe chính (Ego)"), value: ego, image: egoImage },
    { id: "npc", name: t("Other Vehicle (NPC)", "Xe khác (NPC)"), value: npc, image: npcImage },
  ] as const;

  return <div className="tm-trajectory-choices">
    {cards.map(card => <div key={card.id} className={`tm-choice is-${card.id}${vehicle === card.id ? " is-selected" : ""}`}>
      <img src={card.image} alt="" />
      <div className="tm-choice-field">
        <button type="button" className="tm-choose-vehicle" disabled={locked || (card.id === "npc" && !npcAvailable)}
          aria-pressed={vehicle === card.id} onClick={() => onVehicle(card.id)}>{card.name}</button>
        <select aria-label={card.name} value={card.value} disabled={locked || (card.id === "npc" && !npcAvailable)}
          onChange={event => onBlueprint(card.id, event.target.value)}>
          {card.id === "npc" && !card.value && <option value="">{t("Choose a vehicle", "Chọn xe")}</option>}
          {card.value && !carlaVehicles.some(option => option.blueprint === card.value) && <option value={card.value}>{card.value}</option>}
          {carlaVehicles.map(option => <option key={option.blueprint} value={option.blueprint}>{option.label}</option>)}
        </select>
      </div>
    </div>)}
    <label className="tm-choice tm-choice-map">
      <img src={mapImage} alt="" />
      <span className="tm-choice-field">
        <b>{t("Map", "Bản đồ")}</b>
        <select aria-label={t("Trajectory map", "Bản đồ tuyến đường")} value={mapName} disabled={locked || !maps.length}
          onChange={event => onMap(event.target.value)}>
          {!mapName && <option value="">{t("Choose a map", "Chọn bản đồ")}</option>}
          {mapName && !maps.some(item => item.mapName === mapName) && <option value={mapName}>{mapName}</option>}
          {maps.map(item => <option key={item.mapName} value={item.mapName}>{item.mapName}</option>)}
        </select>
      </span>
    </label>
  </div>;
}
