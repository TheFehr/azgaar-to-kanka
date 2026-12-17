// Prints the newest Kanka CE minor versions as a JSON array, newest first.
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
const versions = [...new Set(tags.filter((t) => /^\d+\.\d+$/.test(t)))]
  .map((t) => t.split(".").map(Number))
  .sort((a, b) => b[0] - a[0] || b[1] - a[1])
  .slice(0, count)
  .map((v) => v.join("."));
if (versions.length === 0) throw new Error("no version tags found");
console.log(JSON.stringify(versions));
