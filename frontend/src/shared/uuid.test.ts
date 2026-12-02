import { afterEach, expect, it, vi } from "vitest";
import { newKey } from "./uuid";

const v4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

afterEach(() => { vi.unstubAllGlobals(); });

it("有 randomUUID 时直接用", () => {
  expect(newKey()).toMatch(v4);
});

it("非安全上下文（局域网 http）没有 randomUUID 时用 getRandomValues 生成合法、互不相同的 v4", () => {
  vi.stubGlobal("crypto", { getRandomValues: <T extends ArrayBufferView>(a: T) => globalThis.crypto.getRandomValues(a) });
  const keys = new Set(Array.from({ length: 200 }, () => newKey()));
  expect(keys.size).toBe(200);
  for (const key of keys) expect(key).toMatch(v4);
});
