import type { AccountContactEmailSender } from "./accountContactEmailAuthority";
import type { ResendEmailTransport } from "./resendEmailTransport";

export function createAccountContactEmailResendSender(
  sendEmail: ResendEmailTransport,
): AccountContactEmailSender {
  return {
    async send(input, signal) {
      const response = await sendEmail({
        to: input.email,
        subject: "Verify your Trip.XO contact email",
        text: `Your Trip.XO contact email verification code is ${input.code}. It expires in 10 minutes. If you did not request this, you can ignore this email.`,
        idempotencyKey: "tripxo/contact-email/" + input.challengeId,
      }, signal);
      if (response.ok) return "ACCEPTED";
      if ([400, 401, 403, 422].includes(response.status)) return "REJECTED";
      throw Error("CONTACT_EMAIL_DELIVERY_UNCONFIRMED");
    },
  };
}
