// What leaves the PC, in three groups: needed, optional and telemetry. The legal
// notice and "Your data" show this same list, so they can't say different things.

import { useTranslation } from "react-i18next";

const GROUPS = [
  { id: "needed", items: ["account", "lobby", "games", "server", "gameData"] },
  { id: "optional", items: ["search", "ai", "aiAuto", "keys", "voice", "feedback"] },
  { id: "telemetry", items: ["errors", "usage", "install", "kept"] },
] as const;

export function EgressList() {
  const { t } = useTranslation();
  return (
    <div className="space-y-3">
      {GROUPS.map(({ id, items }) => (
        <div key={id} data-testid={`egress-${id}`}>
          <h4 className="text-white/90 font-medium">{t(`dataPrivacy.egress.${id}.title`)}</h4>
          <p className="text-xs text-white/55 mb-1">{t(`dataPrivacy.egress.${id}.detail`)}</p>
          <ul className="list-disc pl-5 space-y-1 text-white/70">
            {items.map((item) => (
              <li key={item}>{t(`dataPrivacy.egress.${id}.${item}`)}</li>
            ))}
          </ul>
        </div>
      ))}
    </div>
  );
}
