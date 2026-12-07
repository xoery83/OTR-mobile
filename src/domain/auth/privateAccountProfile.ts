import { z } from "zod";

// Original characters are retained; PostgreSQL text/JSON cannot retain NUL.
const name = z.string().refine((value) => !value.includes("\0"), "PROFILE_NAME_INVALID");

export const travelDocumentNameSchema = z.discriminatedUnion("mode", [
  z.strictObject({
    mode: z.literal("SPLIT"),
    familyName: name.nullable(),
    givenNames: name.nullable(),
  }),
  z.strictObject({ mode: z.literal("UNSPLIT"), fullName: name }),
]);

// Account-private values only. Identity, roles and connection proofs belong to their owning contracts.
export const privateAccountProfileFieldsSchema = z.strictObject({
  displayName: name.nullable().optional(),
  globalAka: z.array(name).optional(),
  travelDocumentName: travelDocumentNameSchema.nullable().optional(),
});

export type TravelDocumentName = z.infer<typeof travelDocumentNameSchema>;
export type PrivateAccountProfileFields = z.infer<
  typeof privateAccountProfileFieldsSchema
>;

export const privateProfileNameDraftSchema = z.strictObject({
  displayName: name,
  mode: z.enum(["SPLIT", "UNSPLIT"]),
  familyName: name,
  givenNames: name,
  fullName: name,
  globalAkaDraft: z.array(name).optional(),
});
export type PrivateProfileNameDraft = Readonly<z.infer<typeof privateProfileNameDraftSchema>>;

export type PendingProfileAlias = Readonly<{ value: string; index: number | null }>;

export function withPendingProfileAlias(
  draft: PrivateProfileNameDraft,
  pending: PendingProfileAlias | null,
): PrivateProfileNameDraft {
  if (!pending?.value.trim()) return draft;
  const aliases = [...(draft.globalAkaDraft ?? [])];
  if (pending.index === null) aliases.push(pending.value);
  else if (pending.index < aliases.length) aliases[pending.index] = pending.value;
  return { ...draft, globalAkaDraft: aliases };
}

export function privateProfileDraft(
  fields: PrivateAccountProfileFields = {},
): PrivateProfileNameDraft {
  const document = fields.travelDocumentName;
  return {
    displayName: fields.displayName ?? "",
    mode: document?.mode ?? "SPLIT",
    familyName: document?.mode === "SPLIT" ? document.familyName ?? "" : "",
    givenNames: document?.mode === "SPLIT" ? document.givenNames ?? "" : "",
    fullName: document?.mode === "UNSPLIT" ? document.fullName : "",
    ...(fields.globalAka === undefined ? {} : { globalAkaDraft: fields.globalAka }),
  };
}

// Only edited visible fields become a patch; hidden format drafts stay local.
export function privateProfileChanges(
  fields: PrivateAccountProfileFields,
  value: PrivateProfileNameDraft,
): PrivateAccountProfileFields {
  const draft = privateProfileNameDraftSchema.parse(value);
  const original = privateAccountProfileFieldsSchema.parse(fields);
  const prior = privateProfileDraft(original);
  const changes: PrivateAccountProfileFields = {};
  if (draft.displayName !== prior.displayName) changes.displayName = draft.displayName;
  if (
    draft.mode !== prior.mode ||
    (draft.mode === "SPLIT"
      ? draft.familyName !== prior.familyName || draft.givenNames !== prior.givenNames
      : draft.fullName !== prior.fullName)
  ) {
    const old = original.travelDocumentName;
    changes.travelDocumentName = draft.mode === "SPLIT"
      ? {
          mode: "SPLIT",
          familyName: old?.mode === "SPLIT" && draft.familyName === prior.familyName
            ? old.familyName : draft.familyName,
          givenNames: old?.mode === "SPLIT" && draft.givenNames === prior.givenNames
            ? old.givenNames : draft.givenNames,
        }
      : { mode: "UNSPLIT", fullName: draft.fullName };
  }
  return changes;
}
