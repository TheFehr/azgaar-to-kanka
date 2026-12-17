// Full run: real Azgaar, real browser, real Kanka. Needs test/integration/kanka.sh up.
// Uses the live Azgaar unless AZGAAR_URL points elsewhere (see test/integration/azgaar.sh)
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { Kanka } from "../../dist/kanka.js";
import { findImport } from "../../dist/import.js";

const port = process.env.KANKA_TEST_PORT || 18081;
const api = `http://api.localhost:${port}/1.0`;
const token = readFileSync(new URL("../integration/.token", import.meta.url), "utf8").trim();

test("imports a generated world end to end", { timeout: 300_000 }, async () => {
  execFileSync(process.execPath, [
    fileURLToPath(new URL("../../dist/cli.js", import.meta.url)),
    "--seed", "424242", "--campaign", "1", "--api-url", api, "--rpm", "6000", "--width", "1200", "--apply",
    ...(process.env.AZGAAR_URL ? ["--azgaar-url", process.env.AZGAAR_URL] : []),
  ], { stdio: "inherit", env: { ...process.env, KANKA_TOKEN: token } });
  const { map: ref, saved } = await findImport(new Kanka(api, "1", token, 6000), "seed:424242");
  const get = async (path) => {
    const res = await fetch(`${api}/campaigns/1${path}`, { headers: { Authorization: `Bearer ${token}`, Accept: "application/json" } });
    assert.equal(res.status, 200);
    return (await res.json()).data;
  };
  const map = await get(`/maps/${ref.id}`);
  assert.ok(map.image_uuid);
  // Kanka before 3.17 only measures images once the map is opened in the browser
  if (map.width !== null || !/^3\.(\d|1[0-6])$/.test(process.env.KANKA_VERSION ?? "")) assert.deepEqual([map.width, map.height], [1200, 600]);
  assert.equal(map.layers.length, 1);
  assert.ok(Object.keys(saved.markers).some((k) => k.startsWith("state:")));
  assert.ok(Object.keys(saved.markers).some((k) => k.startsWith("town:")));
});
