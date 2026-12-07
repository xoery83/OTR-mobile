// The configured Supabase DEV login challenge uses eight digits.
export const emailLoginOtpLength = 8;
// Matches the Shared DEV Supabase Auth email.max_frequency setting (1m0s).
export const emailLoginOtpResendMs = 60_000;

export function isCompleteEmailOtp(code: string, length: number) {
  return code.length === length && /^[0-9]+$/.test(code);
}
