import { useTranslation } from "react-i18next";
import { aiGateKey, useAiGate } from "../../services/aiGate";

/** Why the AI can't be asked right now, or (`advice`) why the app's own advice
 * is not shown. Nothing when it can. */
export function AiOffNotice({ advice = false }: { advice?: boolean }) {
  const { t } = useTranslation();
  const gate = useAiGate();
  if (gate === "open") return null;
  return (
    <p role="status" className="text-xs text-white/70 leading-relaxed">
      {t(!advice ? aiGateKey(gate) : gate === "game" ? "serviceErrors.adviceGame" : "serviceErrors.adviceUnknown")}
    </p>
  );
}
