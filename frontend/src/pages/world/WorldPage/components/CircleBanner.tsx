import { useEffect, useState } from "react";
import { socialClient } from "@/infrastructure/socialClient";
import { useCircles } from "@/shared/stores/circleStore";
import { useLiveWorld } from "@/shared/stores/liveWorldStore";
import { useSession } from "@/shared/stores/sessionStore";
import { useWorldInfo } from "@/shared/stores/worldStore";
import { bannerState, phaseLabel, type BannerState } from "../functions/circles";
import { socialErrorText } from "../functions/social";
import { useCircleCommand } from "./CircleDrawDialog";

export function useCircleClock(ticking: boolean) {
  const [, tick] = useState(0);
  useEffect(() => {
    if (!ticking) return;
    const timer = window.setInterval(() => tick(value => value + 1), 1000);
    return () => window.clearInterval(timer);
  }, [ticking]);
  return Date.now();
}

function Banner({ state, refresh }: { state: Exclude<BannerState, { kind: "none" }>; refresh: () => void }) {
  const { circle, kind } = state;
  const now = useCircleClock(circle.phase.kind === "Proposed" || circle.phase.kind === "Forming");
  const { command, run } = useCircleCommand(refresh);
  const label = phaseLabel(circle.phase, now);
  const text = kind === "member" ? `你在圈「${circle.name}」内 · ${label}`
    : kind === "joinable" ? `圈「${circle.name}」开放加入` : `圈「${circle.name}」${label}`;
  return (
    <section data-testid="circle-banner" data-circle={circle.id} data-kind={kind}
      className="pixel-panel pointer-events-auto px-3 py-2 text-xs">
      <div className="flex items-center justify-between gap-2">
        <span className="break-words">{text}</span>
        {kind === "joinable" && <button type="button" className="pixel-button shrink-0" data-testid="circle-join"
          disabled={command.kind === "submitting"} onClick={() => void run(() => socialClient.joinCircle(circle.id))}>加入</button>}
      </div>
      {kind === "joinable" && command.kind === "failed" && <p role="alert" className="mt-1">{socialErrorText(command.failure)}</p>}
    </section>
  );
}

export function CircleBanner({ refresh }: { refresh: () => void }) {
  const session = useSession();
  const { localPos, connection } = useLiveWorld();
  const { nearby } = useCircles();
  const radius = useWorldInfo()?.rules.circleRadius;
  if (session.kind !== "signedIn" || connection.kind !== "live" || radius === undefined) return null;
  const state = bannerState(localPos, nearby, session.actor.account.id, radius);
  return state.kind === "none" ? null : <Banner key={state.circle.id} state={state} refresh={refresh} />;
}
