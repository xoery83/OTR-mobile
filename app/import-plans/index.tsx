import { router, useNavigationContainerRef } from "expo-router";
import { getAccountGeneration } from "@/data/auth/accountGeneration";
import { useCallback } from "react";
import { useSheetMotion } from "@/components/SheetHost";
import CaptureRoute from "../(tabs)/capture";

export default function ImportPlansRoute() {
  return <HostedImportEntry />;
}

function HostedImportEntry() {
  const navigation = useNavigationContainerRef() as {
    getCurrentRoute(): { key: string } | undefined;
  };
  const { requestClose, requestCloseWithAction, isExitPending } = useSheetMotion();
  const canUseHostedSource = useCallback(() => !isExitPending(), [isExitPending]);
  return (
    <CaptureRoute
      overlay
      hosted
      onHostedClose={requestClose}
      canUseHostedSource={canUseHostedSource}
      onReturningTripSignIn={(generation, routeKey) => requestCloseWithAction(() => {
        if (generation === getAccountGeneration() && navigation.getCurrentRoute()?.key === routeKey) {
          router.setParams({ tripSignIn: `IMPORT:${generation}` });
        }
      })}
    />
  );
}
