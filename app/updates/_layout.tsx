import { useState } from "react";
import { TripSectionFrame } from "@/components/TripSectionFrame";
import { UpdatesActionContext, type UpdatesAction } from "@/features/updates/UpdatesActionContext";
import { Stack } from "expo-router";

import { useUiTheme } from "@/ui/theme";

export default function UpdatesLayout() {
  const colors = useUiTheme();
  const [updatesAction, setUpdatesAction] = useState<UpdatesAction | null>(null);
  const stack = (
    <Stack
      screenOptions={{
        contentStyle: { backgroundColor: colors.background },
        headerTitleAlign: "center",
        headerTintColor: colors.accent,
        headerTitleStyle: { color: colors.textPrimary },
        headerStyle: { backgroundColor: colors.surface },
        headerShadowVisible: false,
      }}
    />
  );
  return (
    <UpdatesActionContext.Provider value={setUpdatesAction}>
      <TripSectionFrame pathname="/updates" expand updatesAction={updatesAction}>
        {stack}
      </TripSectionFrame>
    </UpdatesActionContext.Provider>
  );
}
