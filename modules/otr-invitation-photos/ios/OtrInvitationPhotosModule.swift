import ExpoModulesCore
import Foundation
import Photos
import UIKit

public final class OtrInvitationPhotosModule: Module {
  public func definition() -> ModuleDefinition {
    Name("OtrInvitationPhotos")

    AsyncFunction("authorizeAdd") { (promise: Promise) in
      let status = PHPhotoLibrary.authorizationStatus(for: .addOnly)
      if status == .notDetermined {
        PHPhotoLibrary.requestAuthorization(for: .addOnly) { newStatus in
          promise.resolve(newStatus == .authorized || newStatus == .limited)
        }
      } else {
        promise.resolve(status == .authorized || status == .limited)
      }
    }.runOnQueue(.main)

    AsyncFunction("savePng") { (uri: String, promise: Promise) in
      guard UIApplication.shared.applicationState == .active,
            let file = URL(string: uri), file.isFileURL, file.lastPathComponent == "trip-invitation.png" else {
        promise.resolve(false)
        return
      }
      let status = PHPhotoLibrary.authorizationStatus(for: .addOnly)
      guard status == .authorized || status == .limited else {
        promise.resolve(false)
        return
      }
      PHPhotoLibrary.shared().performChanges {
        PHAssetCreationRequest.forAsset().addResource(with: .photo, fileURL: file, options: nil)
      } completionHandler: { saved, _ in
        promise.resolve(saved)
      }
    }.runOnQueue(.main)
  }
}
