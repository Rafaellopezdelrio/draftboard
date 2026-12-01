// AI coach reply in its own window over the coach, so the long text is
// read on its own instead of stretching the side column.

import { useRef } from "react";
import { useTranslation } from "react-i18next";
import { Sparkles, X } from "lucide-react";
import { Markdown } from "../ui/Markdown";
import { Skeleton } from "../ui/Skeleton";
import { useEscape } from "../../hooks/useKeyboardShortcuts";
import { useFocusTrap } from "../../hooks/useFocusTrap";

const TITLE_ID = "ai-coach-title";

interface Props {
  /** Champion played in the game, shown under the title. */
  subtitle: string | null;
  loading: boolean;
  error: string | null;
  response: string;
  onRetry: () => void;
  onClose: () => void;
}

export function AiCoachDialog({ subtitle, loading, error, response, onRetry, onClose }: Props) {
  const { t } = useTranslation();
  const ref = useRef<HTMLDivElement | null>(null);
  useFocusTrap(ref, true);
  useEscape(onClose);

  return (
    <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-sm flex items-center justify-center p-4"
      onClick={(e) => {
        // Stop here so the coach window behind does not close too.
        e.stopPropagation();
        onClose();
      }}
    >
      <div
        ref={ref}
        role="dialog"
        aria-modal="true"
        aria-labelledby={TITLE_ID}
        className="iv-float animate-fade-in w-full max-w-[720px] max-h-[82vh] flex flex-col"
        onClick={(e) => e.stopPropagation()}
      >
        <header className="flex items-center gap-3 px-5 py-4 border-b border-white/10 shrink-0">
          <Sparkles className="w-5 h-5 text-accent-soft shrink-0" aria-hidden="true" />
          <div className="min-w-0 flex-1">
            <h2 id={TITLE_ID} className="text-[17px] font-semibold text-white">AI Coach</h2>
            {subtitle && <p className="text-[12px] text-white/50 truncate">{subtitle}</p>}
          </div>
          <button onClick={onClose} className="p-1.5 rounded-md text-white/60 hover:text-white hover:bg-white/10" aria-label={t("coach.aiClose")}>
            <X className="w-5 h-5" />
          </button>
        </header>

        <div className="overflow-y-auto px-6 py-5 min-h-0" aria-busy={loading} aria-live="polite">
          {loading ? (
            <div className="space-y-3">
              <p className="text-sm text-white/60">{t("coach.aiAnalyzing")}</p>
              <Skeleton rows={6} className="h-3 w-full" />
            </div>
          ) : error ? (
            <p className="text-sm text-bad">{error}</p>
          ) : (
            <Markdown source={response} className="text-[15px] leading-relaxed text-white/90" />
          )}
        </div>

        <footer className="flex justify-end gap-2 px-5 py-3 border-t border-white/10 shrink-0">
          <button onClick={onRetry} disabled={loading} className="text-xs font-semibold px-3 py-1.5 rounded-md text-white/70 hover:text-white hover:bg-white/10 disabled:opacity-50">
            {t("coach.aiRetry")}
          </button>
          <button onClick={onClose} className="iv-primary text-xs font-semibold px-4 py-1.5">
            {t("coach.aiClose")}
          </button>
        </footer>
      </div>
    </div>
  );
}
