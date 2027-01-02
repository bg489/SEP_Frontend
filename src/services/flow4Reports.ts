export type ResultRow = {
  id: string;
  name: string;
  map: string;
  objects: number;
  violation: string | null;
};

export type TestResult = {
  id: string;
  code: string;
  name: string;
  rows: ResultRow[];
};

export type OrderScore = {
  rows: ResultRow[];
  first: { violation: string; position: number }[];
  apfd: number | null;
  curve: number[];
};
