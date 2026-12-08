import { describe, expect, it, vi } from "vitest";
import { accountContactEmailCommandSchema, accountContactEmailPurpose } from "../../src/domain/auth/accountContactEmail";
import { createAccountContactEmailResendSender } from "./accountContactEmailResend";

const signal = new AbortController().signal;
const input = {
  purpose: accountContactEmailPurpose,
  operationId: "11111111-1111-4111-8111-111111111111",
  challengeId: "22222222-2222-4222-8222-222222222222",
  email: "synthetic@example.test",
  code: "12345678",
  expiresAt: "2026-12-07T03:10:00.000Z",
};

describe("Contact Email Resend adapter", () => {
  it("uses contact-specific copy and the server-generated challenge idempotency key", async () => {
    const sendRequest = vi.fn<typeof fetch>().mockResolvedValue(new Response("{}"));
    const sender = createAccountContactEmailResendSender({
      apiKey: "synthetic-provider-key", from: "noreply@example.test", sendRequest,
    });
    await expect(sender.send(input, signal)).resolves.toBe("ACCEPTED");
    expect(sendRequest).toHaveBeenCalledOnce();
    const [url, request] = sendRequest.mock.calls[0]!;
    expect(url).toBe("https://api.resend.com/emails");
    expect(request).toMatchObject({
      redirect: "error",
      signal,
      headers: { "Idempotency-Key": `tripxo/contact-email/${input.challengeId}` },
    });
    expect(JSON.parse(String(request?.body))).toMatchObject({
      to: [input.email],
      subject: "Verify your Trip.XO contact email",
      text: expect.stringContaining(input.code),
    });
  });

  it.each(["privaterelay.appleid.com", "private.icloud.com"])(
    "validates and sends to Apple's %s domain",
    async (domain) => {
      const email = `synthetic@${domain}`;
      const command = accountContactEmailCommandSchema.parse({
        kind: "REQUEST_VERIFICATION", operationId: input.operationId, email,
      });
      expect(command).toMatchObject({ email });
      const sendRequest = vi.fn<typeof fetch>().mockResolvedValue(new Response("{}"));
      const sender = createAccountContactEmailResendSender({
        apiKey: "synthetic-provider-key", from: "noreply@example.test", sendRequest,
      });
      await expect(sender.send({ ...input, email }, signal)).resolves.toBe("ACCEPTED");
      expect(JSON.parse(String(sendRequest.mock.calls[0]?.[1]?.body))).toMatchObject({ to: [email] });
    },
  );

  it("reports uncertain upstream replies without another provider call", async () => {
    const sendRequest = vi.fn<typeof fetch>().mockResolvedValue(new Response(null, { status: 503 }));
    const sender = createAccountContactEmailResendSender({
      apiKey: "synthetic-provider-key", from: "noreply@example.test", sendRequest,
    });
    await expect(sender.send(input, signal)).rejects.toThrow("CONTACT_EMAIL_DELIVERY_UNCONFIRMED");
    expect(sendRequest).toHaveBeenCalledOnce();
  });
});
