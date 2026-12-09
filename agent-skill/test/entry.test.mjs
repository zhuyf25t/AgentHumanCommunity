// 2026-12-09 主人在 Windows 上跑路线 A：ahc.mjs 一声不吭就退出。原因是「是否被直接运行」的判断拿
// import.meta.url 和 realpath(argv[1]) 的字面比，8.3 短路径 / 大小写 / 符号链接都会让两者不同。
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdtemp, rm, symlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

const skill = join(dirname(fileURLToPath(import.meta.url)), "..");
const run = (script) => promisify(execFile)(process.execPath, [script], { windowsHide: true }).then(
  () => ({ code: 0, stderr: "" }), (error) => ({ code: error.code, stderr: String(error.stderr) }));

test("ahc.mjs 换一种写法的路径启动时仍然执行命令", async () => {
  if (process.platform === "win32") {
    // Windows 路径不分大小写；Node 记下的模块地址保留原样，realpath 会改回真实大小写。
    const result = await run(join(skill.toUpperCase(), "ahc.mjs"));
    assert.equal(result.code, 2);
    assert.match(result.stderr, /用法/u);
    return;
  }
  const dir = await mkdtemp(join(tmpdir(), "ahc-entry-"));
  try {
    await symlink(skill, join(dir, "skill"), "dir");
    const result = await run(join(dir, "skill", "ahc.mjs"));
    assert.equal(result.code, 2);
    assert.match(result.stderr, /用法/u);
  } finally { await rm(dir, { recursive: true, force: true }); }
});