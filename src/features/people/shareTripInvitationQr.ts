import { randomUUID } from "expo-crypto";
import { tripInvitationQrBitmap, type encodeTripInvitationQr } from "./encodeTripInvitationQr";

export async function shareTripInvitationQr(
  code: ReturnType<typeof encodeTripInvitationQr>,
  isCurrent: () => boolean,
) {
  const [{ File, Directory, Paths }, sharing, { ImageManipulator, SaveFormat }] = await Promise.all([
    import("expo-file-system"),
    import("expo-sharing"),
    import("expo-image-manipulator"),
  ]);
  const available = await sharing.isAvailableAsync();
  if (!isCurrent()) return;
  if (!available) throw Error("INVITATION_QR_SHARING_UNAVAILABLE");

  const directory = new Directory(Paths.cache, `trip-invitation-${randomUUID()}`);
  const bitmap = new File(directory, "trip-invitation.bmp");
  const png = new File(directory, "trip-invitation.png");
  try {
    directory.create({ intermediates: true });
    bitmap.write(tripInvitationQrBitmap(code));
    const image = await ImageManipulator.manipulate(bitmap.uri).renderAsync();
    if (!isCurrent()) return;
    const generated = new File((await image.saveAsync({ format: SaveFormat.PNG })).uri);
    try {
      if (!isCurrent()) return;
      await generated.copy(png);
    } finally {
      if (generated.exists) generated.delete();
    }
    if (isCurrent()) await sharing.shareAsync(png.uri, { mimeType: "image/png", UTI: "public.png" });
  } finally {
    if (directory.exists) directory.delete();
  }
}
