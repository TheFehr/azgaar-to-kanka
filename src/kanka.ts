export class KankaError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
  }
}

export class Kanka {
  private nextSlot = 0;
  readonly base: string;

  constructor(apiUrl: string, campaign: string, private token: string, private rpm: number) {
    const u = new URL(apiUrl);
    const local = u.hostname === "localhost" || u.hostname === "127.0.0.1" || u.hostname.endsWith(".localhost");
    if (u.protocol !== "https:" && !local) throw new Error("Refusing to send the API token over plain HTTP. Use an https:// --api-url.");
    this.base = `${u.href.replace(/\/+$/, "")}/campaigns/${encodeURIComponent(campaign)}`;
  }

  async request(method: string, path: string, body?: object | FormData): Promise<any> {
    return (await this.send(method, path, body))?.data;
  }

  /** All items of a paginated list endpoint. */
  async list(path: string): Promise<any[]> {
    const out: any[] = [];
    for (let page = 1; ; page++) {
      const json = await this.send("GET", `${path}${path.includes("?") ? "&" : "?"}page=${page}`);
      out.push(...json.data);
      if (!(page < json.meta?.last_page)) return out;
    }
  }

  private async send(method: string, path: string, body?: object | FormData): Promise<any> {
    for (let attempt = 0; ; attempt++) {
      const wait = this.nextSlot - Date.now();
      if (wait > 0) await new Promise((r) => setTimeout(r, wait));
      this.nextSlot = Date.now() + 60_000 / this.rpm;
      const form = body instanceof FormData;
      const res = await fetch(this.base + path, {
        method,
        redirect: "error",
        headers: { Authorization: `Bearer ${this.token}`, Accept: "application/json", ...(body && !form ? { "Content-Type": "application/json" } : {}) },
        body: form ? body : body ? JSON.stringify(body) : undefined,
      });
      if (res.status === 429 && attempt < 5) {
        const s = Number(res.headers.get("retry-after")) || 30;
        this.nextSlot = Date.now() + s * 1000;
        continue;
      }
      const text = await res.text();
      if (!res.ok) throw new KankaError(`${method} ${path} failed with ${res.status}: ${text.slice(0, 500)}`, res.status);
      if (!text) return null;
      // Kanka reports some failures, such as plan limits, as 200 with an error field
      const json = JSON.parse(text);
      if (json.error && json.data === undefined) throw new KankaError(`${method} ${path} failed: ${json.error}`, res.status);
      return json;
    }
  }

  async uploadImage(entityId: number, png: Buffer): Promise<string> {
    const form = new FormData();
    form.set("file", new Blob([new Uint8Array(png)], { type: "image/png" }), "map.png");
    const data = await this.request("POST", `/entities/${entityId}/image`, form);
    return data.image.uuid;
  }

  /** Kanka has no direct upload for layer images: put the file in the gallery through a temporary private note. */
  async galleryImage(png: Buffer, warn: (msg: string) => void = console.warn): Promise<string> {
    const note = await this.request("POST", "/notes", { name: "azgaar-to-kanka upload (safe to delete)", is_private: true });
    try {
      return await this.uploadImage(note.entity_id, png);
    } finally {
      // Must not replace the upload's own result or error
      await this.request("DELETE", `/notes/${note.id}`).catch((e) =>
        warn(`Could not delete the temporary note ${note.id}, you can delete it in Kanka: ${e instanceof Error ? e.message : e}`));
    }
  }
}
