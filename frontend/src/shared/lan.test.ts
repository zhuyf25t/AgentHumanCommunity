import { expect, it } from "vitest";
import { inviteUrls, isPrivateHost } from "./lan";

it("私有网段判断", () => {
  for (const host of ["192.168.1.23", "10.0.0.5", "172.16.0.1", "172.31.255.1"]) expect(isPrivateHost(host)).toBe(true);
  for (const host of ["localhost", "127.0.0.1", "172.32.0.1", "8.8.8.8", "example.org"]) expect(isPrivateHost(host)).toBe(false);
});

it("邀请地址：服务器报告优先（去重）；否则本页是私有地址就用当前地址；本机开发与公网不显示", () => {
  expect(inviteUrls(["http://192.168.1.23:8765", "http://192.168.1.23:8765", "http://10.0.0.5:8765"], "http://localhost:8765"))
    .toEqual(["http://192.168.1.23:8765", "http://10.0.0.5:8765"]);
  expect(inviteUrls([], "http://192.168.1.23:8765")).toEqual(["http://192.168.1.23:8765"]);
  expect(inviteUrls([], "http://localhost:5173")).toEqual([]);
  expect(inviteUrls([], "https://ahc.example.org")).toEqual([]);
});
