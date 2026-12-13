import { createGoogleSignInAdapter } from "./googleSignIn";
import { createAppleSignInAdapter } from "./appleSignIn";
import { createProvisionalSignIn } from "./provisionalSignIn";
import { verifySupabaseDevEmailOtp, verifySupabaseDevEmailPassword } from "./devSupabaseAuth";

// Provider credentials remain provisional until the existing account transition accepts them.
export function createDevProvisionalSignIn() {
  return createProvisionalSignIn({
    apple: createAppleSignInAdapter(),
    google: createGoogleSignInAdapter(),
    email_password: {
      capability: async () => process.env.EXPO_PUBLIC_OTR_TESTFLIGHT_SHARED_DEV === "1"
        ? { available: true }
        : { available: false, reason: "CONFIGURATION_UNVERIFIED" },
      verify: async (request, signal) => {
        if (request.provider !== "email_password") throw new Error("INVALID_SIGN_IN_PROVIDER");
        return verifySupabaseDevEmailPassword(request.email, request.password, { signal });
      },
    },
    email_otp: {
      capability: async () => ({ available: true }),
      verify: async (request, signal) => {
        if (request.provider !== "email_otp") throw new Error("INVALID_SIGN_IN_PROVIDER");
        return verifySupabaseDevEmailOtp(request.email, request.code, { signal });
      },
    },
  });
}
