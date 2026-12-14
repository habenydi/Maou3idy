"use client";

import { useEffect, useState } from "react";
import { useI18n } from "@/lib/i18n/I18nContext";
import { useAssistantChat } from "@/hooks/useAssistantChat";
import ChatPanel from "./ChatPanel";

/** The assistant's chat button, mounted once in the root layout: every page has it. */
export default function AssistantBubble() {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  // Owned here (always mounted), not by the panel: closing the panel while
  // an answer is on its way must not lose it.
  const chat = useAssistantChat();

  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open]);

  return (
    <>
      {open && <ChatPanel chat={chat} onClose={() => setOpen(false)} />}
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-label={t("assistant.open")}
        aria-expanded={open}
        className={`fixed bottom-6 end-6 z-[60] h-14 w-14 items-center justify-center rounded-full bg-primary text-on-primary shadow-xl transition-all hover:opacity-90 active:scale-95 ${open ? "hidden sm:flex" : "flex"}`}
      >
        <span className="material-symbols-outlined text-3xl">{open ? "close" : "smart_toy"}</span>
      </button>
    </>
  );
}
