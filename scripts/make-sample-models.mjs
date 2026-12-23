// Builds the placeholder mannequin and garments in public/models from code, so
// the whole try-on flow works with no downloads and no third-party licences.
// Existing files are kept. Use --force to rebuild them.
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { Document, NodeIO } from "@gltf-transform/core";
import { BufferAttribute, BufferGeometry, Color, Vector3 } from "three";

const outDir = path.resolve(import.meta.dirname, "../public/models");
const force = process.argv.includes("--force");
const SEGMENTS = 40;

// ---------- Geometry ----------

/** Joins rings of points into one smooth tube. Each ring is { center, x, z }, x and z being its half-axes. */
function loft(rings, { start, end }) {
  const positions = [];
  const index = [];
  for (const { center, x, z } of rings) {
    for (let i = 0; i < SEGMENTS; i++) {
      const angle = (i / SEGMENTS) * Math.PI * 2;
      const point = center.clone().addScaledVector(x, Math.cos(angle)).addScaledVector(z, Math.sin(angle));
      positions.push(point.x, point.y, point.z);
    }
  }
  for (let ring = 0; ring < rings.length - 1; ring++) {
    for (let i = 0; i < SEGMENTS; i++) {
      const next = (i + 1) % SEGMENTS;
      const a = ring * SEGMENTS + i;
      const b = ring * SEGMENTS + next;
      index.push(a, a + SEGMENTS, b, b, a + SEGMENTS, b + SEGMENTS);
    }
  }
  const caps = [start && [0, false], end && [rings.length - 1, true]].filter(Boolean);
  for (const [ring, flip] of caps) {
    const { center } = rings[ring];
    const tip = positions.length / 3;
    positions.push(center.x, center.y, center.z);
    for (let i = 0; i < SEGMENTS; i++) {
      const a = ring * SEGMENTS + i;
      const b = ring * SEGMENTS + ((i + 1) % SEGMENTS);
      index.push(...(flip ? [tip, b, a] : [tip, a, b]));
    }
  }
  return { positions, index };
}

/** A round limb from one joint to another, tapering between two radii. Closed ends are rounded. */
function limb([from, to], [startRadius, endRadius], { start, end }) {
  const a = new Vector3(...from);
  const b = new Vector3(...to);
  const axis = b.clone().sub(a).normalize();
  const x = new Vector3(0, 0, 1).cross(axis);
  if (x.lengthSq() < 1e-6) x.set(1, 0, 0);
  x.normalize();
  const z = x.clone().cross(axis).normalize();
  const ring = (center, radius) => ({ center, x: x.clone().multiplyScalar(radius), z: z.clone().multiplyScalar(radius) });

  const rings = [];
  const dome = (center, radius, direction) =>
    Array.from({ length: 7 }, (_, i) => {
      const angle = (i / 7) * (Math.PI / 2);
      return ring(center.clone().addScaledVector(axis, direction * radius * Math.cos(angle)), Math.max(1e-4, radius * Math.sin(angle)));
    });
  if (start) rings.push(...dome(a, startRadius, -1));
  for (let i = 0; i <= 12; i++) rings.push(ring(a.clone().lerp(b, i / 12), startRadius + (endRadius - startRadius) * (i / 12)));
  if (end) rings.push(...dome(b, endRadius, 1).reverse());
  return loft(rings, { start, end });
}

/** Smooth interpolation through [y, halfWidth, halfDepth] knots. */
function sampleProfile(knots, y) {
  let i = knots.findIndex((knot) => knot[0] >= y);
  i = Math.min(Math.max(i, 1), knots.length - 1);
  const [k0, k1] = [knots[i - 1], knots[i]];
  const span = k1[0] - k0[0];
  const t = Math.min(1, Math.max(0, (y - k0[0]) / span));
  const slope = (at, axis) => {
    const before = knots[Math.max(at - 1, 0)];
    const after = knots[Math.min(at + 1, knots.length - 1)];
    return (after[axis] - before[axis]) / (after[0] - before[0]);
  };
  const hermite = (axis) =>
    (2 * t ** 3 - 3 * t ** 2 + 1) * k0[axis] +
    (t ** 3 - 2 * t ** 2 + t) * span * slope(i - 1, axis) +
    (-2 * t ** 3 + 3 * t ** 2) * k1[axis] +
    (t ** 3 - t ** 2) * span * slope(i, axis);
  return [hermite(1), hermite(2)];
}

/** An upright tube following a profile between two heights, pushed outwards by `ease`. */
function trunk(knots, [bottom, top], ease, ends) {
  const rings = Array.from({ length: 41 }, (_, i) => {
    const y = top + (bottom - top) * (i / 40);
    const [width, depth] = sampleProfile(knots, y);
    return { center: new Vector3(0, y, 0), x: new Vector3(width + ease, 0, 0), z: new Vector3(0, 0, -(depth + ease)) };
  });
  return loft(rings, ends);
}

function merge(parts) {
  const positions = [];
  const index = [];
  for (const part of parts) {
    const offset = positions.length / 3;
    for (const value of part.positions) positions.push(value);
    for (const value of part.index) index.push(value + offset);
  }
  const geometry = new BufferGeometry();
  geometry.setAttribute("position", new BufferAttribute(new Float32Array(positions), 3));
  geometry.setIndex(index);
  geometry.computeVertexNormals();
  return geometry;
}

// ---------- Body: 1.75 m, A-pose, meters, +Y up, facing +Z, origin between the feet ----------

const TORSO = [
  [0.76, 0.015, 0.03], [0.78, 0.07, 0.07], [0.81, 0.125, 0.095], [0.87, 0.168, 0.113], [0.94, 0.172, 0.118], [1.02, 0.152, 0.103], [1.1, 0.14, 0.095],
  [1.2, 0.152, 0.106], [1.3, 0.172, 0.112], [1.38, 0.168, 0.1], [1.43, 0.12, 0.078], [1.47, 0.066, 0.06],
  [1.51, 0.055, 0.055], [1.58, 0.053, 0.057],
];
const HEAD = [
  [1.53, 0.03, 0.04], [1.555, 0.05, 0.068], [1.6, 0.068, 0.086], [1.65, 0.076, 0.094],
  [1.7, 0.07, 0.088], [1.735, 0.045, 0.06], [1.75, 0.012, 0.016],
];
const SHOULDER = [0.165, 1.375, 0];
const ELBOW = [0.363, 1.177, 0];
const WRIST = [0.54, 1.0, 0.015];
const FINGERS = [0.61, 0.925, 0.025];
const HIP = [0.088, 0.88, 0];
const KNEE = [0.098, 0.49, 0.005];
const ANKLE = [0.104, 0.085, -0.015];

const along = (a, b, t) => a.map((value, i) => value + (b[i] - value) * t);
const bothSides = (build) => [1, -1].flatMap((side) => build((point) => [point[0] * side, point[1], point[2]]));

const solid = { start: true, end: true };
const open = { start: false, end: false };
const rounded = { start: true, end: false }; // closed at the shoulder, hip or joint, open at the hem

const body = merge([
  trunk(TORSO, [0.76, 1.58], 0, solid),
  trunk(HEAD, [1.53, 1.75], 0, solid),
  ...bothSides((at) => [
    limb([at(SHOULDER), at(ELBOW)], [0.052, 0.04], solid),
    limb([at(ELBOW), at(WRIST)], [0.04, 0.027], solid),
    limb([at(WRIST), at(FINGERS)], [0.032, 0.02], solid),
    limb([at(HIP), at(KNEE)], [0.084, 0.054], solid),
    limb([at(KNEE), at(ANKLE)], [0.054, 0.037], solid),
    limb([at([0.104, 0.042, -0.03]), at([0.116, 0.032, 0.13])], [0.042, 0.032], solid),
  ]),
]);

const sleeve = (reach, ease) =>
  bothSides((at) =>
    reach <= 1
      ? [limb([at(SHOULDER), at(along(SHOULDER, ELBOW, reach))], [0.054 + ease, 0.046 + ease], rounded)]
      : [
          limb([at(SHOULDER), at(ELBOW)], [0.054 + ease, 0.042 + ease], rounded),
          limb([at(ELBOW), at(along(ELBOW, WRIST, 0.96))], [0.042 + ease, 0.03 + ease], rounded),
        ],
  );
const legs = (reach, ease) =>
  bothSides((at) =>
    reach <= 1
      ? [limb([at(HIP), at(along(HIP, KNEE, reach))], [0.086 + ease, 0.072 + ease], rounded)]
      : [
          limb([at(HIP), at(KNEE)], [0.086 + ease, 0.062 + ease], rounded),
          limb([at(KNEE), at(along(KNEE, ANKLE, 0.94))], [0.062 + ease, 0.052 + ease], rounded),
        ],
  );

const DRESS = [
  [0.52, 0.29, 0.25], [0.7, 0.245, 0.2], [0.87, 0.198, 0.15], [0.98, 0.17, 0.12], [1.1, 0.143, 0.098],
  ...TORSO.filter(([y]) => y >= 1.2),
];

const MODELS = {
  "avatars/placeholder-mannequin": { color: "#b9b2a8", geometry: body },
  "garments/placeholder-tee": {
    color: "#f2efe8",
    geometry: merge([trunk(TORSO, [0.9, 1.455], 0.018, open), ...sleeve(0.62, 0.014)]),
  },
  "garments/placeholder-jacket": {
    color: "#3f5a49",
    geometry: merge([trunk(TORSO, [0.88, 1.475], 0.032, open), ...sleeve(2, 0.028)]),
  },
  "garments/placeholder-trousers": {
    color: "#2f3b57",
    geometry: merge([trunk(TORSO, [0.76, 1.03], 0.009, solid), ...legs(2, 0.009)]),
  },
  "garments/placeholder-shorts": {
    color: "#a8452f",
    geometry: merge([trunk(TORSO, [0.76, 1.03], 0.009, solid), ...legs(0.62, 0.014)]),
  },
  "garments/placeholder-dress": {
    color: "#7a2f4b",
    geometry: merge([trunk(DRESS, [0.52, 1.445], 0.014, open)]),
  },
};

const THUMBNAIL_PATHS = {
  "garments/placeholder-tee": "M36 22 L46 28 L54 28 L64 22 L84 36 L76 50 L68 45 L68 80 L32 80 L32 45 L24 50 L16 36 Z",
  "garments/placeholder-jacket": "M36 18 L46 24 L54 24 L64 18 L78 28 L88 72 L76 75 L69 46 L69 82 L31 82 L31 46 L24 75 L12 72 L22 28 Z",
  "garments/placeholder-trousers": "M33 14 L67 14 L73 88 L55 88 L50 38 L45 88 L27 88 Z",
  "garments/placeholder-shorts": "M31 28 L69 28 L77 70 L54 70 L50 50 L46 70 L23 70 Z",
  "garments/placeholder-dress": "M38 14 L45 20 L55 20 L62 14 L66 42 L82 88 L18 88 L34 42 Z",
};

// ---------- Output ----------

async function toGlb(name, { color, geometry }) {
  const doc = new Document();
  const buffer = doc.createBuffer();
  const accessor = (type, array) => doc.createAccessor().setType(type).setArray(array).setBuffer(buffer);
  const material = doc
    .createMaterial(name)
    .setBaseColorFactor([...new Color(color).toArray(), 1]) // three converts the hex value to linear, as glTF expects
    .setMetallicFactor(0)
    .setRoughnessFactor(0.82)
    .setDoubleSided(name.startsWith("garments/"));
  const primitive = doc
    .createPrimitive()
    .setMaterial(material)
    .setAttribute("POSITION", accessor("VEC3", geometry.getAttribute("position").array))
    .setAttribute("NORMAL", accessor("VEC3", geometry.getAttribute("normal").array))
    .setIndices(accessor("SCALAR", new Uint32Array(geometry.getIndex().array)));
  const node = doc.createNode(path.basename(name)).setMesh(doc.createMesh().addPrimitive(primitive));
  doc.getRoot().setDefaultScene(doc.createScene().addChild(node));
  return new NodeIO().writeBinary(doc);
}

function write(relative, contents) {
  const file = path.join(outDir, relative);
  if (existsSync(file) && !force) return console.log(`kept     ${relative}`);
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, contents);
  console.log(`written  ${relative}`);
}

for (const [name, model] of Object.entries(MODELS)) {
  write(`${name}.glb`, await toGlb(name, model));
  const outline = THUMBNAIL_PATHS[name];
  if (outline) {
    write(
      `${name}.svg`,
      `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><path d="${outline}" fill="${model.color}" stroke="${model.color}" stroke-width="3" stroke-linejoin="round"/></svg>\n`,
    );
  }
}
