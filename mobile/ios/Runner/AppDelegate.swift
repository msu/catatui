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
  }

  private var answerTask: UIBackgroundTaskIdentifier = .invalid

  private func endAnswerTask() {
    guard answerTask != .invalid else { return }
    UIApplication.shared.endBackgroundTask(answerTask)
    answerTask = .invalid
  }
}
