import { devAssets } from "./devAssets"
import { fileURLToPath } from "node:url"
import { resolve } from "node:path"
import react from "@vitejs/plugin-react"
import tailwindcss from "@tailwindcss/vite"
import { defineConfig } from "vite"
import type { Plugin } from "vite"
import { readFile } from "node:fs/promises"

/** Serve the same distributable used by the LAN server, never the local source tree. */
function developmentSkill(): Plugin {
  const directory = process.env.AHC_E2E_SKILL_ROOT ?? fileURLToPath(new URL("../dist/skill/", import.meta.url))
  const names = new Set(["SKILL.md", "ahc.mjs", "ahc-mcp.mjs", "tools.json", "version.json"])
  return {
    name: "local-agent-distribution",
    apply: "serve",
    configureServer(server) {
      server.middlewares.use("/skill", (req, res) => {
        const name = req.url?.split("?")[0]?.slice(1)
        if (!name || !names.has(name) || (req.method !== "GET" && req.method !== "HEAD")) {
          res.statusCode = 404
          res.end()
          return
        }
        void readFile(resolve(directory, name)).then(data => {
          res.setHeader("Content-Type", name.endsWith(".json") ? "application/json" : "text/plain; charset=utf-8")
          res.setHeader("X-Content-Type-Options","nosniff")
          res.setHeader("Cache-Control","no-store")
          res.end(req.method === "HEAD" ? undefined : data)
        }, () => {
          res.statusCode = 404
          res.end("Run npm run build in agent-skill first.")
        })
      })
    }
  }
}

const root = fileURLToPath(new URL(".", import.meta.url))
const backend = process.env.AHC_E2E_BACKEND_URL ?? "http://127.0.0.1:8080"
const frontend = new URL(process.env.AHC_E2E_BASE_URL ?? "http://localhost:5173")
export default defineConfig({
  plugins: [react(), tailwindcss(), devAssets(), developmentSkill()],
  resolve: { alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) } },
  publicDir: false,
  build: { assetsDir: "static" },
  server: {
    port: Number(frontend.port || 5173), strictPort: true,
    fs: { strict: true, allow: [root] },
    proxy: {
      "/api": { target: backend, changeOrigin: false },
      "/assets": { target: backend, changeOrigin: false },
      "/ws": { target: backend.replace(/^http/, "ws"), ws: true, changeOrigin: false }
    }
  }
})
