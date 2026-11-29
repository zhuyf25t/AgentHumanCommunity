import { readFileSync } from "node:fs";
import { readFile, readdir, writeFile } from "node:fs/promises";
import { fileURLToPath, pathToFileURL } from "node:url";
import { generate } from "orval";

const workspace = fileURLToPath(new URL("../", import.meta.url));
function markerFor(source) {
  // Avoid collisions even when a string schema or its documentation contains our marker.
  const original = JSON.stringify(JSON.parse(source));
  let marker = "__AHC_ZOD_INTEGER__";
  while (original.includes(marker)) marker += "_";
  return marker;
}

// Orval 7 maps both integer and number to zod.number(). A pattern on a numeric
// schema has no JSON Schema semantics. Here it marks where Orval should emit .int().
function markIntegerSchemas(document, marker) {
  return JSON.parse(JSON.stringify(document, (_key, value) =>
    value?.type === "integer" ? { ...value, pattern: marker } : value
  ));
}

const httpInput = new URL("../../contract/openapi.json", import.meta.url);
export default function markHttpIntegers(document) {
  return markIntegerSchemas(document, markerFor(readFileSync(httpInput, "utf8")));
}

async function finishIntegerChecks(directory, marker) {
  const root = new URL(directory, import.meta.url);
  const path = new URL("validators.ts", root);
  const text = await readFile(path, "utf8");
  const integerPatterns = new Set();
  const declarations = new RegExp("^export const (\\w+) = new RegExp\\('" + marker + "'\\);\\r?\\n", "gm");
  const result = text.replace(declarations, (_line, name) => {
    integerPatterns.add(name);
    return "";
  }).replace(/\.regex\((\w+)\)/g, (call, name) => integerPatterns.has(name) ? ".int()" : call)
    .replace(/\n{4,}(?=export const )/g, "\n\n\n");
  if (result.includes(marker)) throw new Error("Unresolved integer validator");
  await writeFile(path, result);

  // Orval also documents patterns on model fields. Remove only the synthetic tag.
  const tag = new RegExp("^[ \\t]*/\\*\\* @pattern " + marker + " \\*/\\r?\\n|^[ \\t]*\\* @pattern " + marker + "\\r?\\n", "gm");
  const models = new URL("models/", root);
  for (const file of await readdir(models)) {
    if (!file.endsWith(".ts")) continue;
    const path = new URL(file, models);
    const model = await readFile(path, "utf8");
    if (!model.includes(marker)) continue;
    const cleaned = model.replace(tag, "");
    if (cleaned.includes(marker)) throw new Error("Unresolved integer model tag in " + file);
    await writeFile(path, cleaned);
  }
}

async function generateFrames() {
  const source = await readFile(new URL("../../contract/ws-frames.schema.json", import.meta.url), "utf8");
  const marker = markerFor(source);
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
    input: { override: { transformer: (document) => markIntegerSchemas(document, marker) }, target: {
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
  await finishIntegerChecks("../src/generated/ws/", marker);
}

// Orval 同时将本模块作为输入转换器加载，仅直接运行时才执行生成。
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  if (process.argv[2] === "--finish-http") await finishIntegerChecks("../src/generated/", markerFor(await readFile(httpInput, "utf8")));
  else await generateFrames();
}
