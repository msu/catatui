import Flutter
import UIKit

@main
@objc class AppDelegate: FlutterAppDelegate, FlutterImplicitEngineDelegate {
  override func application(
    _ application: UIApplication,
    didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]?
  ) -> Bool {
    return super.application(application, didFinishLaunchingWithOptions: launchOptions)
  }

  func didInitializeImplicitFlutterEngine(_ engineBridge: FlutterImplicitEngineBridge) {
    GeneratedPluginRegistrant.register(with: engineBridge.pluginRegistry)
    // lib/answer_keep_alive.dart: iOS gives the app about 30 seconds more when it leaves the screen while an
    // answer comes. The task starts with the answer and ends with it.
    let channel = FlutterMethodChannel(name: "catai/answer_keep_alive", binaryMessenger: engineBridge.applicationRegistrar.messenger())
    channel.setMethodCallHandler { [weak self] call, result in
      switch call.method {
      case "start":
        self?.endAnswerTask()
        self?.answerTask = UIApplication.shared.beginBackgroundTask(withName: "answer") { self?.endAnswerTask() }
        result(nil)
      case "stop":
        self?.endAnswerTask()
        result(nil)
      default:
        result(FlutterMethodNotImplemented)
      }
    }
    let files = FlutterMethodChannel(name: "catai/private_files", binaryMessenger: engineBridge.applicationRegistrar.messenger())
    files.setMethodCallHandler { [weak self] call, result in
      guard call.method == "excludeFromBackup", let path = call.arguments as? String else {
        return result(FlutterMethodNotImplemented)
      }
      result(self?.excludeFromBackup(path) ?? false)
    }
  }

  // lib/private_files.dart: keeps a folder and all that is in it out of the iCloud and computer backups.
  private func excludeFromBackup(_ path: String) -> Bool {
    var url = URL(fileURLWithPath: path, isDirectory: true)
    var values = URLResourceValues()
    values.isExcludedFromBackup = true
    do {
      try url.setResourceValues(values)
      return true
    } catch {
      return false
    }
  }

  private var answerTask: UIBackgroundTaskIdentifier = .invalid

  private func endAnswerTask() {
    guard answerTask != .invalid else { return }
    UIApplication.shared.endBackgroundTask(answerTask)
    answerTask = .invalid
  }
}
