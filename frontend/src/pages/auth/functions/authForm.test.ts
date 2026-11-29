import { describe, expect, it } from "vitest";
import { checkLogin, checkRegister, failureMessage } from "./authForm";

const valid = { email: "reader@example.invalid", password: "12345678", handle: "reader_1" };

describe("F1 注册 handle", () => {
  it.each([
    ["ab", false],
    ["a_1", true],
    ["a".repeat(20), true],
    ["a".repeat(21), false],
    ["Reader", false],
  ] as const)("检查 %s", (handle, accepted) => {
    expect(checkRegister({ ...valid, handle }).handle === undefined).toBe(accepted);
  });
});

describe.each(["login", "register"] as const)("F1 %s 表单", (mode) => {
  const check = mode === "login" ? checkLogin : checkRegister;
  it.each([[7, false], [8, true], [128, true], [129, false]] as const)("检查 %i 位密码", (size, accepted) => {
    expect(check({ ...valid, password: "a".repeat(size) }).password === undefined).toBe(accepted);
  });
  it.each(["example.invalid", "user@local", "a b@example.invalid", "a@b@c.com"])("拒绝无效邮箱 %s", (email) => {
    expect(check({ ...valid, email }).email).toBe("邮箱格式不正确");
  });
  it("规范化后接受 254 位邮箱，拒绝 255 位邮箱", () => {
    const email = "A".repeat(249) + "@B.CO";
    expect(check({ ...valid, email: "  " + email + "\t" })).toEqual({});
    expect(check({ ...valid, email: "A" + email }).email).toBe("邮箱格式不正确");
  });
});

describe("F2 提交失败的提示", () => {
  it.each([
    ["email", "这个邮箱已经注册过了"],
    ["handle", "这个 handle 已被占用"],
  ])("区分注册冲突 %s", (reason, message) => {
    expect(failureMessage({ kind: "command", error: { kind: "Conflict", reason } }, "register")).toBe(message);
  });
  it("登录失败提示邮箱或密码不正确", () => {
    expect(failureMessage({ kind: "command", error: { kind: "Unauthenticated" } }, "login")).toBe("邮箱或密码不正确");
  });
  it.each(["login", "register"] as const)("%s 处理服务端字段校验与传输错误", (mode) => {
    expect(failureMessage({ kind: "command", error: { kind: "Invalid", field: "body", reason: "invalid" } }, mode))
      .toBe("请检查填写的内容");
    expect(failureMessage({ kind: "transport", message: "fetch failed" }, mode)).toBe("网络或服务器异常，请稍后再试");
  });
});
