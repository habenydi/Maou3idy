"use client";

import { useI18n } from "@/lib/i18n/I18nContext";
import type { ChatItem } from "@/hooks/useAssistantChat";

type ActionItem = Extract<ChatItem, { kind: "action" }>;

// "book_appointment" -> "Book appointment"
function humanize(name: string): string {
  const text = name.replace(/_/g, " ");
  return text.charAt(0).toUpperCase() + text.slice(1);
}

// Rendered as text by React: tool arguments never become HTML.
function asText(value: unknown): string {
  return typeof value === "object" && value !== null ? JSON.stringify(value) : String(value);
}

const STATUS_LABEL = {
  confirmed: "assistant.confirmed",
  cancelled: "assistant.cancelled",
  expired: "assistant.expired",
} as const;

export default function ActionCard({
  item,
  disabled,
  onConfirm,
  onCancel,
}: {
  item: ActionItem;
  disabled: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  const { t } = useI18n();
  const { action, status } = item;

  return (
    <div className="self-start w-[90%] rounded-2xl border border-amber-300 bg-amber-50 p-3 text-sm text-slate-900">
      <p className="mb-2 font-semibold">
        {t("assistant.confirmTitle")}: {humanize(action.tool)}
      </p>

      <dl className="mb-3 grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5 text-slate-700">
        {Object.entries(action.arguments).map(([key, value]) => (
          <div key={key} className="contents">
            <dt className="text-slate-500">{humanize(key)}</dt>
            <dd className="break-words">{asText(value)}</dd>
          </div>
        ))}
      </dl>

      {status === "pending" ? (
        <div className="flex gap-2">
          <button
            type="button"
            onClick={onConfirm}
            disabled={disabled}
            className="rounded-xl bg-primary px-4 py-1.5 font-semibold text-on-primary hover:opacity-90 disabled:opacity-50"
          >
            {t("assistant.confirm")}
          </button>
          <button
            type="button"
            onClick={onCancel}
            disabled={disabled}
            className="rounded-xl bg-slate-200 px-4 py-1.5 font-semibold text-slate-900 hover:bg-slate-300 disabled:opacity-50"
          >
            {t("assistant.cancel")}
          </button>
        </div>
      ) : (
        <p className="text-xs font-semibold text-slate-500">{t(STATUS_LABEL[status])}</p>
      )}
    </div>
  );
}
