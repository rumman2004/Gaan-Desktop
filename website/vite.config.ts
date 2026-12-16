import { defineConfig, type Plugin } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import fs from "node:fs";
import path from "node:path";

const REBUILD_SCREENSHOTS_VIRTUAL_ID = "virtual:rebuild-screenshots";
const RESOLVED_VIRTUAL_ID = "\0" + REBUILD_SCREENSHOTS_VIRTUAL_ID;
const IMAGE_EXT_RE = /\.(png|jpe?g|webp|avif)$/i;

function listRebuildScreenshotFiles(dir: string): string[] {
  try {
    if (!fs.existsSync(dir)) return [];
    return fs
      .readdirSync(dir)
      .filter((name) => IMAGE_EXT_RE.test(name))
      .sort((a, b) => a.localeCompare(b));
  } catch {
    return [];
  }
}

function rebuildScreenshotsPlugin(): Plugin {
  const rebuildDir = path.resolve(__dirname, "public/screenshots-rebuild");

  return {
    name: "gaan-rebuild-screenshots",
    resolveId(id) {
      if (id === REBUILD_SCREENSHOTS_VIRTUAL_ID) return RESOLVED_VIRTUAL_ID;
    },
    load(id) {
      if (id === RESOLVED_VIRTUAL_ID) {
        const files = listRebuildScreenshotFiles(rebuildDir);
        return `export default ${JSON.stringify(files)};`;
      }
    },
    configureServer(server) {
      server.watcher.add(rebuildDir);
      const invalidate = (file: string) => {
        if (!file.startsWith(rebuildDir)) return;
        const mod = server.moduleGraph.getModuleById(RESOLVED_VIRTUAL_ID);
        if (mod) {
          server.moduleGraph.invalidateModule(mod);
          server.ws.send({ type: "full-reload" });
        }
      };
      server.watcher.on("add", invalidate);
      server.watcher.on("unlink", invalidate);
    },
  };
}

export default defineConfig({
  plugins: [react(), tailwindcss(), rebuildScreenshotsPlugin()],
  server: {
    port: 5173,
    strictPort: true,
  },
  resolve: {
    dedupe: ["react", "react-dom"],
    alias: {
      "@": path.resolve(__dirname, "src"),
      react: path.resolve(__dirname, "node_modules/react"),
      "react-dom": path.resolve(__dirname, "node_modules/react-dom"),
    },
  },
  css: {
    postcss: {},
  },
});
