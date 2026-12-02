import { memo } from "react";
import { Link } from "react-router";
import { gateBannerLines, type DelegationView } from "../functions/delegation";

export const GateBanner = memo(GateBannerView);

function GateBannerView({ view }: { view: DelegationView | null }) {
  const lines = gateBannerLines(view);
  if (!view || lines.length === 0) return null;

  return (
    <aside data-testid="gate-banner" data-blockers={view.blockers.join(",")} role="status"
      className="pixel-panel pointer-events-auto space-y-1 border-agent px-3 py-2 text-xs leading-snug">
      <ul className="space-y-1">
        {lines.map((line, index) => <li key={index} data-testid="gate-banner-line">{line}</li>)}
      </ul>
      {view.blockers.includes("AgentOffline") && (
        <Link to="/me/agent" data-testid="gate-banner-pair-link" className="inline-block underline underline-offset-2">
          去配对 Agent
        </Link>
      )}
    </aside>
  );
}
