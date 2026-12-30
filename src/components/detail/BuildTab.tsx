// Build tab of the detailed view, as in the approved mockup (Rafael, 07/12):
// runes already adjusted for the enemy team with what changed, spells and
// ability order, the item path with what changed, your lane opponent (tips by
// moment, who beats them, who beats you) and when you are strong.

import { useEffect, useMemo, useReducer, useState } from "react";
import { useTranslation } from "react-i18next";
import type { Champion, ChampionDb, CounterEntry, Role } from "../../types/champion";
import { fetchOpggBuild, pickBestBuild, pickMostPopular, topBuild, SUMMONER_SPELL_META, type OpggBuild } from "../../services/opggBuilds";
import { fetchMatchupBuild, type MatchupBuild } from "../../services/opggMatchupBuild";
import { fetchOpggMatchups, type OpggMatchup } from "../../services/opggMatchups";
import { opggRunesToPage } from "../../services/runePages";
import { applyRunesResult, applySummonerSpells } from "../../services/lcuService";
import { pickCoherentSpells } from "../../services/spellCoherence";
import { loadItemMeta, localItemName, subscribeToItemMeta } from "../../services/itemMeta";
import { getPerkName, subscribeToPerkIcons } from "../../services/perkIcons";
import { adaptRunePageFor } from "../../engine/runeAdvice";
import { suggestBuildAdaptations } from "../../engine/adaptiveBuildEngine";
import { buildMatchupPlan } from "../../engine/matchupPlan";
import { beatsEnemy } from "../../engine/matchupCounters";
import { getPowerSpikes, powerSpikeBars } from "../../data/powerSpikes";
import { usePrefsStore } from "../../state/prefsStore";
import { useRetryTick } from "../../hooks/useRetryTick";
import { laneOpponentKey, MIN_MATCHUP_BUILD_GAMES } from "../build/MatchupBuildCard";
import { ItemIcon, PerkIcon, SpellIcon, summonerSpellName } from "../build/icons";
import { SkillIcon } from "../build/SkillIcon";
import { AiMatchupRow } from "../MatchupTipsPanel";

const SECTION = "text-[11px] uppercase tracking-[0.14em] text-white/50 font-bold";
const ROW = "py-2 border-t border-border-subtle first:border-t-0 text-[13px] leading-relaxed";
const CARD = "rounded-2xl bg-bg-elev/60 border border-border-subtle p-4 min-w-0";

interface Props {
  db: ChampionDb;
  championKey: string;
  role: Role;
  enemyKeys: string[];
  /** Live matchup win rates in your role (useEnemyCounters). */
  counters: CounterEntry[];
}

/** Q/W/E in the order they reach five points (maxed first → last). */
export function maxOrder(order: string): string[] {
  const fifth: Record<string, number> = {};
  const n: Record<string, number> = {};
  order.split("").forEach((s, i) => {
    n[s] = (n[s] ?? 0) + 1;
    if (n[s] === 5 && fifth[s] === undefined) fifth[s] = i;
  });
  return ["Q", "W", "E"].sort((a, b) => (fifth[a] ?? 99) - (fifth[b] ?? 99));
}

export function BuildTab({ db, championKey, role, enemyKeys, counters }: Props) {
  const { t } = useTranslation();
  const lang = usePrefsStore((s) => s.prefs.uiLocale);
  const showApply = usePrefsStore((s) => s.prefs.showRuneImportButton);
  const champ = db.champions[championKey];
  const oppKey = laneOpponentKey(db, role, enemyKeys);
  const opp = oppKey ? db.champions[oppKey] : undefined;

  // Re-render when item names / rune names arrive.
  const [, tick] = useReducer((n: number) => n + 1, 0);
  useEffect(() => subscribeToItemMeta(tick), []);
  useEffect(() => subscribeToPerkIcons(tick), []);
  useEffect(() => void loadItemMeta(db.patch), [db.patch]);

  const want = champ ? `${champ.id}:${role}` : "";
  const [general, setGeneral] = useState<{ key: string; data: OpggBuild | null } | null>(null);
  const again = useRetryTick(general?.key === want && !general.data ? general : null, want);
  useEffect(() => {
    if (!champ) return;
    let stale = false;
    void fetchOpggBuild(champ.id, role).then((data) => !stale && setGeneral({ key: want, data }));
    return () => {
      stale = true;
    };
  }, [champ, role, want, again]);
  const build = general?.key === want ? general.data : null;

  const pairKey = champ && opp ? `${champ.id}:${role}:${opp.id}:${lang}` : "";
  const [pair, setPair] = useState<{ key: string; data: MatchupBuild | null } | null>(null);
  useEffect(() => {
    if (!champ || !opp) return;
    let stale = false;
    void fetchMatchupBuild(champ.id, role, opp.id, lang).then((r) => !stale && setPair({ key: pairKey, data: r?.build ?? null }));
    return () => {
      stale = true;
    };
  }, [champ, opp, role, lang, pairKey, again]);
  const vsBuild = pair?.key === pairKey ? pair.data : null;

  // op.gg matchup lists: who beats you, and who beats your opponent.
  const [mine, setMine] = useState<{ key: string; list: OpggMatchup[] } | null>(null);
  const [theirs, setTheirs] = useState<{ key: string; list: OpggMatchup[] } | null>(null);
  useEffect(() => {
    if (!champ) return;
    let stale = false;
    void fetchOpggMatchups(champ.id, role).then((list) => !stale && setMine({ key: want, list }));
    return () => {
      stale = true;
    };
  }, [champ, role, want, again]);
  const oppWant = opp ? `${opp.id}:${role}` : "";
  useEffect(() => {
    if (!opp) return;
    let stale = false;
    void fetchOpggMatchups(opp.id, role).then((list) => !stale && setTheirs({ key: oppWant, list }));
    return () => {
      stale = true;
    };
  }, [opp, role, oppWant, again]);
  const toChamp = (m: OpggMatchup) =>
    m.championId
      ? db.champions[String(m.championId)]
      : Object.values(db.champions).find((c) => c.id.toLowerCase() === m.championKey.toLowerCase());
  // Losses with enough games, worst first (op.gg win rates are 0-100).
  const losses = (list: OpggMatchup[] | undefined) =>
    (list ?? [])
      .filter((m) => m.play >= 50 && m.winRate < 48)
      .sort((a, b) => a.winRate - b.winRate)
      .slice(0, 3)
      .map(toChamp);
  const beatsYou = losses(mine?.key === want ? mine.list : undefined);
  const live = opp ? beatsEnemy(counters, opp.key).map((c) => db.champions[c.championKey]) : [];
  const beatsOpp = live.length > 0 ? live : losses(theirs?.key === oppWant ? theirs.list : undefined);
  const laneBuild = vsBuild && (vsBuild.games === null || vsBuild.games >= MIN_MATCHUP_BUILD_GAMES) ? vsBuild : null;

  const runes = useMemo(() => {
    const top = build?.runes ? pickMostPopular(build.runes) : null;
    const page = top && champ ? opggRunesToPage(top, `${champ.name} ${role}`) : null;
    return page ? adaptRunePageFor(page, db.champions, enemyKeys) : null;
  }, [build, champ, role, db, enemyKeys]);

  const spells = champ ? pickCoherentSpells(champ, role, build?.summonerSpells?.[0]?.ids) : null;
  const skill = build?.skills.length
    ? build.skills.reduce((best, s) => (s.win / (s.play || 1) > best.win / (best.play || 1) ? s : best))
    : null;

  const items = useMemo(() => {
    const base = laneBuild ?? (build ? ({ starterItems: build.starterItems, coreItems: [pickBestBuild(build.coreItems)].filter(Boolean), boots: [pickBestBuild(build.boots)].filter(Boolean) } as unknown as MatchupBuild) : null);
    if (!base || !champ) return null;
    const top = build ? topBuild(build) : null;
    const late = top ? [top.fourth, top.fifth, top.sixth].flatMap((p) => p?.ids.slice(0, 1) ?? []) : [];
    const adaptations = suggestBuildAdaptations({ db, champion: champ, enemyKeys });
    const plain = buildMatchupPlan(base, [], late);
    const plan = buildMatchupPlan(base, adaptations, late);
    const changes = plan.steps
      .filter((s) => s.source === "team")
      .map((s) => ({ from: plain.steps.find((p) => p.slot === s.slot)?.ids[0] ?? null, to: s.ids[0], reason: s.reason ?? "" }));
    return { steps: plan.steps, changes, situational: plan.situational };
  }, [laneBuild, build, champ, db, enemyKeys, t]);

  const [status, setStatus] = useState("");
  useEffect(() => setStatus(""), [want]);
  async function apply() {
    setStatus(t("build.applying"));
    const [r, s] = await Promise.all([
      runes ? applyRunesResult(runes.page) : Promise.resolve(null),
      spells ? applySummonerSpells(spells.ids[0], spells.ids[1]) : Promise.resolve(false),
    ]);
    setStatus(r?.ok || s ? t("bt.applied") : t("bt.applyFailed"));
  }

  if (!champ) return null;
  const item = (id: number) => localItemName(id, `#${id}`);
  const perk = (id: number) => getPerkName(id) ?? t("build.perkFallback", { id });
  const loading = !general;

  return (
    <div className="flex flex-col gap-3" data-testid="build-tab">
      <div className="flex items-center gap-2">
        <img src={champ.iconUrl} alt="" className="w-7 h-7 rounded" />
        <p className="text-sm font-semibold text-white">{champ.name}</p>
        {loading && <span className="text-xs text-white/40">{t("build.loadingOptimal")}</span>}
        {showApply && (runes || spells) && (
          <button
            type="button"
            onClick={apply}
            className="ml-auto text-xs font-semibold px-3 py-1.5 rounded-md bg-accent text-white hover:bg-accent-deep transition"
            data-testid="bt-apply"
          >
            {t("bt.apply")}
          </button>
        )}
        {status && <span className="text-xs text-white/60">{status}</span>}
      </div>

      <div className="grid grid-cols-1 xl:grid-cols-2 gap-3 items-start">
        <section className={CARD}>
          {runes && (
            <div className={ROW} data-testid="bt-runes">
              <p className={`${SECTION} mb-1.5`}>{t("bt.runes")}</p>
              <div className="flex items-center flex-wrap gap-1.5">
                <PerkIcon id={runes.page.selectedPerkIds[0]} />
                <span className="font-semibold text-white mr-2">{perk(runes.page.selectedPerkIds[0])}</span>
                {runes.page.selectedPerkIds.slice(1, 4).map((id) => <PerkIcon key={id} id={id} small />)}
                <span className="w-2" />
                {runes.page.selectedPerkIds.slice(4, 6).map((id) => <PerkIcon key={id} id={id} small />)}
                <span className="w-2" />
                {runes.page.selectedPerkIds.slice(6).map((id, i) => <PerkIcon key={`s${i}`} id={id} small />)}
              </div>
              {runes.changes.map((c) => (
                <p key={`${c.from}-${c.to}`} className="text-xs mt-1" data-testid="bt-rune-change">
                  <span className="text-good">{t("bt.changed")}</span> {perk(c.from)} → {perk(c.to)}{" "}
                  <span className="text-white/50">({t(c.reasonKey)})</span>
                </p>
              ))}
            </div>
          )}

          {(spells || skill) && (
            <div className={ROW} data-testid="bt-spells">
              <p className={`${SECTION} mb-1.5`}>{t("bt.spells")}</p>
              {spells && (
                <div className="flex items-center flex-wrap gap-2">
                  {spells.ids.map((id) => (
                    <span key={id} className="inline-flex items-center gap-1.5">
                      <SpellIcon id={id} meta={SUMMONER_SPELL_META[id]} patch={db.patch} />
                      <span className="text-white">{summonerSpellName(id, t)}</span>
                    </span>
                  ))}
                  {spells.reasonKey && <span className="text-xs text-white/50">· {t(spells.reasonKey)}</span>}
                </div>
              )}
              {skill && (
                <div className="flex items-center flex-wrap gap-1.5 mt-1.5" data-testid="bt-skills">
                  <span className="text-white/60 text-xs">{t("bt.firstLevels")}</span>
                  {skill.order.slice(0, 3).split("").map((l, i) => (
                    <SkillIcon key={i} letter={l} championId={champ.id} patch={db.patch} />
                  ))}
                  <span className="text-white/60 text-xs ml-2">{t("bt.maxOrder")}</span>
                  {maxOrder(skill.order).map((l, i) => (
                    <span key={l} className="inline-flex items-center gap-1">
                      {i > 0 && <span className="text-white/30 text-xs">&gt;</span>}
                      <SkillIcon letter={l} championId={champ.id} patch={db.patch} />
                    </span>
                  ))}
                  <span className="text-white/60 text-xs ml-2">· {t("bt.ultWhenYouCan")}</span>
                </div>
              )}
            </div>
          )}

          {items && items.steps.length > 0 && (
            <div className={ROW} data-testid="bt-items">
              <p className={`${SECTION} mb-1.5`}>
                {t("bt.items")}
                {laneBuild && opp && <span className="normal-case tracking-normal font-normal text-white/40"> · {t("bt.vsOpp", { name: opp.name })}</span>}
              </p>
              <div className="flex items-center flex-wrap gap-1">
                {items.steps.map((s, i) => (
                  <span key={s.slot} className="inline-flex items-center gap-1">
                    {i > 0 && <span className="text-white/30 text-xs">→</span>}
                    {s.ids.map((id, j) => (
                      <span key={j} title={item(id)}>
                        <ItemIcon patch={db.patch} id={id} />
                      </span>
                    ))}
                  </span>
                ))}
              </div>
              {items.changes.map((c) => (
                <p key={c.to} className="text-xs mt-1" data-testid="bt-item-change">
                  <span className="text-good">{t("bt.changed")}</span> {c.from ? `${item(c.from)} → ` : ""}
                  {item(c.to)} {c.reason && <span className="text-white/50">({c.reason})</span>}
                </p>
              ))}
            </div>
          )}
          {items && items.situational.length > 0 && (
            <div className="flex items-center flex-wrap gap-x-3 gap-y-1 text-xs pt-1" data-testid="bt-item-extra">
              <span className="text-white/50">{t("bt.ifNeeded")}</span>
              {items.situational.map((a) => (
                <span key={a.itemId} className="inline-flex items-center gap-1.5">
                  <ItemIcon patch={db.patch} id={a.itemId} />
                  <span className="text-white/85">{item(a.itemId)}</span>
                  <span className="text-white/50">({a.reason})</span>
                </span>
              ))}
            </div>
          )}
          {!loading && !runes && !items && <p className="text-xs text-white/50">{t("build.loadFailed")}</p>}
        </section>

        <div className="flex flex-col gap-3 min-w-0">
          {opp && (
            <section className={CARD} data-testid="bt-opp">
              <p className={`${SECTION} mb-1.5 flex items-center gap-2`}>
                {t("bt.vsRival")}
                <img src={opp.iconUrl} alt="" className="w-5 h-5 rounded" />
                <span className="normal-case tracking-normal text-white">{opp.name}</span>
              </p>
              <AiMatchupRow db={db} myChampionKey={championKey} enemyKey={opp.key} role={role} enemyRole={role} auto />
              {/* op.gg sends its tip in English whatever language is asked. */}
              {laneBuild?.tip && lang === "en" && <p className="text-xs text-white/70 mt-1.5">{laneBuild.tip}</p>}
              <Counters
                label={t("matchupTips.beatenBy")}
                champs={beatsOpp}
                good
              />
              <Counters
                label={t("bt.beatsYou")}
                champs={beatsYou}
              />
            </section>
          )}
          <Spikes champ={champ} opp={opp} />
        </div>
      </div>
    </div>
  );
}

function Counters({ label, champs, good = false }: { label: string; champs: (Champion | undefined)[]; good?: boolean }) {
  const list = champs.filter((c): c is Champion => Boolean(c));
  if (list.length === 0) return null;
  return (
    <p className="flex items-center flex-wrap gap-1.5 text-xs mt-1.5">
      <span className="text-white/50">{label}</span>
      {list.map((c) => (
        <span key={c.key} className={`inline-flex items-center gap-1 ${good ? "text-white/85" : "text-bad"}`}>
          <img src={c.iconUrl} alt="" className="w-5 h-5 rounded" loading="lazy" />
          {c.name}
        </span>
      ))}
    </p>
  );
}

/** "Strong at: level 6 · first item … · he scales better: close before 30". */
function Spikes({ champ, opp }: { champ: Champion; opp: Champion | undefined }) {
  const { t } = useTranslation();
  const mine = getPowerSpikes(champ.id);
  if (!mine) return null;
  const strong = powerSpikeBars(mine).filter((b) => b.value >= 8);
  const theirs = opp ? getPowerSpikes(opp.id) : null;
  const diff = theirs ? theirs.fullBuild - mine.fullBuild : 0;
  return (
    <section className={CARD} data-testid="bt-spikes">
      <p className={`${SECTION} mb-1.5`}>{t("bt.spikes")}</p>
      <p className="text-[13px] text-white/85">
        {strong.length > 0 ? strong.map((b) => t(`bt.spike.${b.labelKey.split(".")[2]}`)).join(" · ") : t(mine.summaryKey)}
        {opp && diff >= 2 && <span className="text-meh"> · {t("bt.theyScale", { name: opp.name })}</span>}
        {opp && diff <= -2 && <span className="text-good"> · {t("bt.youScale", { name: opp.name })}</span>}
      </p>
    </section>
  );
}
