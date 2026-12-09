import { useEffect, useRef, useState } from "react";
import { usePreventRemove } from "expo-router/react-navigation";
import type { LocalSession } from "@/domain/auth/localSession";
import { prepareGuestInertCaptureAdoption } from "@/data/auth/guestInertCaptureAdoption";
import {
  readCommittedLocalPrincipal,
  readCommittedLocalSession,
} from "@/data/auth/authRepository";
import { getAccountGeneration } from "@/data/auth/accountGeneration";
import { assertAccountRequestGeneration } from "@/data/auth/accountRequestContext";
import { UiButton, UiSection, UiText } from "@/ui/controls";
import { t } from "@/ui/locale";
import { useUiLocale } from "@/ui/useUiLocale";

type GuestAdoptionAttempt = {
  targetAccountId: string;
  readonly canCancel: boolean;
  publish(): Promise<unknown>;
  cancel(): Promise<void>;
};

export function GuestAdoptionPanel({
  session,
  generation,
  signal,
  onComplete,
  onFinished,
  onCancel,
  onRestartSignIn,
  onBusyChange,
  recoveredAttempt,
  resumePublishedCapture = false,
}: {
  session: LocalSession;
  generation: number;
  signal: AbortSignal;
  onComplete(session: LocalSession, generation: number): Promise<void>;
  onFinished(): void;
  onCancel(): void;
  onRestartSignIn?(): void;
  onBusyChange(busy: boolean): void;
  recoveredAttempt?: GuestAdoptionAttempt;
  resumePublishedCapture?: boolean;
}) {
  useUiLocale();
  const attempt = useRef<GuestAdoptionAttempt | null>(
    recoveredAttempt ?? null,
  );
  const running = useRef(false);
  const [busy, setBusy] = useState(false);
  const [locked, setLocked] = useState(!!recoveredAttempt || resumePublishedCapture);
  const [failed, setFailed] = useState(!!recoveredAttempt || resumePublishedCapture);
  const [finished, setFinished] = useState(false);
  const [canCancel, setCanCancel] = useState(
    !resumePublishedCapture && (recoveredAttempt?.canCancel ?? true),
  );
  const [interruption, setInterruption] = useState<"cancel" | "restart" | null>(null);
  const [stage, setStage] = useState<
    | "auth.adoptionCheck"
    | "auth.adoptionTransfer"
    | "auth.adoptionVerify"
    | "auth.adoptionCancelling"
    | null
  >(null);
  usePreventRemove(locked, () => {});
  useEffect(() => {
    if (!finished || locked || signal.aborted) return;
    const frame = requestAnimationFrame(onFinished);
    return () => cancelAnimationFrame(frame);
  }, [finished, locked, signal, onFinished]);
  async function run(action: "cancel" | "restart" | "publish") {
    if (running.current || signal.aborted) return;
    if (action !== "publish" && (resumePublishedCapture || attempt.current?.canCancel === false)) return;
    running.current = true;
    setBusy(true);
    onBusyChange(true);
    setFailed(false);
    try {
      if (action !== "publish") {
        setInterruption(action);
        setLocked(true);
        setStage(action === "restart" ? "auth.adoptionCheck" : "auth.adoptionCancelling");
        if (!attempt.current)
          attempt.current = await prepareGuestInertCaptureAdoption(
            session,
            session.identity!.userId,
            generation,
            signal,
          );
        await attempt.current.cancel();
        setLocked(false);
        if (action === "restart") onRestartSignIn?.();
        else onCancel();
        return;
      }
      setLocked(true);
      setStage("auth.adoptionCheck");
      const currentGeneration = getAccountGeneration();
      const principal = await readCommittedLocalPrincipal();
      if (principal?.kind === "ACCOUNT") {
        if (principal.accountId !== session.identity?.userId)
          throw Error("AUTH_CONTEXT_CHANGED");
        const retained = await readCommittedLocalSession();
        if (
          !retained ||
          !session.identity ||
          retained.identity?.userId !== session.identity.userId
        )
          throw Error("AUTH_CONTEXT_CHANGED");
        assertAccountRequestGeneration({
          accountId: principal.accountId,
          generation: currentGeneration,
        });
        if (signal.aborted) throw Error("AUTH_ACTIVATION_CANCELED");
        await onComplete(retained, currentGeneration);
      } else {
        if (!resumePublishedCapture) {
          if (!attempt.current)
            attempt.current = await prepareGuestInertCaptureAdoption(
              session,
              session.identity!.userId,
              generation,
              signal,
            );
          setStage("auth.adoptionTransfer");
          await attempt.current.publish();
        }
        setStage("auth.adoptionVerify");
        if (signal.aborted) throw Error("AUTH_ACTIVATION_CANCELED");
        await onComplete(session, generation);
      }
      setLocked(false);
      setFinished(true);
    } catch (error) {
      if (!signal.aborted) {
        if (error instanceof Error && error.message === "GUEST_CAPTURE_PUBLICATION_WON")
          setInterruption(null);
        setFailed(true);
        if (!attempt.current && !resumePublishedCapture) setLocked(false);
      }
    } finally {
      running.current = false;
      if (!signal.aborted) {
        setBusy(false);
        setCanCancel(!resumePublishedCapture && (attempt.current?.canCancel ?? true));
        onBusyChange(false);
        setStage(null);
      }
    }
  }
  return (
    <UiSection title={t("auth.adoptionTitle")}>
      <UiText
        testID={
          session.identity ? `auth-adoption-target-${session.identity.userId}` : undefined
        }
      >
        {t("auth.adoptionTarget", {
          account: session.identity?.email ?? session.identity?.userId ?? "",
        })}
      </UiText>
      {stage ? <UiText accessibilityLiveRegion="polite">{t(stage)}</UiText> : null}
      {onRestartSignIn && interruption !== "cancel" && !stage ? (
        <UiText>{t("auth.adoptionRestartDetail")}</UiText>
      ) : null}
      {failed && (!onRestartSignIn || interruption) ? (
        <UiText accessibilityRole="alert" accessibilityLiveRegion="polite">
          {t("auth.adoptionPending")}
        </UiText>
      ) : null}
      <UiButton
        label={t(
          interruption === "cancel"
            ? "auth.adoptionRetryCancel"
            : onRestartSignIn
              ? "auth.adoptionRestart"
              : failed
              ? "auth.adoptionRetry"
              : "auth.adoptionAdd",
        )}
        disabled={busy || finished}
        onPress={() => void run(interruption ?? (onRestartSignIn ? "restart" : "publish"))}
      />
      <UiButton
        label={t("auth.adoptionCancel")}
        variant="text"
        disabled={busy || finished || !canCancel}
        onPress={() => void run("cancel")}
      />
    </UiSection>
  );
}
