import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { z } from "zod";
import { catalogSchema, type Avatar, type Garment } from "./contract.ts";

export const MODELS_URL_PREFIX = "/models/";

/** Reads the catalog on every call, so dropped-in files show up without a restart. */
export async function loadCatalog(modelsDir: string): Promise<{ avatars: Avatar[]; garments: Garment[] }> {
  const file = path.join(modelsDir, "catalog.json");
  const result = catalogSchema.safeParse(JSON.parse(await readFile(file, "utf8")));
  if (!result.success) throw new Error(`Invalid ${file}:\n${z.prettifyError(result.error)}`);

  const exists = (relative: string) => existsSync(path.join(modelsDir, relative));
  return {
    avatars: result.data.avatars.map(({ file, ...avatar }) => ({
      ...avatar,
      glbPath: MODELS_URL_PREFIX + file,
      available: exists(file),
    })),
    garments: result.data.garments.map(({ file, thumbnail, ...garment }) => ({
      ...garment,
      glbPath: MODELS_URL_PREFIX + file,
      thumbnailPath: thumbnail && exists(thumbnail) ? MODELS_URL_PREFIX + thumbnail : null,
      available: exists(file),
    })),
  };
}
