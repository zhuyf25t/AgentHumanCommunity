import { expect, it } from "vitest";
import { inviteUrls, isPrivateHost, isPublicInvite } from "./lan";

it("私有网段判断", () => {
  for (const host of ["192.168.1.23", "10.0.0.5", "172.16.0.1", "172.31.255.1"]) expect(isPrivateHost(host)).toBe(true);
  for (const host of ["localhost", "127.0.0.1", "172.32.0.1", "8.8.8.8", "example.org"]) expect(isPrivateHost(host)).toBe(false);
});

it("邀请地址：服务器报告优先（去重）；否则私有地址或公网 https 用当前地址；本机开发不显示", () => {
  expect(inviteUrls(["http://192.168.1.23:8765", "http://192.168.1.23:8765", "http://10.0.0.5:8765"], "http://localhost:8765"))
    .toEqual(["http://192.168.1.23:8765", "http://10.0.0.5:8765"]);
  expect(inviteUrls([], "http://192.168.1.23:8765")).toEqual(["http://192.168.1.23:8765"]);
  expect(inviteUrls([], "http://localhost:5173")).toEqual([]);
  expect(inviteUrls([], "https://ahc.example.org")).toEqual(["https://ahc.example.org"]);
  expect(inviteUrls([], "https://localhost:5173")).toEqual([]);
});

it("公网邀请：只有全是 https 地址才算", () => {
  expect(isPublicInvite(["https://ahc.example.org"])).toBe(true);
  expect(isPublicInvite(["http://192.168.1.23:8765"])).toBe(false);
  expect(isPublicInvite([])).toBe(false);
});
