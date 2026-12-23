import type { Garment } from "@contract";

type Category = Garment["category"];

/** The garment id worn in each slot. */
export type Outfit = Partial<Record<Category, string>>;

const CONFLICTS: Record<Category, Category[]> = {
  top: ["full-body"],
  bottom: ["full-body"],
  outerwear: [],
  "full-body": ["top", "bottom"],
};

/** Puts a garment on, replacing whatever it cannot be worn with. Takes it off if already worn. */
export function toggleGarment(outfit: Outfit, garment: Pick<Garment, "id" | "category">): Outfit {
  const next = { ...outfit };
  if (next[garment.category] === garment.id) {
    delete next[garment.category];
    return next;
  }
  for (const category of CONFLICTS[garment.category]) delete next[category];
  next[garment.category] = garment.id;
  return next;
}
