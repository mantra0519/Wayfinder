import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Place } from "@wayfinder/contracts";
import { z } from "zod";
import type { FixtureDataset } from "./fixtureMapsProvider.ts";

const DatasetSchema = z.object({ label: z.string().min(1), places: z.array(Place) });

export function loadFixtureDataset(filePath: string): FixtureDataset {
  const parsed = DatasetSchema.parse(JSON.parse(readFileSync(filePath, "utf8")));
  const notSimulated = parsed.places.filter((p) => p.source !== "simulated");
  if (notSimulated.length > 0) throw new Error("Fixture places must be marked as simulated");
  return parsed;
}

export const SYNTHETIC_DATASET_PATH = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../../fixtures/synthetic-st-johns.json",
);
