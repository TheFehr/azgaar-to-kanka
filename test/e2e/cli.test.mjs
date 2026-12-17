// Full run: real Azgaar, real browser, real Kanka. Needs network and test/integration/kanka.sh up
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const port = process.env.KANKA_TEST_PORT || 18081;
const api = `http://api.localhost:${port}/1.0`;
const token = readFileSync(new URL("../integration/.token", import.meta.url), "utf8").trim();

test("imports a generated world end to end", { timeout: 300_000 }, async () => {
  const stateFile = join(mkdtempSync(join(tmpdir(), "a2k-e2e-")), "state.json");
  execFileSync(process.execPath, [
    new URL("../../dist/cli.js", import.meta.url).pathname,
    "--seed", "424242", "--campaign", "1", "--api-url", api, "--rpm", "6000", "--width", "1200", "--state", stateFile, "--apply",
  ], { stdio: "inherit", env: { ...process.env, KANKA_TOKEN: token } });
  const saved = JSON.parse(readFileSync(stateFile, "utf8"));
  const get = async (path) => {
    const res = await fetch(`${api}/campaigns/1${path}`, { headers: { Authorization: `Bearer ${token}`, Accept: "application/json" } });
    assert.equal(res.status, 200);
    return (await res.json()).data;
  };
  const map = await get(`/maps/${saved.map.id}`);
  assert.ok(map.image_uuid);
  // Kanka before 3.17 only measures images once the map is opened in the browser
  if (map.width !== null || !/^3\.(\d|1[0-6])$/.test(process.env.KANKA_VERSION ?? "")) assert.deepEqual([map.width, map.height], [1200, 600]);
  assert.equal(map.layers.length, 1);
  assert.ok(Object.keys(saved.markers).some((k) => k.startsWith("state:")));
  assert.ok(Object.keys(saved.markers).some((k) => k.startsWith("town:")));
});
