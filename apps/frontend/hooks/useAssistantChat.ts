"use client";

import { useEffect, useState } from "react";
import { useAuth } from "@/app/layout";
import {
  ChatReply,
  PendingAction,
  cancelAction,
  confirmAction,
  sendMessage,
  toAssistantError,
} from "@/lib/assistant";
import { ActionStatus, ChatError, chatOwner, forOwner, onActionFailure } from "@/lib/assistantChat";

export type { ActionStatus };

export type ChatItem =
  | { id: string; kind: "user" | "assistant"; text: string }
  | { id: string; kind: "error"; error: ChatError }
  | { id: string; kind: "action"; action: PendingAction; status: ActionStatus };

type ChatState = {
  owner: string | null; // user id, "visitor", or null before the user is known
  conversationId: string | null;
  items: ChatItem[];
};

const STORAGE_KEY = "maou3idy.assistant";

let counter = 0;
const newId = () => `${Date.now()}-${counter++}`;

/** The saved chat, but only if it belongs to this owner; anything else is dropped. */
function loadFor(owner: string): ChatState {
  try {
    const saved = JSON.parse(window.sessionStorage.getItem(STORAGE_KEY) ?? "null");
    if (saved?.owner === owner && Array.isArray(saved.items)) {
      return { owner, conversationId: saved.conversationId ?? null, items: saved.items };
    }
    window.sessionStorage.removeItem(STORAGE_KEY);
  } catch {
    // storage unavailable or corrupted: start empty
  }
  return { owner, conversationId: null, items: [] };
}

function replyItems(reply: ChatReply): ChatItem[] {
  const items: ChatItem[] = [{ id: newId(), kind: "assistant", text: reply.response }];
  if (reply.pending_action) {
    items.push({ id: newId(), kind: "action", action: reply.pending_action, status: "pending" });
  }
  return items;
}

export function useAssistantChat() {
  const { user, loading } = useAuth();
  const ready = !loading;
  const owner = chatOwner(user);

  const [state, setState] = useState<ChatState>({ owner: null, conversationId: null, items: [] });
  const [busy, setBusy] = useState(false);

  // Login, logout or another account: switch to that owner's chat during
  // render, so the previous owner's messages are never shown.
  if (ready && state.owner !== owner) {
    setState(loadFor(owner));
  }

  useEffect(() => {
    if (!ready || state.owner !== owner) return;
    try {
      window.sessionStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    } catch {
      // storage full or unavailable: the chat still works for this page
    }
  }, [ready, owner, state]);

  // Every update names the owner it was started for (see forOwner): a reply
  // arriving after a logout or account switch is dropped, not shown to the
  // next user.
  const append = (who: string, ...items: ChatItem[]) =>
    setState(forOwner(who, (s) => ({ ...s, items: [...s.items, ...items] })));

  const setConversation = (who: string, conversationId: string | null) =>
    setState(forOwner(who, (s) => ({ ...s, conversationId })));

  const setActionStatus = (who: string, actionId: number, status: ActionStatus) =>
    setState(
      forOwner(who, (s) => ({
        ...s,
        items: s.items.map((item) =>
          item.kind === "action" && item.action.id === actionId ? { ...item, status } : item,
        ),
      })),
    );

  async function send(text: string) {
    const message = text.trim();
    if (!message || busy || !ready) return;
    const who = owner;
    append(who, { id: newId(), kind: "user", text: message });
    setBusy(true);
    try {
      // Sends never overlap (busy), so this render's conversation id is current.
      const reply = await sendMessage(message, state.conversationId);
      setConversation(who, reply.conversation_id);
      append(who, ...replyItems(reply));
    } catch (error) {
      const kind = toAssistantError(error, "chat");
      // Lost conversation (e.g. session expired): the next message starts a
      // new one. No automatic retry.
      if (kind === "conversation_lost") setConversation(who, null);
      append(who, { id: newId(), kind: "error", error: kind });
    } finally {
      setBusy(false);
    }
  }

  async function decide(actionId: number, decision: "confirm" | "cancel") {
    if (busy) return;
    const who = owner;
    // Mark first: a second click can't send the request again.
    setActionStatus(who, actionId, decision === "confirm" ? "confirmed" : "cancelled");
    setBusy(true);
    try {
      const reply = await (decision === "confirm" ? confirmAction(actionId) : cancelAction(actionId));
      setConversation(who, reply.conversation_id);
      append(who, ...replyItems(reply));
    } catch (error) {
      const { status, error: shown } = onActionFailure(decision, toAssistantError(error, "action"));
      setActionStatus(who, actionId, status);
      if (shown) append(who, { id: newId(), kind: "error", error: shown });
    } finally {
      setBusy(false);
    }
  }

  function reset() {
    setState((s) => ({ ...s, conversationId: null, items: [] }));
  }

  return {
    items: state.items,
    busy,
    ready,
    send,
    confirm: (actionId: number) => decide(actionId, "confirm"),
    cancel: (actionId: number) => decide(actionId, "cancel"),
    reset,
  };
}
