import { lazy, Suspense } from "react";
import { useTranslation } from "react-i18next";
import { History, LockKeyhole, Map, UserPlus, Users } from "lucide-react";
import pattern from "./assets/pattern.svg";
import "./empty-room.css";

const VestuarioDemo = lazy(() => import("./VestuarioDemo"));
const roles = ["TOP", "JGL", "MID", "ADC", "SUP"] as const;

export function Vestuario({ demo }: { demo: (name: string) => void }) {
  // Public fixtures only. Future team data must be authorized on the server.
  if (window.location.search === "?demo") {
    return <Suspense fallback={null}><VestuarioDemo demo={demo} /></Suspense>;
  }
  return <EmptyRoom />;
}

function EmptyRoom() {
  const { t } = useTranslation();
  return (
    <div className="shift-ui empty-room" data-testid="vestuario">
      <div className="pitch">
        <img className="pattern" src={pattern} alt="" />
        <div className="shell">
          <div className="title">
            <div className="grow">
              <div className="eyebrow">{t("shift.room")}</div>
              <h1>{t("shift.emptyRoom.emptyTitle")}</h1>
            </div>
            <div className="room-actions">
              {(["create", "join"] as const).map(key => (
                <button key={key} type="button" disabled>
                  {key === "create" ? <Users /> : <UserPlus />}
                  <span>{t(`shift.emptyRoom.${key}`)}
                    <small><LockKeyhole size={12} />{t("shift.emptyRoom.soon")}</small>
                  </span>
                </button>
              ))}
            </div>
          </div>
          <div className="sectionhead"><div className="label">{t("shift.five")}</div></div>
          <div className="roster">
            {roles.map((role, i) => (
              <div className="poster" key={role}>
                <div className="vacancy">
                  <img src={new URL(`./assets/role${i + 1}.svg`, import.meta.url).href} alt="" />
                  <span className="type">{role}</span>
                  <span>{t("shift.emptyRoom.vacant")}</span>
                </div>
              </div>
            ))}
          </div>
          <div className="duo">
            <section className="panel">
              <Map aria-hidden="true" />
              <h2>{t("shift.activePlan")}</h2>
              <p>{t("shift.emptyRoom.emptyPlan")}</p>
            </section>
            <section className="panel">
              <History aria-hidden="true" />
              <h2>{t("shift.recent")}</h2>
              <p>{t("shift.emptyRoom.emptyMatches")}</p>
            </section>
          </div>
        </div>
      </div>
    </div>
  );
}
