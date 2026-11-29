// 前端自有类型：任意按钮触发的命令的状态机（README §7.9）。
import type { CommandError } from "@/infrastructure/contract";

/** 失败的两种来源：服务器按契约返回的 CommandError，或网络/契约校验层面的失败。 */
export type Failure =
  | { kind: "command"; error: CommandError }
  | { kind: "transport"; message: string };

export type CommandState<T> =
  | { kind: "idle" }
  | { kind: "submitting" }
  | { kind: "succeeded"; result: T }
  | { kind: "failed"; failure: Failure };

/** 一次请求的结果 = CommandState 的终态子集（不是新类型）。 */
export type Outcome<T> = Extract<CommandState<T>, { kind: "succeeded" } | { kind: "failed" }>;
