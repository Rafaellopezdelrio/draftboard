// Chats or plans stored before the app kept whose they were. Read-only and
// apart from every account's own: one only becomes the current account's after
// the player says so, naming that account.

import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { useTranslation } from "react-i18next";
import { loadSettings } from "../services/settingsRepo";
import { ConfirmDialog } from "./ui/ConfirmDialog";
import { Markdown } from "./ui/Markdown";

export interface ArchivedItem {
  id: number;
  title: string;
  tsMs: number;
}

interface Props {
  items: ArchivedItem[];
  /** Whole text of one, read when opened. */
  read: (id: number) => Promise<string>;
  /** The player confirmed that it is this account's. */
  onAssign: (id: number, account: string) => Promise<void>;
}

export function UnownedArchive({ items, read, onAssign }: Props) {
  const { t } = useTranslation();
  const [me, setMe] = useState<{ puuid: string; name: string } | null>(null);
  const [open, setOpen] = useState<{ id: number; text: string } | null>(null);
  const [asking, setAsking] = useState<ArchivedItem | null>(null);

  useEffect(() => {
    loadSettings()
      .then((s) => s?.puuid && setMe({ puuid: s.puuid, name: `${s.riotIdName}#${s.riotIdTag}` }))
      .catch(() => {});
  }, []);

  return (
    <div className="space-y-2" data-testid="unowned-archive">
      <p className="text-xs text-white/60 leading-snug">{t("coachData.archiveHint")}</p>
      {!me && <p className="text-xs text-meh">{t("coachData.needAccount")}</p>}
      {items.map((item) => (
        <div key={item.id} className="px-3 py-2 rounded-md bg-bg-card/50 border border-border-subtle">
          <div className="flex items-center gap-3">
            <div className="flex-1 min-w-0">
              <p className="text-sm text-white/85 truncate">{item.title}</p>
              <p className="text-[10px] text-white/40">{new Date(item.tsMs).toLocaleDateString()}</p>
            </div>
            <button
              onClick={async () => setOpen(open?.id === item.id ? null : { id: item.id, text: await read(item.id) })}
              aria-expanded={open?.id === item.id}
              className="text-xs text-accent hover:underline"
            >
              {open?.id === item.id ? t("coachData.hide") : t("coachData.read")}
            </button>
            <button
              onClick={() => setAsking(item)}
              disabled={!me}
              className="text-xs text-white/70 hover:text-white px-2 py-1 rounded ring-1 ring-border-subtle hover:ring-accent/40 transition disabled:opacity-40"
            >
              {t("coachData.mine")}
            </button>
          </div>
          {open?.id === item.id && <Markdown source={open.text} className="mt-2 text-xs text-white/80" />}
        </div>
      ))}
      {asking &&
        me &&
        // Out of the page's own dialog, whose animation would clip it.
        createPortal(
          <ConfirmDialog
            title={t("coachData.assignTitle")}
            message={t("coachData.assignMsg", { title: asking.title, account: me.name })}
            confirmLabel={t("coachData.assignConfirm")}
            destructive={false}
            onConfirm={async () => {
              setAsking(null);
              await onAssign(asking.id, me.puuid);
            }}
            onCancel={() => setAsking(null)}
          />,
          document.body
        )}
    </div>
  );
}
