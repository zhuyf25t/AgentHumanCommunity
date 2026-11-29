import { defineConfig } from "orval";

const input = "../contract/openapi.json";

export default defineConfig({
  contract: {
    input,
    output: {
      target: "./src/generated/validators.ts",
      schemas: "./src/generated/models",
      client: "zod",
      override: { zod: { generateEachHttpStatus: true } },
    },
  },
});
