internal import ExpoModulesCore
import Foundation

/**
 Durable hand-off from App Intents to JavaScript. An Apple Pay or Messages automation can run while
 the app is not running, so each item is appended to a small inbox file before the intent returns,
 and JavaScript validates and records it later (at most once per invocation ID). Apple Pay items are
 the structured Wallet fields. A bank text message is kept as text only until the on-device model has
 read it, then removed whatever the outcome; it never enters the Life Graph database. The file lives
 in the Life Graph directory: excluded from backups, Data Protection
 completeUntilFirstUserAuthentication. No networking.
 */
final class WalletInbox {
  static let shared = WalletInbox()
  static let changed = Notification.Name("ox.wallet.inbox.changed")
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
    return directory.appendingPathComponent("wallet-inbox.json")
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

  func add(merchant: String, amount: String) throws {
    try append(["kind": "wallet", "merchant": String(merchant.prefix(256)), "amount": String(amount.prefix(256))])
  }

  /** Over-long text is kept whole up to 1,001 characters so JavaScript can reject it rather than read a cut message. */
  func add(message: String) throws {
    try append(["kind": "message", "text": String(message.prefix(1001))])
  }

  private func append(_ fields: [String: Any]) throws {
    lock.lock()
    defer { lock.unlock() }
    let file = try url()
    var entries = read(file)
    var entry = fields
    entry["id"] = UUID().uuidString
    entry["receivedAt"] = (Date().timeIntervalSince1970 * 1000).rounded()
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
}

final class OxIntentsModule: Module {
  private var observer: NSObjectProtocol?

  func definition() -> ModuleDefinition {
    Name("OxIntents")
    Events("onPurchase")

    OnStartObserving {
      self.observer = NotificationCenter.default.addObserver(
        forName: WalletInbox.changed, object: nil, queue: .main
      ) { [weak self] _ in self?.sendEvent("onPurchase", [:]) }
    }

    OnStopObserving {
      if let observer = self.observer { NotificationCenter.default.removeObserver(observer) }
      self.observer = nil
    }

    /// Purchases waiting to be recorded, oldest first.
    Function("pendingPurchases") { () throws -> [[String: Any]] in
      try WalletInbox.shared.all()
    }

    /// Removes purchases JavaScript has recorded (or rejected) for good.
    Function("removePurchases") { (ids: [String]) throws -> Void in
      try WalletInbox.shared.remove(Set(ids))
    }
  }
}
