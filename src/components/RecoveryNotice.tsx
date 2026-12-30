// What the player has to know about their stored data, one notice at a time:
// it was damaged and the app started empty; the copy they chose was not
// restored; some game is stored twice with different data; a key is not
// encrypted. Each stays, also after a restart, until they close it (the last
// one, at each start while it lasts). Rendered inside TermsGate, so none hides
// behind the terms.

import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { AlertTriangle } from "lucide-react";
import { ACCOUNT_CHANGED_EVENT } from "../services/accountResolve";
import { dismissRecoveryNotice, dismissRestoreNotice, getRecoveryStatus, recoveryDate } from "../services/dbBackup";
import { DOUBTFUL_GAMES_EVENT, dismissDoubtfulGames, doubtfulGames } from "../services/settingsRepo";

interface Notice {
  id: string;
  title: string;
  body: string;
  /** Button that leads to the copies. */
  open?: string;
  later?: string;
  onClose: () => void;
}

export function RecoveryNotice({ onOpen }: { onOpen: () => void }) {
  const { t } = useTranslation();
  const [foundSecs, setFoundSecs] = useState<number | null>(null);
  const [cancelled, setCancelled] = useState<string | null>(null);
  const [doubtful, setDoubtful] = useState(0);
  const [bareKeys, setBareKeys] = useState(false);

  useEffect(() => {
    void getRecoveryStatus().then((s) => {
      if (s.pending) setFoundSecs(s.damaged[0]?.foundSecs ?? 0);
      setCancelled(s.restoreCancelled ?? null);
      setBareKeys(!!s.bareKeys);
    });
    // Of the account in use: asked again when it changes.
    let asked = 0;
    const askDoubtful = () => {
      const mine = ++asked;
      void doubtfulGames()
        .catch(() => 0)
        .then((n) => mine === asked && setDoubtful(n));
    };
    askDoubtful();
    const events = [DOUBTFUL_GAMES_EVENT, ACCOUNT_CHANGED_EVENT];
    for (const e of events) window.addEventListener(e, askDoubtful);
    return () => {
      asked = -1;
      for (const e of events) window.removeEventListener(e, askDoubtful);
    };
  }, []);

  let notice: Notice;
  if (foundSecs !== null)
    notice = {
      id: "recovery-notice-title",
      title: t("recovery.noticeTitle"),
      body: `${foundSecs > 0 ? `${t("recovery.found", { date: recoveryDate(foundSecs) })} ` : ""}${t("recovery.noticeBody")}`,
      open: t("recovery.open"),
      later: t("recovery.noticeLater"),
      onClose: () => {
        setFoundSecs(null);
        void dismissRecoveryNotice();
      },
    };
  else if (cancelled !== null)
    notice = {
      id: "restore-cancelled-title",
      title: t("recovery.cancelledTitle"),
      body: `${t(`recovery.cancelledWhy.${cancelled}`, { defaultValue: t("recovery.cancelledWhy.other") })} ${t("recovery.cancelledSafe")}`,
      open: t("recovery.chooseAgain"),
      onClose: () => {
        setCancelled(null);
        void dismissRestoreNotice();
      },
    };
  else if (doubtful > 0)
    notice = {
      id: "doubtful-games-title",
      title: t("recovery.doubtfulTitle", { count: doubtful }),
      body: t("recovery.doubtfulBody"),
      onClose: () => {
        setDoubtful(0);
        void dismissDoubtfulGames().catch((e) => console.warn("[db] doubtful games notice:", e));
      },
    };
  else if (bareKeys)
    notice = {
      id: "bare-keys-title",
      title: t("recovery.bareKeysTitle"),
      body: t("recovery.bareKeysBody"),
      onClose: () => setBareKeys(false),
    };
  else return null;

  return (
    <div
      role="alert"
      aria-labelledby={notice.id}
      className="recovery-notice fixed bottom-4 left-1/2 -translate-x-1/2 z-[75] w-[560px] max-w-[calc(100vw-2rem)] iv-float border border-meh/60 p-4 flex items-start gap-3"
    >
      <AlertTriangle className="w-5 h-5 shrink-0 mt-0.5 text-meh" aria-hidden="true" />
      <div className="min-w-0">
        <p id={notice.id} className="text-[15px] font-semibold text-white">
          {notice.title}
        </p>
        <p className="text-[13px] text-white/75 mt-1 leading-snug">{notice.body}</p>
        <div className="flex flex-wrap gap-2 mt-3">
          {notice.open && (
            <button type="button" onClick={onOpen} className="iv-primary h-9 px-4 text-[13px] font-semibold">
              {notice.open}
            </button>
          )}
          <button
            type="button"
            onClick={notice.onClose}
            className="iv-btn h-9 px-3 text-[13px] text-white/80 hover:text-white"
          >
            {t("recovery.close")}
          </button>
        </div>
        {notice.later && <p className="text-[12px] text-white/50 mt-2">{notice.later}</p>}
      </div>
    </div>
  );
}
