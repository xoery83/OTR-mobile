import { randomUUID } from "expo-crypto";
import { tripInvitationQrBitmap, type encodeTripInvitationQr } from "./encodeTripInvitationQr";

type InvitationQr = ReturnType<typeof encodeTripInvitationQr>;

export async function shareTripInvitationQr(code: InvitationQr, isCurrent: () => boolean) {
  const sharing = await import("expo-sharing");
  const available = await sharing.isAvailableAsync();
  if (!isCurrent()) return;
  if (!available) throw Error("INVITATION_QR_SHARING_UNAVAILABLE");

  await withInvitationQrPng(code, isCurrent, (uri) =>
    sharing.shareAsync(uri, { mimeType: "image/png", UTI: "public.png" }));
}

export async function saveTripInvitationQr(
  code: InvitationQr,
  isCurrent: () => boolean,
  authorize: (request: () => Promise<boolean>) => Promise<boolean | null>,
) {
  const { requireNativeModule } = await import("expo");
  const photos = requireNativeModule<{
    authorizeAdd(): Promise<boolean>;
    savePng(uri: string): Promise<boolean>;
  }>("OtrInvitationPhotos");
  if (!isCurrent()) return false;
  const allowed = await authorize(() => photos.authorizeAdd());
  if (allowed === null || !isCurrent()) return false;
  if (!allowed) throw Error("INVITATION_QR_PHOTOS_PERMISSION_DENIED");

  return (await withInvitationQrPng(code, isCurrent, async (uri) => {
    if (!await photos.savePng(uri)) throw Error("INVITATION_QR_PHOTOS_SAVE_FAILED");
    return true;
  })) ?? false;
}

async function withInvitationQrPng<T>(
  code: InvitationQr,
  isCurrent: () => boolean,
  exportPng: (uri: string) => Promise<T>,
) {
  const [{ File, Directory, Paths }, { ImageManipulator, SaveFormat }] = await Promise.all([
    import("expo-file-system"),
    import("expo-image-manipulator"),
  ]);
  if (!isCurrent()) return;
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
    if (isCurrent()) return await exportPng(png.uri);
  } finally {
    if (directory.exists) directory.delete();
  }
}
