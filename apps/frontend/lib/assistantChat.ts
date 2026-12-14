// Decisions of the assistant chat, kept free of React and of runtime imports
// so they can be tested on their own.
import type { AssistantError } from "./assistant";

export type ActionStatus = "pending" | "confirmed" | "cancelled" | "expired";

/** Errors the chat can show: the API's, plus a confirm whose result is unknown. */
export type ChatError = AssistantError | "confirm_unknown";

/**
 * Whose chat this is. The user object comes from /auth/me (`sub`) after a
 * page load, but from the login response (`id`, no `sub`) after an in-page
 * login: both must give the same owner.
 */
export function chatOwner(user: { sub?: unknown; id?: unknown } | null | undefined): string {
  const id = user?.sub ?? user?.id;
  return id === undefined || id === null ? "visitor" : String(id);
}

/**
 * What a failed Confirm/Cancel means for the card.
 * - 404: expired or already handled — final.
 * - Confirm failing otherwise (timeout, outage): the action may have run, so
 *   the card stays confirmed and the user is told to check, never invited to
 *   confirm a second time.
 * - Cancel failing otherwise: nothing changed on the platform, retry allowed.
 */
export function onActionFailure(
  decision: "confirm" | "cancel",
  kind: AssistantError,
): { status: ActionStatus; error: ChatError | null } {
  if (kind === "action_expired") return { status: "expired", error: null };
  if (decision === "confirm") return { status: "confirmed", error: "confirm_unknown" };
  return { status: "pending", error: kind };
}

/**
 * A state update that only applies to the owner it was started for: an
 * answer that arrives after a logout must not land in the next user's chat.
 */
export function forOwner<S extends { owner: string | null }>(owner: string, update: (s: S) => S) {
  return (s: S): S => (s.owner === owner ? update(s) : s);
}
