import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { ChartNoAxesCombined, Check, ChevronDown, Crosshair, Layers3, Map, Radio, ScanSearch, Swords, Users } from "lucide-react";
import type { SideNavItem } from "../SideNav";
import logo from "./assets/logo.svg";
import "./prototype.css";
import "./shift.css";
import "./solo-nav.css";

type Moment = "picks" | "build" | "live";

interface Props {
  active: string | null;
  groups: SideNavItem[][];
  footer: SideNavItem[];
  team: boolean;
  idle: boolean;
  moment: Moment | null;
  onTab: (tab: Moment) => void;
  onMode: (team: boolean) => void;
  demo: (name: string) => void;
  language: React.ReactNode;
}

export function TopNav({ active, groups, footer, team, idle, moment, onTab, onMode, demo, language }: Props) {
  const { t } = useTranslation();
  const [menu, setMenu] = useState<string | null>(null);
  const bar = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement | null>(null);
  useEffect(() => {
    if (!menu) return;
    const dismiss = (e: Event) => {
      if (!bar.current?.querySelector(".open-pop")?.contains(e.target as Node)) setMenu(null);
    };
    const close = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.preventDefault();
      e.stopPropagation();
      setMenu(null);
      trigger.current?.focus();
    };
    document.addEventListener("pointerdown", dismiss);
    document.addEventListener("focusin", dismiss);
    document.addEventListener("keydown", close, true);
    return () => {
      document.removeEventListener("pointerdown", dismiss);
      document.removeEventListener("focusin", dismiss);
      document.removeEventListener("keydown", close, true);
    };
  }, [menu]);
  const items = Object.fromEntries(groups.flat().map(item => [item.key, item]));
  const settings = footer[0];
  const open = (item: SideNavItem) => { setMenu(null); item.onClick(); };
  const entry = (item: SideNavItem, title = item.label) => {
    const current = item.key === active && !(item.key === "home" && moment);
    return <button data-key={item.key} className={current ? "tab on" : "tab"}
      aria-current={current ? "page" : undefined} title={title} onClick={() => open(item)}>
      {item.icon}{item.label}
    </button>;
  };
  const dropdown = (item: SideNavItem, list: SideNavItem[]) => {
    const profile = item.key === "profile";
    const label = profile ? t("shift.profileOptions") : item.label;
    const expanded = menu === item.key;
    const selected = list.some(i => i.key === active);
    return <div className={`pop-anchor ${profile ? "split-profile" : "gear"}${expanded ? " open-pop" : ""}`}>
      {profile && entry(item, t("shift.myProfile"))}
      <button className={selected ? "tab on" : "tab"} data-key={profile ? "profile-menu" : item.key}
        title={label} aria-label={label} aria-expanded={expanded} aria-controls={expanded ? "solo-" + item.key : undefined}
        onClick={e => {trigger.current = e.currentTarget; setMenu(expanded ? null : item.key);}}>
        {profile ? <ChevronDown className="chev" aria-hidden="true" /> : item.icon}
      </button>
      {expanded && <div className="solo-list" id={"solo-" + item.key}>
        {list.map(i => <button key={i.key} data-route={i.key} onClick={() => open(i)}
          aria-current={i.key === active ? "page" : undefined}>
          {i.icon}{i.label}{i.key === active && <Check />}
        </button>)}
      </div>}
    </div>;
  };
  return <div className={team ? "shift-ui shift-top" : "shift-ui shift-top solo-nav"} ref={bar}>
    <header>
      <div className="head">
        <div className="brand"><img src={logo} alt="" />Five Shift</div>
        <div className="modes">
          <button aria-pressed={!team} onClick={() => {setMenu(null);onMode(false);}}>SoloQ</button>
          <button disabled={!idle} title={idle ? t("shift.samples") : t("shift.inGame")} aria-pressed={team}
            onClick={() => {setMenu(null);onMode(true);}}>{t("shift.team")}</button>
        </div>
        <nav aria-label="Five Shift">
          {team ? [t("shift.room"),"Scout","Draft",t("shift.board"),t("shift.review")].map((label,i)=>{
            const Icon = [Users,ScanSearch,Swords,Map,ChartNoAxesCombined][i];
            return <button key={label} className={i ? "tab" : "tab on"} aria-current={i ? undefined : "page"}
              title={i ? t("shift.demoOnly") : label} onClick={()=> i ? demo(label) : onMode(true)}>
              <Icon className="ico" />{label}
            </button>;
          }) : <>
            {entry(items.home)}
            {dropdown(items.profile, [items.champions, items.trends, items.lesson])}
            {entry(items.tier)}
            {entry(items.coach, t("commands.coach"))}
            {entry(items.ai)}
          </>}
        </nav>
        <div className={team ? "flex tight" : "tools"}>
          {team ? <button className="text demo" onClick={()=>demo(t("shift.room"))}>Demo</button> : <>
            {entry(items.search)}
            {dropdown(settings, [...(settings.children ?? []), ...footer.slice(1)])}
          </>}
          {language}
        </div>
      </div>
    </header>
    {!team && moment && <div className="game-strip"><div className="shell">
      <div className="eyebrow">{t("shift.game")}</div>
      {(["picks", "build", "live"] as const).map((key, index) => {
        const Icon = [Crosshair, Layers3, Radio][index];
        return <button key={key} data-tab={key} aria-pressed={moment === key && (!active || active === "home")}
          onClick={() => onTab(key)}><Icon />{t(`tabs.${key}`)}</button>;
      })}
      {/* Riot only shares the scoreboard from the loading screen on. */}
      {!items.live.dot && <span className="match-hint" id="match-hint">{t("shift.liveSoon")}</span>}
      <button data-key="live" className="match-link" data-live={items.live.dot} disabled={!items.live.dot}
        aria-describedby={items.live.dot ? undefined : "match-hint"}
        aria-pressed={active === "live"} onClick={() => open(items.live)}>
        <span />{items.live.label}
      </button>
    </div></div>}
  </div>;
}
