export type ResendEmailTransport = (
  message: { to: string; subject: string; text: string; idempotencyKey: string },
  signal: AbortSignal,
) => Promise<Response>;

export function createResendEmailTransport({
  apiKey,
  from,
  fetchImplementation = fetch,
}: {
  apiKey: string;
  from: string;
  fetchImplementation?: typeof fetch;
}): ResendEmailTransport {
  if (!apiKey.trim() || !from.trim()) throw Error("RESEND_EMAIL_CONFIG_REQUIRED");

  return ({ to, subject, text, idempotencyKey }, signal) =>
    fetchImplementation("https://api.resend.com/emails", {
      method: "POST",
      headers: {
        Authorization: "Bearer " + apiKey,
        "Content-Type": "application/json",
        "Idempotency-Key": idempotencyKey,
      },
      body: JSON.stringify({ from, to: [to], subject, text }),
      redirect: "error",
      signal,
    });
}
