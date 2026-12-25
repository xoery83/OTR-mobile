import { Directory, File, Paths } from "expo-file-system";
import type { RetainedTripPhoto, RetainedTripPhotoIdentity } from "./tripPhotoFileStore";

const MAX_EDGE = 512;
const MAX_BYTES = 1100 * 1024;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function destination(photo: RetainedTripPhoto, source: RetainedTripPhotoIdentity) {
  if (![photo.accountId, photo.tripId, photo.assetId].every((id) => UUID.test(id)) ||
      !/^[a-f0-9]{64}$/.test(photo.sha256)) return null;
  const root = new Directory(Paths.cache, "trip-cover-v1");
  const directory = new Directory(new Directory(root, photo.accountId), photo.tripId);
  const key = [photo.assetId, photo.sha256, source.sizeBytes,
    source.creationTime, source.modificationTime].join("-");
  return {
    directory,
    file: new File(directory, photo.mimeType === "image/png" ? key + ".png" : key + ".jpg"),
  };
}

function readable(file: File) {
  return file.exists && Number.isSafeInteger(file.size) && file.size > 0 && file.size <= MAX_BYTES;
}

export function readTripPhotoThumbnail(photo: RetainedTripPhoto, source: RetainedTripPhotoIdentity) {
  try {
    const target = destination(photo, source);
    return target && readable(target.file) ? target.file.uri : null;
  } catch {
    return null;
  }
}

export async function prepareTripPhotoThumbnail(
  photo: RetainedTripPhoto,
  source: RetainedTripPhotoIdentity,
  verifiedUri: string,
  sourceIsCurrent: () => boolean,
) {
  const target = destination(photo, source);
  if (!target) return null;
  const { ImageManipulator, SaveFormat } = await import("expo-image-manipulator");
  const context = ImageManipulator.manipulate(verifiedUri);
  let image;
  let resized;
  let temporary: File | undefined;
  try {
    image = await context.renderAsync();
    if (Math.max(image.width, image.height) > MAX_EDGE) {
      context.resize(image.width >= image.height ? { width: MAX_EDGE } : { height: MAX_EDGE });
      resized = await context.renderAsync();
    }
    const result = await (resized ?? image).saveAsync({
      format: photo.mimeType === "image/png" ? SaveFormat.PNG : SaveFormat.JPEG,
      compress: 0.8,
    });
    temporary = new File(result.uri);
    if (!readable(temporary) || !sourceIsCurrent()) return null;
    target.directory.create({ idempotent: true, intermediates: true });
    if (readable(target.file)) return target.file.uri;
    if (target.file.exists) target.file.delete();
    const uri = target.file.uri;
    try {
      await temporary.move(target.file, { overwrite: false });
    } catch (error) {
      if (!readable(target.file)) throw error;
    }
    return readable(target.file) ? uri : null;
  } finally {
    // Expo mutates the File's URI after move. Preserve a published cache file.
    if (temporary && temporary.uri !== target.file.uri && temporary.exists) temporary.delete();
    resized?.release();
    image?.release();
    context.release();
  }
}
