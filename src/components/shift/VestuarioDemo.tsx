import { ArrowRight, ArrowUpRight, ChevronRight, Info, Users } from "lucide-react";
import { useTranslation } from "react-i18next";
import crest from "./assets/crest.svg";
import map from "./assets/map.png";
import lines from "./assets/lines.svg";
import pattern from "./assets/pattern.svg";

const roster = [
  ["Ornn", "TOP", 8, 13],
  ["Jarvan IV", "JGL", 9, 14],
  ["Orianna", "MID", 7, 12],
  ["Jinx", "ADC", 10, 16],
  ["Rakan", "SUP", 6, 10],
] as const;
const matches = [
  ["Rival A", "18 – 11", "29:41", true],
  ["Rival B", "9 – 17", "32:06", false],
  ["Rival C", "22 – 15", "34:52", true],
] as const;

export default function VestuarioDemo({ demo }: { demo: (name: string) => void }) {
  const { t } = useTranslation();
  const result = (win: boolean, key: number) => (
    <i key={key} className={win ? "result" : "result loss"}>{t(win ? "simpleHome.winShort" : "simpleHome.lossShort")}</i>
  );
  return <div className="shift-ui" data-testid="vestuario">
    <div className="pitch">
      <img className="pattern" src={pattern} alt="" />
      <div className="shell">
        <div className="title">
          <img className="crest" src={crest} alt="" />
          <div className="grow">
            <div className="eyebrow">{t("shift.myTeam")}</div>
            <h1>{t("shift.sampleTeam")}</h1>
            <div className="meta"><span>EUW</span><span>{t("shift.record")}</span><span className="good">60% WR</span>
              <div className="form">{[false,true,true,false,true].map(result)}</div>
            </div>
          </div>
          <button className="action" onClick={() => demo("Draft")}>{t("shift.prepare")} <ArrowUpRight className="ico" /></button>
        </div>
        <div className="pair sectionhead">
          <div className="label">{t("shift.five")} <span className="sky">/ 05</span></div>
          <button className="text" onClick={() => demo("Scout")}>{t("shift.analyze")} <Users className="ico" /></button>
        </div>
        <div className="roster">
          {roster.map(([champion, role, wins, games], i) => {
            const portrait = champion.replace(" ", "");
            const player = t("lobby.slot", { n: i + 1 });
            return <button key={player} className="poster" onClick={() => demo(player + " · " + champion)}>
              <div className="art"><img src={new URL(`./assets/${portrait}.jpg`, import.meta.url).href} alt="" /></div>
              <div className="corner"><span className="role">
                <img src={new URL(`./assets/role${i+1}.svg`, import.meta.url).href} alt="" />{role}
              </span></div>
              <div className="ident">
                <span className="type">{player}</span><ArrowUpRight className="ico" />
                <span className="champ">{champion}</span>
                <div className="pair"><b>{Math.round(100*wins/games)}% WR</b><span>{t("shift.games", { count: games })}</span></div>
              </div>
            </button>;
          })}
        </div>
        <div className="duo">
          <section className="panel plan">
            <div className="minimap"><img className="mapbase" src={map} alt="" /><div className="mapwash" /><img className="lines" src={lines} alt="" /></div>
            <div className="col">
              <div className="eyebrow">{t("shift.activePlan")}</div>
              <h2>{t("shift.plan")}</h2><p>{t("shift.call")}</p>
              <button className="text" onClick={() => demo(t("shift.board"))}>{t("shift.openBoard")} <ArrowRight className="ico" /></button>
            </div>
          </section>
          <section className="panel">
            <div className="pair"><h2>{t("shift.recent")}</h2>
              <button className="text" onClick={() => demo(t("shift.review"))}>{t("shift.review")} <ArrowUpRight className="ico" /></button>
            </div>
            {matches.map(([name, score, duration, win], i) => <button key={name} className="record" onClick={() => demo(name)}>
              {result(win,i)}<strong className="grow">{name}</strong><span className="score">{score}</span><small>{duration}</small><ChevronRight className="ico" />
            </button>)}
          </section>
        </div>
        <div className="foot"><span className="flex"><Info size={15} />{t("shift.samples")}</span>
          <button className="text" onClick={() => demo(t("shift.room"))}>{t("shift.about")}</button>
        </div>
      </div>
    </div>
  </div>;
}
