// "What to buy next" in game: the next item of the op.gg build for my champion
// and role, its parts (owned ones ticked), what the current gold buys now and
// the route to the sixth item. Recipes and prices from Data Dragon.

import { useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { Check } from "lucide-react";
import type { Role } from "../../types/champion";
import { fetchOpggBuild, topBuild } from "../../services/opggBuilds";
import { getItemMeta, loadItemMeta, subscribeToItemMeta } from "../../services/itemMeta";
import { planFromBuild, planNextPurchase } from "../../engine/buildPath";
import { useRetryTick } from "../../hooks/useRetryTick";

const ROLES: Role[] = ["TOP", "JUNGLE", "MIDDLE", "BOTTOM", "UTILITY"];

function ItemImg({ patch, id, size = 32, dim = false, ring = false }: {
  patch: string; id: number; size?: number; dim?: boolean; ring?: boolean;
}) {
  return (
    <img
      src={`https://ddragon.leagueoflegends.com/cdn/${patch}/img/item/${id}.png`}
      alt={getItemMeta(patch, id)?.name ?? ""}
      width={size}
      height={size}
      className={`rounded-[5px] ${dim ? "opacity-35 grayscale" : ""} ${ring ? "ring-2 ring-tier-a" : "ring-1 ring-white/10"}`}
    />
  );
}

/** Loads the planned build for a champion + role once per pair. */
export function usePlannedBuild(championDdId: string | null, role: Role | null): number[] | null {
  const [plan, setPlan] = useState<{ key: string; ids: number[] | null } | null>(null);
  const key = championDdId && role ? `${championDdId}:${role}` : null;
  const again = useRetryTick(plan?.key === key && !plan?.ids ? plan : null, key);
  useEffect(() => {
    if (!key || !championDdId || !role) return;
    let alive = true;
    fetchOpggBuild(championDdId, role).then((b) => {
      if (alive) setPlan({ key, ids: b ? planFromBuild(topBuild(b)) : null });
    });
    return () => {
      alive = false;
    };
  }, [key, championDdId, role, again]);
  return plan?.key === key ? plan.ids : null;
}

export function BuildPathCard({ patch, championDdId, position, owned, gold }: {
  patch: string | null;
  championDdId: string | null;
  position: string | null | undefined;
  owned: number[];
  gold: number;
}) {
  const { t } = useTranslation();
  const role = ROLES.includes(position as Role) ? (position as Role) : null;
  const plan = usePlannedBuild(championDdId, role);
  const [, force] = useState(0);
  useEffect(() => {
    if (patch) void loadItemMeta(patch);
    return subscribeToItemMeta(() => force((n) => n + 1));
  }, [patch]);

  const ownedSig = owned.join(",");
  const next = useMemo(() => {
    if (!patch || !plan) return null;
    return planNextPurchase({
      plan,
      owned,
      gold,
      recipe: (id) => {
        const m = getItemMeta(patch, id);
        return m ? { goldTotal: m.goldTotal, from: m.from } : null;
      },
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- ownedSig stands in for owned
  }, [patch, plan, ownedSig, gold]);

  if (!patch || !next) return null;
  const meta = getItemMeta(patch, next.target);
  return (
    <div className="rounded-lg bg-black/25 p-2.5 space-y-2" data-testid="build-path">
      <div className="flex items-center gap-2.5">
        <ItemImg patch={patch} id={next.target} size={36} />
        <div className="min-w-0">
          <p className="text-[13px] font-semibold text-white truncate">{meta?.name ?? ""}</p>
          <p className="text-[11px] text-white/55">
            {next.toGo > 0 ? t("overlay.toGo", { gold: next.toGo.toLocaleString() }) : t("overlay.canBuy")}
          </p>
        </div>
      </div>
      {next.parts.length > 0 && (
        <div className="pt-2 border-t border-white/[0.06]">
          <div className="flex items-center justify-between mb-1.5">
            <span className="text-[10px] uppercase tracking-wider font-semibold text-white/45">
              {t("overlay.buyNow")}
            </span>
            {next.buyNowTotal > 0 && (
              <span className="iv-fig text-[12px] text-tier-a">{next.buyNowTotal.toLocaleString()}</span>
            )}
          </div>
          <div className="flex gap-1.5">
            {next.parts.map((p, i) => (
              <div key={`${p.id}-${i}`} className="flex flex-col items-center gap-0.5">
                <ItemImg patch={patch} id={p.id} size={28} dim={p.owned} ring={p.buyNow} />
                <span className={`text-[10px] iv-fig ${p.owned ? "text-white/40" : p.buyNow ? "text-tier-a" : "text-white/55"}`}>
                  {p.owned ? <Check className="w-3 h-3" /> : p.cost.toLocaleString()}
                </span>
              </div>
            ))}
          </div>
        </div>
      )}
      <div className="flex gap-1 pt-2 border-t border-white/[0.06]">
        {next.route.map((s) => (
          <ItemImg key={s.id} patch={patch} id={s.id} size={20} dim={s.owned} ring={s.current} />
        ))}
      </div>
    </div>
  );
}
