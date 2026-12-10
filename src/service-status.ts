export const serviceStatusPath = "/api/service-status";

export type ServiceId = "7tv" | "harbor" | "immich" | "mis" | "netbird" | "rss" | "vaultwarden";

export type ServiceStatuses = Partial<Record<ServiceId, {
  healthy: boolean;
  latencyMs: number;
  checkedAt: string;
}>>;

export interface ServiceStatusResponse {
  services: ServiceStatuses;
}
