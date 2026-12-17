// Left navigation: brand on top, the app's places in quiet groups, settings
// and what the app sees (League client, patch) at the foot. The active place
// is a raised violet-tinted row with a short brand bar on its left edge.

import { useState } from "react";
import { ChevronDown, Wifi, WifiOff } from "lucide-react";
import { Logo } from "./ui/Logo";

export interface SideNavItem {
  key: string;
  label: string;
  icon: React.ReactNode;
  onClick: () => void;
  /** Small dot on the right (e.g. a live game is running). */
  dot?: boolean;
  /** Sub-places: the row opens/closes them below itself instead of a page. */
  children?: SideNavItem[];
}

interface Props {
  groups: SideNavItem[][];
  footer: SideNavItem[];
  active: string | null;
  connected: boolean;
  connectedLabel: string;
  waitingLabel: string;
  patchLabel: string;
}

function NavRow({ item, active, expanded, sub }: { item: SideNavItem; active: boolean; expanded?: boolean; sub?: boolean }) {
  return (
    <button
      type="button"
      onClick={item.onClick}
      aria-current={active ? "page" : undefined}
      aria-expanded={item.children ? expanded : undefined}
      title={item.label}
      className={`group relative w-full flex items-center gap-3 ${sub ? "h-8 lg:pl-9 text-[12.5px]" : "h-9 text-[13px]"} px-3 rounded-md font-medium transition-colors ${
        active ? "text-white" : "text-white/60 hover:text-white hover:bg-white/[0.035]"
      }`}
      style={
        active
          ? { background: "var(--btn)", boxShadow: "var(--btn-shadow)" }
          : undefined
      }
    >
      {active && (
        <span
          aria-hidden="true"
          className="absolute -left-3 top-1/2 -translate-y-1/2 h-4 w-[3px] rounded-r bg-accent"
        />
      )}
      <span className={`shrink-0 [&>svg]:w-4 [&>svg]:h-4 ${active ? "text-accent-soft" : "text-white/45 group-hover:text-white/70"}`}>
        {item.icon}
      </span>
      <span className="truncate hidden lg:inline">{item.label}</span>
      {item.dot && <span className="ml-auto w-1.5 h-1.5 rounded-full bg-accent hidden lg:block" />}
      {item.children && (
        <ChevronDown
          aria-hidden="true"
          className={`ml-auto w-3.5 h-3.5 text-white/35 transition-transform hidden lg:block ${expanded ? "rotate-180" : ""}`}
        />
      )}
    </button>
  );
}

export function SideNav({ groups, footer, active, connected, connectedLabel, waitingLabel, patchLabel }: Props) {
  // Parent rows (Settings) open in place; they stay open while one of their
  // pages is the current place.
  const [openKeys, setOpenKeys] = useState<string[]>([]);
  const toggle = (key: string) =>
    setOpenKeys((ks) => (ks.includes(key) ? ks.filter((k) => k !== key) : [...ks, key]));
  return (
    <nav
      aria-label="Draftboard"
      className="fixed inset-y-0 left-0 z-30 flex flex-col px-3 py-4"
      style={{ width: "var(--nav-w)", background: "var(--ink-0)", boxShadow: "inset -1px 0 0 var(--line)" }}
    >
      <div className="px-1 mb-5 overflow-hidden">
        <Logo size={26} />
      </div>
      <div className="flex-1 overflow-y-auto overflow-x-hidden -mx-3 px-3 space-y-1">
        {groups.map((g, i) => (
          <div key={i} className={i > 0 ? "pt-3 mt-3 border-t border-[var(--line)] space-y-0.5" : "space-y-0.5"}>
            {g.map((it) => (
              <NavRow key={it.key} item={it} active={active === it.key} />
            ))}
          </div>
        ))}
      </div>
      <div className="pt-3 mt-3 border-t border-[var(--line)] space-y-0.5">
        {footer.map((it) => {
          if (!it.children) return <NavRow key={it.key} item={it} active={active === it.key} />;
          const childActive = it.children.some((c) => c.key === active);
          const expanded = childActive || openKeys.includes(it.key);
          return (
            <div key={it.key} className="space-y-0.5">
              <NavRow
                item={{ ...it, onClick: () => !childActive && toggle(it.key) }}
                active={false}
                expanded={expanded}
              />
              {expanded &&
                it.children.map((c) => <NavRow key={c.key} item={c} active={active === c.key} sub />)}
            </div>
          );
        })}
        <div
          className="flex items-center gap-2 px-3 pt-3 text-[12px] text-white/45"
          title={connected ? connectedLabel : waitingLabel}
        >
          {connected ? (
            <Wifi className="w-3.5 h-3.5 text-good shrink-0" />
          ) : (
            <WifiOff className="w-3.5 h-3.5 shrink-0" />
          )}
          <span className="hidden lg:flex flex-col leading-tight min-w-0">
            <span className="truncate">{connected ? connectedLabel : waitingLabel}</span>
            <span className="truncate text-white/30">{patchLabel}</span>
          </span>
        </div>
      </div>
    </nav>
  );
}
