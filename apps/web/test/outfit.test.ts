import assert from "node:assert/strict";
import { test } from "node:test";
import { toggleGarment } from "../src/lib/outfit.ts";

const tee = { id: "tee", category: "top" } as const;
const shirt = { id: "shirt", category: "top" } as const;
const jacket = { id: "jacket", category: "outerwear" } as const;
const jeans = { id: "jeans", category: "bottom" } as const;
const dress = { id: "dress", category: "full-body" } as const;

test("garments of one category replace each other, and toggle off", () => {
  assert.deepEqual(toggleGarment({ top: "tee" }, shirt), { top: "shirt" });
  assert.deepEqual(toggleGarment({ top: "tee", bottom: "jeans" }, tee), { bottom: "jeans" });
});

test("a dress replaces top and bottom but keeps the jacket", () => {
  const layered = [tee, jeans, jacket].reduce(toggleGarment, {});
  assert.deepEqual(toggleGarment(layered, dress), { "full-body": "dress", outerwear: "jacket" });
});

test("a top or bottom replaces a dress", () => {
  assert.deepEqual(toggleGarment({ "full-body": "dress" }, tee), { top: "tee" });
  assert.deepEqual(toggleGarment({ "full-body": "dress" }, jeans), { bottom: "jeans" });
});
