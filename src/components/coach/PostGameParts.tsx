// Post-game pieces around the coach: the match header (result, KDA, key
// numbers, objectives), the full scoreboard, the fights and the gold graph.
// All from match-v5 and its timeline, always from the player's side.

import { useId } from "react";
import { useTranslation } from "react-i18next";
import { Castle } from "lucide-react";
import type { MatchFull, MatchParticipant, MatchTimeline } from "../../services/riotApi";
import type { ChampionDb } from "../../types/champion";
import { queueLabel } from "../../data/queueNames";
import { clockMs, goldDiffSeries, groupFights, killEvents } from "../../engine/postGame";

type Champs = ChampionDb["champions"];
const n = (v: number | undefined) => v ?? 0;
const kilo = (v: number) => (Math.abs(v) >= 1000 ? `${(v / 1000).toFixed(1)}k` : String(Math.round(v)));
const signed = (v: number) => `${v >= 0 ? "+" : "−"}${kilo(Math.abs(v))}`;

function champOf(champs: Champs, id: number) {
  return champs[String(id)];
}

export function MatchHero({ match, me, champs }: { match: MatchFull; me: MatchParticipant | null; champs: Champs }) {
  const { t } = useTranslation();
  const minutes = match.durationSec / 60;
  const champ = me ? champOf(champs, me.championId) : undefined;
  const team = me ? match.participants.filter((p) => p.teamId === me.teamId) : [];
  const teamKills = team.reduce((s, p) => s + n(p.kills), 0);
  const kp = me && teamKills > 0 ? Math.round(((n(me.kills) + n(me.assists)) / teamKills) * 100) : null;
  const objectives = (teamId: number) => match.teams?.find((tm) => tm.teamId === teamId)?.objectives;
  const mine = me ? objectives(me.teamId) : undefined;
  const theirs = me ? objectives(me.teamId === 100 ? 200 : 100) : undefined;
  const tone = me ? (me.win ? "76 155 255" : "255 93 110") : "255 255 255";
  const stats: Array<[string, string, string | null]> = me
    ? [
        [t("coach.stats.cs"), String(n(me.cs)), t("coach.perMin", { n: (n(me.cs) / minutes).toFixed(1) })],
        [t("coach.stats.kp"), kp != null ? `${kp}%` : "—", null],
        [t("coach.stats.damage"), kilo(n(me.totalDamageDealtToChampions)), null],
        [t("coach.stats.gold"), kilo(n(me.goldEarned)), t("coach.perMin", { n: Math.round(n(me.goldEarned) / minutes) })],
        [t("coach.stats.vision"), String(n(me.visionScore)), null],
      ]
    : [];
  return (
    <section
      className="iv-panel relative overflow-hidden p-4 flex items-center gap-5 flex-wrap"
      style={{ background: `linear-gradient(90deg, rgb(${tone} / 0.14), rgb(${tone} / 0) 50%), var(--surface-1)` }}
      data-testid="match-hero"
    >
      {me && <span className={`absolute left-0 inset-y-0 w-[3px] ${me.win ? "bg-good" : "bg-bad"}`} aria-hidden="true" />}
      {champ && <img src={champ.iconUrl} alt="" className="w-14 h-14 rounded-lg" />}
      <div>
        {me && (
          <p className={`text-[22px] font-bold leading-tight ${me.win ? "text-good" : "text-bad"}`}>
            {t(me.win ? "coach.victory" : "coach.defeat")}
          </p>
        )}
        <p className="text-[12px] text-white/50">
          {Math.round(match.durationSec / 60)}min · {queueLabel(match.queueId)}
        </p>
      </div>
      {me && (
        <div>
          <p className="text-[22px] iv-fig text-white leading-tight">
            {n(me.kills)} / <span className="text-bad">{n(me.deaths)}</span> / {n(me.assists)}
          </p>
          <p className="text-[12px] text-white/50 iv-fig">
            {t("coach.kdaRatio", { n: ((n(me.kills) + n(me.assists)) / Math.max(1, n(me.deaths))).toFixed(2) })}
          </p>
        </div>
      )}
      {stats.length > 0 && (
        <dl className="flex gap-5 flex-wrap">
          {stats.map(([label, value, sub]) => (
            <div key={label}>
              <dt className="text-[11px] text-white/45">{label}</dt>
              <dd className="text-[15px] iv-fig text-white">
                {value}
                {sub && <span className="ml-1 text-[11px] text-white/45 font-normal">{sub}</span>}
              </dd>
            </div>
          ))}
        </dl>
      )}
      {mine && theirs && (
        <dl className="ml-auto flex gap-4 text-center" aria-label={t("coach.objectives.title")}>
          {(["tower", "dragon", "baron"] as const).map((k) => (
            <div key={k}>
              <dt className="text-[11px] text-white/45">{t(`coach.objectives.${k}`)}</dt>
              <dd className="text-[14px] iv-fig">
                <span className="text-good">{mine[k].kills}</span>
                <span className="text-white/30"> – </span>
                <span className="text-bad">{theirs[k].kills}</span>
              </dd>
            </div>
          ))}
        </dl>
      )}
    </section>
  );
}

export function Scoreboard({ match, me, champs, patch }: {
  match: MatchFull; me: MatchParticipant | null; champs: Champs; patch: string;
}) {
  const { t } = useTranslation();
  const myTeam = me?.teamId ?? 100;
  const maxDmg = Math.max(1, ...match.participants.map((p) => n(p.totalDamageDealtToChampions)));
  const minutes = match.durationSec / 60;
  const grid = "grid grid-cols-[minmax(0,1.6fr)_80px_70px_minmax(0,1fr)_56px_48px_minmax(0,1.5fr)] gap-3 items-center";
  return (
    <div className="flex flex-col gap-3" data-testid="scoreboard">
      {[myTeam, myTeam === 100 ? 200 : 100].map((teamId) => {
        const players = match.participants.filter((p) => p.teamId === teamId);
        const won = players[0]?.win;
        return (
          <section key={teamId} className="iv-panel p-3">
            <div className="flex items-center gap-2 px-2 pb-2">
              <span className={`w-[3px] h-4 rounded-sm ${teamId === myTeam ? "bg-good" : "bg-bad"}`} aria-hidden="true" />
              <h3 className={`text-[14px] font-semibold ${teamId === myTeam ? "text-good" : "text-bad"}`}>
                {t(teamId === myTeam ? "coach.myTeam" : "coach.enemyTeam")}
              </h3>
              {won !== undefined && (
                <span className="text-[12px] text-white/50">{t(won ? "coach.victory" : "coach.defeat")}</span>
              )}
              <span className="ml-auto text-[12px] text-white/50 iv-fig">
                {players.reduce((s, p) => s + n(p.kills), 0)} · {kilo(players.reduce((s, p) => s + n(p.goldEarned), 0))}
              </span>
            </div>
            <div className={`${grid} px-2 pb-1.5 text-[11px] text-white/40`} aria-hidden="true">
              <span>{t("coach.cols.player")}</span>
              <span>{t("coach.cols.kda")}</span>
              <span>{t("coach.cols.cs")}</span>
              <span>{t("coach.cols.damage")}</span>
              <span>{t("coach.cols.gold")}</span>
              <span>{t("coach.cols.vision")}</span>
              <span>{t("coach.cols.items")}</span>
            </div>
            <ul className="flex flex-col gap-0.5">
              {players.map((p) => {
                const c = champOf(champs, p.championId);
                const isMe = p.puuid === me?.puuid;
                return (
                  <li key={p.participantId ?? p.puuid} className={`${grid} rounded-lg px-2 py-1.5 ${isMe ? "bg-white/[0.05]" : ""}`}>
                    <span className="flex items-center gap-2 min-w-0">
                      {c ? <img src={c.iconUrl} alt={c.name} className="w-8 h-8 rounded-md shrink-0" /> : <span className="w-8 h-8 rounded-md bg-white/5 shrink-0" />}
                      <span className="min-w-0">
                        <span className={`block text-[13px] truncate ${isMe ? "text-accent-soft font-semibold" : "text-white"}`}>
                          {p.riotId?.split("#")[0] ?? c?.name ?? `#${p.championId}`}
                        </span>
                        <span className="block text-[11px] text-white/45 truncate">
                          {c?.name ?? `#${p.championId}`} · {n(p.champLevel)}
                        </span>
                      </span>
                    </span>
                    <span className="text-[12px] iv-fig text-white">
                      {n(p.kills)}/<span className="text-bad">{n(p.deaths)}</span>/{n(p.assists)}
                    </span>
                    <span className="text-[12px] iv-fig text-white">
                      {n(p.cs)} <span className="text-white/40 font-normal">({(n(p.cs) / minutes).toFixed(1)})</span>
                    </span>
                    <span className="flex items-center gap-2 min-w-0">
                      <span className="text-[12px] iv-fig text-white w-10 shrink-0">{kilo(n(p.totalDamageDealtToChampions))}</span>
                      <span className="flex-1 h-1.5 rounded-full bg-white/[0.07] overflow-hidden">
                        <span
                          className={`block h-full rounded-full ${teamId === myTeam ? "bg-good" : "bg-bad"}`}
                          style={{ width: `${(n(p.totalDamageDealtToChampions) / maxDmg) * 100}%` }}
                        />
                      </span>
                    </span>
                    <span className="text-[12px] iv-fig text-tier-a">{kilo(n(p.goldEarned))}</span>
                    <span className="text-[12px] iv-fig text-white/70">{n(p.visionScore)}</span>
                    <span className="flex gap-0.5">
                      {(p.items ?? []).map((id, i) => (
                        <img
                          key={`${id}-${i}`}
                          src={`https://ddragon.leagueoflegends.com/cdn/${patch}/img/item/${id}.png`}
                          alt=""
                          className="w-[22px] h-[22px] rounded-[3px]"
                        />
                      ))}
                    </span>
                  </li>
                );
              })}
            </ul>
          </section>
        );
      })}
    </div>
  );
}

export function FightsTab({ match, timeline, me, champs }: {
  match: MatchFull; timeline: MatchTimeline | null; me: MatchParticipant | null; champs: Champs;
}) {
  const { t } = useTranslation();
  if (!timeline) return <p className="iv-panel p-6 text-sm text-white/55 text-center">{t("coach.noTimeline")}</p>;
  const myTeam = me?.teamId ?? 100;
  const byId = new Map(match.participants.map((p) => [p.participantId, p]));
  const fights = groupFights(killEvents(timeline), match.participants, myTeam);
  if (fights.length === 0) return <p className="iv-panel p-6 text-sm text-white/55 text-center">{t("coach.noFights")}</p>;
  const won = fights.filter((f) => f.mine > f.theirs).length;
  const icon = (pid: number, size = 26) => {
    const p = byId.get(pid);
    if (!p) return <Castle className="w-5 h-5 text-white/45" aria-label={t("coach.structure")} />;
    const c = champOf(champs, p.championId);
    const ring = p.teamId === myTeam ? "ring-good/70" : "ring-bad/70";
    return c ? (
      <img src={c.iconUrl} alt={c.name} title={c.name} style={{ width: size, height: size }} className={`rounded-md ring-1 ${ring}`} />
    ) : (
      <span style={{ width: size, height: size }} className={`rounded-md bg-white/5 ring-1 ${ring}`} />
    );
  };
  return (
    <div className="flex flex-col gap-2" data-testid="fights">
      <p className="text-[13px] text-white/60">{t("coach.fightsWon", { won, count: fights.length })}</p>
      <ul className="flex flex-col gap-1.5">
        {fights.map((f, i) => {
          const tone = f.mine > f.theirs ? "good" : f.mine < f.theirs ? "bad" : "meh";
          return (
            <li key={i} className="iv-panel relative overflow-hidden flex items-start gap-3 pl-4 pr-3 py-2.5">
              <span className={`absolute left-0 inset-y-0 w-[3px] bg-${tone}`} aria-hidden="true" />
              <div className="w-16 shrink-0">
                <p className="text-[13px] iv-fig text-white">{clockMs(f.start)}</p>
                <p className={`text-[12px] iv-fig text-${tone}`}>
                  {f.mine} – {f.theirs}
                </p>
              </div>
              <ul className="flex flex-wrap gap-x-4 gap-y-1.5">
                {f.kills.map((k, j) => (
                  <li key={j} className="flex items-center gap-1.5">
                    {icon(k.killer)}
                    <span className="text-white/35 text-[12px]" aria-hidden="true">›</span>
                    {icon(k.victim)}
                  </li>
                ))}
              </ul>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

export function GoldTab({ match, timeline, me }: { match: MatchFull; timeline: MatchTimeline | null; me: MatchParticipant | null }) {
  const { t } = useTranslation();
  const uid = useId().replace(/:/g, "");
  const series = me ? goldDiffSeries(timeline, match.participants, me.participantId) : [];
  if (series.length < 2) return <p className="iv-panel p-6 text-sm text-white/55 text-center">{t("coach.noTimeline")}</p>;
  const W = 760;
  const H = 200;
  const PAD = 4;
  const max = Math.max(1000, ...series.map((p) => Math.max(Math.abs(p.team), Math.abs(p.lane ?? 0))));
  const x = (i: number) => (i / (series.length - 1)) * W;
  const y = (v: number) => H / 2 - (v / max) * (H / 2 - PAD);
  const line = (vals: Array<number | null>) =>
    vals.map((v, i) => (v == null ? "" : `${i === 0 || vals[i - 1] == null ? "M" : "L"}${x(i).toFixed(1)},${y(v).toFixed(1)}`)).join(" ");
  const teamLine = line(series.map((p) => p.team));
  const area = `${teamLine} L${W},${H / 2} L0,${H / 2} Z`;
  const last = series[series.length - 1];
  const hasLane = series.some((p) => p.lane != null);
  return (
    <section className="iv-panel p-4 flex flex-col gap-3" data-testid="gold-graph">
      <div className="flex items-center gap-4 flex-wrap text-[12px]">
        <span className="flex items-center gap-1.5 text-white/70">
          <span className="w-3 h-[2px] bg-white/80" aria-hidden="true" />
          {t("coach.goldTeam")}
          <span className={`iv-fig ${last.team >= 0 ? "text-good" : "text-bad"}`}>{signed(last.team)}</span>
        </span>
        {hasLane && (
          <span className="flex items-center gap-1.5 text-white/70">
            <span className="w-3 h-[2px] bg-accent-soft" aria-hidden="true" />
            {t("coach.goldLane")}
            {last.lane != null && <span className={`iv-fig ${last.lane >= 0 ? "text-good" : "text-bad"}`}>{signed(last.lane)}</span>}
          </span>
        )}
      </div>
      <svg viewBox={`0 0 ${W} ${H}`} className="w-full h-auto" role="img" aria-label={t("coach.goldTeam")}>
        <defs>
          <clipPath id={`${uid}-up`}>
            <rect x="0" y="0" width={W} height={H / 2} />
          </clipPath>
          <clipPath id={`${uid}-down`}>
            <rect x="0" y={H / 2} width={W} height={H / 2} />
          </clipPath>
        </defs>
        {[5, 10, 15, 20, 25, 30, 35, 40, 45].filter((m) => m < series.length).map((m) => (
          <g key={m}>
            <line x1={x(m)} x2={x(m)} y1={0} y2={H} stroke="rgb(255 255 255 / 0.05)" />
            <text x={x(m) + 3} y={H - 4} fontSize="10" fill="rgb(255 255 255 / 0.35)">{m}</text>
          </g>
        ))}
        <line x1={0} x2={W} y1={H / 2} y2={H / 2} stroke="rgb(255 255 255 / 0.15)" />
        <path d={area} fill="var(--color-good)" fillOpacity="0.22" clipPath={`url(#${uid}-up)`} />
        <path d={area} fill="var(--color-bad)" fillOpacity="0.22" clipPath={`url(#${uid}-down)`} />
        <path d={teamLine} fill="none" stroke="rgb(255 255 255 / 0.8)" strokeWidth="1.6" strokeLinejoin="round" />
        {hasLane && (
          <path d={line(series.map((p) => p.lane))} fill="none" stroke="var(--color-accent-soft)" strokeWidth="1.4" strokeDasharray="4 3" />
        )}
        <text x={4} y={12} fontSize="10" fill="rgb(255 255 255 / 0.4)">+{kilo(max)}</text>
        <text x={4} y={H - 16} fontSize="10" fill="rgb(255 255 255 / 0.4)">−{kilo(max)}</text>
      </svg>
    </section>
  );
}
