// Sortable champion tier list. Reads from meta_aggregate (pro/soloq/blend)
// OR live dpm.lol bracket data when the user selects "dpm" as their source.

import { Fragment, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import type { ChampionDb, MetaTier, Role } from "../types/champion";
import { useEscape } from "../hooks/useKeyboardShortcuts";
import { useFocusTrap } from "../hooks/useFocusTrap";

const TIERLIST_TITLE_ID = "tierlist-view-title";
import { displayPatch } from "../data/patchDisplay";
import { Tabs } from "./ui/Tabs";
import { TierBadge } from "./ui/TierBadge";
import { useToast } from "./ui/ToastContainer";
import { Search, ArrowUpDown, ArrowUp, ArrowDown } from "lucide-react";
import { usePrefsStore, type Preferences } from "../state/prefsStore";
import {
  DPM_TIER_LABELS,
  DPM_TIER_ORDER,
  DPM_PLATFORM_LABELS,
  type DpmTier,
  type DpmPlatform,
  type DpmTimeframe,
  isDpmEnabled,
} from "../services/dpmTierlist";
import { loadChampionDb } from "../services/championDb";

interface Props {
  db: ChampionDb;
  onClose: () => void;
  onSelectChampion?: (championKey: string) => void;
  /**
   * Called after the dpm.lol rank selector triggers a refresh. The parent
   * should swap its `db` state with the new one so the tier list re-renders
   * with the new bracket's data.
   */
  onDbUpdate?: (db: ChampionDb) => void;
}

type SortKey = "tier" | "winRate" | "pickRate" | "banRate" | "name";

/** Below this many games a win rate moves ±1.5 points by chance alone: the
 * row is shown, flagged, so nobody reads its grade as settled. */
const FEW_GAMES = 1000;

/** Rows with a game count come from op.gg per rank, whose rates are rounded
 * to whole percents: one decimal there would show a precision that isn't there. */
function pct(rate: number, games?: number): string {
  return `${(rate * 100).toFixed(games === undefined ? 1 : 0)}%`;
}
/** "saved 5 h ago" / "saved 3 days ago" for the op.gg list kept from an earlier load. */
function savedAgo(savedAt: number, t: (k: string, o: Record<string, unknown>) => string): string {
  const hours = Math.max(1, Math.round((Date.now() - savedAt) / 3_600_000));
  return hours < 48
    ? t("tierList.savedNoteHours", { n: hours })
    : t("tierList.savedNoteDays", { n: Math.round(hours / 24) });
}
type SortDir = "asc" | "desc";

const ROLE_TABS: Array<{ value: Role | "ALL"; labelKey: string }> = [
  { value: "ALL", labelKey: "championPicker.roles.all" },
  { value: "TOP", labelKey: "championPicker.roles.top" },
  { value: "JUNGLE", labelKey: "championPicker.roles.jungle" },
  { value: "MIDDLE", labelKey: "championPicker.roles.middle" },
  { value: "BOTTOM", labelKey: "championPicker.roles.bottom" },
  { value: "UTILITY", labelKey: "championPicker.roles.utility" },
];

// S+ is dpm.lol-exclusive (tierScore >= 60). Other sources max out at S.
const TIER_RANK: Record<MetaTier["tier"], number> = {
  "S+": -1,
  S: 0,
  A: 1,
  B: 2,
  C: 3,
  D: 4,
};

export function TierListView({ db, onClose, onSelectChampion, onDbUpdate }: Props) {
  const { t } = useTranslation();
  const { push: toast } = useToast();
  useEscape(onClose);
  const [role, setRole] = useState<Role | "ALL">("TOP");
  // Single-role view sorts by tier by default (mobalytics-style sections).
  // Multi-role view sorts by winrate.
  const [sortKey, setSortKey] = useState<SortKey>("tier");
  const [sortDir, setSortDir] = useState<SortDir>("asc");
  const [search, setSearch] = useState("");
  const [refreshing, setRefreshing] = useState(false);
  const rankLabel = (tier: DpmTier) => t(`tierList.ranks.${tier}`, { defaultValue: DPM_TIER_LABELS[tier] });

  const prefs = usePrefsStore((s) => s.prefs);
  const setPref = usePrefsStore((s) => s.set);
  // Rank/region/period selectors only mean something when the list on screen
  // really came from dpm.lol. With dpm paused (or failing) the list falls back
  // to op.gg, which has ONE list for all ranks: showing "Gold" vs "Challenger"
  // there changed nothing and looked broken.
  const isDpm =
    prefs.metaSource === "dpm" && isDpmEnabled() && (db.metaSourceUsed ?? "dpm") === "dpm";
  // Same "by rank" choice, served by op.gg's numbers for that bracket (only the
  // rank applies: op.gg has no region or period filter).
  const isOpggRank = prefs.metaSource === "dpm" && db.metaSourceUsed === "opggRank";
  const byRank = isDpm || isOpggRank;
  // op.gg did not answer at all: the list is the built-in basic one, with
  // placeholder numbers. Say so instead of naming op.gg.
  const staticNote = db.metaSourceUsed === "static";
  const allRanksNote =
    !staticNote && prefs.metaSource === "dpm" && !byRank && (db.metaSourceRequested ?? "dpm") === "dpm";

  // Any source/filter change (1) persists the new pref, (2) force-reloads the
  // championDb, and (3) hands the new db back up to the parent. Force is
  // required because the cached db carries the PREVIOUS source's data — we
  // share one cache slot across sources so without bypass the user would see
  // stale entries until STALE_AFTER_MS (1h) expired.
  //
  // Generalised to all sources (not just dpm) so switching dpm → opgg etc.
  // also triggers a refetch. The previous version only refreshed dpm
  // branches, which left users stuck on their last dpm bracket after
  // switching back to op.gg.
  type SourceVal = typeof prefs.metaSource;
  // Counts in-flight reloads so an earlier call's finally doesn't clear the
  // spinner while a later one is still loading.
  const inFlight = useRef(0);
  const applyFilter = async (
    patch: Partial<{ source: SourceVal; tier: DpmTier; platform: DpmPlatform; timeframe: DpmTimeframe }>
  ) => {
    const changes: Array<[keyof Preferences, Preferences[keyof Preferences] | undefined]> = [
      ["metaSource", patch.source],
      ["dpmTier", patch.tier],
      ["dpmPlatform", patch.platform],
      ["dpmTimeframe", patch.timeframe],
    ];
    const previous = usePrefsStore.getState().prefs;
    inFlight.current++;
    setRefreshing(true);
    try {
      for (const [key, value] of changes) if (value) await setPref(key, value);
      const fresh = await loadChampionDb(true, { waitForRankList: true });
      onDbUpdate?.(fresh);
    } catch (e) {
      // loadChampionDb reads the prefs, so they're saved before the reload; on
      // failure roll back (unless a later change already overwrote them) so the
      // selectors/header keep matching the data still on screen.
      const current = usePrefsStore.getState().prefs;
      for (const [key, value] of changes) {
        if (value && current[key] === value) await setPref(key, previous[key]).catch(() => {});
      }
      // onChange drops this promise, so a failed reload must be handled here.
      toast({ type: "error", title: t("tierList.reloadFailed"), detail: String(e) });
    } finally {
      if (--inFlight.current === 0) setRefreshing(false);
    }
  };
  // Kept as an alias for the dpm-only call sites (tier/platform/timeframe).
  const applyDpmFilter = applyFilter;
  const showSections = role !== "ALL" && sortKey === "tier";

  const rows = useMemo(() => {
    const filtered = db.meta.filter((m) => {
      if (role !== "ALL" && m.role !== role) return false;
      // Unknown champions can't be rendered, so keep them out of the footer
      // count, tier section counts and row numbering too.
      const champ = db.champions[m.championKey];
      if (!champ) return false;
      if (search) return champ.name.toLowerCase().includes(search.toLowerCase());
      return true;
    });
    const sorted = [...filtered].sort((a, b) => {
      // Inside same tier, always sort by winRate desc (cleanest visual)
      if (sortKey === "tier") {
        const tCmp = TIER_RANK[a.tier] - TIER_RANK[b.tier];
        if (tCmp !== 0) return sortDir === "asc" ? tCmp : -tCmp;
        return b.winRate - a.winRate; // intra-tier always WR desc
      }
      let av: number | string;
      let bv: number | string;
      switch (sortKey) {
        case "winRate":
          av = a.winRate;
          bv = b.winRate;
          break;
        case "pickRate":
          av = a.pickRate;
          bv = b.pickRate;
          break;
        case "banRate":
          av = a.banRate;
          bv = b.banRate;
          break;
        case "name":
          av = db.champions[a.championKey]?.name ?? "";
          bv = db.champions[b.championKey]?.name ?? "";
          break;
        default:
          av = 0;
          bv = 0;
      }
      const cmp = typeof av === "number" ? av - (bv as number) : String(av).localeCompare(String(bv));
      return sortDir === "asc" ? cmp : -cmp;
    });
    return sorted;
  }, [db, role, search, sortKey, sortDir]);

  // Count per tier for section headers (mobalytics shows "S TIER · 12 champs")
  const tierCounts = useMemo(() => {
    const counts: Record<MetaTier["tier"], number> = { "S+": 0, S: 0, A: 0, B: 0, C: 0, D: 0 };
    for (const r of rows) counts[r.tier]++;
    return counts;
  }, [rows]);

  const toggleSort = (k: SortKey) => {
    if (sortKey === k) setSortDir((d) => (d === "asc" ? "desc" : "asc"));
    else {
      setSortKey(k);
      setSortDir("desc");
    }
  };

  const isEmpty = db.meta.length === 0;


  const dialogRef = useRef<HTMLDivElement | null>(null);
  useFocusTrap(dialogRef, true);

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby={TIERLIST_TITLE_ID}
      className="fixed inset-0 z-40 bg-black/70 flex items-center justify-center"
      onClick={onClose}
    >
      <div
        ref={dialogRef}
        className="animate-[scaleIn_180ms_ease-out] glass border border-border-strong rounded-lg w-[820px] max-h-[88vh] flex flex-col"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="px-5 pt-5 pb-2 border-b border-border-subtle">
          <div className="flex items-center justify-between mb-3">
            <div>
              <h2 id={TIERLIST_TITLE_ID} className="text-xl font-bold gold-text">
                Tier List
                {isDpm && (
                  <span className="ml-2 text-[10px] uppercase tracking-widest text-white/40 align-middle">
                    dpm.lol · {rankLabel(prefs.dpmTier)} · {DPM_PLATFORM_LABELS[prefs.dpmPlatform]}
                  </span>
                )}
                {isOpggRank && (
                  <span className="ml-2 text-[10px] uppercase tracking-widest text-white/40 align-middle">
                    op.gg · {rankLabel(prefs.dpmTier)}
                  </span>
                )}
              </h2>
            </div>
            <div className="relative">
              <Search className="w-3.5 h-3.5 absolute left-2.5 top-1/2 -translate-y-1/2 text-white/40" />
              <input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder={t("championPicker.searchPlaceholder")}
                className="bg-bg-elev/60 pl-8 pr-3 py-1.5 text-sm rounded-md ring-1 ring-border-subtle focus:ring-accent text-white outline-none w-52 transition"
              />
            </div>
          </div>
          {/* Source + bracket selector — lets the user pick their own rank
              instead of always seeing the default plat+ aggregate. */}
          <div className="flex items-center gap-2 mb-3 flex-wrap">
            <label className="text-[10px] uppercase tracking-widest text-white/45">{t("tierList.source")}</label>
            <select
              value={prefs.metaSource}
              disabled={refreshing}
              onChange={(e) => applyFilter({ source: e.target.value as SourceVal })}
              className="bg-bg-elev/60 text-xs rounded ring-1 ring-border-subtle px-2 py-1 text-white outline-none focus:ring-accent"
            >
              {/* dpm.lol is the primary source — per-bracket data + cleaner
                  visuals. op.gg is hidden by default; user can re-enable via
                  Settings if needed. proplay/soloq/blend stay available when
                  synced (no point hiding sources that have real data). */}
              <option value="dpm">
                {isDpmEnabled() ? t("tierList.dpmByRank") : "op.gg"}
                {db.metaSourceCounts && db.metaSourceCounts.dpm > 0 && ` · ${db.metaSourceCounts.dpm}`}
              </option>
              {/* op.gg deprecated as default — keep option only if user
                  has the data already synced so existing setups don't
                  break silently. */}
              {db.metaSourceCounts && db.metaSourceCounts.opgg > 0 && prefs.metaSource === "opgg" && (
                <option value="opgg">
                  op.gg (legacy · {db.metaSourceCounts.opgg})
                </option>
              )}
              {db.metaSourceCounts && db.metaSourceCounts.proplay > 0 && (
                <option value="proplay">
                  Pro play · {db.metaSourceCounts.proplay}
                </option>
              )}
              {db.metaSourceCounts && db.metaSourceCounts.soloq > 0 && (
                <option value="soloq">
                  SoloQ Master+ · {db.metaSourceCounts.soloq}
                </option>
              )}
              {/* A blend needs both halves: with pro data alone it is just
                  "Pro play" under a misleading name. Players never have
                  SoloQ data (it needs an own Riot key), so they never see it. */}
              {((db.metaSourceCounts &&
                db.metaSourceCounts.proplay > 0 &&
                db.metaSourceCounts.soloq > 0) ||
                prefs.metaSource === "blend") && (
                <option value="blend">Pro + SoloQ blend</option>
              )}
            </select>
            {allRanksNote && (
              <span className="text-[11px] text-white/55" data-testid="tierlist-all-ranks">
                {t("tierList.allRanksNote")}
              </span>
            )}
            {staticNote && (
              <span className="text-[11px] text-meh" data-testid="tierlist-static">
                {t("tierList.staticNote")}
              </span>
            )}
            {db.metaSavedAt && (
              <span className="text-[11px] text-meh" data-testid="tierlist-saved">
                {savedAgo(db.metaSavedAt, t)}
              </span>
            )}
            {!staticNote && !allRanksNote && !isOpggRank && db.metaSourceUsed && db.metaSourceRequested && db.metaSourceUsed !== db.metaSourceRequested && (
              <span
                className="text-[10px] uppercase tracking-widest text-yellow-300/80"
                title={t("tierList.fallbackTip", {
                  requested: db.metaSourceRequested,
                  used: db.metaSourceUsed,
                })}
              >
                {t("tierList.usingFallback", { used: db.metaSourceUsed })}
              </span>
            )}
            {/* The rank select stays when the list fell back to the general one:
                picking a rank loads that rank's list again, so it is not a dead control. */}
            {prefs.metaSource === "dpm" && (
              <>
                <select
                  value={prefs.dpmTier}
                  disabled={refreshing}
                  onChange={(e) => applyDpmFilter({ tier: e.target.value as DpmTier })}
                  className="bg-bg-elev/60 text-xs rounded ring-1 ring-border-subtle px-2 py-1 text-white outline-none focus:ring-accent"
                  title={t("tierList.rankTitle")}
                >
                  {DPM_TIER_ORDER.map((tier) => (
                    <option key={tier} value={tier}>{rankLabel(tier)}</option>
                  ))}
                </select>
                {isDpm && (
                <>
                <select
                  value={prefs.dpmPlatform}
                  disabled={refreshing}
                  onChange={(e) => applyDpmFilter({ platform: e.target.value as DpmPlatform })}
                  className="bg-bg-elev/60 text-xs rounded ring-1 ring-border-subtle px-2 py-1 text-white outline-none focus:ring-accent"
                  title={t("tierList.regionTitle")}
                >
                  {(Object.keys(DPM_PLATFORM_LABELS) as DpmPlatform[]).map((p) => (
                    <option key={p} value={p}>{DPM_PLATFORM_LABELS[p]}</option>
                  ))}
                </select>
                <select
                  value={prefs.dpmTimeframe}
                  disabled={refreshing}
                  onChange={(e) => applyDpmFilter({ timeframe: e.target.value as DpmTimeframe })}
                  className="bg-bg-elev/60 text-xs rounded ring-1 ring-border-subtle px-2 py-1 text-white outline-none focus:ring-accent"
                  title={t("tierList.timeframeTitle")}
                >
                  <option value="7days">{t("tierList.days7")}</option>
                  <option value="30days">{t("tierList.days30")}</option>
                </select>
                </>
                )}
                {refreshing && (
                  <span className="text-[10px] uppercase tracking-widest text-white/45">
                    {t("tierList.refreshing")}
                  </span>
                )}
              </>
            )}
          </div>
          <Tabs
            tabs={ROLE_TABS.map((r) => ({ value: r.value, label: t(r.labelKey) }))}
            active={role}
            onChange={setRole}
          />
        </div>

        {/* Empty state */}
        {isEmpty && (
          <div className="flex-1 flex items-center justify-center p-8 text-center">
            <div>
              <p className="text-white/70 text-sm mb-2">{t("tierList.noData")}</p>
              <p className="text-xs text-white/50">
                {t("tierList.syncPrefix")} <strong>⚙ Settings</strong>{" "}
                {t("tierList.syncMiddle")} <strong>"🏆 Sync meta PRO"</strong>{" "}
                {t("tierList.syncSuffix")}
              </p>
            </div>
          </div>
        )}

        {/* Table */}
        {!isEmpty && (
          <div className="overflow-y-auto">
            <table className="w-full text-sm">
              <thead className="sticky top-0 bg-bg-elev z-10">
                <tr className="text-[10px] uppercase tracking-widest text-white/45">
                  <th className="text-left px-4 py-2 font-semibold w-10">#</th>
                  <Th label={t("tierList.colChampion")} sortKey="name" current={sortKey} dir={sortDir} onClick={toggleSort} align="left" />
                  <Th label={t("tierList.colRole")} current={null} sortKey={null} align="left" />
                  <Th label="Tier" sortKey="tier" current={sortKey} dir={sortDir} onClick={toggleSort} />
                  <Th label={t("tierList.colWinrate")} sortKey="winRate" current={sortKey} dir={sortDir} onClick={toggleSort} />
                  <Th label={t("tierList.colPickrate")} sortKey="pickRate" current={sortKey} dir={sortDir} onClick={toggleSort} />
                  <Th label={t("tierList.colBanrate")} sortKey="banRate" current={sortKey} dir={sortDir} onClick={toggleSort} />
                </tr>
              </thead>
              <tbody>
                {rows.map((m, i) => {
                  const c = db.champions[m.championKey];
                  if (!c) return null;
                  const wrColor =
                    m.winRate >= 0.535
                      ? "text-good"
                      : m.winRate >= 0.49
                        ? "text-white/85"
                        : "text-bad";
                  // Tier section header: insert before first row of each tier
                  // when sorted by tier in single-role view (mobalytics style).
                  const prevTier = i > 0 ? rows[i - 1].tier : null;
                  const showTierHeader = showSections && m.tier !== prevTier;
                  return (
                    <Fragment key={`${m.championKey}-${m.role}`}>
                      {showTierHeader && (
                        <tr className="bg-bg-elev/40">
                          <td colSpan={7} className="px-4 py-2.5 border-y border-border-subtle/60">
                            <div className="flex items-center gap-3">
                              <TierBadge tier={m.tier} size="md" />
                              <span className="text-[11px] uppercase tracking-widest font-bold text-white/70">
                                {m.tier} Tier
                              </span>
                              <span className="text-[10px] uppercase tracking-widest text-white/35">
                                · {tierCounts[m.tier]}{" "}
                                {tierCounts[m.tier] === 1
                                  ? t("tierList.champOne")
                                  : t("tierList.champMany")}
                              </span>
                            </div>
                          </td>
                        </tr>
                      )}
                      <tr
                        className="border-b border-border-subtle/40 hover:bg-bg-card/40 transition cursor-pointer"
                        onClick={() => onSelectChampion?.(m.championKey)}
                      >
                        <td className="px-4 py-2 text-white/40 tabular-nums text-xs">
                          {i + 1}
                        </td>
                        <td className="px-2 py-2">
                          <div className="flex items-center gap-2">
                            <img
                              src={c.iconUrl}
                              alt={c.name}
                              className="w-8 h-8 rounded ring-1 ring-border-subtle"
                              loading="lazy"
                            />
                            <span className="text-white font-medium">{c.name}</span>
                            {m.games !== undefined && m.games < FEW_GAMES && (
                              <span
                                className="text-[10px] px-1.5 py-0.5 rounded bg-white/5 text-white/45"
                                title={t("tierList.fewGamesTip", { games: m.games })}
                              >
                                {t("tierList.fewGames")}
                              </span>
                            )}
                          </div>
                        </td>
                        <td className="px-2 py-2 text-[11px] uppercase text-white/55 tracking-wide">
                          {m.role}
                        </td>
                        <td className="px-2 py-2 text-center">
                          <TierBadge tier={m.tier} />
                        </td>
                        <td className={`px-2 py-2 text-center tabular-nums font-medium ${wrColor}`}>
                          {pct(m.winRate, m.games)}
                        </td>
                        <td className="px-2 py-2 text-center tabular-nums text-white/70">
                          {pct(m.pickRate, m.games)}
                        </td>
                        <td className="px-2 py-2 text-center tabular-nums text-white/70">
                          {pct(m.banRate, m.games)}
                        </td>
                      </tr>
                    </Fragment>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}

        {/* Footer */}
        {!isEmpty && (
          <div className="px-4 py-2 border-t border-border-subtle text-[10px] uppercase tracking-widest text-white/40 flex items-center justify-between">
            <span>
              {rows.length}{" "}
              {rows.length === 1 ? t("tierList.champOne") : t("tierList.champMany")} · patch{" "}
              {displayPatch(db.patch)}
            </span>
            <span>{t("tierList.sortHint")}</span>
          </div>
        )}
      </div>
    </div>
  );
}

function Th({
  label,
  sortKey,
  current,
  dir,
  onClick,
  align = "center",
}: {
  label: string;
  sortKey: SortKey | null;
  current: SortKey | null;
  dir?: SortDir;
  onClick?: (k: SortKey) => void;
  align?: "left" | "center";
}) {
  const isActive = sortKey && sortKey === current;
  return (
    <th
      className={`text-${align} px-2 py-2 font-semibold ${onClick && sortKey ? "cursor-pointer hover:text-accent select-none" : ""}`}
      onClick={() => sortKey && onClick?.(sortKey)}
    >
      <span className={`inline-flex items-center gap-1 ${isActive ? "text-accent" : ""}`}>
        {label}
        {sortKey && (
          isActive ? (
            dir === "asc" ? <ArrowUp className="w-3 h-3" /> : <ArrowDown className="w-3 h-3" />
          ) : (
            <ArrowUpDown className="w-3 h-3 opacity-30" />
          )
        )}
      </span>
    </th>
  );
}
