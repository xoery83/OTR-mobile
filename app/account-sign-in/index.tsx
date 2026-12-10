import { useEffect, useState, useSyncExternalStore } from "react";
import { useLocalSearchParams, useNavigation } from "expo-router";
import { SheetRoutePanel } from "@/components/SheetRoutePanel";
import { useSheetMotion } from "@/components/SheetHost";
import { getAccountGeneration, subscribeAccountGeneration } from "@/data/auth/accountGeneration";
import { EmailOtpSignIn } from "@/features/auth/EmailOtpSignIn";
import { cancelSignIn, completeSignIn, readSignIn } from "@/features/auth/hostedSignIn";
import { t } from "@/ui/locale";
import { useUiLocale } from "@/ui/useUiLocale";

export default function AccountSignInRoute() {
  useUiLocale();
  useSyncExternalStore(subscribeAccountGeneration, getAccountGeneration, getAccountGeneration);
  const { invocation } = useLocalSearchParams<{ invocation?: string }>();
  const [entry] = useState(() => readSignIn(invocation));
  const motion = useSheetMotion();
  const navigation = useNavigation();
  useEffect(() => () => { queueMicrotask(() => cancelSignIn(invocation)); }, [invocation]);
  if (!entry || (!entry.installing && !entry.result && readSignIn(invocation) !== entry))
    return <SheetRoutePanel title={t("auth.emailTitle")}>{null}</SheetRoutePanel>;

  return (
    <EmailOtpSignIn
      hosted
      historyContext={entry.owner.historyContext}
      returningTripAction={entry.owner.returningTripAction}
      onBusyChange={entry.owner.onBusyChange}
      onCancel={motion.requestClose}
      isExitPending={motion.isExitPending}
      exitPending={motion.exitPending}
      isCurrent={() => navigation.isFocused() && readSignIn(invocation) === entry}
      onAuthenticated={(session, generation) => completeSignIn(invocation, session, generation)}
    />
  );
}
