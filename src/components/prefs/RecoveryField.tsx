import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { getRecoveryStatus, recoveryDate } from "../../services/dbBackup";

/** The way back to a copy, also long after the notice was closed. */
export function RecoveryField({ onOpen }: { onOpen: () => void }) {
  const { t } = useTranslation();
  const [foundSecs, setFoundSecs] = useState<number | undefined>();
  useEffect(() => {
    void getRecoveryStatus().then((s) => setFoundSecs(s.damaged[0]?.foundSecs));
  }, []);
  return (
    <>
      {foundSecs !== undefined && (
        <p className="text-[13px] text-meh mt-2">{t("recovery.sectionDamaged", { date: recoveryDate(foundSecs) })}</p>
      )}
      <button type="button" onClick={onOpen} className="iv-btn h-9 px-3 mt-3 text-[13px] text-white">
        {t("recovery.sectionButton")}
      </button>
    </>
  );
}
