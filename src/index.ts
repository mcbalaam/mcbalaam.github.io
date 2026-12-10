import { serve } from "bun";
import index from "../index.html";
import { getServiceStatuses } from "../server/gatus";
import { serviceStatusPath } from "./service-status";

serve({
  port: 3001,
  hostname: "127.0.0.1",
  routes: {
    [serviceStatusPath]: { GET: () => getServiceStatuses(process.env.GATUS_URL) },
    "/*": index,
  },

  development: process.env.NODE_ENV !== "production" && {
    hmr: true,
    console: true,
  },
});
