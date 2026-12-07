import { router } from "expo-router";
import { AccountPrivateProfilePage } from "@/features/auth/AccountPrivateProfilePage";

export default function ProfileRoute() {
  return (
    <AccountPrivateProfilePage
      syncAccountId={process.env.EXPO_PUBLIC_OTR_PRIVATE_PROFILE_QA_ACCOUNT_ID}
      onSaved={() => {
        if (router.canGoBack()) router.back();
        else router.replace("/settings");
      }}
    />
  );
}
