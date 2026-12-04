"use client";

// Coach — free chat with the AI coach. It gets plan, workouts and sensor data
// as context and can change the plan through tools (app/api/coach/conversation).
//
// One column, like every other screen in the narrow app frame. The owner can
// start and continue conversations. A visitor of the public read-only view
// sees the stored conversations, opened on the most recent one, and no input.
import { useCallback, useEffect, useRef, useState } from "react";
import { Plus } from "lucide-react";

import { useIsOwner } from "@/components/layout/ViewerContext";
import { Button } from "@/components/ui/button";

type ChatMessage = { role: "user" | "assistant"; content: string };

type ConversationListItem = {
  id: string;
  title: string;
  messageCount: number;
  updatedAt: string;
};

export default function CoachChat() {
  const isOwner = useIsOwner();
  const [conversations, setConversations] = useState<ConversationListItem[]>([]);
  const [listLoaded, setListLoaded] = useState(false);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const bottomRef = useRef<HTMLDivElement>(null);

  // Load conversation list
  const loadList = useCallback(async () => {
    try {
      const r = await fetch("/api/coach/conversations");
      if (r.ok) {
        const data = await r.json();
        const items: ConversationListItem[] = data.items ?? [];
        setConversations(items);
        // A visitor cannot start a conversation, so open the most recent one.
        if (!isOwner && items.length > 0) setActiveId((current) => current ?? items[0].id);
      }
    } catch {
      /* ignore */
    } finally {
      setListLoaded(true);
    }
  }, [isOwner]);

  useEffect(() => {
    loadList();
  }, [loadList]);

  // Load a specific conversation when activeId changes
  useEffect(() => {
    if (!activeId) {
      setMessages([]);
      return;
    }
    fetch(`/api/coach/conversations/${activeId}`)
      .then((r) => (r.ok ? r.json() : { messages: [] }))
      .then((data) => {
        setMessages((data.messages ?? []) as ChatMessage[]);
      })
      .catch(() => {
        /* ignore */
      });
  }, [activeId]);

  // Keep the newest message in view while the owner is chatting.
  useEffect(() => {
    if (busy) bottomRef.current?.scrollIntoView({ block: "end", behavior: "smooth" });
  }, [messages, busy]);

  function newConversation() {
    setActiveId(null);
    setMessages([]);
    setInput("");
    setError(null);
  }

  async function send() {
    const trimmed = input.trim();
    if (!trimmed || busy) return;
    setBusy(true);
    setError(null);
    const newMessages: ChatMessage[] = [
      ...messages,
      { role: "user", content: trimmed },
    ];
    setMessages(newMessages);
    setInput("");
    try {
      const r = await fetch("/api/coach/conversation", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ conversationId: activeId, message: trimmed }),
      });
      const data = await r.json();
      if (!r.ok) throw new Error(data.error ?? `HTTP ${r.status}`);
      setActiveId(data.conversationId);
      setMessages([
        ...newMessages,
        { role: "assistant", content: data.reply },
      ]);
      // Refresh list so new conversation appears
      loadList();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Senden fehlgeschlagen");
      setMessages([
        ...newMessages,
        {
          role: "assistant",
          content: `[Fehler: ${e instanceof Error ? e.message : "unbekannt"}]`,
        },
      ]);
    } finally {
      setBusy(false);
    }
  }

  function onKeyDown(e: React.KeyboardEvent<HTMLTextAreaElement>) {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      send();
    }
  }

  return (
    <div className="flex flex-col px-6">
      {/* Right padding keeps the title clear of the fixed status cluster on phones. */}
      <header className="pr-28 pt-[14px] sm:pr-0">
        <h1 className="m-0 text-[17px] font-semibold tracking-[-0.01em]">Coach</h1>
        <p className="mt-1 text-xs text-[var(--color-foreground-tertiary)]">
          KI-Coach mit Zugriff auf Plan, Workouts und Sensordaten.
        </p>
      </header>

      <section className="mt-6">
        <div className="flex items-center justify-between">
          <span className="label">Gespräche</span>
          {isOwner && (
            <button
              type="button"
              onClick={newConversation}
              className="inline-flex items-center gap-1 text-xs text-[var(--color-foreground-tertiary)] hover:text-[var(--color-foreground)]"
            >
              <Plus className="h-3.5 w-3.5" /> Neu
            </button>
          )}
        </div>
        {listLoaded && conversations.length === 0 ? (
          <p className="mt-2 text-xs text-[var(--color-foreground-tertiary)]">
            {isOwner ? "Noch keine Gespräche. Stell unten eine Frage." : "Noch keine Gespräche."}
          </p>
        ) : (
          <ul className="mt-2 max-h-44 overflow-y-auto rounded-lg border border-[var(--color-border)]">
            {conversations.map((c) => (
              <li key={c.id} className="border-b border-[var(--color-rule)] last:border-b-0">
                <button
                  type="button"
                  onClick={() => setActiveId(c.id)}
                  aria-current={c.id === activeId ? "true" : undefined}
                  className={`w-full border-l-2 px-3 py-2 text-left text-xs transition-colors ${
                    c.id === activeId
                      ? "border-l-[var(--color-nav-accent)] bg-[var(--color-surface-hover)]"
                      : "border-l-transparent hover:bg-[var(--color-surface)]"
                  }`}
                >
                  <div className="line-clamp-2 text-[var(--color-foreground)]">{c.title}</div>
                  <div className="mt-0.5 text-[10px] text-[var(--color-foreground-tertiary)]">
                    {c.messageCount} Nachrichten · {new Date(c.updatedAt).toLocaleDateString("de-DE")}
                  </div>
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="mt-6 flex flex-col gap-3" aria-live="polite">
        {messages.length === 0 ? (
          isOwner ? (
            <div className="py-6 text-sm text-[var(--color-foreground-secondary)]">
              <p>
                Frag mich z.B. nach deinem Plan für heute, deinem HRV-Trend oder warum eine
                Modifikation aktiv ist.
              </p>
              <ul className="mt-4 flex flex-col gap-2 text-[var(--color-foreground-tertiary)]">
                <li>· &bdquo;Welche Übungen mache ich heute im Strength A?&ldquo;</li>
                <li>· &bdquo;Wie waren meine letzten Workouts?&ldquo;</li>
                <li>· &bdquo;Was kommt nächste Woche?&ldquo;</li>
                <li>· &bdquo;Was bedeutet Therapy-Phase DISREPAIR?&ldquo;</li>
              </ul>
            </div>
          ) : null
        ) : (
          messages.map((m, i) => (
            <div
              key={i}
              className={`whitespace-pre-line rounded-lg p-4 text-sm leading-relaxed ${
                m.role === "user"
                  ? "ml-8 bg-[var(--color-nav-accent-bg)] text-[var(--color-foreground)]"
                  : "mr-8 bg-[var(--color-surface)] text-[var(--color-foreground)]"
              }`}
            >
              <div className="label mb-1.5">{m.role === "user" ? "Athlet" : "Coach"}</div>
              {m.content}
            </div>
          ))
        )}
        {busy && (
          <div className="mr-8 px-4 text-xs italic text-[var(--color-foreground-tertiary)]">
            Coach denkt nach…
          </div>
        )}
        <div ref={bottomRef} />
      </section>

      {isOwner ? (
        <div className="sticky bottom-[calc(4.5rem+env(safe-area-inset-bottom,0px))] mt-4 flex flex-col gap-2 border-t border-[var(--color-rule)] bg-[var(--color-background)] pt-3">
          {error && <p className="text-xs text-[var(--color-destructive)]">{error}</p>}
          <textarea
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={onKeyDown}
            rows={2}
            placeholder="Deine Frage… (Enter = Senden, Shift+Enter = neue Zeile)"
            className="w-full rounded-md border border-input bg-background px-3 py-2 text-sm"
            disabled={busy}
          />
          <Button onClick={send} disabled={busy || !input.trim()} size="sm" className="self-end">
            {busy ? "Sende…" : "Senden"}
          </Button>
        </div>
      ) : (
        <p className="mt-6 rounded-lg border border-[var(--color-border)] px-4 py-3 text-xs leading-relaxed text-[var(--color-foreground-tertiary)]">
          Nur lesbar. Das sind echte Gespräche: Der Coach bekommt Plan, Workouts und
          Sensordaten als Kontext und kann den Plan über Tools ändern – Übung tauschen,
          Laufumfang anpassen, Einheit verschieben oder auslassen.
        </p>
      )}
    </div>
  );
}
