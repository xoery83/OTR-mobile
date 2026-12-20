import type { ComponentProps } from "react";
import { ActivityIndicator } from "react-native";
import { AppIcon } from "@/components/AppIcon";
import { formatUiNumber, t } from "@/ui/locale";
import { useUiTheme } from "@/ui/theme";

const presentation = {
  waiting: ["capture.activityStatus.waiting", "clock", "neutral"],
  local: ["capture.accepted", "checkmark.circle", "neutral"],
  analyzing: ["capture.importStatus.analyzing", "clock", "active"],
  uncertain: ["capture.importStatus.pending", "clock", "warning"],
  saveUnconfirmed: ["capture.activityStatus.uncertain", "clock", "warning"],
  checking: ["capture.importStatus.pending", "clock", "warning"],
  checkingSave: ["capture.history.checkingResults", "clock", "warning"],
  attention: ["capture.importStatus.interrupted", "exclamationmark.circle", "warning"],
  failed: ["capture.importStatus.failed", "exclamationmark.circle", "error"],
  confirmation: ["capture.importStatus.confirmation", "checklist", "active"],
  review: ["capture.importStatus.review", "checklist", "active"],
  applying: ["capture.importStatus.applying", "clock", "active"],
  association: ["capture.activityStatus.association", "link", "active"],
  complete: ["capture.importStatus.complete", "checkmark.circle", "success"],
  partial: ["capture.importStatus.partial", "clock", "warning"],
  ["empty"]: ["capture.importStatus.empty", "doc.text", "neutral"],
} as const;

export type ImportPresentationState = keyof typeof presentation;

export function importStatusPresentation(
  state: ImportPresentationState,
  { added = 0, review = 0, failed = false, compact = false } = {},
) {
  const displayed = added && state !== "complete" ? "partial"
    : state === "attention" && failed ? "failed" : state;
  const [key, icon, tone]: readonly [Parameters<typeof t>[0], ComponentProps<typeof AppIcon>["name"], (typeof presentation)[ImportPresentationState][2]] = presentation[displayed];
  const title = compact && displayed === "complete" && added
    ? t(added === 1 ? "capture.importStatus.oneAdded" : "capture.importStatus.addedCount", { count: formatUiNumber(added) })
    : compact && displayed === "review" && review
      ? t(review === 1 ? "capture.importStatus.oneReview" : "capture.importStatus.reviewCount", { count: formatUiNumber(review) })
      : t(key);
  return { title, icon, tone, state: displayed };
}

export function useImportStatusColors(tone: ReturnType<typeof importStatusPresentation>["tone"]) {
  const c = useUiTheme();
  switch (tone) {
    case "success": return { foreground: c.success, background: c.successSurface };
    case "error": return { foreground: c.destructive, background: c.destructiveSurface };
    case "warning": return { foreground: c.warning, background: c.warningSurface };
    case "active": return { foreground: c.accent, background: c.selected };
    default: return { foreground: c.textSecondary, background: c.controlTrack };
  }
}

export function ImportStatusIcon({ status }: { status: ReturnType<typeof importStatusPresentation> }) {
  const { foreground } = useImportStatusColors(status.tone);
  return status.state === "analyzing"
    ? <ActivityIndicator size="small" color={foreground} accessible={false} />
    : <AppIcon name={status.icon} color={foreground} />;
}
