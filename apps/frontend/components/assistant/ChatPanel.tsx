"use client";

import { FormEvent, useEffect, useRef, useState } from "react";
import { useAuth } from "@/app/layout";
import { useI18n } from "@/lib/i18n/I18nContext";
import type { useAssistantChat } from "@/hooks/useAssistantChat";
import ActionCard from "./ActionCard";

const bubble = "max-w-[85%] whitespace-pre-wrap break-words rounded-2xl px-3.5 py-2 text-sm leading-relaxed";

export default function ChatPanel({
  chat,
  onClose,
}: {
  chat: ReturnType<typeof useAssistantChat>;
  onClose: () => void;
}) {
  const { t } = useI18n();
  const { user } = useAuth();
  const { items, busy, ready, send, confirm, cancel, reset } = chat;
  const [draft, setDraft] = useState("");
  const listRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    listRef.current?.scrollTo({ top: listRef.current.scrollHeight, behavior: "smooth" });
  }, [items, busy]);

  useEffect(() => {
    if (!busy) inputRef.current?.focus();
  }, [busy]);

  const greeting = user
    ? t("assistant.greetingUser").replace("{name}", user.name)
    : t("assistant.greetingVisitor");

  function submit(event: FormEvent) {
    event.preventDefault();
    if (!draft.trim()) return;
    send(draft);
    setDraft("");
  }

  return (
    <section
      role="dialog"
      aria-label={t("assistant.title")}
      className="fixed inset-0 z-[60] flex flex-col overflow-hidden bg-white sm:inset-auto sm:bottom-24 sm:end-6 sm:h-[560px] sm:w-[380px] sm:rounded-2xl sm:border sm:border-slate-200 sm:shadow-xl"
    >
      <header className="flex items-center justify-between gap-2 bg-slate-900 px-4 py-3 text-white">
        <h2 className="flex items-center gap-2 font-semibold">
          <span className="material-symbols-outlined">smart_toy</span>
          {t("assistant.title")}
        </h2>
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={reset}
            disabled={busy}
            className="rounded-lg px-2 py-1 text-xs text-slate-200 hover:bg-slate-700 disabled:opacity-50"
          >
            {t("assistant.newChat")}
          </button>
          <button
            type="button"
            onClick={onClose}
            aria-label={t("assistant.close")}
            className="rounded-lg p-1 hover:bg-slate-700"
          >
            <span className="material-symbols-outlined">close</span>
          </button>
        </div>
      </header>

      <div ref={listRef} className="flex flex-1 flex-col gap-3 overflow-y-auto p-4">
        <p className={`${bubble} self-start bg-slate-100 text-slate-900`}>{greeting}</p>

        {items.map((item) => {
          switch (item.kind) {
            case "user":
              return (
                <p key={item.id} className={`${bubble} self-end bg-primary text-on-primary`}>
                  {item.text}
                </p>
              );
            case "assistant":
              return (
                <p key={item.id} className={`${bubble} self-start bg-slate-100 text-slate-900`}>
                  {item.text}
                </p>
              );
            case "error":
              return (
                <p key={item.id} role="alert" className={`${bubble} self-start bg-error-container text-on-error-container`}>
                  {t(`assistant.error.${item.error}`)}
                </p>
              );
            case "action":
              return (
                <ActionCard
                  key={item.id}
                  item={item}
                  disabled={busy}
                  onConfirm={() => confirm(item.action.id)}
                  onCancel={() => cancel(item.action.id)}
                />
              );
          }
        })}

        {busy && (
          <p className={`${bubble} self-start bg-slate-100 text-slate-500`} aria-live="polite">
            {t("assistant.thinking")}
          </p>
        )}
      </div>

      <form onSubmit={submit} className="flex gap-2 border-t border-slate-200 p-3">
        <input
          ref={inputRef}
          value={draft}
          onChange={(event) => setDraft(event.target.value)}
          placeholder={t("assistant.placeholder")}
          disabled={busy || !ready}
          maxLength={2000}
          className="flex-1 rounded-xl border border-slate-300 px-3 py-2 text-sm outline-none focus:border-primary disabled:bg-slate-100"
        />
        <button
          type="submit"
          disabled={busy || !ready || !draft.trim()}
          className="rounded-xl bg-primary px-4 text-sm font-semibold text-on-primary hover:opacity-90 disabled:opacity-50"
        >
          {t("assistant.send")}
        </button>
      </form>
    </section>
  );
}
