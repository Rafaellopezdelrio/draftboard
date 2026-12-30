import { useTranslation } from "react-i18next";

/** LP won or lost. null = ranked, but there is no reliable figure: a dash that says why. */
export function LpChange({ value, day = false, chip = false, className = "" }: {
  value: number | null;
  /** The figure is for a day, not for one game. */
  day?: boolean;
  chip?: boolean;
  className?: string;
}) {
  const { t } = useTranslation();
  if (value == null) {
    const why = t(day ? "simpleHome.lpNoneDay" : "simpleHome.lpNone");
    return (
      <span className={`iv-fig text-white/40 ${className}`} title={why} aria-label={why} role="img" data-testid="lp-none">
        {t("simpleHome.lp", { lp: "—" })}
      </span>
    );
  }
  const tone = value > 0 ? "text-good" : value < 0 ? "text-bad" : "text-white/60";
  const back = !chip ? "" : value > 0 ? "rounded-[3px] bg-good/15" : value < 0 ? "rounded-[3px] bg-bad/15" : "rounded-[3px] bg-white/10";
  return (
    <span className={`iv-fig ${tone} ${back} ${className}`}>
      {t("simpleHome.lp", { lp: value === 0 ? 0 : `${value > 0 ? "+" : "−"}${Math.abs(value)}` })}
    </span>
  );
}
