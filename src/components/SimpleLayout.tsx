// Shared frame of the ordered simple screens (Rafael, 30/11): a bar that says
// which moment of the game you are in, and a "More detail" list whose
// sections open one at a time, so the screen shows only what matters now.

import { useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";

export type Moment = "home" | "draft" | "live";
const MOMENTS: Moment[] = ["home", "draft", "live"];

/** Where you are: home, champ select or in game (the app moves on its own). */
export function MomentBar({ moment, children }: { moment: Moment; children?: ReactNode }) {
  const { t } = useTranslation();
  return (
    <div className="flex items-center gap-3 flex-wrap" data-testid="moment-bar">
      <ol className="flex gap-1.5 flex-wrap" aria-label={t("simple.moment.label")}>
        {MOMENTS.map((m, i) => (
          <li
            key={m}
            aria-current={m === moment ? "step" : undefined}
            className={`px-3.5 py-1.5 rounded-full text-sm font-semibold ${
              m === moment ? "bg-accent text-white" : "text-white/55"
            }`}
          >
            {i + 1} · {t(`simple.moment.${m}`)}
          </li>
        ))}
      </ol>
      {children && <div className="ml-auto text-sm text-white/60 flex items-center gap-2">{children}</div>}
    </div>
  );
}

export interface DetailSection {
  id: string;
  title: string;
  /** Short grey hint on the right of the title. */
  hint?: string;
  content: ReactNode;
}

/** Folded extras: one section open at a time, then the full view link. */
export function MoreDetails({
  sections,
  defaultOpen = null,
  onShowAll,
  footer,
}: {
  sections: DetailSection[];
  defaultOpen?: string | null;
  onShowAll: () => void;
  footer?: ReactNode;
}) {
  const { t } = useTranslation();
  const [open, setOpen] = useState<string | null>(defaultOpen);
  return (
    <section
      className="rounded-2xl bg-bg-elev/60 border border-border-subtle p-2"
      aria-label={t("simple.more.title")}
      data-testid="more-details"
    >
      {sections.map((s) => {
        const isOpen = open === s.id;
        return (
          <div key={s.id}>
            <button
              type="button"
              onClick={() => setOpen(isOpen ? null : s.id)}
              aria-expanded={isOpen}
              className="w-full min-h-11 flex items-center gap-3 px-3 py-2.5 rounded-xl text-left hover:bg-bg-hover transition"
            >
              <span className="flex-1 text-sm font-semibold text-white">{s.title}</span>
              {s.hint && <span className="text-xs text-white/50 truncate max-w-[45%]">{s.hint}</span>}
              <span className="w-4 text-center text-accent text-lg leading-none" aria-hidden>
                {isOpen ? "−" : "+"}
              </span>
            </button>
            {isOpen && <div className="px-3 pb-3 pt-1">{s.content}</div>}
          </div>
        );
      })}
      <div className="flex items-center gap-2 flex-wrap px-3 py-2 border-t border-white/5 mt-1">
        {footer}
        <button
          type="button"
          onClick={onShowAll}
          className="ml-auto text-xs text-white/60 hover:text-white border border-dashed border-border-strong rounded-full px-4 py-1.5 transition"
        >
          {t("simple.moreDetails")}
        </button>
      </div>
    </section>
  );
}
