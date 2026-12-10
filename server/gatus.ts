import type { ServiceId, ServiceStatusResponse } from "../src/service-status";

const publicServices: Partial<Record<string, ServiceId>> = {
  "7TV (public)": "7tv",
  "Harbor (public)": "harbor",
  "Immich (public)": "immich",
  "MIS (public)": "mis",
  "NetBird dashboard (public)": "netbird",
  "RSS (public)": "rss",
  "Vaultwarden (public)": "vaultwarden",
};

interface GatusCheck {
  duration: number;
  success: boolean;
  timestamp: string;
}

interface GatusEndpoint {
  group: string;
  name: string;
  results?: GatusCheck[];
}

function latestCheck(checks?: GatusCheck[]): GatusCheck | undefined {
  let latest: GatusCheck | undefined;
  let time = -Infinity;
  for (const check of checks ?? []) {
    const checkedAt = Date.parse(check.timestamp);
    if (checkedAt > time) {
      time = checkedAt;
      latest = check;
    }
  }
  return latest;
}

export async function getServiceStatuses(baseUrl: string | undefined): Promise<Response> {
  const body: ServiceStatusResponse = { services: {} };
  const headers = { "Cache-Control": "no-store" };
  const gatusUrl = baseUrl?.trim();
  if (!gatusUrl) return Response.json(body, { status: 503, headers });

  try {
    const url = new URL(
      "/api/v1/endpoints/statuses?group=public&page=1&pageSize=50",
      gatusUrl,
    );
    const response = await fetch(url, { signal: AbortSignal.timeout(3000), redirect: "error" });
    if (!response.ok) throw new Error(`Gatus returned HTTP ${response.status}`);
    const endpoints: GatusEndpoint[] = await response.json();
    if (!Array.isArray(endpoints)) throw new Error("Invalid Gatus response");

    for (const endpoint of endpoints) {
      if (endpoint.group !== "public" || !Object.hasOwn(publicServices, endpoint.name)) continue;
      const id = publicServices[endpoint.name];
      if (!id) continue;
      const last = latestCheck(endpoint.results);
      if (!last || typeof last.success !== "boolean" || !Number.isFinite(last.duration) || last.duration < 0) continue;
      body.services[id] = {
        healthy: last.success,
        latencyMs: last.duration / 1_000_000, // Go time.Duration is in nanoseconds.
        checkedAt: last.timestamp,
      };
    }
    return Response.json(body, { headers });
  } catch (error) {
    console.warn("Could not read Gatus statuses:", error);
    return Response.json({ services: {} } satisfies ServiceStatusResponse, { status: 502, headers });
  }
}
