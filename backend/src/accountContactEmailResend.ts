import type { AccountContactEmailSender } from "./accountContactEmailAuthority";

export function createAccountContactEmailResendSender({
  apiKey,
  from,
  sendRequest = fetch,
}: {
  apiKey: string;
  from: string;
  sendRequest?: typeof fetch;
}): AccountContactEmailSender {
  if (!apiKey.trim() || !from.trim()) throw Error("CONTACT_EMAIL_RESEND_CONFIG_REQUIRED");
  return {
    async send(input, signal) {
      const response = await sendRequest("https://api.resend.com/emails", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${apiKey}`,
          "Content-Type": "application/json",
          "Idempotency-Key": `tripxo/contact-email/${input.challengeId}`,
        },
        body: JSON.stringify({
          from,
          to: [input.email],
          subject: "Verify your Trip.XO contact email",
          text: `Your Trip.XO contact email verification code is ${input.code}. It expires in 10 minutes. If you did not request this, you can ignore this email.`,
        }),
        redirect: "error",
        signal,
      });
      if (response.ok) return "ACCEPTED";
      if ([400, 401, 403, 422].includes(response.status)) return "REJECTED";
      throw Error("CONTACT_EMAIL_DELIVERY_UNCONFIRMED");
    },
  };
}
