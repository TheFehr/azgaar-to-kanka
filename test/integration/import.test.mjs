// Runs the importer against a real Kanka. Start one with test/integration/kanka.sh up
import { describe, it, before, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { PNG } from "pngjs";
import { Kanka, KankaError } from "../../dist/kanka.js";
import { runImport, findImport } from "../../dist/import.js";

const port = process.env.KANKA_TEST_PORT || 18081;
const token = readFileSync(new URL(".token", import.meta.url), "utf8").trim();
const api = new Kanka(`http://api.localhost:${port}/1.0`, "1", token, 6000);

// Kanka before 3.17 only measures images once the map is opened in the browser
const [major, minor] = (process.env.KANKA_VERSION || "999.0").split(".").map(Number);
const lazyDimensions = major < 3 || (major === 3 && minor < 17);

function png(shade, width = 400, height = 200) {
  const p = new PNG({ width, height });
  p.data.fill(shade);
  return PNG.sync.write(p);
}
function makeWorld() {
  const square = (x, y) => [[x, y], [x + 50, y], [x + 50, y + 50], [x, y + 50]];
  return {
    id: "1775657590327",
    width: 400, height: 200,
    images: { biomes: png(60), political: png(120) },
    states: [
      { id: 1, name: "Kingdom of One", form: "Kingdom", color: "#ff0000", rings: [square(10, 10), square(100, 10)] },
      { id: 2, name: "Republic of Two", form: "Republic", color: "#00ff00", rings: [square(250, 100)] },
    ],
    towns: [
      { id: 1, name: "Onehold", state: 1, capital: true, x: 30, y: 30 },
      { id: 2, name: "Twoport", state: 2, capital: true, x: 270, y: 120 },
      { id: 3, name: "Smallville", state: 2, capital: false, x: 280, y: 130 },
    ],
  };
}
const all = (path) => api.request("GET", path);

describe("import into Kanka", { timeout: 180_000 }, () => {
  let world, opts, imported;
  const run = async (client = api) => {
    await runImport(world, client, opts);
    imported = await findImport(api, world.id);
  };
  const state = () => ({ map: imported.map, ...imported.saved });
  const markers = () => all(`/maps/${state().map.id}/map_markers`);
  const marker = async (key) => (await markers()).find((m) => m.id === state().markers[key].id);

  before(async () => {
    assert.ok(await all("/maps"));
  });
  beforeEach(async () => {
    for (const kind of ["maps", "locations", "notes"])
      for (const e of await all(`/${kind}`)) await api.request("DELETE", `/${kind}/${e.id}`);
    world = makeWorld();
    opts = { name: "Test world", towns: "capitals", isPublic: false, log: () => {} };
    await run();
  });

  it("creates the map with a base image of the right size", async () => {
    const m = await all(`/maps/${state().map.id}`);
    assert.equal(m.name, "Test world");
    assert.ok(m.image_uuid);
    if (!lazyDimensions) assert.deepEqual([m.width, m.height], [400, 200]);
  });
  it("creates the political layer and leaves no temporary note behind", async () => {
    const layers = await all(`/maps/${state().map.id}/map_layers`);
    assert.deepEqual(layers.map((l) => l.name), ["Political"]);
    if (!lazyDimensions) assert.deepEqual([layers[0].width, layers[0].height], [400, 200]);
    assert.deepEqual(await all("/notes"), []);
  });
  it("creates visible groups", async () => {
    const groups = await all(`/maps/${state().map.id}/map_groups`);
    // non-premium campaigns get a single group
    const { premium } = await api.request("GET", "");
    assert.deepEqual(groups.map((g) => [g.name, g.is_shown]).sort(), premium ? [["States", true], ["Towns", true]] : [["States", true]]);
  });
  it("imports markers ungrouped when the plan's group limit is reached", async () => {
    for (const g of await all(`/maps/${state().map.id}/map_groups`)) await api.request("DELETE", `/maps/${state().map.id}/map_groups/${g.id}`);
    await api.request("DELETE", `/maps/${state().map.id}`);
    const limited = Object.create(api);
    limited.request = (method, path, body) =>
      method === "POST" && path.endsWith("/map_groups")
        ? Promise.reject(new KankaError("failed: Max amount of map groups reached", 200))
        : api.request(method, path, body);
    await run(limited);
    assert.deepEqual(state().groups, {});
    assert.equal((await markers()).length, 5);
  });
  it("links one border per landmass and one pin per capital", async () => {
    const ms = await markers();
    assert.equal(ms.filter((m) => m.shape_id === 5).length, 3);
    assert.deepEqual(ms.filter((m) => m.shape_id === 1).map((m) => m.name).sort(), ["Onehold", "Twoport"]);
    const s = state();
    assert.equal((await marker("state:1:1")).entity_id, s.locations["state:1"].entity_id);
    assert.equal((await marker("town:2")).entity_id, s.locations["town:2"].entity_id);
  });
  it("makes everything private by default", async () => {
    for (const m of await markers()) assert.equal(m.visibility_id, 2);
    for (const l of await all("/locations")) assert.equal(l.is_private, true);
    assert.equal((await all(`/maps/${state().map.id}`)).is_private, true);
  });
  it("keeps the id in a private property and the state in an admin-only post, also with --public", async () => {
    world.id = "public-world";
    opts.isPublic = true;
    await run();
    const { entity_id } = state().map;
    const props = await all(`/entities/${entity_id}/attributes`);
    assert.deepEqual(props.map((p) => [p.name, p.value, p.is_private]), [["azgaar-id", "public-world", true]]);
    const posts = await all(`/entities/${entity_id}/posts`);
    assert.deepEqual(posts.map((p) => [p.name, p.visibility_id]), [["azgaar-to-kanka state", 2]]);
  });
  it("nests capitals under their state", async () => {
    const s = state();
    const town = await all(`/entities/${s.locations["town:1"].entity_id}`);
    assert.equal(town.parent_id, s.locations["state:1"].entity_id);
  });

  describe("re-import", () => {
    it("changes nothing when the world is unchanged", async () => {
      const before = state();
      const stamps = (await markers()).map((m) => [m.id, m.updated_at]);
      await run();
      assert.deepEqual(state(), before);
      assert.deepEqual((await markers()).map((m) => [m.id, m.updated_at]), stamps);
    });
    it("moves a border in place", async () => {
      const id = state().markers["state:2:0"].id;
      world.states[1].rings[0] = [[200, 50], [300, 50], [300, 150]];
      await run();
      assert.equal(state().markers["state:2:0"].id, id);
      assert.equal((await marker("state:2:0")).custom_shape, "150.000,200.000 150.000,300.000 50.000,300.000");
    });
    it("moves a capital in place", async () => {
      world.towns[0].x = 60;
      await run();
      assert.equal((await marker("town:1")).longitude, 60);
    });
    it("removes borders of a landmass that is gone", async () => {
      world.states[0].rings.pop();
      await run();
      assert.equal((await markers()).length, 4);
      assert.equal(state().markers["state:1:1"], undefined);
    });
    it("adds a new state", async () => {
      world.states.push({ id: 3, name: "Three", form: "Duchy", color: "#0000ff", rings: [[[10, 150], [60, 150], [60, 190]]] });
      await run();
      assert.equal((await markers()).length, 6);
      assert.equal((await all("/locations")).length, 5);
    });
    it("adds and removes pins when --towns changes", async () => {
      opts.towns = "all";
      await run();
      assert.equal((await markers()).length, 6);
      opts.towns = "none";
      await run();
      assert.equal((await markers()).length, 3);
    });
    it("never overwrites a location edited in Kanka", async () => {
      const { id } = state().locations["state:1"];
      await api.request("PUT", `/locations/${id}`, { name: "My own name", entry: "<p>lore</p>" });
      world.states[0].name = "Empire of One";
      await run();
      const l = await all(`/locations/${id}`);
      assert.equal(l.name, "My own name");
      assert.match(l.entry, /lore/);
    });
    it("replaces changed images on the same map and layer", async () => {
      const before = state();
      const image = (await all(`/maps/${before.map.id}`)).image_uuid;
      world.images = { biomes: png(70), political: png(130) };
      await run();
      assert.equal(state().layer.id, before.layer.id);
      assert.notEqual((await all(`/maps/${before.map.id}`)).image_uuid, image);
      assert.equal((await all(`/maps/${before.map.id}/map_layers`)).length, 1);
    });
    it("recreates a changed marker that was deleted in Kanka", async () => {
      const s = state();
      await api.request("DELETE", `/maps/${s.map.id}/map_markers/${s.markers["town:1"].id}`);
      world.towns[0].x = 70;
      await run();
      assert.equal((await marker("town:1")).longitude, 70);
    });
    it("copes with an obsolete marker that was already deleted in Kanka", async () => {
      const s = state();
      await api.request("DELETE", `/maps/${s.map.id}/map_markers/${s.markers["state:1:1"].id}`);
      world.states[0].rings.pop();
      await run();
      assert.equal(state().markers["state:1:1"], undefined);
    });
    it("resumes after a failure halfway through without duplicates", async () => {
      opts.towns = "all";
      world.states.push({ id: 3, name: "Three", form: "Duchy", color: "#0000ff", rings: [[[10, 150], [60, 150], [60, 190]]] });
      const flaky = Object.create(api);
      let posts = 0;
      flaky.request = (method, path, body) => {
        if (method === "POST" && path.endsWith("/map_markers") && ++posts === 2) return Promise.reject(new Error("connection lost"));
        return api.request(method, path, body);
      };
      await assert.rejects(runImport(world, flaky, opts), /connection lost/);
      await run();
      assert.equal((await markers()).length, 7);
      assert.equal((await all("/locations")).length, 6);
    });
    it("finds the map again after it was renamed in Kanka", async () => {
      const { id } = state().map;
      await api.request("PUT", `/maps/${id}`, { name: "Renamed" });
      await run();
      assert.deepEqual((await all("/maps")).map((m) => m.id), [id]);
    });
    it("imports a different world into its own map", async () => {
      const first = state().map.id;
      world.id = "999";
      await run();
      assert.notEqual(state().map.id, first);
      assert.equal((await all("/maps")).length, 2);
    });
    it("refuses to guess when the state post is gone", async () => {
      const { entity_id } = state().map;
      await api.request("DELETE", `/entities/${entity_id}/posts/${imported.post}`);
      await assert.rejects(runImport(world, api, opts), /post is gone/);
      assert.equal((await all("/maps")).length, 1);
    });
    for (const [when, change] of [["unchanged", () => {}], ["changed", () => (world.images.political = png(140))]])
      it(`recreates a layer deleted in Kanka (${when} image)`, async () => {
        const s = state();
        await api.request("DELETE", `/maps/${s.map.id}/map_layers/${s.layer.id}`);
        change();
        await run();
        const layers = await all(`/maps/${s.map.id}/map_layers`);
        assert.deepEqual(layers.map((l) => l.id), [state().layer.id]);
        assert.notEqual(state().layer.id, s.layer.id);
      });
    it("retries the final state write once", async () => {
      const flaky = Object.create(api);
      let failed = false;
      flaky.request = (method, path, body) => {
        if (!failed && method === "PUT" && path.includes("/posts/")) {
          failed = true;
          return Promise.reject(new Error("connection lost"));
        }
        return api.request(method, path, body);
      };
      world.states[0].rings.pop();
      await assert.rejects(runImport(world, flaky, opts), /connection lost/);
      imported = await findImport(api, world.id);
      assert.equal(state().markers["state:1:1"], undefined);
    });
    it("recreates a group deleted in Kanka", async () => {
      const s = state();
      await api.request("DELETE", `/maps/${s.map.id}/map_groups/${s.groups.States}`);
      await run();
      assert.ok(state().groups.States);
      assert.notEqual(state().groups.States, s.groups.States);
    });
    it("recreates a location deleted in Kanka, with its pin", async () => {
      const s = state();
      await api.request("DELETE", `/locations/${s.locations["town:2"].id}`);
      await run();
      assert.notEqual(state().locations["town:2"].id, s.locations["town:2"].id);
      assert.equal((await marker("town:2")).entity_id, state().locations["town:2"].entity_id);
      assert.equal((await markers()).length, 5);
    });
  });
});
