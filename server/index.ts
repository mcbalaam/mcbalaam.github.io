import { serviceStatusPath } from "../src/service-status";
import { getServiceStatuses } from "./gatus";

const dist = `${import.meta.dir}/../dist`;
const files = new Set(new Bun.Glob("**/*").scanSync({ cwd: dist, onlyFiles: true }));
if (!files.has("index.html")) throw new Error("dist/index.html not found; build the site first");

const assets = new Map<string, { file: Bun.BunFile; brotli?: Bun.BunFile }>();
for (const path of files) {
  if (path.endsWith(".br")) continue;
  assets.set(`/${path}`, {
    file: Bun.file(`${dist}/${path}`),
    brotli: files.has(`${path}.br`) ? Bun.file(`${dist}/${path}.br`) : undefined,
  });
}

function acceptsBrotli(header: string | null): boolean {
  if (!header) return false;
  let wildcard = false;
  for (const token of header.split(",")) {
    const [coding, option] = token.toLowerCase().split(";", 2);
    const name = coding?.trim();
    if (name !== "br" && name !== "*") continue;
    const accepted = option === undefined || Number(option.trim().replace(/^q\s*=\s*/, "")) > 0;
    if (name === "br") return accepted;
    wildcard = accepted;
  }
  return wildcard;
}

Bun.serve({
  hostname: "0.0.0.0",
  port: Number(process.env.PORT ?? 3001),
  routes: {
    [serviceStatusPath]: { GET: () => getServiceStatuses(process.env.GATUS_URL) },
  },
  fetch(request) {
    if (request.method !== "GET" && request.method !== "HEAD") {
      return new Response(null, { status: 405, headers: { Allow: "GET, HEAD" } });
    }
    const { pathname } = new URL(request.url);
    const asset = assets.get(pathname === "/" ? "/index.html" : pathname);
    if (!asset) return new Response(null, { status: 404 });

    const brotli = asset.brotli && acceptsBrotli(request.headers.get("Accept-Encoding")) ? asset.brotli : undefined;
    const body = brotli ?? asset.file;
    const headers = new Headers({ "Content-Type": asset.file.type, "Content-Length": String(body.size) });
    if (asset.brotli) headers.set("Vary", "Accept-Encoding");
    if (brotli) headers.set("Content-Encoding", "br");
    return new Response(request.method === "HEAD" ? null : body, { headers });
  },
});
