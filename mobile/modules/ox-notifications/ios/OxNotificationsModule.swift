import BackgroundTasks
import ExpoModulesCore
import UserNotifications

/**
 Local notifications for the agent conversation and the daily background check (iOS counterpart of
 the Android AgentNotificationPoster, AgentReplyReceiver and HabitRecomputeWorker). Notifications are
 posted on the device only: no push registration, no APNs entitlement, no network. Replies, taps and
 background refreshes are queued here until JavaScript handles them, then iOS is told they finished.
 */
final class AgentNotificationCenter: NSObject, UNUserNotificationCenterDelegate {
  static let shared = AgentNotificationCenter()
  static let category = "ox.agent.message"
  static let replyAction = "ox.agent.reply"
  /** Listed in BGTaskSchedulerPermittedIdentifiers (app.json). */
  static let refreshTask = "com.personalagent.oxagent.daily"

  /** Work waiting for JavaScript, guarded by `lock` (delegate, task and JS threads all touch it). */
  private let lock = NSLock()
  private var pending: [[String: Any]] = []
  private var completions: [UUID: () -> Void] = [:]
  var listener: (() -> Void)?

  /** iOS decides when this runs; it is only a request for roughly daily refreshes. */
  func registerBackgroundRefresh() {
    BGTaskScheduler.shared.register(forTaskWithIdentifier: Self.refreshTask, using: .main) { task in
      self.scheduleRefresh()
      var completed = false
      let complete = { (success: Bool) in
        if !completed {
          completed = true
          task.setTaskCompleted(success: success)
        }
      }
      task.expirationHandler = { DispatchQueue.main.async { complete(false) } }
      // `complete` is only called on the main queue: here, by the expiration handler and by finish().
      self.enqueue(["action": "refresh"]) { complete(true) }
    }
    scheduleRefresh()
  }

  func scheduleRefresh() {
    let request = BGAppRefreshTaskRequest(identifier: Self.refreshTask)
    request.earliestBeginDate = Date(timeIntervalSinceNow: 24 * 60 * 60)
    try? BGTaskScheduler.shared.submit(request)
  }

  private func enqueue(_ entry: [String: Any], completion: @escaping () -> Void) {
    let key = UUID()
    lock.lock()
    pending.append(entry)
    completions[key] = completion
    lock.unlock()
    listener?()
    // iOS allows background work about 30 seconds; never hold it longer.
    DispatchQueue.main.asyncAfter(deadline: .now() + 25) {
      self.lock.lock()
      let late = self.completions.removeValue(forKey: key)
      self.lock.unlock()
      late?()
    }
  }

  func register() {
    let center = UNUserNotificationCenter.current()
    center.delegate = self
    let reply = UNTextInputNotificationAction(
      identifier: Self.replyAction,
      title: "Reply",
      options: [],
      textInputButtonTitle: "Send",
      textInputPlaceholder: "Ask about a merchant"
    )
    // With Show Previews off, the lock screen shows only the title and this placeholder.
    let category = UNNotificationCategory(
      identifier: Self.category,
      actions: [reply],
      intentIdentifiers: [],
      hiddenPreviewsBodyPlaceholder: "New message from OX Agent",
      options: [.hiddenPreviewsShowTitle]
    )
    center.setNotificationCategories([category])
  }

  func userNotificationCenter(
    _ center: UNUserNotificationCenter,
    willPresent notification: UNNotification,
    withCompletionHandler completionHandler: @escaping (UNNotificationPresentationOptions) -> Void
  ) {
    completionHandler([.banner, .list, .sound])
  }

  func userNotificationCenter(
    _ center: UNUserNotificationCenter,
    didReceive response: UNNotificationResponse,
    withCompletionHandler completionHandler: @escaping () -> Void
  ) {
    let memory = response.notification.request.content.userInfo["memory"] as? String ?? "personal"
    var entry: [String: Any] = ["memory": memory]
    if let reply = response as? UNTextInputNotificationResponse,
      response.actionIdentifier == Self.replyAction
    {
      entry["action"] = "reply"
      entry["text"] = reply.userText
    } else if response.actionIdentifier == UNNotificationDefaultActionIdentifier {
      entry["action"] = "open"
    } else {
      completionHandler()
      return
    }
    enqueue(entry, completion: completionHandler)
  }

  func take() -> [[String: Any]] {
    lock.lock()
    defer { lock.unlock() }
    let taken = pending
    pending = []
    return taken
  }

  /** Completion handlers are UIKit callbacks, so they run on the main queue. */
  func finish() {
    lock.lock()
    let done = Array(completions.values)
    completions = [:]
    lock.unlock()
    DispatchQueue.main.async { done.forEach { $0() } }
  }
}

public class OxNotificationsAppDelegate: ExpoAppDelegateSubscriber {
  // The delegate must be set before launch finishes to receive the response that launched the app.
  public func application(
    _ application: UIApplication,
    didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]? = nil
  ) -> Bool {
    AgentNotificationCenter.shared.register()
    AgentNotificationCenter.shared.registerBackgroundRefresh()
    return true
  }
}

public class OxNotificationsModule: Module {
  private static let enabledSinceKey = "ox.agent.notifications.enabledSince"

  public func definition() -> ModuleDefinition {
    Name("OxNotifications")
    Events("onResponse")

    OnCreate {
      AgentNotificationCenter.shared.listener = { [weak self] in self?.sendEvent("onResponse", [:]) }
    }

    OnDestroy {
      AgentNotificationCenter.shared.listener = nil
    }

    Function("enabledSince") { () -> Double? in
      UserDefaults.standard.object(forKey: Self.enabledSinceKey) as? Double
    }

    Function("setEnabledSince") { (millis: Double?) -> Void in
      if let millis {
        UserDefaults.standard.set(millis, forKey: Self.enabledSinceKey)
      } else {
        UserDefaults.standard.removeObject(forKey: Self.enabledSinceKey)
      }
    }

    AsyncFunction("authorizationStatus") { () async -> String in
      switch await UNUserNotificationCenter.current().notificationSettings().authorizationStatus {
      case .authorized: return "authorized"
      case .provisional: return "provisional"
      case .ephemeral: return "ephemeral"
      case .denied: return "denied"
      default: return "notDetermined"
      }
    }

    AsyncFunction("requestAuthorization") { () async throws -> Bool in
      try await UNUserNotificationCenter.current().requestAuthorization(options: [.alert, .sound])
    }

    AsyncFunction("post") { (id: String, title: String, body: String, memory: String) async throws -> Void in
      let center = UNUserNotificationCenter.current()
      // Like Android: refuse without permission so delivery is retried later.
      let status = await center.notificationSettings().authorizationStatus
      guard status == .authorized || status == .provisional || status == .ephemeral else {
        throw Exception(name: "NotAuthorized", description: "Notifications are not allowed")
      }
      let content = UNMutableNotificationContent()
      content.title = title
      content.body = body
      content.sound = .default
      content.threadIdentifier = "ox.agent.\(memory)"
      content.categoryIdentifier = AgentNotificationCenter.category
      content.userInfo = ["memory": memory]
      try await center.add(UNNotificationRequest(identifier: id, content: content, trigger: nil))
    }

    Function("takeResponses") { () -> [[String: Any]] in
      AgentNotificationCenter.shared.take()
    }

    Function("finishResponses") { () -> Void in
      AgentNotificationCenter.shared.finish()
    }

    Function("removeAll") { () -> Void in
      let center = UNUserNotificationCenter.current()
      center.removeAllDeliveredNotifications()
      center.removeAllPendingNotificationRequests()
    }
  }
}
