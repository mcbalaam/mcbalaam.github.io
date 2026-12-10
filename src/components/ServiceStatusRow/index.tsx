import { useEffect, useState } from "preact/hooks";
import {
	serviceStatusPath,
	type ServiceId,
	type ServiceStatuses,
	type ServiceStatusResponse,
} from "../../service-status";
import { useT } from "../../translate";
import "./styles.css";
import { Button } from "@mcbalaam/razdor-ui";
import { ArrowUpRight } from "lucide-react";

const icons: Record<ServiceId | "gatus", { name: string; icon: string }> = {
	"7tv": { name: "mis-fortune-proxy", icon: "/images/7tv.webp" },
	harbor: { name: "Harbor", icon: "/images/harbor.webp" },
	immich: { name: "Immich", icon: "/images/immich.webp" },
	mis: { name: "mis-fortune", icon: "/images/mis-fortune.webp" },
	netbird: { name: "NetBird Management", icon: "/images/netbird.webp" },
	rss: { name: "pico-rss", icon: "/images/pico.webp" },
	vaultwarden: { name: "Vaultwarden", icon: "/images/vaultwarden-light.webp" },
	gatus: { name: "Gatus", icon: "/images/gatus.webp" },
};

export function useServiceStatuses(): ServiceStatuses | null {
	const [statuses, setStatuses] = useState<ServiceStatuses | null>(null);

	useEffect(() => {
		const controller = new AbortController();
		void (async () => {
			try {
				const response = await fetch(serviceStatusPath, {
					signal: controller.signal,
				});
				if (!response.ok) throw new Error(`HTTP ${response.status}`);
				const { services }: ServiceStatusResponse = await response.json();
				if (!controller.signal.aborted) setStatuses(services);
			} catch {
				if (!controller.signal.aborted) setStatuses({});
			}
		})();
		return () => controller.abort();
	}, []);

	return statuses;
}

export default function ServiceStatusRow({
	statuses,
	locale,
}: {
	statuses: ServiceStatuses | null;
	locale: string;
}) {
	const t = useT();
	const hasStatuses = statuses !== null && Object.keys(statuses).length > 0;
	return (
		<ul className="service-status-row" aria-label={t("serviceStatus.label")}>
			{(Object.keys(icons) as (keyof typeof icons)[]).map((id) => {
				const { name, icon } = icons[id];
				const tooltipId = `service-status-${id}`;
				const check = id === "gatus" ? undefined : statuses?.[id];
				const latency = check?.latencyMs;
				const speed =
					latency === undefined
						? undefined
						: latency <= 150
							? "fast"
							: latency <= 750
								? "medium"
								: "slow";

				return (
					<li key={id} className="service-status-item">
						<span
							className="service-status-icon"
							tabIndex={0}
							role="img"
							aria-label={name}
							aria-describedby={tooltipId}
						>
							<img src={icon} alt="" width={24} height={24} />
						</span>
						<span
							className="service-status-tooltip"
							id={tooltipId}
							role="tooltip"
						>
							<strong aria-hidden="true">{name}</strong>
							{latency !== undefined ? (
								<span data-latency={speed}>
									{latency.toLocaleString(locale, { maximumFractionDigits: 1 })}
									{t("serviceStatus.milliseconds")}
								</span>
							) : id === "gatus" && hasStatuses ? (
								<span data-latency="fast">
									-1{t("serviceStatus.milliseconds")}
								</span>
							) : (
								t(
									statuses === null
										? "serviceStatus.loading"
										: "serviceStatus.noData",
								)
							)}
							{check && !check.healthy && (
								<>
									<br />
									{t("serviceStatus.unhealthy")}
								</>
							)}
						</span>
					</li>
				);
			})}
			<Button
				onClick={() =>
					window.open(
						"https://github.com/mcbalaam/the-cycle-of-life",
						"_blank",
						"noopener,noreferrer",
					)
				}
				fill
			>
				{t("page.terraform")} <ArrowUpRight size={12} />
			</Button>
		</ul>
	);
}
