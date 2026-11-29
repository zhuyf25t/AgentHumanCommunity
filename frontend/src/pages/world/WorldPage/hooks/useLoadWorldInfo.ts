// 副作用：页面挂载时读取 GET /api/v1/world/info，写入 worldStore。返回加载状态供界面显示错误。
import { useEffect, useState } from "react";
import { WorldInfoSchema, type WorldInfo } from "@/infrastructure/contract";
import { getJson } from "@/infrastructure/httpClient";
import type { CommandState } from "@/shared/commandState";
import { setWorldInfo } from "@/shared/stores/worldStore";

export function useLoadWorldInfo(): CommandState<WorldInfo> {
  const [state, setState] = useState<CommandState<WorldInfo>>({ kind: "idle" });

  useEffect(() => {
    let alive = true;
    setState({ kind: "submitting" });
    void getJson("/api/v1/world/info", WorldInfoSchema).then((outcome) => {
      if (!alive) return;
      if (outcome.kind === "succeeded") setWorldInfo(outcome.result);
      setState(outcome);
    });
    return () => {
      alive = false;
    };
  }, []);

  return state;
}
