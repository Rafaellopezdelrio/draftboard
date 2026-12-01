import { useMemo, useState, useCallback } from "react";
import { useTranslation } from "react-i18next";
import { useShallow } from "zustand/react/shallow";
import type { ChampionDb } from "../types/champion";
import { useDraftStore, type Side } from "../state/draftStore";
import { ChampionPicker } from "./ChampionPicker";
import { Plus, Ban, Shield, Swords, RotateCcw } from "lucide-react";

interface Props {
  db: ChampionDb;
  lcuConnected?: boolean;
}

export function DraftBoard({ db, lcuConnected = false }: Props) {
  const { t } = useTranslation();
  // Shallow-select only the slots/setters the board uses, so champ-select
  // frames that touch unrelated store fields (phase, timerSec, myCellId) don't
  // re-render the whole grid. Setters are stable Zustand refs.
  const { ally, enemy, bans, setPick, setBan, reset } = useDraftStore(
    useShallow((s) => ({
      ally: s.ally,
      enemy: s.enemy,
      bans: s.bans,
      setPick: s.setPick,
      setBan: s.setBan,
      reset: s.reset,
    }))
  );
  const [picker, setPicker] = useState<
    | { kind: "pick"; side: Side; index: number }
    | { kind: "ban"; side: Side; index: number }
    | null
  >(null);

  // Memoise the champion list — Object.values() returns a NEW array every
  // render, which makes ChampionPicker's diffing think the prop changed
  // and triggers its expensive grid re-render on every keystroke.
  const champList = useMemo(() => Object.values(db.champions), [db.champions]);

  // Memoise the "already taken" set. Recomputed only when picks/bans change;
  // ChampionPicker uses this to grey-out unavailable champions.
  const allTaken = useMemo(
    () =>
      [
        ...ally.map((s) => s.championKey),
        ...enemy.map((s) => s.championKey),
        ...bans.ally,
        ...bans.enemy,
      ].filter((x): x is string => Boolean(x)),
    [ally, enemy, bans.ally, bans.enemy]
  );

  const hasAnyPick = useMemo(
    () =>
      ally.some((s) => s.championKey) ||
      enemy.some((s) => s.championKey) ||
      bans.ally.length > 0 ||
      bans.enemy.length > 0,
    [ally, enemy, bans.ally, bans.enemy]
  );

  // Stable callbacks for the picker — prevents SideColumn from re-rendering
  // each parent render. Inline arrow fns create a new ref every time and
  // bypass React.memo on the child.
  const openPick = useCallback(
    (side: Side, index: number) =>
      setPicker({ kind: "pick", side, index }),
    []
  );
  const openBan = useCallback(
    (side: Side, index: number) =>
      setPicker({ kind: "ban", side, index }),
    []
  );

  return (
    <div className="grid grid-cols-2 gap-3">
      <SideColumn
        title={t("draft.yourTeam")}
        side="ally"
        slots={ally}
        bans={bans.ally}
        db={db}
        onPickClick={(i) => openPick("ally", i)}
        onBanClick={(i) => openBan("ally", i)}
      />
      <SideColumn
        title={t("draft.enemies")}
        side="enemy"
        slots={enemy}
        bans={bans.enemy}
        db={db}
        onPickClick={(i) => openPick("enemy", i)}
        onBanClick={(i) => openBan("enemy", i)}
      />

      {!lcuConnected && hasAnyPick && (
        <div className="col-span-2 flex justify-center pt-1">
          <button
            onClick={reset}
            className="inline-flex items-center gap-1.5 text-xs text-white/55 hover:text-white px-3 py-1.5 rounded-md ring-1 ring-border-subtle hover:ring-bad/50 hover:bg-bad/5 transition"
          >
            <RotateCcw className="w-3 h-3" />
            {t("draft.resetDraft")}
          </button>
        </div>
      )}

      {picker && (
        <ChampionPicker
          champions={champList}
          excludeKeys={allTaken}
          onPick={(c) => {
            if (picker.kind === "pick") setPick(picker.side, picker.index, c.key);
            else setBan(picker.side, picker.index, c.key);
            setPicker(null);
          }}
          onClose={() => setPicker(null)}
        />
      )}
    </div>
  );
}

interface SideColumnProps {
  title: string;
  side: Side;
  slots: ReturnType<typeof useDraftStore.getState>["ally"];
  bans: string[];
  db: ChampionDb;
  onPickClick: (i: number) => void;
  onBanClick: (i: number) => void;
}

function SideColumn({
  title,
  side,
  slots,
  bans,
  db,
  onPickClick,
  onBanClick,
}: SideColumnProps) {
  const { t } = useTranslation();
  const isAlly = side === "ally";
  const accentRing = isAlly ? "ring-accent/30" : "ring-white/15";
  // Less aggressive enemy header — was "text-bad" (loud red), now softer slate
  // so the eye focuses on champion icons, not on the header chrome.
  const accentText = isAlly ? "text-accent" : "text-white/55";
  const iconText = isAlly ? "text-accent" : "text-bad/80";
  return (
    <div className="space-y-2">
      <div className="flex items-center gap-1.5 px-1">
        {isAlly ? (
          <Shield className={`w-3.5 h-3.5 ${iconText}`} />
        ) : (
          <Swords className={`w-3.5 h-3.5 ${iconText}`} />
        )}
        <h3 className={`text-[11px] uppercase tracking-widest font-semibold ${accentText}`}>
          {title}
        </h3>
      </div>

      {/* Bans row */}
      <div className="flex gap-1 px-1">
        {Array.from({ length: 5 }).map((_, i) => {
          const key = bans[i];
          const champ = key ? db.champions[key] : null;
          return (
            <button
              key={i}
              onClick={() => onBanClick(i)}
              className="relative w-7 h-7 rounded-full bg-bg-card ring-1 ring-border-subtle overflow-hidden hover:ring-bad/60 transition"
              title={champ?.name ?? `Ban ${i + 1}`}
            >
              {champ ? (
                <>
                  <img
                    src={champ.iconUrl}
                    alt={champ.name}
                    className="w-full h-full grayscale opacity-70"
                  />
                  <Ban className="absolute inset-0 m-auto w-3.5 h-3.5 text-bad/90" />
                </>
              ) : (
                <Ban className="w-3 h-3 text-white/20 m-auto" />
              )}
            </button>
          );
        })}
      </div>

      {/* Pick slots */}
      <div className="space-y-1.5">
        {slots.map((slot) => {
          const champ = slot.championKey ? db.champions[slot.championKey] : null;
          // Right-click opens the champion guide via a window event
          // (App.tsx listens). Lets us avoid prop-drilling
          // onShowGuide through DraftBoard. No-op on empty slots.
          const handleContext = (e: React.MouseEvent) => {
            if (!champ) return;
            e.preventDefault();
            window.dispatchEvent(
              new CustomEvent("draft:show-champion-guide", {
                detail: { championKey: champ.key },
              })
            );
          };
          return (
            <button
              key={slot.index}
              onClick={() => onPickClick(slot.index)}
              onContextMenu={handleContext}
              title={champ ? t("draft.rightClickGuide", { name: champ.name }) : undefined}
              className={`relative w-full flex items-center gap-2.5 overflow-hidden ${
                champ
                  ? "bg-bg-card/60 ring-1 " + accentRing + " hover:bg-bg-card"
                  : "bg-transparent ring-1 ring-dashed ring-white/10 hover:ring-accent/40 hover:bg-bg-card/30"
              } rounded-md ${champ ? "p-2" : "p-1.5"} transition group`}
            >
              {/* Splash backdrop — fades in on hover when slot has a champ.
                * Adds visual richness without breaking layout (absolute
                * positioned, parent has overflow-hidden). DDragon loading
                * splash hashes are champion ID + 0. */}
              {champ && (
                <div
                  className="absolute inset-0 pointer-events-none opacity-0 group-hover:opacity-30 transition-opacity duration-300 bg-cover bg-center"
                  style={{
                    backgroundImage: `linear-gradient(90deg, rgba(11,14,20,0.85) 0%, rgba(11,14,20,0.5) 60%, transparent 100%), url(${champ.splashUrl})`,
                  }}
                />
              )}
              <div
                className={`relative z-10 ${
                  champ ? "w-11 h-11" : "w-8 h-8"
                } rounded overflow-hidden ${
                  champ
                    ? "bg-bg-elev ring-1 ring-border-subtle"
                    : "bg-transparent ring-1 ring-dashed ring-white/10 group-hover:ring-accent/40"
                } flex items-center justify-center transition`}
              >
                {champ ? (
                  <img
                    src={champ.iconUrl}
                    alt={champ.name}
                    className="w-full h-full"
                  />
                ) : (
                  <Plus className="w-3.5 h-3.5 text-white/20 group-hover:text-accent/70 transition" />
                )}
              </div>
              <div className="relative z-10 text-left flex-1 min-w-0">
                {champ ? (
                  <>
                    <p className="text-sm text-white font-medium truncate">
                      {champ.name}
                    </p>
                    <p className="text-[11px] text-white/50 truncate">
                      {champ.title}
                    </p>
                  </>
                ) : (
                  <p className="text-[11px] text-white/35">
                    {t(isAlly ? "draft.pickSlotAlly" : "draft.pickSlotEnemy", { n: slot.index + 1 })}
                  </p>
                )}
              </div>
            </button>
          );
        })}
      </div>
    </div>
  );
}
