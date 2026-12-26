import { authorizeFile, type ManagedFiles } from "./managedAttachmentConsent";
import delta from "../docs/mcp/ATTACHMENT_DELTA_V21.json";
import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/server";
import type { McpAuthorization } from "./server";

const id = z.uuid();
const target = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("TRIP"), tripId: id }),
  z.strictObject({ kind: z.literal("INBOX") }),
]);
const title = z
  .string()
  .trim()
  .min(1)
  .max(200)
  .regex(/^[^/\\\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069]+$/)
  .refine((s) => s !== "." && s !== "..");
const file = z.strictObject({
  file_id: z.string().trim().min(1).max(512),
  download_url: z.string().min(1).max(8192),
  file_name: title.optional(),
  mime_type: z.literal("application/pdf").optional(),
});
const stage = z.strictObject({
  operationId: id,
  target,
  file,
  purpose: z.literal("ARCHIVE_SYNTHETIC_HOTEL_PDF"),
});
const save = z.strictObject({
  operationId: id,
  target,
  stagedRef: id,
  title,
  links: z
    .array(z.strictObject({ itemId: id, revision: z.number().int().positive().safe() }))
    .max(6),
  mode: z.enum(["PREVIEW", "APPLY"]),
  previewDigest: z
    .string()
    .regex(/^[a-f0-9]{64}$/)
    .optional(),
});
const status = z.strictObject({ operationId: id, target });
export type Stage = z.infer<typeof stage>;
export type Save = z.infer<typeof save>;
export type Status = z.infer<typeof status>;
export type FileTools = {
  stage: (
    auth: McpAuthorization,
    input: Stage,
    signal: AbortSignal,
  ) => Promise<Record<string, unknown>>;
  save: (
    auth: McpAuthorization,
    input: Save,
    signal: AbortSignal,
  ) => Promise<Record<string, unknown>>;
  status: (
    auth: McpAuthorization,
    input: Status,
    signal: AbortSignal,
  ) => Promise<Record<string, unknown>>;
};
export const attachmentGuide =
  "Private synthetic testing only. Never send IDs, credentials, health, card or personal data. Only when explicitly asked to archive a synthetic hotel PDF, stage_trip_file transfers one file, then save_trip_document PREVIEW binds its exact destination and links. APPLY with the unchanged preview digest. Use get_file_operation after a failed or uncertain transfer before retrying. If RESERVED with an expired link, request a fresh handoff with the same file ID and intent. Stop on changed identity. Resume VERIFIED without fetching again. Use the BOUND receipt. Never stage for extraction. Saving is private and does not run Import.";
export function registerAttachmentTools(
  server: McpServer,
  tools: FileTools,
  context: () => { auth: McpAuthorization; signal: AbortSignal; active: boolean },
  readDecision?: ManagedFiles["readDecision"],
) {
  async function call(
    scope: string,
    run: (
      auth: McpAuthorization,
      signal: AbortSignal,
    ) => Promise<Record<string, unknown>>,
  ) {
    const { auth, signal, active } = context();
    const error = (code: string) => ({
      isError: true,
      content: [{ type: "text" as const, text: JSON.stringify({ error: { code } }) }],
    });
    if (!active || !auth.clientId || !auth.managedConsent || auth.expiresAt <= Date.now())
      return error("FILE_CONSENT_REQUIRED");
    try {
      const effective = readDecision
        ? await authorizeFile(auth, scope, signal, readDecision)
        : auth;
      if (!effective.scopes.includes(scope)) return error("FILE_CONSENT_REQUIRED");
      const result = await run(effective, signal);
      return { content: [{ type: "text" as const, text: JSON.stringify(result) }] };
    } catch {
      return error("FILE_OPERATION_UNAVAILABLE_CHECK_ORIGINAL");
    }
  }
  server.registerTool(
    delta.capabilities[0].toolName,
    {
      description: attachmentGuide,
      inputSchema: stage,
      _meta: { "openai/fileParams": ["file"] },
      annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: true },
    },
    async (input) => call("otr.files.write", (a, s) => tools.stage(a, input, s)),
  );
  server.registerTool(
    delta.capabilities[1].toolName,
    {
      description:
        "Preview or apply one private archive with authorized links. No sharing or AI analysis.",
      inputSchema: save,
      annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false },
    },
    async (input) => call("otr.files.write", (a, s) => tools.save(a, input, s)),
  );
  server.registerTool(
    delta.capabilities[2].toolName,
    {
      description:
        "Recover the original file operation in the same consent and destination. No bytes or URLs.",
      inputSchema: status,
      annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false },
    },
    async (input) => call("otr.files.read", (a, s) => tools.status(a, input, s)),
  );
}
