import { carlaVehicles, type CarlaVehicleCategory } from "./carlaVehicles";
import { baseMapName, mapLabel } from "./mapNames";

export interface ScenarioImageOption {
  id: string;
  name: string;
  image: string;
  previewOnly?: boolean;
}

const assets = `${import.meta.env.BASE_URL}scenario-assets`;

export const scenarioMaps: ScenarioImageOption[] = ["Town01", "Town02", "Town03", "Town04", "Town05", "Town10HD"]
  .map(id => ({
    id,
    name: mapLabel(id),
    image: `${assets}/map/${id}.jpg`,
  }));

export const scenarioVehicles: (ScenarioImageOption & { category: CarlaVehicleCategory })[] = carlaVehicles
  .filter(vehicle => vehicle.blueprint !== "vehicle.audi.etron") // No corresponding photo in the supplied set.
  .map(({ blueprint: id, label: name, category }) => ({
    id, name, category,
    image: `${assets}/vehicle/${id}.jpg`,
    // The real Harley ID contains a hyphen, which the API's vehicle schema rejects.
    previewOnly: !/^vehicle\.[a-z0-9_]+\.[a-z0-9_]+$/.test(id),
  }));

function pedestrian(number: number, name: string): ScenarioImageOption {
  const suffix = String(number).padStart(4, "0");
  return { id: `walker.pedestrian.${suffix}`, name, image: `${assets}/pedestrian/${suffix}.jpg` };
}

function variants(group: string, models: number[][]) {
  return models.flatMap((model, index) => model.map((number, variant) =>
    pedestrian(number, `${group} ${index + 1} · Variant ${variant + 1}`)));
}

// Each row follows the photo variants for one model. CARLA IDs aren't sequential.
// https://carla.readthedocs.io/en/0.9.16/catalogue_pedestrians/
export const scenarioPedestrians: ScenarioImageOption[] = [
  ...variants("Adult", [
    [1, 5, 6, 7, 8], [4, 3, 2], [15, 19], [16, 17], [26, 18],
    [21, 20], [23, 22], [24, 25], [27, 29, 28], [41, 40, 33, 31],
    [34, 38], [35, 36, 37], [39], [42, 43, 44], [47, 46],
  ]),
  ...variants("Child", [[11, 10, 9], [14, 13, 12], [48], [49]]),
  pedestrian(30, "Police 1"),
  pedestrian(32, "Police 2"),
];

// CARLA exposes use_wheelchair as an attribute of compatible pedestrians.
// The current actor contract cannot set this attribute.
export const wheelchairPreview: ScenarioImageOption = {
  id: "", name: "Wheelchair users", image: `${assets}/pedestrian/wheelchair.jpg`, previewOnly: true,
};

function indexById(options: ScenarioImageOption[]) {
  return new Map(options.map(({ id, image }) => [id, image]));
}

const maps = indexById(scenarioMaps);
const vehicles = indexById(scenarioVehicles);
const pedestrians = indexById(scenarioPedestrians);

export const mapImage = (identifier: string) => maps.get(baseMapName(identifier));
export const vehicleImage = (identifier: string) => vehicles.get(identifier);
export const pedestrianImage = (identifier: string) => pedestrians.get(identifier);
