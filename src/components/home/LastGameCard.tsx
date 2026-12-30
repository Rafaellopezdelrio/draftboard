// "Your last game" on the home screen, in full: result, score, build and
// the key numbers next to the average of your rank. The details (items,
// runes, damage, kill share, score) come from the game kept on this PC;
// without it the card falls back to the numbers every stored game has.

import { useTranslation } from "react-i18next";
import type { Champion } from "../../types/champion";
import type { MatchRow } from "../../services/matchRepo";
import type { Region } from "../../services/riotApi";
import { cachedMatch } from "../../services/matchCache";
import { gameTags, killShare, scoreAll } from "../../engine/matchDetail";
import { bracketForTier } from "../../engine/rankBenchmarks";
import { perfTargets } from "../../engine/perfScore";
import { queueName } from "../ui/queueName";
import { ItemSlots, RuneImgs, SpellImg } from "../coach/PostGameParts";
import { LpChange } from "../ui/LpChange";
import { ScoreRing } from "../ui/ScoreRing";

interface Props {
  game: MatchRow;
  champ: Champion | undefined;
  opponent: Champion | undefined;
  account: { puuid: string; region: Region } | null;
  /** Solo/Duo tier, for the score and the rank averages. */
  tier: string | null;
  patch: string;
  /** null = ranked without a reliable figure; undefined = not ranked. */
  lpChange?: number | null;
  ago: (ms: number) => string;
}

interface Stat {
  key: string;
  value: string;
  sub?: string;
  /** Average of your rank in this role; null = no comparison. */
  target: number | null;
  raw: number;
  /** Shown as the target text. */
  fmt?: (n: number) => string;
}

export function LastGameCard({ game, champ, opponent, account, tier, patch, lpChange, ago }: Props) {
  const { t, i18n } = useTranslation();
  const full = account ? cachedMatch(account, game.matchId) : null;
  const me = (account && full?.participants.find((p) => p.puuid === account.puuid)) || null;
  const scores = full ? scoreAll(full, tier) : null;
  const mine = me ? scores?.get(me.puuid) : undefined;
  const tags = full && me && scores ? gameTags(full, me, scores) : [];
  const min = game.durationSec / 60;
  const targets = perfTargets(bracketForTier(tier), game.position || null);
  const kda = (game.kills + game.assists) / Math.max(1, game.deaths);
  const thousands = (n: number) => `${(n / 1000).toLocaleString(i18n.language, { maximumFractionDigits: 1 })}k`;

  const stats: Stat[] = [
    {
      key: "kda",
      value: `${game.kills} / ${game.deaths} / ${game.assists}`,
      sub: t("profile.kdaValue", { n: kda.toFixed(2) }),
      raw: kda,
      target: targets?.kda ?? null,
      fmt: (n) => n.toFixed(1),
    },
  ];
  if (min > 0 && game.position !== "UTILITY") {
    stats.push({ key: "csMin", value: (game.cs / min).toFixed(1), sub: t("simpleHome.cs", { n: game.cs }), raw: game.cs / min, target: targets?.csMin ?? null, fmt: (n) => n.toFixed(1) });
  }
  if (me) {
    stats.push({ key: "damage", value: thousands(me.totalDamageDealtToChampions ?? 0), raw: 0, target: null });
    stats.push({ key: "kp", value: `${Math.round(killShare(full!, me) * 100)}%`, raw: 0, target: null });
  }
  if (min > 0 && game.visionScore != null) {
    stats.push({ key: "visionMin", value: (game.visionScore / min).toFixed(2), sub: String(game.visionScore), raw: game.visionScore / min, target: targets?.visionMin ?? null, fmt: (n) => n.toFixed(2) });
  }
  if (min > 0 && game.goldEarned != null) {
    stats.push({ key: "goldMin", value: String(Math.round(game.goldEarned / min)), sub: thousands(game.goldEarned), raw: 0, target: null });
  }

  return (
    <div className="pool-result" data-testid="home-last-game">
      <div className="flex items-center gap-4">
        <span className="relative shrink-0">
          {champ && <img src={champ.iconUrl} alt="" className="w-20 h-20 rounded-lg" />}
          {me?.champLevel != null && (
            <span className="absolute -left-1 -bottom-1 text-[10px] iv-fig px-1 rounded bg-black/80 text-white/80">{me.champLevel}</span>
          )}
        </span>
        <div className="min-w-0 flex-1">
          <h2 className={`text-[22px] font-semibold ${game.win ? "text-good" : "text-bad"}`}>
            {t(game.win ? "simpleHome.wonWith" : "simpleHome.lostWith", { name: champ?.name ?? "—" })}
          </h2>
          <p className="text-[13px] text-white/55">
            {queueName(t, game.queueId)} · {t("simpleHome.minutes", { n: Math.round(min) })} · {ago(game.gameEndTimestampMs)}
            {lpChange !== undefined && <LpChange value={lpChange} chip className="ml-2 px-1.5" />}
          </p>
          {me && (
            <div className="flex items-center gap-2 mt-2 flex-wrap">
              <span className="flex gap-0.5">
                <SpellImg id={me.summoner1Id} patch={patch} size={22} />
                <SpellImg id={me.summoner2Id} patch={patch} size={22} />
              </span>
              <RuneImgs perks={me.perks} size={22} row />
              <ItemSlots items={me.items ?? []} patch={patch} size={26} />
            </div>
          )}
        </div>
        <div className="flex flex-col items-center gap-1 shrink-0">
          {mine && <ScoreRing score={mine.score} place={mine.place} size={64} />}
          {opponent && (
            <span className="flex items-center gap-1.5 text-[11px] text-white/45">
              {t("profile.vs")}
              <img src={opponent.iconUrl} alt={opponent.name} title={opponent.name} className="w-7 h-7 rounded-md" />
            </span>
          )}
        </div>
      </div>

      {tags.length > 0 && (
        <div className="flex gap-1 flex-wrap">
          {tags.map((tag) => (
            <span key={tag} className="text-[11px] font-semibold rounded-[3px] px-1.5 py-0.5 bg-accent/15 text-accent-soft">
              {t(`profile.tag.${tag}`)}
            </span>
          ))}
        </div>
      )}

      <p className="pool-kda">{stats[0].value}</p>
      <details>
        <summary>{t("simpleHome.moreDetails")}</summary>
      <dl className="grid grid-cols-[repeat(auto-fit,minmax(140px,1fr))] gap-2">
        {stats.map((s) => {
          const above = s.target != null ? s.raw >= s.target : null;
          return (
            <div key={s.key} className="rounded-lg bg-white/[0.03] px-3 py-2 min-w-0">
              <dt className="text-[11px] text-white/45 truncate">{t(`simpleHome.lastStat.${s.key}`)}</dt>
              <dd className="text-[16px] iv-fig text-white whitespace-nowrap">{s.key === "kda" ? s.sub : s.value}</dd>
              {s.target != null && s.fmt ? (
                <dd className={`text-[11px] iv-fig ${above ? "text-good" : "text-bad"}`}>
                  {above ? "▲" : "▼"} {t("simpleHome.rankAvg", { n: s.fmt(s.target) })}
                </dd>
              ) : (
                s.sub && <dd className="text-[11px] text-white/40 iv-fig truncate">{s.sub}</dd>
              )}
            </div>
          );
        })}
      </dl>
      </details>
    </div>
  );
}
