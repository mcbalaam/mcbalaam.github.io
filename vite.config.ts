import { defineConfig, loadEnv, type Plugin } from "vite";
import { visualizer } from 'rollup-plugin-visualizer'
import preact from "@preact/preset-vite";
import { getServiceStatuses } from "./server/gatus";
import { serviceStatusPath } from "./src/service-status";

function stripRazdorFontFace(): Plugin {
  return {
    name: "strip-razdor-font-face",
    enforce: "pre",
    transform(code, id) {
      if (!id.includes("@mcbalaam/razdor-ui") || !id.endsWith(".css")) return;
      return code.replace(/@font-face\s*\{[^}]*NunitoSans[^}]*\}/g, "");
    },
  };
}

function serviceStatusDevApi(): Plugin {
  return {
    name: "service-status-dev-api",
    configureServer(server) {
      const { mode, envDir } = server.config;
      const { GATUS_URL } = loadEnv(mode, envDir, "GATUS_URL");
      server.middlewares.use(async (request, response, next) => {
        if (request.method !== "GET" || request.url?.split("?", 1)[0] !== serviceStatusPath) {
          return next();
        }

        try {
          const status = await getServiceStatuses(GATUS_URL);
          const body = await status.text();
          response.statusCode = status.status;
          status.headers.forEach((value, name) => response.setHeader(name, value));
          response.end(body);
        } catch (error) {
          next(error);
        }
      });
    },
  };
}

export default defineConfig({
  resolve: {
    dedupe: ["react", "react-dom", "lucide-react"],
  },
  optimizeDeps: { exclude: ["@mcbalaam/razdor-ui"] },
  plugins: [
    stripRazdorFontFace(),
    serviceStatusDevApi(),
    preact(),
    visualizer(),
  ],
  esbuild: {
    drop: ['console', 'debugger'],
  },
  build: {
    rollupOptions: {
      output: {
        manualChunks: (id) => {
          if (
            id.includes("node_modules/react/") ||
            id.includes("node_modules/react-dom/") ||
            id.includes("node_modules/scheduler/")
          ) {
            return "vendor-core";
          }

          if (
            id.includes("node_modules/@supabase/") ||
            id.includes("node_modules/@fingerprintjs/") ||
            id.includes("node_modules/@noble/")
          ) {
            return "vendor-utils";
          }

          if (
            id.includes("node_modules/@mcbalaam/razdor-ui/") ||
            id.includes("node_modules/lucide-react/")
          ) {
            return "vendor-ui";
          }

          if (id.includes("node_modules")) {
            return "vendor-other";
          }
        },
      },
    },
    chunkSizeWarningLimit: 600,
    minify: "terser",
  },
});
