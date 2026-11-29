import { defineConfig } from "orval";

const input = "../contract/openapi.json";

export default defineConfig({
  contract: {
    input: { target: input, override: { transformer: "./scripts/gen-ws.mjs" } },
    hooks: { afterAllFilesWrite: { command: "node ./scripts/gen-ws.mjs --finish-http", injectGeneratedDirsAndFiles: false } },
    output: {
      target: "./src/generated/validators.ts",
      schemas: "./src/generated/models",
      client: "zod",
      override: { zod: { generateEachHttpStatus: true } },
    },
  },
});
