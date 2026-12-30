import { memo, useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { Markdown } from "./ui/Markdown";
import type { ChampionDb, CounterEntry, Role } from "../types/champion";
import { getMatchupTips, inferEnemyRoles, isLaneOpponent } from "../data/matchupTips";
import { usePrefsStore } from "../state/prefsStore";
import { Panel } from "./ui/Panel";
import { Lightbulb, Bot, Sparkles } from "lucide-react";
import { generateMatchupTips, getCachedMatchupTips } from "../services/aiMatchupTips";
import { aiReady } from "../services/aiProvider";
import { useAiGate } from "../services/aiGate";
import { AiOffNotice } from "./ui/AiOffNotice";
import { beatsEnemy, pairWinRate } from "../engine/matchupCounters";

interface Props {
  db: ChampionDb;
  enemyKeys: string[];
  myChampionKey?: string | null;
  myRole?: Role | null;
  /** Live matchup win rates in your role (useEnemyCounters). */
  counters?: CounterEntry[];
}

/** One card per enemy, your lane opponent first: short tips by moment of the
 *  game for your champion against theirs (AI, on its own for the lane
 *  opponent), the curated notes, and the counters next to them — who beats
 *  them in your role and how your champion does (Rafael, 07/12). */
function MatchupTipsPanelInner({ db, enemyKeys, myChampionKey, myRole, counters = [] }: Props) {
  const { t } = useTranslation();
  // Curated tips are static UI copy, not AI output — they follow the
  // interface locale. `aiCoachLanguage` stays on the generated ones.
  const panelLang = usePrefsStore((s) => s.prefs.uiLocale);
  const idToName = useMemo(() => {
    const m = new Map<string, string>();
    for (const c of Object.values(db.champions)) m.set(c.key, c.id);
    return m;
  }, [db]);
  // Champ select hides enemy positions; guess them so tips can tell your
  // lane opponent apart from the rest of the enemy team.
  const enemyRoles = useMemo(() => inferEnemyRoles(enemyKeys.map((k) => db.champions[k]?.id)), [db, enemyKeys]);

  if (enemyKeys.length === 0) return null;
  const lane = (i: number) => !!myRole && isLaneOpponent(myRole, enemyRoles[i] ?? null);
  const order = enemyKeys.map((k, i) => ({ key: k, i })).sort((a, b) => Number(lane(b.i)) - Number(lane(a.i)));

  return (
    <Panel
      padding="sm"
      collapsible
      defaultOpen
      storageKey="matchupTips"
      icon={<Lightbulb className="w-3 h-3" />}
      title={t("matchupTips.title")}
    >
      <div className="space-y-2">
        {order.map(({ key, i }) => {
          const en = db.champions[key];
          if (!en) return null;
          const curated = getMatchupTips(undefined, [key], idToName, panelLang);
          const beats = beatsEnemy(counters, key);
          const mine = myChampionKey ? pairWinRate(counters, myChampionKey, key) : null;
          const isLane = lane(i);
          return (
            <div key={key} className="p-2 rounded ring-1 ring-border-subtle bg-bg-card/60 space-y-1" data-testid="matchup-card">
              <div className="flex items-center gap-2">
                <img src={en.iconUrl} alt="" className="w-6 h-6 rounded shrink-0" loading="lazy" />
                <p className="text-[11px] uppercase tracking-widest text-accent font-semibold flex-1">
                  vs {en.name}
                  {isLane && <span className="ml-1.5 normal-case tracking-normal text-white/45">· {t("matchupTips.laneOpponent")}</span>}
                </p>
                {mine && (
                  <span
                    className={`text-[11px] tabular-nums ${mine.winRate >= 0.5 ? "text-good" : "text-bad"}`}
                    title={t("matchupTips.pairTitle", { games: mine.sampleSize })}
                  >
                    {t(mine.winRate >= 0.5 ? "matchupTips.youWin" : "matchupTips.theyWin", {
                      wr: Math.round(mine.winRate * 100),
                    })}
                  </span>
                )}
              </div>
              {myChampionKey && myRole && (
                <AiMatchupRow
                  db={db}
                  myChampionKey={myChampionKey}
                  enemyKey={key}
                  role={myRole}
                  enemyRole={enemyRoles[i] ?? null}
                  auto={isLane}
                />
              )}
              {curated.map((c, n) => (
                <p key={n} className="text-xs text-white/75 leading-relaxed">
                  {c.tip}
                </p>
              ))}
              {beats.length > 0 && (
                <div className="flex items-center flex-wrap gap-1.5 text-[11px]" data-testid="matchup-counters">
                  <span className="text-white/45">{t("matchupTips.beatenBy")}</span>
                  {beats.map((b) => {
                    const c = db.champions[b.championKey];
                    if (!c) return null;
                    return (
                      <span key={b.championKey} className="inline-flex items-center gap-1 text-white/80">
                        <img src={c.iconUrl} alt="" className="w-4 h-4 rounded" loading="lazy" />
                        {c.name} <span className="text-good tabular-nums">{Math.round(b.winRate * 100)} %</span>
                      </span>
                    );
                  })}
                </div>
              )}
            </div>
          );
        })}
      </div>
    </Panel>
  );
}

export function AiMatchupRow({
  db,
  myChampionKey,
  enemyKey,
  role,
  enemyRole,
  auto,
}: {
  db: ChampionDb;
  myChampionKey: string;
  enemyKey: string;
  role: Role;
  /** Inferred enemy role; null = unknown (not your lane opponent). */
  enemyRole: Role | null;
  /** Ask the AI without a click (your lane opponent). */
  auto: boolean;
}) {
  const { t } = useTranslation();
  const me = db.champions[myChampionKey];
  const en = db.champions[enemyKey];
  const provider = usePrefsStore((s) => s.prefs.aiProvider);
  const apiKey = usePrefsStore((s) =>
    s.prefs.aiProvider === "groq"
      ? s.prefs.groqApiKey
      : s.prefs.aiProvider === "gemini"
        ? s.prefs.geminiApiKey
        : s.prefs.anthropicApiKey
  );
  const lang = usePrefsStore((s) => s.prefs.aiCoachLanguage);
  // AI turned off: nothing is asked on its own, only with the button.
  const aiEnabled = usePrefsStore((s) => s.prefs.aiCoachEnabled);
  // Groq works without a personal key through Draftboard's server.
  const ready = aiReady(provider, apiKey, usePrefsStore((s) => s.prefs.riotProxyUrl));

  const gate = useAiGate();
  const [text, setText] = useState("");
  const [loading, setLoading] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  async function generate() {
    if (!me || !en) return;
    if (!ready) {
      setErr(t("matchupTips.configApiKey", { provider }));
      return;
    }
    setErr(null);
    setLoading(true);
    try {
      setText(
        await generateMatchupTips({
          provider,
          apiKey: apiKey ?? "",
          championA: Number(me.key),
          championAName: me.name,
          championB: Number(en.key),
          championBName: en.name,
          position: role,
          enemyPosition: enemyRole,
          patch: db.patch,
          language: lang,
        })
      );
    } catch {
      setErr(t("matchupTips.aiFailed"));
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    if (!me || !en) return;
    let stale = false;
    setText("");
    setErr(null);
    if (gate !== "open") return;
    getCachedMatchupTips(Number(me.key), Number(en.key), role, db.patch, enemyRole, lang).then((c) => {
      if (stale) return;
      if (c) setText(c.tipsText);
      else if (auto && ready && aiEnabled) void generate();
    });
    return () => {
      stale = true;
    };
    // generate() reads the same inputs listed here.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [myChampionKey, enemyKey, role, enemyRole, db.patch, auto, lang, gate]);

  if (!me || !en) return null;
  // Saved tips are advice for this game too. Said once, on the lane opponent.
  if (gate !== "open") return auto ? <AiOffNotice /> : null;

  return (
    <div className="rounded bg-purple-400/5 ring-1 ring-purple-400/20 px-2 py-1.5">
      {text ? (
        <Markdown source={text} className="text-xs text-white/85" />
      ) : (
        <button
          onClick={generate}
          disabled={loading || !ready}
          className="text-[11px] text-accent hover:underline disabled:opacity-40 inline-flex items-center gap-1"
        >
          {loading ? <Bot className="w-3 h-3 animate-pulse" /> : <Sparkles className="w-3 h-3" />}
          {loading ? t("matchupTips.aiLoading") : t("matchupTips.aiTips", { me: me.name })}
        </button>
      )}
      {err && <p className="text-[10px] text-bad mt-1">{err}</p>}
    </div>
  );
}

/** Memoised export — prevents re-render when parent (App) re-renders
 * but our concrete props (enemyKeys array, db ref, champion/role) didn't
 * change. */
export const MatchupTipsPanel = memo(MatchupTipsPanelInner);
