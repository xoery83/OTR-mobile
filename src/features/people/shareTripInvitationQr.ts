import { randomUUID } from "expo-crypto";
import { tripInvitationQrSvg, type encodeTripInvitationQr } from "./encodeTripInvitationQr";

export async function shareTripInvitationQr(
  code: ReturnType<typeof encodeTripInvitationQr>,
  isCurrent: () => boolean,
) {
  const [{ File, Directory, Paths }, sharing] = await Promise.all([
    import("expo-file-system"),
    import("expo-sharing"),
  ]);
  const available = await sharing.isAvailableAsync();
  if (!isCurrent()) return;
  if (!available) throw Error("INVITATION_QR_SHARING_UNAVAILABLE");

  const directory = new Directory(Paths.cache, `trip-invitation-${randomUUID()}`);
  const file = new File(directory, "trip-invitation.svg");
  try {
    directory.create({ intermediates: true });
    file.write(tripInvitationQrSvg(code));
    if (isCurrent()) await sharing.shareAsync(file.uri, {
      mimeType: "image/svg+xml", UTI: "public.svg-image",
    });
  } finally {
    if (file.exists) file.delete();
    if (directory.exists) directory.delete();
  }
}
