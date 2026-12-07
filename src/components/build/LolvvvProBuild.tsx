// Pro build from lolvvv.com — pro accounts' soloQ + esports games over the
// last ~5 patches: starter → first three items → boots, spells, skill order
// and a full rune page the user can push to the client in one click.
//
// lolvvv only has the champion's primary role; on an off-role pick the
// section renders nothing rather than showing another role's build.

import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import type { Champion, Role } from "../../types/champion";
import { adaptRunePage } from "../../engine/runeAdvice";
import { fetchLolvvvBuild, type LolvvvBuild } from "../../services/lolvvvBuilds";
import { SUMMONER_SPELL_META } from "../../services/opggBuilds";
import { applyRunesResult } from "../../services/lcuService";
import { runePageName } from "../../services/runePages";
import { usePrefsStore } from "../../state/prefsStore";
import { useToast } from "../ui/ToastContainer";
import { Panel } from "../ui/Panel";
import { ItemIcon, SpellIcon } from "./icons";
import { RuneIcon } from "./RuneIcon";
import { SkillOrderSection } from "./SkillOrderSection";

interface Props {
  /** DDragon champion id ("MonkeyKing"). */
  championId: string;
  championName: string;
  role: Role;
  patch: string;
  /** Enemy champions: the page sent to the client is tuned for them. */
  enemies?: Champion[];
}

const pct = (p: number) => `${Math.round(p * 100)}%`;
/** Under this many pro games a share like "27%" says nothing; it's hidden. */
export const MIN_PRO_GAMES_FOR_PCT = 10;

export function LolvvvProBuild({ championId, championName, role, patch, enemies = [] }: Props) {
  const { t } = useTranslation();
  const { push: pushToast } = useToast();
  const showRuneButton = usePrefsStore((s) => s.prefs.showRuneImportButton);
  const [data, setData] = useState<LolvvvBuild | null>(null);
  const [applyStatus, setApplyStatus] = useState("");

  useEffect(() => {
    let cancelled = false;
    setData(null);
    setApplyStatus("");
    fetchLolvvvBuild(championId).then((d) => {
      if (!cancelled) setData(d);
    });
    return () => {
      cancelled = true;
    };
  }, [championId]);

  if (!data || data.role !== role) return null;

  // "EUW1" → "EUW"; ESPORT stays as-is.
  const regions = data.regions
    .filter((r) => r.games > 0)
    .map((r) => r.id.replace(/\d+$/, ""))
    .join(" / ");
  const page = data.runePage;

  const applyPage = async () => {
    if (!page) return;
    setApplyStatus(t("build.applying"));
    const res = await applyRunesResult(
      adaptRunePage(
        {
          name: runePageName(`${championName} · Pros`),
          primaryStyleId: page.primaryStyleId,
          subStyleId: page.subStyleId,
          selectedPerkIds: page.selectedPerkIds,
        },
        enemies
      ).page
    );
    const ok = res.ok;
    const limit = !res.ok && res.reason === "page-limit";
    setApplyStatus(ok ? t("build.applied") : limit ? t("build.applyPageLimit") : t("build.applyError"));
    pushToast({
      type: ok ? "success" : "error",
      title: ok ? t("build.toastAppliedTitle") : t("build.toastApplyErrorTitle"),
      detail: ok
        ? t("build.toastAppliedDetail")
        : limit
          ? t("build.toastPageLimitDetail")
          : t("build.toastApplyErrorDetail"),
      durationMs: 3000,
    });
  };

  const showPct = data.games >= MIN_PRO_GAMES_FOR_PCT;

  return (
    <Panel
      padding="sm"
      collapsible
      defaultOpen
      storageKey="lolvvvPros"
      icon={<span className="text-accent">🎯</span>}
      title={t("build.lolvvv.title")}
      summary={t("build.lolvvv.summary", { count: data.games, regions })}
    >
      <div className="space-y-2.5">
        {/* Panel only shows `summary` while collapsed — keep the sample visible. */}
        <p className="text-[10px] text-white/45">
          {t("build.lolvvv.summary", { count: data.games, regions })}
        </p>

        {/* Starter → 1st / 2nd / 3rd item + boots. */}
        <div>
          <p className="text-[9px] uppercase tracking-widest text-white/40 mb-1">
            {t("build.lolvvv.items")}
          </p>
          <div className="flex items-center gap-1.5 flex-wrap">
            {data.starter?.ids.map((id, i) => (
              <ItemIcon key={`s${i}`} patch={patch} id={id} />
            ))}
            {data.starter && data.items.length > 0 && (
              <span className="text-white/30 text-xs">→</span>
            )}
            {data.items.map((it, i) => (
              <span key={i} className="flex flex-col items-center gap-0.5">
                <ItemIcon patch={patch} id={it.id} />
                {showPct && <span className="text-[9px] tabular-nums text-white/45">{pct(it.pickRate)}</span>}
              </span>
            ))}
            {data.boots && (
              <>
                <span className="text-white/30 text-xs">+</span>
                <ItemIcon patch={patch} id={data.boots.id} />
              </>
            )}
            {data.spells && (
              <span className="ml-auto flex items-center gap-1">
                {data.spells.ids.map((id) => (
                  <SpellIcon key={id} id={id} meta={SUMMONER_SPELL_META[id]} patch={patch} />
                ))}
              </span>
            )}
          </div>
        </div>

        {data.skillOrder && (
          <SkillOrderSection order={data.skillOrder} championId={championId} patch={patch} />
        )}

        {page && (
          <div>
            <div className="flex items-baseline justify-between mb-1">
              <p className="text-[9px] uppercase tracking-widest text-white/40">
                {showPct ? t("build.lolvvv.runes", { pct: pct(page.pickRate) }) : t("build.lolvvv.runesFew")}
              </p>
              {showRuneButton && (
                <button
                  className="text-xs font-medium px-2 py-0.5 bg-accent text-white rounded hover:bg-accent-deep transition"
                  onClick={applyPage}
                >
                  {applyStatus || t("build.apply")}
                </button>
              )}
            </div>
            <div className="flex items-center gap-1 flex-wrap">
              {page.selectedPerkIds.slice(0, 4).map((id, i) => (
                <RuneIcon key={`p${i}`} name={String(id)} keystone={i === 0} />
              ))}
              <span className="w-2" />
              {page.selectedPerkIds.slice(4, 6).map((id, i) => (
                <RuneIcon key={`s${i}`} name={String(id)} small />
              ))}
              <span className="w-2" />
              {page.selectedPerkIds.slice(6).map((id, i) => (
                <RuneIcon key={`f${i}`} name={String(id)} small />
              ))}
            </div>
          </div>
        )}
      </div>
    </Panel>
  );
}
