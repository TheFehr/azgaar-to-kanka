// Records what CI tested, for the README. Writes into a checkout of the badges branch:
//   node test/integration/record.mjs <dir> '<Kanka versions as JSON>' [--pinned] [--release]
// --pinned: the run used the Azgaar version from package.json, not the live site
// --release: the tested commit is a released version, so it gets a row in the table
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const [dir, kankaJson, ...flags] = process.argv.slice(2);
const kanka = JSON.parse(kankaJson);
const { version, azgaarVersion } = JSON.parse(readFileSync(new URL("../../package.json", import.meta.url), "utf8"));

const badge = (file, label, message) =>
  writeFileSync(join(dir, file), JSON.stringify({ schemaVersion: 1, label, message, color: "brightgreen" }, null, 2) + "\n");

badge("kanka.json", "tested with Kanka CE", kanka.join(" · "));
if (flags.includes("--pinned")) badge("azgaar.json", "tested with Azgaar", azgaarVersion);

const table = join(dir, "tested-versions.md");
const head = `# Tested versions

What each release of azgaar-to-kanka was tested with. Updated by CI, newest first.

| azgaar-to-kanka | Azgaar | Kanka CE | Tested on |
| :-- | :-- | :-- | :-- |
`;
const rows = existsSync(table) ? readFileSync(table, "utf8").split("\n").filter((l) => /^\| \d/.test(l)) : [];
// The release workflow skips a release whose version no longer matches Azgaar's major.minor
const minor = (v) => v.split(".", 2).join(".");
const released = flags.includes("--release") && minor(version) === minor(azgaarVersion);
if (flags.includes("--pinned") && released && !rows.some((r) => r.startsWith(`| ${version} |`))) {
  rows.unshift(`| ${version} | ${azgaarVersion} | ${kanka.join(", ")} | ${new Date().toISOString().slice(0, 10)} |`);
}
writeFileSync(table, head + rows.map((r) => r + "\n").join(""));
