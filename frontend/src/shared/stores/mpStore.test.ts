import { expect, it } from "vitest";
import { getMpLedgerSnap, rebaseMp, recordSpend, refundSpend } from "./mpStore";

it("点击时先扣，请求失败退回；中途已收到 Status 则不退", () => {
  rebaseMp(100, 1000);
  recordSpend(15, 1010);
  refundSpend(15, 1010);
  expect(getMpLedgerSnap()).toMatchObject({ base: 100, spent: 0 });
  recordSpend(15, 1030);
  rebaseMp(100, 1040);   // 服务器在请求失败前推来的真值
  refundSpend(15, 1030);
  expect(getMpLedgerSnap()).toEqual({ base: 100, baseAt: 1040, spent: 0 });
});

it("先收到 Status 时，HTTP 成功回调不会重复扣减 MP", () => {
  const sentAtMs = 1000;
  for (const statusAtMs of [sentAtMs, sentAtMs + 1]) {
    rebaseMp(85, statusAtMs);
    recordSpend(15, sentAtMs);
    expect(getMpLedgerSnap()).toEqual({ base: 85, baseAt: statusAtMs, spent: 0 });
  }
});

it("HTTP 先成功时临时扣减 MP，随后的 Status 校正账本", () => {
  rebaseMp(100, 1000);
  recordSpend(15, 1010);
  expect(getMpLedgerSnap()).toEqual({ base: 100, baseAt: 1000, spent: 15 });
  rebaseMp(85, 1020);
  expect(getMpLedgerSnap()).toEqual({ base: 85, baseAt: 1020, spent: 0 });
});
