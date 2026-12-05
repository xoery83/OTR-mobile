import { isDevSyncTransport } from "@/data/operations/transportMode";
import { hasCaptureFileLease, pickLeasedCaptureFiles } from "./captureFileLease";
import * as DocumentPicker from "expo-document-picker";
import * as ImagePicker from "expo-image-picker";
import type { CapturePicker, CaptureSelection } from "@/features/capture/captureStaging";

// Session-only selection and optional native thumbnail; no payload copy, upload or classification.
export const pickCaptureMaterial = async (
  source: Parameters<CapturePicker>[0],
  isCurrent = () => true,
  retainFiles = false,
  singleFile = false,
): Promise<readonly CaptureSelection[]> => {
  if (!isCurrent()) return [];
  if (source === "files") {
    const localFirst = retainFiles ||
      isDevSyncTransport();
    if (!localFirst && hasCaptureFileLease())
      return (await pickLeasedCaptureFiles(isCurrent)) ?? [];
    const result = await DocumentPicker.getDocumentAsync({
      multiple: !singleFile,
      // V3 retains its own original; avoid provider bookmarks surviving selection.
      copyToCacheDirectory: localFirst,
      base64: false,
    });
    return result.canceled
      ? []
      : result.assets.map(
          (item) =>
            ({
              source,
              temporaryUri: item.uri || null,
              name: item.name || null,
              typeHint: item.mimeType ?? null,
              size: item.size,
            }) satisfies CaptureSelection,
        );
  }
  if (source === "camera") {
    const permission = await ImagePicker.getCameraPermissionsAsync();
    if (!isCurrent()) return [];
    const current = permission.granted
      ? permission
      : await ImagePicker.requestCameraPermissionsAsync();
    if (!isCurrent()) return [];
    if (!current.granted) throw new Error("CAPTURE_CAMERA_PERMISSION_DENIED");
    const result = await ImagePicker.launchCameraAsync({
      mediaTypes: ["images"],
      quality: 1,
      base64: false,
      exif: false,
    });
    return result.canceled
      ? []
      : result.assets.map(
          (item) =>
            ({
              source,
              temporaryUri: item.uri || null,
              name: item.fileName ?? null,
              typeHint: item.mimeType ?? null,
              size: item.fileSize,
              width: item.width,
              height: item.height,
            }) satisfies CaptureSelection,
        );
  }
  // System Photos picker needs no broad library permission for image selection.
  const result = await ImagePicker.launchImageLibraryAsync({
    mediaTypes: ["images"],
    allowsMultipleSelection: !singleFile,
    ...(singleFile ? { preferredAssetRepresentationMode: ImagePicker.UIImagePickerPreferredAssetRepresentationMode.Compatible } : {}),
    orderedSelection: true,
    quality: 1,
    base64: false,
    exif: false,
  });
  return result.canceled
    ? []
    : result.assets.map(
        (item) =>
          ({
            source,
            temporaryUri: item.uri || null,
            name: item.fileName ?? null,
            typeHint: item.mimeType ?? null,
            size: item.fileSize,
            width: item.width,
            height: item.height,
          }) satisfies CaptureSelection,
      );
};
