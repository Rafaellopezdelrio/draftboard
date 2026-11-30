// Left navigation: brand on top, the app's places in quiet groups, settings
// and what the app sees (League client, patch) at the foot. The active place
// is a raised violet-tinted row with a short brand bar on its left edge.

import { Wifi, WifiOff } from "lucide-react";
import { Logo } from "./ui/Logo";

export interface SideNavItem {
  key: string;
  label: string;
  icon: React.ReactNode;
  onClick: () => void;
  /** Small dot on the right (e.g. a live game is running). */
  dot?: boolean;
}

interface Props {
  groups: SideNavItem[][];
  footer: SideNavItem[];
  active: string;
  connected: boolean;
  connectedLabel: string;
  waitingLabel: string;
  patchLabel: string;
}

function NavRow({ item, active }: { item: SideNavItem; active: boolean }) {
  return (
    <button
      type="button"
      onClick={item.onClick}
      aria-current={active ? "page" : undefined}
      title={item.label}
      className={`group relative w-full flex items-center gap-3 h-9 px-3 rounded-md text-[13px] font-medium transition-colors ${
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
    </button>
  );
}

export function SideNav({ groups, footer, active, connected, connectedLabel, waitingLabel, patchLabel }: Props) {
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
        {footer.map((it) => (
          <NavRow key={it.key} item={it} active={active === it.key} />
        ))}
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
