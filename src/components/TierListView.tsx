// Sortable champion tier list. Reads from meta_aggregate (pro/soloq/blend)
// OR live dpm.lol bracket data when the user selects "dpm" as their source.

import { Fragment, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import type { ChampionDb, MetaTier, Role } from "../types/champion";
import { useEscape } from "../hooks/useKeyboardShortcuts";
import { useFocusTrap } from "../hooks/useFocusTrap";

const TIERLIST_TITLE_ID = "tierlist-view-title";
import { displayPatch } from "../data/patchDisplay";
import { Tabs } from "./ui/Tabs";
import { Search, ArrowUpDown, ArrowUp, ArrowDown, ArrowRight, RefreshCw, X } from "lucide-react";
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
import { listGrade } from "../services/listGrade";
import { fetchFullTierList, fullListTier, withEveryLane, type FullTierList } from "../services/fullTierList";
import top from "./shift/assets/role1.svg";
import jungle from "./shift/assets/role2.svg";
import middle from "./shift/assets/role3.svg";
import bottom from "./shift/assets/role4.svg";
import support from "./shift/assets/role5.svg";
import "./shift/tier-list.css";

interface Props {
  db: ChampionDb;
  onClose: () => void;
  onSelectChampion?: (championKey: string, role: Role) => void;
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

const ROLE_TABS: Array<{ value: Role | "ALL"; labelKey: string; icon?: string }> = [
  { value: "ALL", labelKey: "championPicker.roles.all" },
  { value: "TOP", labelKey: "championPicker.roles.top", icon: top },
  { value: "JUNGLE", labelKey: "championPicker.roles.jungle", icon: jungle },
  { value: "MIDDLE", labelKey: "championPicker.roles.middle", icon: middle },
  { value: "BOTTOM", labelKey: "championPicker.roles.bottom", icon: bottom },
  { value: "UTILITY", labelKey: "championPicker.roles.utility", icon: support },
];

/** Below this width the side panel does not fit: a click opens the guide directly. */
const PANEL_QUERY = "(min-width: 1181px)";
function usePanelFits(): boolean {
  const [fits, setFits] = useState(() => window.matchMedia?.(PANEL_QUERY).matches ?? false);
  useEffect(() => {
    const query = window.matchMedia?.(PANEL_QUERY);
    if (!query) return;
    const update = () => setFits(query.matches);
    update();
    query.addEventListener("change", update);
    return () => query.removeEventListener("change", update);
  }, []);
  return fits;
}

function wrColor(winRate: number): string {
  return winRate >= 0.535 ? "text-good" : winRate >= 0.49 ? "text-white/85" : "text-bad";
}

// S+ is dpm.lol-exclusive (tierScore >= 60). Other sources max out at S.
const TIER_RANK: Record<MetaTier["tier"], number> = {
  "S+": -1,
  S: 0,
  A: 1,
  B: 2,
  C: 3,
  D: 4,
};

const rowKey = (m: MetaTier) => `${m.championKey}-${m.role}`;

export function TierListView({ db, onClose, onSelectChampion, onDbUpdate }: Props) {
  const { t } = useTranslation();
  const [role, setRole] = useState<Role | "ALL">("TOP");
  // Single-role view sorts by tier by default (mobalytics-style sections).
  // Multi-role view sorts by winrate.
  const [sortKey, setSortKey] = useState<SortKey>("tier");
  const [sortDir, setSortDir] = useState<SortDir>("asc");
  const [search, setSearch] = useState("");
  const [refreshing, setRefreshing] = useState(false);
  // Shown inside the view: a toast lands on the top bar's buttons and can't be read.
  const [reloadFailed, setReloadFailed] = useState(false);
  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  const panelFits = usePanelFits();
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

  // db.meta has each champion's main lane only (what recommendations use).
  // This screen adds the other lanes, asked for when it opens.
  const fullTier = fullListTier(db, prefs.dpmTier);
  const [full, setFull] = useState<{ db: ChampionDb; list: FullTierList | null } | null>(null);
  useEffect(() => {
    if (!fullTier) return;
    let gone = false;
    fetchFullTierList(db, fullTier).then(
      (list) => { if (!gone) setFull({ db, list }); },
      () => { if (!gone) setFull({ db, list: null }); }
    );
    return () => { gone = true; };
  }, [db, fullTier]);
  const fullNow = fullTier && full?.db === db ? full : null;
  const meta = useMemo(() => (fullNow?.list ? withEveryLane(db, fullNow.list.meta) : db.meta), [db, fullNow]);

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
    setReloadFailed(false);
    try {
      for (const [key, value] of changes) if (value) await setPref(key, value);
      const fresh = await loadChampionDb(true, { waitForRankList: true });
      onDbUpdate?.(fresh);
    } catch {
      // loadChampionDb reads the prefs, so they're saved before the reload; on
      // failure roll back (unless a later change already overwrote them) so the
      // selectors/header keep matching the data still on screen.
      const current = usePrefsStore.getState().prefs;
      for (const [key, value] of changes) {
        if (value && current[key] === value) await setPref(key, previous[key]).catch(() => {});
      }
      // onChange drops this promise, so a failed reload must be handled here.
      setReloadFailed(true);
    } finally {
      if (--inFlight.current === 0) setRefreshing(false);
    }
  };
  // Same choice again. loadChampionDb answers with a poorer list when the
  // source is down, so a reload never swaps a better one for it.
  const reload = async () => {
    if (inFlight.current > 0) return;
    inFlight.current++;
    setRefreshing(true);
    setReloadFailed(false);
    try {
      const fresh = await loadChampionDb(true, { waitForRankList: true });
      const grade = listGrade(fresh);
      const worse = grade < listGrade(db);
      if (!worse) onDbUpdate?.(fresh);
      if (worse || grade <= 1 || fresh.metaSavedAt) setReloadFailed(true);
    } catch {
      setReloadFailed(true);
    } finally {
      if (--inFlight.current === 0) setRefreshing(false);
    }
  };
  // Kept as an alias for the dpm-only call sites (tier/platform/timeframe).
  const applyDpmFilter = applyFilter;
  const showSections = role !== "ALL" && sortKey === "tier";

  const rows = useMemo(() => {
    const filtered = meta.filter((m) => {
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
  }, [db, meta, role, search, sortKey, sortDir]);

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

  // Looked up in the rows on screen: changing role or searching never leaves
  // a panel about a champion that is no longer in the list.
  const selected = panelFits ? rows.find((m) => rowKey(m) === selectedKey) : undefined;
  const closePanel = () => {
    dialogRef.current?.querySelector<HTMLElement>("tbody [aria-pressed=true]")?.focus();
    setSelectedKey(null);
  };
  useEscape(selected ? closePanel : onClose);
  // First click selects, a second one on the same row opens the guide.
  const pickRow = (m: MetaTier) => {
    if (!panelFits || m === selected) onSelectChampion?.(m.championKey, m.role);
    else setSelectedKey(rowKey(m));
  };
  const roleTab = (r: Role) => ROLE_TABS.find((x) => x.value === r)!;
  const reloadButton = (className: string) => (
    <button type="button" className={className} aria-disabled={refreshing} onClick={reload}>
      <RefreshCw aria-hidden="true" />
      {t("tierList.reload")}
    </button>
  );

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby={TIERLIST_TITLE_ID}
      ref={dialogRef}
      className="shift-ui tier-page iv-page fixed inset-0 z-40"
      onClick={(e) => e.target === e.currentTarget && onClose()}
    >
      <div className="tier-title">
        <div>
          <div className="eyebrow">
            {isDpm
              ? `dpm.lol · ${rankLabel(prefs.dpmTier)} · ${DPM_PLATFORM_LABELS[prefs.dpmPlatform]}`
              : fullTier // op.gg has no region filter: its numbers are worldwide
                ? `op.gg · ${rankLabel(fullTier as DpmTier)} · ${t("tierList.allRegions")}`
                : "Meta"}
          </div>
          <h2 id={TIERLIST_TITLE_ID}>Tier List</h2>
        </div>
        <div className="tier-search">
          <Search aria-hidden="true" />
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder={t("championPicker.searchPlaceholder")}
            aria-label={t("championPicker.searchAriaLabel")}
          />
        </div>
      </div>
      <div className="tier-bar">
        <Tabs
          tabs={ROLE_TABS.map((r) => ({ value: r.value, label: t(r.labelKey), icon: r.icon && <img src={r.icon} alt="" /> }))}
          active={role}
          onChange={setRole}
          ariaLabel={t("championPicker.filterByRoleAria")}
        />
        {/* Source + bracket selector — lets the user pick their own rank
            instead of always seeing the default plat+ aggregate. */}
        <div className="tier-filters">
          {refreshing && <span className="tier-busy" role="status">{t("tierList.refreshing")}</span>}
          <label htmlFor="tierlist-source">{t("tierList.source")}</label>
          <select
            id="tierlist-source"
            value={prefs.metaSource}
            disabled={refreshing}
            onChange={(e) => applyFilter({ source: e.target.value as SourceVal })}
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
          {/* The rank select stays when the list fell back to the general one:
              picking a rank loads that rank's list again, so it is not a dead control. */}
          {prefs.metaSource === "dpm" && (
            <>
              <select
                value={prefs.dpmTier}
                disabled={refreshing}
                onChange={(e) => applyDpmFilter({ tier: e.target.value as DpmTier })}
                title={t("tierList.rankTitle")}
              >
                {/* op.gg has no Silver+: only offered while it is the saved choice. */}
                {DPM_TIER_ORDER.filter((tier) => isDpmEnabled() || tier !== "silver_plus" || prefs.dpmTier === tier).map((tier) => (
                  <option key={tier} value={tier}>{rankLabel(tier)}</option>
                ))}
              </select>
              {isDpm && (
              <>
              <select
                value={prefs.dpmPlatform}
                disabled={refreshing}
                onChange={(e) => applyDpmFilter({ platform: e.target.value as DpmPlatform })}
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
                title={t("tierList.timeframeTitle")}
              >
                <option value="7days">{t("tierList.days7")}</option>
                <option value="30days">{t("tierList.days30")}</option>
              </select>
              </>
              )}
            </>
          )}
          {!isEmpty && reloadButton("tier-reload")}
        </div>
      </div>
      {reloadFailed && (
        <p className="tier-note" role="alert">{t("tierList.reloadFailed")}. {t("tierList.reloadNoAnswer")}</p>
      )}
      {allRanksNote && (
        <p className="tier-note" role="status" data-testid="tierlist-all-ranks">{t("tierList.allRanksNote")}</p>
      )}
      {staticNote && (
        <p className="tier-note" role="status" data-testid="tierlist-static">{t("tierList.staticNote")}</p>
      )}
      {db.metaSavedAt && (
        <p className="tier-note" role="status" data-testid="tierlist-saved">{savedAgo(db.metaSavedAt, t)}</p>
      )}
      {fullTier && !isEmpty && !fullNow && (
        <p className="tier-note" role="status">{t("tierList.fullLoading")}</p>
      )}
      {fullNow && !isEmpty && !fullNow.list && (
        <p className="tier-note" role="status" data-testid="tierlist-short">{t("tierList.shortNote")}</p>
      )}
      {fullNow?.list && fullNow.list.missing.length > 0 && (
        <p className="tier-note" role="status" data-testid="tierlist-missing">
          {t("tierList.missingNote", { names: fullNow.list.missing.join(", ") })}
        </p>
      )}
      {fullNow?.list?.old && (
        <p className="tier-note" role="status" data-testid="tierlist-full-old">{t("tierList.fullOldNote")}</p>
      )}
      {!staticNote && !allRanksNote && !isOpggRank && db.metaSourceUsed && db.metaSourceRequested && db.metaSourceUsed !== db.metaSourceRequested && (
        <p
          className="tier-note"
          role="status"
          title={t("tierList.fallbackTip", { requested: db.metaSourceRequested, used: db.metaSourceUsed })}
        >
          {t("tierList.usingFallback", { used: db.metaSourceUsed })}
        </p>
      )}

      <div className="tier-body" aria-busy={refreshing}>
        {isEmpty ? (
          <div className="tier-panel tier-empty">
            <h2>{t("tierList.noData")}</h2>
            <p>{t("tierList.noDataHint")}</p>
            {reloadButton("tier-go")}
          </div>
        ) : (
          <div className="tier-panel">
            <div className="tier-scroll">
              <table>
                <thead>
                  <tr>
                    <th scope="col">#</th>
                    <Th label={t("tierList.colChampion")} sortKey="name" current={sortKey} dir={sortDir} onClick={toggleSort} />
                    <Th label={t("tierList.colRole")} current={null} sortKey={null} />
                    <Th label="Tier" sortKey="tier" current={sortKey} dir={sortDir} onClick={toggleSort} />
                    <Th label={t("tierList.colWinrate")} sortKey="winRate" current={sortKey} dir={sortDir} onClick={toggleSort} />
                    <Th label={t("tierList.colPickrate")} sortKey="pickRate" current={sortKey} dir={sortDir} onClick={toggleSort} />
                    <Th label={t("tierList.colBanrate")} sortKey="banRate" current={sortKey} dir={sortDir} onClick={toggleSort} />
                  </tr>
                </thead>
                <tbody>
                  {rows.length === 0 && (
                    <tr>
                      <td colSpan={7}>
                        <div className="tier-empty" role="status"><h2>{t("championPicker.noResults")}</h2></div>
                      </td>
                    </tr>
                  )}
                  {rows.map((m, i) => {
                    const c = db.champions[m.championKey];
                    if (!c) return null;
                    // Tier section header: insert before first row of each tier
                    // when sorted by tier in single-role view (mobalytics style).
                    const prevTier = i > 0 ? rows[i - 1].tier : null;
                    const showTierHeader = showSections && m.tier !== prevTier;
                    return (
                      <Fragment key={rowKey(m)}>
                        {showTierHeader && (
                          <tr className="tier-section">
                            <td colSpan={7}>
                              <b>{m.tier} Tier</b>
                              <span>
                                · {tierCounts[m.tier]}{" "}
                                {tierCounts[m.tier] === 1
                                  ? t("tierList.champOne")
                                  : t("tierList.champMany")}
                              </span>
                            </td>
                          </tr>
                        )}
                        <tr className={m === selected ? "tier-row on" : "tier-row"} onClick={() => pickRow(m)}>
                          <td className="tier-pos">{i + 1}</td>
                          <td>
                            <div className="tier-champ">
                              <img src={c.iconUrl} alt={c.name} loading="lazy" />
                              <button type="button" aria-pressed={panelFits ? m === selected : undefined}>{c.name}</button>
                              {m.games !== undefined && m.games < FEW_GAMES && (
                                <span className="tier-few" title={t("tierList.fewGamesTip", { games: m.games })}>
                                  {t("tierList.fewGames")}
                                </span>
                              )}
                            </div>
                          </td>
                          <td>
                            <span className="tier-role">
                              <img src={roleTab(m.role).icon} alt="" />
                              {t(roleTab(m.role).labelKey)}
                            </span>
                          </td>
                          <td><span data-tier={m.tier}>{m.tier}</span></td>
                          <td className={`tier-num tier-wr ${wrColor(m.winRate)}`}>{pct(m.winRate, m.games)}</td>
                          <td className="tier-num">{pct(m.pickRate, m.games)}</td>
                          <td className="tier-num">{pct(m.banRate, m.games)}</td>
                        </tr>
                      </Fragment>
                    );
                  })}
                </tbody>
              </table>
            </div>
            <div className="tier-foot">
              <span>
                {rows.length}{" "}
                {rows.length === 1 ? t("tierList.champOne") : t("tierList.champMany")} · {t("nav.patch").toLowerCase()}{" "}
                {displayPatch(fullNow?.list?.patch ?? db.patch)}
              </span>
              <span>{t("tierList.sortHint")}</span>
            </div>
          </div>
        )}
        {selected && (
          <aside className="tier-best" aria-live="polite" aria-label={db.champions[selected.championKey].name}>
            <div className="tier-art">
              <img
                key={selected.championKey}
                src={db.champions[selected.championKey].splashUrl}
                alt=""
                onError={(e) => { e.currentTarget.hidden = true; }}
              />
              <div className="eyebrow">{selected.tier} Tier · {t(roleTab(selected.role).labelKey)}</div>
              <h2>{db.champions[selected.championKey].name}</h2>
              <button type="button" className="tier-close" aria-label={t("common.close")} title={t("common.close")} onClick={closePanel}>
                <X aria-hidden="true" />
              </button>
            </div>
            <div className="tier-in">
              <dl className="tier-stats">
                <div><dt>{t("tierList.colWinrate")}</dt><dd className={wrColor(selected.winRate)}>{pct(selected.winRate, selected.games)}</dd></div>
                <div><dt>{t("tierList.colPickrate")}</dt><dd>{pct(selected.pickRate, selected.games)}</dd></div>
                <div><dt>{t("tierList.colBanrate")}</dt><dd>{pct(selected.banRate, selected.games)}</dd></div>
              </dl>
              <button type="button" className="tier-go" onClick={() => onSelectChampion?.(selected.championKey, selected.role)}>
                {t("tierList.openGuide")}
                <ArrowRight aria-hidden="true" />
              </button>
            </div>
          </aside>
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
}: {
  label: string;
  sortKey: SortKey | null;
  current: SortKey | null;
  dir?: SortDir;
  onClick?: (k: SortKey) => void;
}) {
  if (!sortKey) return <th scope="col">{label}</th>;
  const isActive = sortKey === current;
  const Arrow = !isActive ? ArrowUpDown : dir === "asc" ? ArrowUp : ArrowDown;
  return (
    <th
      scope="col"
      aria-sort={!isActive ? "none" : dir === "asc" ? "ascending" : "descending"}
      onClick={() => onClick?.(sortKey)}
    >
      <button type="button" className={isActive ? "text-accent" : undefined}>
        {label}
        <Arrow aria-hidden="true" />
      </button>
    </th>
  );
}
