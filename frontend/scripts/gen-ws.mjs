import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { generate } from "orval";

const workspace = fileURLToPath(new URL("../", import.meta.url));
const source = await readFile(new URL("../../contract/ws-frames.schema.json", import.meta.url), "utf8");
// Orval expects OpenAPI component references in both $ref and discriminator.mapping.
const schema = JSON.parse(source, (_, value) =>
  typeof value === "string" && value.startsWith("#/$defs/")
    ? value.replace("#/$defs/", "#/components/schemas/")
    : value
);

// Present the two frame roots as responses to the existing Zod generator.
// These in-memory operations never become HTTP routes or part of openapi.json.
const paths = Object.fromEntries(schema.oneOf.map(({ $ref }) => {
  const name = $ref.split("/").at(-1);
  return ["/" + name, { get: {
    operationId: name,
    responses: { 200: { description: name, content: { "application/json": { schema: { $ref } } } } },
  } }];
}));

await generate({
  input: { target: {
    openapi: "3.1.0",
    info: { title: "WebSocket frames", version: "1" },
    paths,
    components: { schemas: schema.$defs },
  } },
  output: {
    target: "./src/generated/ws/validators.ts",
    schemas: "./src/generated/ws/models",
    client: "zod",
    clean: true,
  },
}, workspace);
