import CoreLocation
import ExpoModulesCore
import UIKit

/**
 Visit recording (docs/visits-design.md, section 9, and docs/place-lookup-design.md, section 3). iOS
 reports places where the iPhone stayed; each completed visit is appended, at full precision and with
 its position rounded to 4 decimal places for its ID, to a small inbox file that JavaScript validates
 and stores in the Life Graph. iOS relaunches the app in
 the background to deliver a visit, so the delegate is created at launch by OxLocationAppDelegate.
 The inbox lives in the Life Graph directory: excluded from backups, Data Protection
 completeUntilFirstUserAuthentication. No geocoding, no maps, no network.
 */
final class VisitInbox {
  static let shared = VisitInbox()
  static let changed = Notification.Name("ox.visits.inbox.changed")
  /** Bounds the file if JavaScript does not run for a long time; the oldest entries go first. */
  private static let limit = 500

  private let lock = NSLock()

  private func url() throws -> URL {
    let fileManager = FileManager.default
    var directory = try fileManager
      .url(for: .applicationSupportDirectory, in: .userDomainMask, appropriateFor: nil, create: true)
      .appendingPathComponent("LifeGraph", isDirectory: true)
    try fileManager.createDirectory(
      at: directory,
      withIntermediateDirectories: true,
      attributes: [.protectionKey: FileProtectionType.completeUntilFirstUserAuthentication]
    )
    var values = URLResourceValues()
    values.isExcludedFromBackup = true
    try directory.setResourceValues(values)
    return directory.appendingPathComponent("visit-inbox.json")
  }

  private func read(_ file: URL) -> [[String: Any]] {
    guard let data = try? Data(contentsOf: file),
      let entries = try? JSONSerialization.jsonObject(with: data) as? [[String: Any]]
    else { return [] }
    return entries
  }

  private func write(_ entries: [[String: Any]], to file: URL) throws {
    let data = try JSONSerialization.data(withJSONObject: entries)
    try data.write(to: file, options: [.atomic, .completeFileProtectionUntilFirstUserAuthentication])
  }

  func append(_ entry: [String: Any]) throws {
    lock.lock()
    defer { lock.unlock() }
    let file = try url()
    var entries = read(file)
    entries.append(entry)
    try write(Array(entries.suffix(Self.limit)), to: file)
    NotificationCenter.default.post(name: Self.changed, object: nil)
  }

  func all() throws -> [[String: Any]] {
    lock.lock()
    defer { lock.unlock() }
    return read(try url())
  }

  func remove(_ ids: Set<String>) throws {
    lock.lock()
    defer { lock.unlock() }
    let file = try url()
    try write(read(file).filter { !ids.contains($0["id"] as? String ?? "") }, to: file)
  }

  func clear() throws {
    lock.lock()
    defer { lock.unlock() }
    try write([], to: try url())
  }
}

/** Owns the one location manager. Used on the main thread only. */
final class VisitRecorder: NSObject, CLLocationManagerDelegate {
  static let shared = VisitRecorder()
  private static let enabledKey = "ox.visits.enabled"
  private static let lastVisitKey = "ox.visits.lastVisitAt"

  private let manager = CLLocationManager()
  private var waiting: [(String) -> Void] = []

  override init() {
    super.init()
    manager.delegate = self
    observePrompts()
  }

  var enabled: Bool { UserDefaults.standard.bool(forKey: Self.enabledKey) }
  var lastVisitAt: Double? { UserDefaults.standard.object(forKey: Self.lastVisitKey) as? Double }
  var precise: Bool { manager.accuracyAuthorization == .fullAccuracy }

  var authorization: String {
    switch manager.authorizationStatus {
    case .authorizedAlways: return "always"
    case .authorizedWhenInUse: return "whenInUse"
    case .denied: return "denied"
    case .restricted: return "restricted"
    default: return "notDetermined"
    }
  }

  /** At launch: keep delivering visits only while the person still allows it. */
  func resume() {
    guard enabled else { return }
    if manager.authorizationStatus == .authorizedAlways {
      manager.startMonitoringVisits()
    } else {
      manager.stopMonitoringVisits()
    }
  }

  func start() {
    UserDefaults.standard.set(true, forKey: Self.enabledKey)
    manager.startMonitoringVisits()
  }

  func stop() {
    UserDefaults.standard.removeObject(forKey: Self.enabledKey)
    manager.stopMonitoringVisits()
    try? VisitInbox.shared.clear()
  }

  /**
   Resolves when the person answers. iOS can take a moment to show the prompt, and shows none when the
   question was already answered: then the app never leaves the foreground, and after a few seconds
   the current status is returned.
   */
  func request(always: Bool, _ done: @escaping (String) -> Void) {
    waiting.append(done)
    promptShown = false
    if always { manager.requestAlwaysAuthorization() } else { manager.requestWhenInUseAuthorization() }
    DispatchQueue.main.asyncAfter(deadline: .now() + 3) {
      if !self.promptShown && UIApplication.shared.applicationState == .active { self.answer() }
    }
  }

  private var promptShown = false

  /** A system prompt covers the app: it resigns active, and becomes active again once answered. */
  func observePrompts() {
    let center = NotificationCenter.default
    center.addObserver(forName: UIApplication.willResignActiveNotification, object: nil, queue: .main) { _ in
      if !self.waiting.isEmpty { self.promptShown = true }
    }
    // iOS ignores a new request while the last prompt is still closing, so answer a moment after.
    center.addObserver(forName: UIApplication.didBecomeActiveNotification, object: nil, queue: .main) { _ in
      if self.promptShown {
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.5) { self.answer() }
      }
    }
  }

  private func answer() {
    promptShown = false
    let callbacks = waiting
    waiting = []
    callbacks.forEach { $0(authorization) }
  }

  func locationManagerDidChangeAuthorization(_ manager: CLLocationManager) {
    // While a prompt is showing, wait until the app is active again (see observePrompts).
    if !waiting.isEmpty && !promptShown && manager.authorizationStatus != .notDetermined { answer() }
  }

  func locationManager(_ manager: CLLocationManager, didVisit visit: CLVisit) {
    // Only completed visits with a known accuracy; JavaScript applies the remaining rules.
    guard visit.departureDate != Date.distantFuture, visit.horizontalAccuracy >= 0 else { return }
    let now = (Date().timeIntervalSince1970 * 1000).rounded()
    let entry: [String: Any] = [
      "id": UUID().uuidString,
      "arrival": (visit.arrivalDate.timeIntervalSince1970 * 1000).rounded(),
      "departure": (visit.departureDate.timeIntervalSince1970 * 1000).rounded(),
      "latE4": Int((visit.coordinate.latitude * 10_000).rounded()),
      "lonE4": Int((visit.coordinate.longitude * 10_000).rounded()),
      "lat": visit.coordinate.latitude,
      "lon": visit.coordinate.longitude,
      "accuracyM": Int(visit.horizontalAccuracy.rounded(.up)),
      "receivedAt": now,
    ]
    if (try? VisitInbox.shared.append(entry)) != nil {
      UserDefaults.standard.set(now, forKey: Self.lastVisitKey)
    }
  }
}

public class OxLocationAppDelegate: ExpoAppDelegateSubscriber {
  // iOS relaunches the app in the background to deliver a visit; the delegate must exist by then.
  public func application(
    _ application: UIApplication,
    didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]? = nil
  ) -> Bool {
    VisitRecorder.shared.resume()
    return true
  }
}

public class OxLocationModule: Module {
  private var observer: NSObjectProtocol?

  public func definition() -> ModuleDefinition {
    Name("OxLocation")
    Events("onVisit")

    OnStartObserving {
      self.observer = NotificationCenter.default.addObserver(
        forName: VisitInbox.changed, object: nil, queue: .main
      ) { [weak self] _ in self?.sendEvent("onVisit", [:]) }
    }

    OnStopObserving {
      if let observer = self.observer { NotificationCenter.default.removeObserver(observer) }
      self.observer = nil
    }

    Function("status") { () -> [String: Any?] in
      DispatchQueue.main.sync {
        let recorder = VisitRecorder.shared
        return [
          "authorization": recorder.authorization,
          "precise": recorder.precise,
          "enabled": recorder.enabled,
          "lastVisitAt": recorder.lastVisitAt,
        ]
      }
    }

    AsyncFunction("requestWhenInUse") { (promise: Promise) in
      VisitRecorder.shared.request(always: false) { promise.resolve($0) }
    }.runOnQueue(.main)

    AsyncFunction("requestAlways") { (promise: Promise) in
      VisitRecorder.shared.request(always: true) { promise.resolve($0) }
    }.runOnQueue(.main)

    Function("start") {
      DispatchQueue.main.async { VisitRecorder.shared.start() }
    }

    Function("stop") {
      DispatchQueue.main.sync { VisitRecorder.shared.stop() }
    }

    Function("pendingVisits") { () throws -> [[String: Any]] in
      try VisitInbox.shared.all()
    }

    Function("removeVisits") { (ids: [String]) throws -> Void in
      try VisitInbox.shared.remove(Set(ids))
    }
  }
}
