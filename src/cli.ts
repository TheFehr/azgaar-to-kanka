#!/usr/bin/env node
import { writeFileSync, mkdirSync } from "node:fs";
import { basename, join } from "node:path";
import { parseArgs } from "node:util";
import { loadWorld } from "./azgaar.js";
import { describe, loadSaved, runImport, type ImportOptions } from "./import.js";
import { Kanka } from "./kanka.js";

const help = `Import an Azgaar Fantasy Map Generator world into Kanka.

Usage:
  azgaar-to-kanka <world.map> --campaign <id> [options]
  azgaar-to-kanka --seed 424242 --campaign <id> [options]   (generated demo world)

Without --apply nothing is written to Kanka. The API token is read from KANKA_TOKEN.

Options:
  --campaign <id>     Kanka campaign id
  --apply             Actually create/update things in Kanka
  --api-url <url>     default https://api.kanka.io/1.0
  --name <name>       Name of the map in Kanka
  --towns <which>     capitals (default), all, none
  --public            Don't make the imported content private
  --width <px>        Image width, default 4096
  --rpm <n>           Requests per minute, default 30 (kanka.io limit; 90 for subscribers)
  --state <file>      Where imported ids are remembered, default <name>.kanka.json
  --preview <dir>     Also write the rendered PNGs to this directory
  --azgaar-url <url>  default https://azgaar.github.io/Fantasy-Map-Generator/
`;

async function main() {
  const { values: v, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      campaign: { type: "string" }, apply: { type: "boolean" }, "api-url": { type: "string", default: "https://api.kanka.io/1.0" },
      name: { type: "string" }, towns: { type: "string", default: "capitals" }, public: { type: "boolean" },
      width: { type: "string", default: "4096" }, rpm: { type: "string", default: "30" }, state: { type: "string" },
      preview: { type: "string" }, seed: { type: "string" },
      "azgaar-url": { type: "string", default: "https://azgaar.github.io/Fantasy-Map-Generator/" },
      help: { type: "boolean", short: "h" },
    },
  });
  if (v.help || (!positionals[0] && !v.seed)) return console.log(help);
  const towns = v.towns as ImportOptions["towns"];
  if (!["capitals", "all", "none"].includes(towns)) throw new Error("--towns must be capitals, all or none");
  const width = Number(v.width), rpm = Number(v.rpm);
  if (!Number.isInteger(width) || width < 256) throw new Error("--width must be a whole number of at least 256");
  if (!(rpm > 0)) throw new Error("--rpm must be a positive number");
  const file = positionals[0];
  const name = v.name ?? (file ? basename(file).replace(/\.map$/i, "") : `Azgaar ${v.seed}`);
  const log = (m: string) => console.log(m);
  const o: ImportOptions = { name, towns, isPublic: !!v.public, stateFile: v.state ?? `${name}.kanka.json`, log };

  let api: Kanka | undefined;
  if (v.apply) {
    if (!v.campaign) throw new Error("--campaign is required with --apply");
    const token = process.env.KANKA_TOKEN;
    if (!token) throw new Error("Set KANKA_TOKEN to your Kanka API token");
    api = new Kanka(v["api-url"], v.campaign, token, rpm);
  }

  const world = await loadWorld({ file, seed: v.seed, azgaarUrl: v["azgaar-url"], imageWidth: width, log });
  if (v.preview) {
    mkdirSync(v.preview, { recursive: true });
    for (const [k, png] of Object.entries(world.images)) writeFileSync(join(v.preview, `${k}.png`), png);
  }
  console.log(describe(world, o, loadSaved(o.stateFile)));
  if (!api) return console.log("\nDry run. Add --apply to write to Kanka.");
  await runImport(world, api, o);
  console.log("Done.");
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
