import { createHash } from "node:crypto";
import type { World } from "./azgaar.js";
import { KankaError, type Kanka } from "./kanka.js";

const notFound = (e: unknown) => {
  if (e instanceof KankaError && e.status === 404) return null;
  throw e;
};

type Ref = { id: number; entity_id: number };
interface Saved {
  base?: string;
  layer?: { id: number; hash: string };
  groups: Record<string, number>;
  locations: Record<string, Ref>;
  markers: Record<string, { id: number; hash: string }>;
}
export interface ImportOptions {
  name: string;
  towns: "capitals" | "all" | "none";
  isPublic: boolean;
  log: (msg: string) => void;
}

const sha = (x: Buffer | string) => createHash("sha256").update(x).digest("hex");
const n = (x: number) => Math.round(x * 1000) / 1000;

export function markersFor(world: World, towns: ImportOptions["towns"]) {
  const out: { key: string; owner: string; group: string; body: Record<string, unknown> }[] = [];
  // Kanka's origin is bottom-left, coordinates are written lat,lng
  for (const s of world.states)
    s.rings.forEach((ring, k) => {
      const pts = ring.map(([x, y]) => [n(world.height - y), n(x)]);
      out.push({ key: `state:${s.id}:${k}`, owner: `state:${s.id}`, group: "States", body: {
        name: s.name, shape_id: 5, icon: 1, colour: s.color, opacity: 25,
        custom_shape: pts.map((p) => p.map((v) => v.toFixed(3)).join(",")).join(" "),
        latitude: pts[0][0], longitude: pts[0][1],
      }});
    });
  for (const t of world.towns) {
    if (towns === "none" || (towns === "capitals" && !t.capital)) continue;
    out.push({ key: `town:${t.id}`, owner: `town:${t.id}`, group: "Towns", body: {
      name: t.name, shape_id: 1, icon: 1, latitude: n(world.height - t.y), longitude: n(t.x),
    }});
  }
  return out;
}

const ID_PROPERTY = "azgaar-id";
const STATE_POST = "azgaar-to-kanka state";

export interface Existing {
  map: Ref;
  post: number;
  saved: Saved;
}

/** The earlier import of this world into the campaign, if there is one. */
export async function findImport(api: Kanka, worldId: string): Promise<Existing | null> {
  const maps = (await api.list("/maps?related=1")).filter((m) =>
    m.attributes?.some((a: any) => a.name === ID_PROPERTY && a.value === worldId));
  if (!maps.length) return null;
  if (maps.length > 1)
    throw new Error(`Several maps have the property ${ID_PROPERTY} = ${worldId} (ids ${maps.map((m) => m.id).join(", ")}). Remove it from all but the one to update.`);
  const { id, entity_id } = maps[0];
  const post = (await api.list(`/entities/${entity_id}/posts`)).find((p) => p.name === STATE_POST);
  if (!post)
    throw new Error(`Map ${id} was imported from this world, but its "${STATE_POST}" post is gone. Restore the post, or remove the map's ${ID_PROPERTY} property to import into a new map.`);
  // Kanka wraps the entry in a paragraph
  const saved = JSON.parse(String(post.entry).replace(/^\s*<p>|<\/p>\s*$/g, "")) as Saved;
  return { map: { id, entity_id }, post: post.id, saved };
}

async function createImport(api: Kanka, world: World, o: ImportOptions): Promise<Existing> {
  const m = await api.request("POST", "/maps", { name: o.name, is_private: !o.isPublic });
  const map = { id: m.id, entity_id: m.entity_id };
  const saved: Saved = { groups: {}, locations: {}, markers: {} };
  try {
    const post = await api.request("POST", `/entities/${map.entity_id}/posts`, {
      name: STATE_POST, entry: JSON.stringify(saved), entity_id: map.entity_id, visibility_id: 2,
    });
    await api.request("POST", `/entities/${map.entity_id}/attributes`, {
      name: ID_PROPERTY, value: world.id, entity_id: map.entity_id, is_private: true,
    });
    o.log(`Created map "${o.name}"`);
    return { map, post: post.id, saved };
  } catch (e) {
    // Without both, a later run could not find this map again
    await api.request("DELETE", `/maps/${map.id}`).catch(() => {});
    throw e;
  }
}

export function describe(world: World, o: ImportOptions, existing: Existing | null): string {
  const saved: Saved = existing?.saved ?? { groups: {}, locations: {}, markers: {} };
  const markers = markersFor(world, o.towns);
  const owners = new Set(markers.map((m) => m.owner));
  const keys = new Set(markers.map((m) => m.key));
  return [
    `Map "${o.name}" (${world.width}x${world.height}) ${existing ? `update (map ${existing.map.id})` : "create"}`,
    `  base layer: biomes, extra layer: Political`,
    `  locations: ${[...owners].filter((k) => !saved.locations[k]).length} to create, ${[...owners].filter((k) => saved.locations[k]).length} existing`,
    `  borders and pins: ${markers.filter((m) => !saved.markers[m.key]).length} to create, ${markers.filter((m) => saved.markers[m.key]).length} existing, ${Object.keys(saved.markers).filter((k) => !keys.has(k)).length} to remove`,
    `  visibility: ${o.isPublic ? "campaign default" : "private (admins only)"}`,
  ].join("\n");
}

export async function runImport(world: World, api: Kanka, o: ImportOptions) {
  const campaign = await api.request("GET", "");
  if (campaign?.premium === false)
    o.log("Warning: this is not a premium campaign. Kanka only shows area markers on premium campaigns, so state borders will be imported but not drawn.");

  const existing = await findImport(api, world.id);
  const { map, post, saved } = existing ?? (await createImport(api, world, o));

  let stored = JSON.stringify(saved);
  let unsaved = 0;
  const flush = async () => {
    const entry = JSON.stringify(saved);
    unsaved = 0;
    if (entry === stored) return;
    await api.request("PUT", `/entities/${map.entity_id}/posts/${post}`, { name: STATE_POST, entry, entity_id: map.entity_id, visibility_id: 2 });
    stored = entry;
  };
  // Every write to the state costs a request, so batch them
  const save = async () => {
    if (++unsaved >= 10) await flush();
  };

  try {
    if (existing) await forgetDeleted(api, map, saved);
    await sync(world, api, o, map, saved, save);
    await flush();
  } catch (e) {
    await flush().catch((f) => o.log(`Could not save the import state: ${f instanceof Error ? f.message : f}`));
    throw e;
  }
  return map;
}

async function forgetDeleted(api: Kanka, map: Ref, saved: Saved) {
  if (saved.layer && !(await api.list(`/maps/${map.id}/map_layers`)).some((l) => l.id === saved.layer!.id)) delete saved.layer;
  if (Object.keys(saved.groups).length) {
    const groups = new Set((await api.list(`/maps/${map.id}/map_groups`)).map((g) => g.id));
    for (const [name, id] of Object.entries(saved.groups)) if (!groups.has(id)) delete saved.groups[name];
  }
  if (Object.keys(saved.locations).length) {
    const locations = new Set((await api.list("/locations")).map((l) => l.id));
    for (const [key, ref] of Object.entries(saved.locations)) if (!locations.has(ref.id)) delete saved.locations[key];
  }
}

async function sync(world: World, api: Kanka, o: ImportOptions, map: Ref, saved: Saved, save: () => Promise<void>) {
  const priv = !o.isPublic;
  const vis = o.isPublic ? 1 : 2;
  if (saved.base !== sha(world.images.biomes)) {
    o.log("Uploading biome map");
    await api.uploadImage(map.entity_id, world.images.biomes);
    if (!saved.base)
      await api.request("PUT", `/maps/${map.id}`, { name: o.name, initial_zoom: -Math.max(0, Math.ceil(Math.log2(world.width / 1600))) });
    saved.base = sha(world.images.biomes);
    await save();
  }
  const polHash = sha(world.images.political);
  if (saved.layer?.hash !== polHash) {
    o.log("Uploading political layer");
    const image_uuid = await api.galleryImage(world.images.political, o.log);
    const body = { name: "Political", map_id: map.id, image_uuid };
    let l = saved.layer
      ? await api.request("PUT", `/maps/${map.id}/map_layers/${saved.layer.id}`, body).catch(notFound)
      : null;
    l ??= await api.request("POST", `/maps/${map.id}/map_layers`, { ...body, visibility_id: vis });
    saved.layer = { id: l.id, hash: polHash };
    await save();
  }

  const markers = markersFor(world, o.towns);
  for (const name of new Set(markers.map((m) => m.group))) {
    if (saved.groups[name]) continue;
    try {
      const g = await api.request("POST", `/maps/${map.id}/map_groups`, { map_id: map.id, name, visibility_id: vis, is_shown: true });
      saved.groups[name] = g.id;
      await save();
    } catch (e) {
      if (!(e instanceof KankaError && /max amount of map groups/i.test(e.message))) throw e;
      o.log(`This campaign's plan has no room for a "${name}" marker group, importing those markers ungrouped`);
    }
  }

  const location = async (key: string): Promise<Ref> => {
    if (saved.locations[key]) return saved.locations[key];
    const [kind, idText] = key.split(":");
    const id = Number(idText);
    let body: Record<string, unknown>;
    if (kind === "state") {
      const s = world.states.find((x) => x.id === id)!;
      body = { name: s.name, type: s.form };
    } else {
      const t = world.towns.find((x) => x.id === id)!;
      const parent = world.states.some((s) => s.id === t.state && s.rings.length) ? (await location(`state:${t.state}`)).entity_id : undefined;
      body = { name: t.name, type: t.capital ? "Capital" : "Town", ...(parent ? { parent_id: parent } : {}) };
    }
    const l = await api.request("POST", "/locations", { ...body, is_private: priv });
    saved.locations[key] = { id: l.id, entity_id: l.entity_id };
    await save();
    return saved.locations[key];
  };

  let done = 0;
  for (const m of markers) {
    const loc = await location(m.owner);
    const body = { ...m.body, map_id: map.id, entity_id: loc.entity_id, group_id: saved.groups[m.group] };
    const hash = sha(JSON.stringify(body));
    const prev = saved.markers[m.key];
    const updated = prev && prev.hash !== hash ? await api.request("PUT", `/maps/${map.id}/map_markers/${prev.id}`, body).catch(notFound) : undefined;
    if (!prev || updated === null) {
      const r = await api.request("POST", `/maps/${map.id}/map_markers`, { ...body, visibility_id: vis });
      saved.markers[m.key] = { id: r.id, hash };
    } else if (updated) {
      prev.hash = hash;
    }
    await save();
    if (++done % 10 === 0 || done === markers.length) o.log(`Borders and pins: ${done}/${markers.length}`);
  }
  const keep = new Set(markers.map((m) => m.key));
  for (const [key, m] of Object.entries(saved.markers)) {
    if (keep.has(key)) continue;
    await api.request("DELETE", `/maps/${map.id}/map_markers/${m.id}`).catch(notFound);
    delete saved.markers[key];
    await save();
  }
}
