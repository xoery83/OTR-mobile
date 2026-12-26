import { useEffect, useRef, useState } from "react";
import { View } from "react-native";
import { UiButton, UiText } from "@/ui/controls";
import { t } from "@/ui/locale";
import { getAccountGeneration } from "@/data/auth/accountGeneration";
import type { AccountScope } from "@/data/auth/accountRequestContext";
import type { FileConsentSnapshot } from "@/data/auth/mcpFileConsentRepository";

export function PrivateFileConsent({ scope }: { scope: AccountScope }) {
  const [grant, setGrant] = useState<FileConsentSnapshot | null>(null);
  const [busy, setBusy] = useState(false);
  const [unconfirmed, setUnconfirmed] = useState(false);
  const request = useRef<AbortController | null>(null);
  useEffect(() => () => request.current?.abort(), []);
  useEffect(() => {
    if (!grant) return;
    const timer = setTimeout(
      () => setGrant(null),
      Math.min(Math.max(0, grant.expiresAt - Date.now()), 2147483647),
    );
    return () => clearTimeout(timer);
  }, [grant]);
  const run = async (action?: "STATUS" | "UPLOAD" | "REVOKE") => {
    if (request.current || scope.generation !== getAccountGeneration()) return;
    const controller = new AbortController();
    request.current = controller;
    const current = () =>
      !controller.signal.aborted && scope.generation === getAccountGeneration();
    setBusy(true);
    setUnconfirmed(false);
    try {
      const { fileConsentRepository } =
        await import("@/data/auth/mcpFileConsentRepository");
      const repo = fileConsentRepository(scope, controller.signal);
      const result =
        action && grant ? await repo.decide(grant, action) : await repo.inspect();
      if (current()) setGrant(result);
    } catch {
      if (current()) {
        setGrant(null);
        setUnconfirmed(true);
      }
    } finally {
      request.current = null;
      if (current()) setBusy(false);
    }
  };
  const write = grant?.scopes.includes("otr.files.write");
  const read = grant?.scopes.includes("otr.files.read");
  return (
    <View>
      <UiButton
        label={t("documents.fileAccess")}
        disabled={busy}
        onPress={() => void run()}
      />
      {unconfirmed ? (
        <UiText accessibilityRole="alert">{t("documents.fileAccessUnknown")}</UiText>
      ) : null}
      {grant ? (
        <View>
          <UiText>{t("documents.fileAccessScope", { trip: grant.tripId })}</UiText>
          <UiText>
            {t(
              write
                ? "documents.fileWriteOn"
                : read
                  ? "documents.fileStatusOn"
                  : "documents.fileAccessOff",
            )}
          </UiText>
          {write ? (
            <UiButton
              label={t("documents.fileStatusOnly")}
              disabled={busy}
              onPress={() => void run("STATUS")}
            />
          ) : null}
          <UiButton
            label={t("documents.fileUploadAllow")}
            disabled={busy || !!write}
            onPress={() => void run("UPLOAD")}
          />
          {read || write ? (
            <UiButton
              label={t("documents.fileRevoke")}
              disabled={busy}
              onPress={() => void run("REVOKE")}
            />
          ) : null}
        </View>
      ) : null}
    </View>
  );
}
