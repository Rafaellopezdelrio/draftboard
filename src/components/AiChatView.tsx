import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Markdown } from "./ui/Markdown";
import { UnownedArchive } from "./UnownedArchive";
import { useFocusTrap } from "../hooks/useFocusTrap";
import {
  Bot,
  Send,
  Sparkles,
  User as UserIcon,
  Trash2,
  History,
  Archive,
  Plus,
  Search,
} from "lucide-react";
import {
  createConversation,
  appendMessage,
  listConversations,
  loadMessages,
  searchConversations,
  deleteConversation,
  archivedConversations,
  assignConversation,
  loadArchivedMessages,
  type ConversationMeta,
} from "../services/chatRepo";

const AI_CHAT_TITLE_ID = "ai-chat-view-title";
import { usePrefsStore } from "../state/prefsStore";
import {
  chatWithCoach,
  type ChatContext,
  type ChatMessage,
} from "../services/aiChat";
import {
  personalStatsByChampion,
  recentMatches,
  type MatchRow,
} from "../services/matchRepo";
import { fromMyClient } from "../services/clientAccount";
import { lcuMasteries, lcuRank } from "../services/lcuPersonalData";
import { aiReady } from "../services/aiProvider";
import { useEscape } from "../hooks/useKeyboardShortcuts";
import type { ChampionDb } from "../types/champion";
import { played } from "../engine/remake";
import { loadSettings } from "../services/settingsRepo";
import { cachedMatch } from "../services/matchCache";
import { teamGameLine } from "../engine/coachTeamContext";

/** Games whose two teams go into the coach's context. */
const TEAM_GAMES = 8;

interface Props {
  db: ChampionDb;
  focusMatch?: MatchRow;
  /** A game is running: only a notice shows. The conversation and the draft text are kept. */
  off?: boolean;
  /** Off because nobody can tell whether a game is running. */
  unsure?: boolean;
  onClose: () => void;
}

// i18n keys — resolved at render so the prompt sent to the AI is in the user's
// language too (the click handler sends the translated text, not the key).
const SUGGESTED_PROMPT_KEYS = [
  "aiChat.prompt1",
  "aiChat.prompt2",
  "aiChat.prompt3",
  "aiChat.prompt4",
  "aiChat.prompt5",
];

type TFn = (k: string, o?: Record<string, unknown>) => string;

function relativeTime(ts: number, t: TFn): string {
  const s = Math.max(0, (Date.now() - ts) / 1000);
  if (s < 60) return t("aiChat.now");
  const m = Math.floor(s / 60);
  if (m < 60) return t("aiChat.minAgo", { m });
  const h = Math.floor(m / 60);
  if (h < 24) return t("aiChat.hAgo", { h });
  const d = Math.floor(h / 24);
  if (d < 7) return t("aiChat.dAgo", { d });
  return new Date(ts).toLocaleDateString();
}

export function AiChatView({ db, onClose, focusMatch, off = false, unsure = false }: Props) {
  const { t } = useTranslation();
  useEscape(onClose);
  const provider = usePrefsStore((s) => s.prefs.aiProvider);
  const apiKey = usePrefsStore((s) =>
    s.prefs.aiProvider === "groq"
      ? s.prefs.groqApiKey
      : s.prefs.aiProvider === "gemini"
        ? s.prefs.geminiApiKey
        : s.prefs.anthropicApiKey
  );
  const lang = usePrefsStore((s) => s.prefs.aiCoachLanguage);
  // Groq works keyless through the proxy, so a missing key alone is not a block.
  const ready = aiReady(provider, apiKey, usePrefsStore((s) => s.prefs.riotProxyUrl));
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [input, setInput] = useState("");
  const [loading, setLoading] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [context, setContext] = useState<ChatContext | null>(null);
  // Whose data the context holds: the chat is saved for that account.
  const accountRef = useRef<string | null>(null);
  // Persistence: the conversation we're appending to (null = unsaved/new) +
  // the history browser (list view with search).
  const [convId, setConvId] = useState<number | null>(null);
  const [view, setView] = useState<"chat" | "history" | "archive">("chat");
  const [conversations, setConversations] = useState<ConversationMeta[]>([]);
  const [archived, setArchived] = useState<ConversationMeta[]>([]);
  const [search, setSearch] = useState("");
  const scrollRef = useRef<HTMLDivElement>(null);
  // Bumped whenever the active conversation changes (send / new / resume) so a
  // reply that arrives late is not painted into a different conversation.
  const reqRef = useRef(0);

  useEffect(() => {
    (async () => {
      const championNamesById: Record<number, string> = {};
      for (const c of Object.values(db.champions)) {
        championNamesById[Number(c.key)] = c.name;
      }
      const saved = loadSettings();
      const [matches, stats, client, cfg] = await Promise.all([
        focusMatch ? [focusMatch] : recentMatches(20).then(played),
        personalStatsByChampion(),
        saved.then((c) => fromMyClient(c, () => Promise.all([lcuMasteries(), lcuRank()]))).catch(() => null),
        saved.catch(() => null),
      ]);
      const [masteries, rank] = client ?? [[], null];
      // Both teams of the latest games, only from details already on this PC.
      const teamGames =
        cfg?.region && cfg.puuid
          ? matches
              .slice(0, TEAM_GAMES)
              .map((m) => cachedMatch(cfg, m.matchId))
              .map((full) => (full ? teamGameLine(full, cfg.puuid!, championNamesById, lang) : null))
              .filter((l): l is string => l !== null)
          : [];
      accountRef.current = cfg?.puuid || null;
      setContext({
        teamGames,
        recentMatches: matches,
        masteries,
        personalStats: stats,
        currentRank: rank
          ? { tier: rank.tier, division: rank.division, lp: rank.leaguePoints }
          : null,
        championNamesById,
      });
    })();
  }, [db, lang, focusMatch]);

  useEffect(() => {
    if (!messages.length) return; // the welcome text reads from the top
    scrollRef.current?.scrollTo({
      top: scrollRef.current.scrollHeight,
      behavior: "smooth",
    });
  }, [messages, loading]);

  async function send(text: string) {
    if (off || !text.trim() || !context || loading) return;
    if (!ready) {
      setErr(t("aiChat.errKey", { provider }));
      return;
    }
    const req = ++reqRef.current;
    setErr(null);
    const next = [...messages, { role: "user" as const, content: text }];
    setMessages(next);
    setInput("");
    setLoading(true);
    // Persist best-effort — a DB hiccup must never break the chat itself.
    // cid 0 = unsaved/new (createConversation also returns 0 outside Tauri).
    let cid = convId ?? 0;
    const account = accountRef.current;
    try {
      if (cid <= 0) {
        cid = await createConversation(text, account);
        if (reqRef.current === req) setConvId(cid);
      }
      await appendMessage(cid, "user", text, account);
    } catch {
      /* ignore persistence failure */
    }
    try {
      const reply = await chatWithCoach(provider, apiKey, next, context, lang);
      if (reqRef.current === req) {
        setMessages((m) => [...m, { role: "assistant", content: reply }]);
      }
      // Still saved under the conversation it belongs to.
      try {
        await appendMessage(cid, "assistant", reply, account);
      } catch {
        /* ignore */
      }
    } catch (e) {
      if (reqRef.current === req) setErr(String(e));
    } finally {
      if (reqRef.current === req) setLoading(false);
    }
  }

  /** Open the history browser (load the recent list). */
  async function openHistory() {
    setSearch("");
    setConversations(await listConversations());
    setArchived(await archivedConversations());
    setView("history");
  }

  async function assign(id: number, account: string) {
    await assignConversation(id, account);
    await openHistory();
  }

  /** Load a saved conversation back into the chat. */
  async function resumeConversation(id: number) {
    const req = ++reqRef.current;
    const msgs = await loadMessages(id);
    if (reqRef.current !== req) return;
    setMessages(msgs);
    setConvId(id);
    setErr(null);
    setLoading(false);
    setView("chat");
  }

  /** Start a fresh conversation (the current one is already saved). */
  function newChat() {
    reqRef.current++;
    setMessages([]);
    setConvId(null);
    setErr(null);
    setLoading(false);
    setView("chat");
  }

  async function removeConversation(id: number) {
    await deleteConversation(id);
    if (id === convId) newChat();
    setConversations(await searchConversations(search));
  }

  // Debounced-ish search: re-query whenever the term changes while browsing.
  useEffect(() => {
    if (view !== "history") return;
    let cancelled = false;
    searchConversations(search).then((c) => {
      if (!cancelled) setConversations(c);
    });
    return () => {
      cancelled = true;
    };
  }, [search, view]);

  const dialogRef = useRef<HTMLDivElement | null>(null);
  useFocusTrap(dialogRef, true);
  const shown = off ? "off" : view;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby={AI_CHAT_TITLE_ID}
      className="fixed inset-0 z-50 iv-page flex items-start justify-center p-4 pt-6"
      onClick={onClose}
    >
      <div
        ref={dialogRef}
        className="animate-fade-in iv-panel w-[880px] max-w-full h-[80vh] flex flex-col"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between p-4 border-b border-border-subtle">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-full bg-gradient-to-br from-accent-soft to-accent flex items-center justify-center">
              <Bot className="w-5 h-5 text-white" />
            </div>
            <div>
              <h2 id={AI_CHAT_TITLE_ID} className="text-[22px] font-semibold text-white tracking-tight leading-tight">
                AI Coach
              </h2>
              {focusMatch && (
                <p className="text-sm text-white">
                  {t("simpleHome.lastStep")} · {db.champions[String(focusMatch.championId)]?.name ?? `#${focusMatch.championId}`} · {focusMatch.kills} / {focusMatch.deaths} / {focusMatch.assists}
                </p>
              )}
              <p className="text-[10px] uppercase tracking-widest text-accent/70">
                {provider} · {t("aiChat.messages", { count: messages.length })}
              </p>
            </div>
          </div>
          {!off && <div className="flex items-center gap-1.5">
            <button
              onClick={openHistory}
              className="text-[10px] uppercase tracking-wider px-2 py-1 rounded ring-1 ring-border-subtle bg-bg-card/60 text-white/60 hover:text-accent hover:ring-accent/40 transition inline-flex items-center gap-1"
              title={t("aiChat.historyTip")}
            >
              <History className="w-3 h-3" />
              {t("aiChat.history")}
            </button>
            <button
              onClick={newChat}
              disabled={messages.length === 0 && convId === null}
              className="text-[10px] uppercase tracking-wider px-2 py-1 rounded ring-1 ring-border-subtle bg-bg-card/60 text-white/60 hover:text-accent hover:ring-accent/40 transition disabled:opacity-40 disabled:cursor-not-allowed inline-flex items-center gap-1"
              title={t("aiChat.newTip")}
            >
              <Plus className="w-3 h-3" />
              {t("aiChat.new")}
            </button>
          </div>}
        </div>

        {shown === "off" && (
          <div role="status" className="flex-1 flex flex-col items-center justify-center gap-3 p-6 text-center">
            <p className="text-base font-semibold text-white">{t(unsure ? "aiChat.unsureTitle" : "aiChat.offTitle")}</p>
            <p className="text-sm text-white/65 max-w-md">{t(unsure ? "aiChat.unsureBody" : "aiChat.offBody")}</p>
            <button
              onClick={onClose}
              className="px-4 py-2 rounded-md ring-1 ring-border-subtle bg-bg-card/60 text-sm text-white/80 hover:text-white hover:ring-accent/40 transition"
            >
              {t("aiChat.offClose")}
            </button>
          </div>
        )}

        {shown === "history" && (
          <div className="flex-1 overflow-y-auto p-4 space-y-2">
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-white/40 absolute left-2.5 top-1/2 -translate-y-1/2" />
              <input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                autoFocus
                placeholder={t("aiChat.searchPlaceholder")}
                className="w-full bg-bg-elev/60 pl-8 pr-3 py-2 rounded-md outline-none ring-1 ring-border-subtle focus:ring-accent text-white text-sm transition"
              />
            </div>
            {conversations.length === 0 && (
              <p className="text-xs text-white/40 italic px-1 py-3">
                {search ? t("aiChat.noResults") : t("aiChat.noConvos")}
              </p>
            )}
            {conversations.map((c) => (
              <div
                key={c.id}
                className="group flex items-center gap-2 px-3 py-2 rounded-md bg-bg-card/50 border border-border-subtle hover:border-accent/40 transition"
              >
                <button
                  onClick={() => resumeConversation(c.id)}
                  className="flex-1 text-left min-w-0"
                  title={t("aiChat.resumeTip")}
                >
                  <p className="text-sm text-white/85 truncate">{c.title}</p>
                  <p className="text-[10px] text-white/40">{relativeTime(c.updatedTsMs, t)}</p>
                </button>
                <button
                  onClick={() => removeConversation(c.id)}
                  className="opacity-0 group-hover:opacity-100 text-white/40 hover:text-bad transition shrink-0"
                  title={t("aiChat.deleteTip")}
                  aria-label={t("aiChat.deleteTip")}
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>
            ))}
            {archived.length > 0 && (
              <button
                onClick={() => setView("archive")}
                className="text-xs text-white/50 hover:text-white inline-flex items-center gap-1.5 px-1 py-2"
              >
                <Archive className="w-3.5 h-3.5" />
                {t("coachData.archive")} ({archived.length})
              </button>
            )}
          </div>
        )}

        {shown === "archive" && (
          <div className="flex-1 overflow-y-auto p-4">
            <h3 className="text-sm font-semibold text-white mb-2">{t("coachData.archive")}</h3>
            <UnownedArchive
              items={archived.map((c) => ({ id: c.id, title: c.title, tsMs: c.updatedTsMs }))}
              read={async (id) =>
                (await loadArchivedMessages(id))
                  .map((m) => `**${t(m.role === "user" ? "coachData.you" : "coachData.coach")}:** ${m.content}`)
                  .join("\n\n")
              }
              onAssign={assign}
            />
          </div>
        )}

        {shown === "chat" && (
        <div
          ref={scrollRef}
          role="log"
          aria-label={t("aiChat.conversationLabel")}
          aria-live="polite"
          aria-atomic="false"
          className="flex-1 overflow-y-auto p-4 space-y-3"
        >
          {messages.length === 0 && (
            <div className="space-y-4 animate-[fadeIn_300ms_ease-out]">
              <div className="bg-gradient-to-br from-accent/10 via-accent/5 to-transparent border border-accent/30 rounded-lg p-4">
                <div className="flex items-start gap-2.5">
                  <Sparkles className="w-5 h-5 text-accent shrink-0 mt-0.5" />
                  <div>
                    <p className="text-sm font-semibold text-white mb-1">
                      {t("aiChat.emptyTitle")}
                    </p>
                    <p className="text-xs text-white/65 leading-snug">
                      {t(focusMatch ? "aiChat.soloBody" : "aiChat.emptyBody")}
                    </p>
                  </div>
                </div>
              </div>
              <div className="space-y-2">
                <p className="text-[10px] uppercase tracking-widest text-white/40 font-semibold">
                  {t("aiChat.ideas")}
                </p>
                <div className="grid gap-1.5">
                  {(focusMatch ? ["aiChat.soloStrength", "aiChat.soloImprove"] : SUGGESTED_PROMPT_KEYS).map((key, i) => {
                    const label = t(key);
                    return (
                    <button
                      key={key}
                      onClick={() => send(label)}
                      style={{ animationDelay: `${i * 80}ms` }}
                      className="text-left text-sm px-3 py-2.5 bg-bg-card/60 border border-border-subtle rounded-md hover:border-accent/50 hover:bg-bg-card text-white/80 transition animate-[fadeIn_400ms_ease-out_backwards]"
                    >
                      <span className="text-accent/60 mr-1.5">›</span> {label}
                    </button>
                    );
                  })}
                </div>
              </div>
            </div>
          )}

          {messages.map((m, i) => {
            const isUser = m.role === "user";
            return (
              <div
                key={i}
                className={`flex gap-2 animate-[fadeIn_200ms_ease-out] ${isUser ? "flex-row-reverse" : ""}`}
              >
                {/* Avatar — mint for assistant, gray for user */}
                <div
                  className={`w-7 h-7 rounded-full shrink-0 flex items-center justify-center ${
                    isUser
                      ? "bg-bg-card ring-1 ring-border-subtle"
                      : "bg-gradient-to-br from-accent-soft to-accent"
                  }`}
                >
                  {isUser ? (
                    <UserIcon className="w-3.5 h-3.5 text-white/70" />
                  ) : (
                    <Bot className="w-3.5 h-3.5 text-white" />
                  )}
                </div>
                {/* Bubble */}
                <div
                  className={`max-w-[80%] min-w-0 rounded-lg px-3 py-2 ${
                    isUser
                      ? "bg-accent/15 border border-accent/30 rounded-tr-sm"
                      : "bg-bg-card border border-border-subtle rounded-tl-sm"
                  }`}
                >
                  {isUser ? (
                    <p className="text-sm text-white/90 whitespace-pre-wrap break-words leading-relaxed">
                      {m.content}
                    </p>
                  ) : (
                    <Markdown source={m.content} className="text-sm text-white/90" />
                  )}
                </div>
              </div>
            );
          })}

          {loading && (
            <div className="flex gap-2 animate-[fadeIn_200ms_ease-out]">
              <div className="w-7 h-7 rounded-full shrink-0 flex items-center justify-center bg-gradient-to-br from-accent-soft to-accent">
                <Bot className="w-3.5 h-3.5 text-white" />
              </div>
              <div className="bg-bg-card border border-border-subtle rounded-lg rounded-tl-sm px-3 py-2.5">
                <div className="flex gap-1">
                  <div className="w-1.5 h-1.5 rounded-full bg-accent animate-pulse" style={{ animationDelay: "0ms" }} />
                  <div className="w-1.5 h-1.5 rounded-full bg-accent animate-pulse" style={{ animationDelay: "200ms" }} />
                  <div className="w-1.5 h-1.5 rounded-full bg-accent animate-pulse" style={{ animationDelay: "400ms" }} />
                </div>
              </div>
            </div>
          )}

          {err && (
            <div className="p-2.5 rounded bg-bad/10 border border-bad/40">
              <p className="text-sm text-bad">⚠ {err}</p>
            </div>
          )}
        </div>
        )}

        {shown === "chat" && (
        <div className="p-3 border-t border-border-subtle bg-bg-elev/30">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              send(input);
            }}
            className="flex gap-2"
          >
            <input
              value={input}
              onChange={(e) => setInput(e.target.value)}
              placeholder={loading ? t("aiChat.waiting") : t("aiChat.askPlaceholder")}
              className="flex-1 bg-bg-elev/60 px-3 py-2.5 rounded-md outline-none ring-1 ring-border-subtle focus:ring-accent text-white text-sm transition disabled:opacity-50"
              disabled={loading}
            />
            <button
              type="submit"
              disabled={loading || !input.trim()}
              className="px-4 py-2.5 bg-accent text-white font-semibold rounded-md text-sm disabled:opacity-40 hover:bg-accent-deep transition inline-flex items-center gap-1.5"
              title={t("aiChat.sendTip")}
            >
              <Send className="w-3.5 h-3.5" />
              {t("aiChat.send")}
            </button>
          </form>
          {!ready && (
            <p className="text-[11px] text-meh mt-1.5 flex items-center gap-1">
              ⚠ {t("aiChat.needKey", { provider })}
            </p>
          )}
        </div>
        )}
      </div>
    </div>
  );
}
