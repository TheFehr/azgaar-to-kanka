import { test } from "node:test";
import assert from "node:assert/strict";
import { outerRings } from "../dist/geometry.js";
import { markersFor } from "../dist/import.js";

const points = [];
for (let y = 0; y <= 3; y++) for (let x = 0; x <= 3; x++) points.push([x, y]);
const square = (x, y) => { const i = y * 4 + x; return [i, i + 1, i + 5, i + 4]; };
const all = [0, 1, 2].flatMap((y) => [0, 1, 2].map((x) => square(x, y)));

test("adjacent cells merge into one outline", () => {
  const rings = outerRings({ v: all, owner: Array(9).fill(1), points }, 1);
  assert.equal(rings.length, 1);
  assert.equal(rings[0].length, 12);
});
test("holes are dropped", () => {
  const owner = Array(9).fill(1); owner[4] = 0;
  assert.equal(outerRings({ v: all, owner, points }, 1).length, 1);
});
test("separate landmasses get separate rings", () => {
  const owner = [1, 0, 1, 1, 0, 1, 1, 0, 1];
  assert.equal(outerRings({ v: all, owner, points }, 1).length, 2);
});
test("vertex winding does not matter", () => {
  const v = all.map((c, i) => (i % 2 ? [...c].reverse() : c));
  assert.equal(outerRings({ v, owner: Array(9).fill(1), points }, 1).length, 1);
});
test("small islands are filtered", () => {
  assert.equal(outerRings({ v: all, owner: [1, 0, 0, 0, 0, 0, 0, 0, 0], points }, 1, 2).length, 0);
});

const world = {
  width: 200, height: 100,
  states: [{ id: 1, name: "A", form: "Kingdom", color: "#ff0000", rings: [[[10, 20], [30, 20], [30, 40]]] }],
  towns: [{ id: 1, name: "Cap", state: 1, capital: true, x: 15, y: 25 }, { id: 2, name: "Vill", state: 1, capital: false, x: 25, y: 25 }],
};
test("coordinates are lat,lng from the bottom left", () => {
  const [border, cap] = markersFor(world, "capitals");
  assert.equal(border.body.custom_shape, "80.000,10.000 80.000,30.000 60.000,30.000");
  assert.deepEqual([cap.body.latitude, cap.body.longitude], [75, 15]);
});
test("--towns selects the pins", () => {
  assert.equal(markersFor(world, "none").length, 1);
  assert.equal(markersFor(world, "capitals").length, 2);
  assert.equal(markersFor(world, "all").length, 3);
});
