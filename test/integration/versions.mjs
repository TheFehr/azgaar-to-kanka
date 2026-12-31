// Prints the Kanka CE minor versions to test as a JSON array, newest first: kankaVersion from package.json and the
// ones before it. Newer ones arrive as a Renovate PR, so a Kanka release that breaks something only fails that PR.
import { readFileSync } from "node:fs";

const { kankaVersion } = JSON.parse(readFileSync(new URL("../../package.json", import.meta.url), "utf8"));
const count = Number(process.argv[2] || 3);
const repo = "kanka-ce/kanka-ce";
const get = async (url, headers = {}) => {
  const res = await fetch(url, { headers, signal: AbortSignal.timeout(30_000) });
  if (!res.ok) throw new Error(`${url} answered ${res.status}`);
  return res;
};
const { token } = await (await get(`https://ghcr.io/token?scope=repository:${repo}:pull`)).json();
const tags = [];
let url = `https://ghcr.io/v2/${repo}/tags/list?n=1000`;
while (url) {
  const res = await get(url, { Authorization: `Bearer ${token}` });
  tags.push(...((await res.json()).tags ?? []));
  const next = res.headers.get("link")?.match(/<([^>]+)>;\s*rel="next"/)?.[1];
  url = next ? new URL(next, "https://ghcr.io").href : null;
}
const [major, minor] = kankaVersion.split(".").map(Number);
const versions = [...new Set(tags.filter((t) => /^\d+\.\d+$/.test(t)))]
  .map((t) => t.split(".").map(Number))
  .filter((v) => v[0] < major || (v[0] === major && v[1] <= minor))
  .sort((a, b) => b[0] - a[0] || b[1] - a[1])
  .slice(0, count)
  .map((v) => v.join("."));
if (versions[0] !== kankaVersion) throw new Error(`Kanka CE ${kankaVersion} not found`);
console.log(JSON.stringify(versions));
