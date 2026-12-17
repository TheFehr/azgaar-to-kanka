import { existsSync, readFileSync } from "node:fs";
import { chromium, type Browser, type Page } from "playwright-core";
import { PNG } from "pngjs";
import { outerRings, type Point } from "./geometry.js";

export interface State {
  id: number;
  name: string;
  form: string;
  color: string;
  rings: Point[][];
}
export interface Town {
  id: number;
  name: string;
  state: number;
  capital: boolean;
  x: number;
  y: number;
}
export interface World {
  /** Stays the same across edits and re-saves of one Azgaar world */
  id: string;
  width: number;
  height: number;
  states: State[];
  towns: Town[];
  images: { biomes: Buffer; political: Buffer };
}

export interface LoadOptions {
  file?: string;
  seed?: string;
  azgaarUrl: string;
  imageWidth: number;
  log: (msg: string) => void;
}

export function worldId(o: { file?: string; seed?: string }): string {
  if (!o.file) return `seed:${o.seed}`;
  // version|license|date|seed|width|height|mapId
  const header = readFileSync(o.file, "utf8").split(/\r?\n/, 1)[0].split("|");
  if (!(Number(header[4]) > 0)) throw new Error(`${o.file} does not look like an Azgaar .map file`);
  return header[6] || `seed:${header[3]}:${header[4]}x${header[5]}`;
}

async function launch(): Promise<Browser> {
  const executablePath = process.env.A2K_CHROMIUM || undefined;
  if (executablePath && !existsSync(executablePath)) throw new Error(`A2K_CHROMIUM not found: ${executablePath}`);
  try {
    return await chromium.launch({ executablePath });
  } catch (e) {
    throw new Error(`Could not start Chromium. Run "npx playwright-core install chromium" or set A2K_CHROMIUM.\n${e}`);
  }
}

async function open(page: Page, o: LoadOptions) {
  const url = new URL(o.azgaarUrl);
  url.searchParams.set("seed", o.seed ?? "1");
  // With a file, start from an oddly sized throwaway map so we can tell when the file has replaced it
  url.searchParams.set("width", o.file ? "801" : "1600");
  url.searchParams.set("height", o.file ? "401" : "800");
  const header = o.file ? readFileSync(o.file, "utf8").split(/\r?\n/, 1)[0].split("|") : [];
  if (o.file && !(Number(header[4]) > 0)) throw new Error(`${o.file} does not look like an Azgaar .map file`);
  await page.goto(url.href, { timeout: 120_000 });
  const ready = () =>
    page.waitForFunction("window.pack?.states?.length > 0 && document.querySelector('#oceanBase')", undefined, { timeout: 120_000 });
  await ready();
  if (o.file) {
    await page.locator("#mapToLoad").setInputFiles(o.file);
    await page.waitForFunction((w) => document.querySelector("#oceanBase")?.getAttribute("width") === w, header[4], { timeout: 180_000 });
    await ready();
    await page.waitForTimeout(5000);
  }
  await page.waitForTimeout(3000);
}

async function svgFor(page: Page, preset: string): Promise<string> {
  await page.evaluate((value) => {
    const s = document.querySelector<HTMLSelectElement>("#layersPreset")!;
    s.value = value;
    s.dispatchEvent(new Event("change", { bubbles: true }));
  }, preset);
  await page.waitForTimeout(3000);
  return page.evaluate(() => {
    const c = document.querySelector("#map")!.cloneNode(true) as SVGElement;
    const base = c.querySelector("#oceanBase")!;
    c.setAttribute("width", "100%");
    c.setAttribute("height", "100%");
    c.setAttribute("viewBox", `0 0 ${base.getAttribute("width")} ${base.getAttribute("height")}`);
    c.querySelector("#viewbox")?.removeAttribute("transform");
    // Azgaar applies this mask from its stylesheet, which does not travel with the SVG
    c.querySelector("#landmass")?.setAttribute("mask", "url(#land)");
    for (const e of c.querySelectorAll("image, use")) {
      const h = e.getAttribute("href");
      if (h && !h.startsWith("#") && !h.startsWith("data:")) e.setAttribute("href", new URL(h, location.href).href);
    }
    return c.outerHTML;
  });
}

const hide = [
  "labels", "burgLabels", "icons", "markers", "scaleBar", "legend", "armies", "emblems", "ruler",
].map((id) => `#${id}`).join(",");
const unfilled = [
  "#statesHalo", "#borders", "#routes", "#coastline",
].flatMap((s) => [s, `${s} *`]).concat("#lakes .outline", "#provincesBody path[id*=gap]", "#statesBody path[id*=gap]").join(",");

async function rasterize(browser: Browser, svg: string, width: number, height: number, azgaarUrl: string): Promise<Buffer> {
  const origin = new URL(azgaarUrl).origin;
  const tile = 2048;
  // JavaScript off and a strict CSP: the SVG contains text from the user's map file
  const ctx = await browser.newContext({ javaScriptEnabled: false, viewport: { width: Math.min(tile, width), height: Math.min(tile, height) } });
  const page = await ctx.newPage();
  const out = new PNG({ width, height });
  try {
    for (let y = 0; y < height; y += tile) {
      for (let x = 0; x < width; x += tile) {
        await page.setContent(
          `<!DOCTYPE html><meta charset=utf-8><meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src ${origin} data:; style-src 'unsafe-inline'">` +
          `<style>html,body{margin:0;overflow:hidden}#wrap{position:absolute;left:${-x}px;top:${-y}px;width:${width}px;height:${height}px}#map{display:block}${hide}{display:none!important}${unfilled}{fill:none!important}</style>` +
          `<div id=wrap>${svg}</div>`, { waitUntil: "load" });
        const part = PNG.sync.read(await page.screenshot({ timeout: 120_000 }));
        PNG.bitblt(part, out, 0, 0, Math.min(part.width, width - x), Math.min(part.height, height - y), x, y);
      }
    }
  } finally {
    await ctx.close();
  }
  return PNG.sync.write(out, { colorType: 2 });
}

export async function loadWorld(o: LoadOptions): Promise<World> {
  const browser = await launch();
  try {
    const page = await browser.newPage({ viewport: { width: 1600, height: 800 }, serviceWorkers: "block" });
    page.on("dialog", (d) => void d.accept());
    o.log("Loading Azgaar");
    await open(page, o);
    const raw = await page.evaluate(() => {
      const p = (window as any).pack;
      const base = document.querySelector("#oceanBase")!;
      return {
        width: Number(base.getAttribute("width")),
        height: Number(base.getAttribute("height")),
        v: Array.from(p.cells.v as ArrayLike<ArrayLike<number>>, (a) => Array.from(a)),
        owner: Array.from(p.cells.state as ArrayLike<number>),
        points: Array.from(p.vertices.p as ArrayLike<[number, number]>, (q) => [q[0], q[1]] as [number, number]),
        states: p.states.filter((s: any) => s.i > 0 && !s.removed).map((s: any) => ({ id: s.i, name: s.fullName || s.name, form: s.formName || s.form || "", color: /^#[0-9a-f]{6}$/i.test(s.color) ? s.color : "#888888" })),
        towns: p.burgs.filter((b: any) => b.i > 0 && !b.removed).map((b: any) => ({ id: b.i, name: b.name, state: b.state, capital: !!b.capital, x: b.x, y: b.y })),
      };
    });
    const imgW = o.imageWidth;
    const imgH = Math.round((imgW * raw.height) / raw.width);
    const images = {} as World["images"];
    for (const preset of ["biomes", "political"] as const) {
      o.log(`Rendering ${preset} (${imgW}x${imgH})`);
      images[preset] = await rasterize(browser, await svgFor(page, preset), imgW, imgH, o.azgaarUrl);
    }
    const minArea = (raw.width * raw.height) / 200_000;
    return {
      id: worldId(o),
      width: imgW,
      height: imgH,
      images,
      states: raw.states.map((s: any) => ({
        ...s,
        rings: outerRings(raw, s.id, minArea).map((r) => r.map(([x, y]) => [(x * imgW) / raw.width, (y * imgH) / raw.height] as Point)),
      })),
      towns: raw.towns.map((t: Town) => ({ ...t, x: (t.x * imgW) / raw.width, y: (t.y * imgH) / raw.height })),
    };
  } finally {
    await browser.close();
  }
}
