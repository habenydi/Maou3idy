import axios, { isAxiosError } from "axios";
import { lastRefreshAt, refreshSession } from "./authRefresh";

/**
 * Client for the AI assistant, served by nginx at /ai on the platform's own
 * origin. The browser attaches the httpOnly access_token cookie by itself:
 * this code never reads or sends the token.
 */
const assistantApi = axios.create({
  baseURL: "/ai",
  withCredentials: true,
  headers: { "Content-Type": "application/json" },
  // One answer can chain several model calls; nginx allows 120 s.
  timeout: 130_000,
});

export type PendingAction = {
  id: number;
  tool: string;
  arguments: Record<string, unknown>;
};

export type ChatReply = {
  response: string;
  conversation_id: string;
  pending_action: PendingAction | null;
};

export type AssistantError =
  | "conversation_lost"
  | "action_expired"
  | "login_required"
  | "too_long"
  | "unavailable";

/** Long assistant calls must not start with a nearly expired token. */
async function refreshIfStale(): Promise<void> {
  if (Date.now() - lastRefreshAt() > 10 * 60_000) await refreshSession();
}

export async function sendMessage(message: string, conversationId: string | null): Promise<ChatReply> {
  await refreshIfStale();
  const { data } = await assistantApi.post<ChatReply>("/chat/", {
    message,
    conversation_id: conversationId,
  });
  return data;
}

export async function confirmAction(actionId: number): Promise<ChatReply> {
  await refreshIfStale();
  const { data } = await assistantApi.post<ChatReply>(`/chat/actions/${actionId}/confirm`);
  return data;
}

export async function cancelAction(actionId: number): Promise<ChatReply> {
  const { data } = await assistantApi.post<ChatReply>(`/chat/actions/${actionId}/cancel`);
  return data;
}

/** What went wrong, in terms the chat panel can explain to the user. */
export function toAssistantError(error: unknown, during: "chat" | "action"): AssistantError {
  const status = isAxiosError(error) ? error.response?.status : undefined;
  if (status === 404) return during === "chat" ? "conversation_lost" : "action_expired";
  if (status === 401) return "login_required";
  if (status === 429 || status === 413) return "too_long";
  return "unavailable"; // 502/503, network error, timeout
}
