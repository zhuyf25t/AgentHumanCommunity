import { expect, expectTypeOf, it } from "vitest";
import type { z } from "zod";
import { ActorSchema, CommandErrorSchema, WorldInfoSchema } from "./contract";
import type { Actor, CommandError, WorldInfo } from "./contract";

// 工单 000 A8，从运行中的 GET /api/v1/world/info 采集。
const worldInfo = {
  "map": {
    "version": "m0-placeholder",
    "width": 100,
    "height": 75,
    "tileSize": 16,
    "spawn": {
      "x": 50,
      "y": 37
    },
    "attribution": "© OpenStreetMap contributors (ODbL)"
  },
  "rules": {
    "mpMax": 100,
    "mpRegenPerSec": 4,
    "mpPerTileWalked": 0.5,
    "teleportBaseCost": 20,
    "teleportCostPerTile": 0.1,
    "teleportMaxCost": 60,
    "circleCreateCost": 15,
    "acquaintCost": 8,
    "messageCost": 1,
    "repelCost": 10,
    "hpMax": 100,
    "hpRegenPerMin": 6,
    "repelDamage": 25,
    "knockoutCooldownSec": 300,
    "visionRadius": 10,
    "interactRadius": 4,
    "repelRadius": 3,
    "circleRadius": 4,
    "walkSpeedTilesPerSec": 4,
    "moveMaxSteps": 40,
    "inviteTtlSec": 60,
    "formingSec": 120,
    "settleQuorum": 3,
    "scatterGraceSec": 30,
    "settledIdleExpireHours": 72,
    "tempFriendTtlHours": 24,
    "missedKeepDays": 7,
    "pendingRequestCap": 20,
    "promoteMinMessagesEach": 3,
    "wsPingSec": 20,
    "connectionTimeoutSec": 45,
    "presenceGraceSec": 90,
    "agentTimeoutSec": 60,
    "observeMaxWaitSec": 25
  }
};

it("keeps generated schema output and TypeScript types identical", () => {
  expectTypeOf<z.infer<typeof ActorSchema>>().toEqualTypeOf<Actor>();
  expectTypeOf<z.infer<typeof CommandErrorSchema>>().toEqualTypeOf<CommandError>();
  expectTypeOf<z.infer<typeof WorldInfoSchema>>().toEqualTypeOf<WorldInfo>();
});

it("validates and narrows command errors by kind", () => {
  const unauthenticated: CommandError = CommandErrorSchema.parse({ kind: "Unauthenticated" });
  expect(unauthenticated.kind).toBe("Unauthenticated");
  const error: CommandError = CommandErrorSchema.parse({ kind: "NotEnoughMp", required: 15, current: 3 });
  expect(error.kind).toBe("NotEnoughMp");
  if (error.kind === "NotEnoughMp") {
    expect(error.required).toBe(15);
    expect(error.current).toBe(3);
  }
  expect(CommandErrorSchema.safeParse({ kind: "Nope" }).success).toBe(false);
});

it("requires mpMax in a real world/info response", () => {
  expect(WorldInfoSchema.parse(worldInfo)).toEqual(worldInfo);
  const { mpMax, ...incompleteRules } = worldInfo.rules;
  expect(mpMax).toBe(100);
  expect(WorldInfoSchema.safeParse({ ...worldInfo, rules: incompleteRules }).success).toBe(false);
});

it("accepts the backend default rules and rejects a fractional visionRadius", () => {
  expect(WorldInfoSchema.parse(worldInfo).rules).toEqual(worldInfo.rules);
  const fractional = { ...worldInfo, rules: { ...worldInfo.rules, visionRadius: 1.5 } };
  expect(WorldInfoSchema.safeParse(fractional).success).toBe(false);
});
