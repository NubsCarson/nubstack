import fs from "node:fs";
import path from "node:path";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import vibelang from "vibelang-vite";
import { defineConfig, type Connect, type Plugin } from "vite";

const SKILL_FILE = path.resolve(import.meta.dirname, "../../skills/nubstack/SKILL.md");
const SKILL_PATHS = new Set(["/SKILL.md", "/.well-known/agent-skills/nubstack/SKILL.md"]);

function readSkillMarkdown(): string {
  return fs.readFileSync(SKILL_FILE, "utf8");
}

function attachSkillMiddleware(middlewares: Connect.Server): void {
  middlewares.use((req, res, next) => {
    const rawUrl = req.url ?? "";
    const pathname = rawUrl.split("?")[0] ?? "";
    if (req.method === "GET" && SKILL_PATHS.has(pathname)) {
      res.statusCode = 200;
      res.setHeader("Content-Type", "text/markdown; charset=utf-8");
      res.setHeader("Cache-Control", "no-cache");
      res.end(readSkillMarkdown());
      return;
    }
    next();
  });
}

function serveNubStackSkill(): Plugin {
  return {
    name: "nubstack-skill-endpoints",
    configureServer(server) {
      attachSkillMiddleware(server.middlewares);
    },
    configurePreviewServer(server) {
      attachSkillMiddleware(server.middlewares);
    },
    generateBundle() {
      const source = readSkillMarkdown();
      this.emitFile({ type: "asset", fileName: "SKILL.md", source });
      this.emitFile({ type: "asset", fileName: ".well-known/agent-skills/nubstack/SKILL.md", source });
    },
  };
}

export default defineConfig({
  plugins: [serveNubStackSkill(), vibelang(), react(), tailwindcss()],
});
