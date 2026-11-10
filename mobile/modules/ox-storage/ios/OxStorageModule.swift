import ExpoModulesCore
import Foundation

/**
 * The on-device home of the Life Graph (guardrail 1: personal memory stays on this iPhone).
 *
 * The directory lives in Application Support, which iOS never purges, and is excluded from iCloud
 * and computer backups, which also covers every file SQLite creates inside it (database, WAL and
 * journal). Files get Data Protection class completeUntilFirstUserAuthentication. No networking.
 */
public class OxStorageModule: Module {
  /** When the welcome was finished or skipped (docs/welcome-setup-design.md, section 7.1). */
  private static let welcomeDoneKey = "ox.welcome.doneAt"
  /** When "I haven't paid" was last tapped on the gone-quiet Apple Pay row (section 6.2). */
  private static let quietDismissedKey = "ox.setup.applePayQuietDismissedAt"

  private static func timestamp(_ key: String) -> Double? {
    UserDefaults.standard.object(forKey: key) as? Double
  }

  private static func setTimestamp(_ key: String, _ millis: Double?) {
    if let millis {
      UserDefaults.standard.set(millis, forKey: key)
    } else {
      UserDefaults.standard.removeObject(forKey: key)
    }
  }

  public func definition() -> ModuleDefinition {
    Name("OxStorage")

    /// The welcome-done timestamp (epoch ms), or nil while the welcome was never finished or skipped.
    Function("welcomeDoneAt") { () -> Double? in Self.timestamp(Self.welcomeDoneKey) }

    Function("setWelcomeDoneAt") { (millis: Double?) -> Void in Self.setTimestamp(Self.welcomeDoneKey, millis) }

    /// When "I haven't paid" was last tapped (epoch ms), or nil.
    Function("applePayQuietDismissedAt") { () -> Double? in Self.timestamp(Self.quietDismissedKey) }

    Function("setApplePayQuietDismissedAt") { (millis: Double?) -> Void in Self.setTimestamp(Self.quietDismissedKey, millis) }

    /// Creates (if needed) and returns the Life Graph directory, excluded from backup.
    Function("lifeGraphDirectory") { () throws -> String in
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
      return directory.path
    }

    /// Whether `path` is excluded from backup, for verification.
    Function("isExcludedFromBackup") { (path: String) throws -> Bool in
      let values = try URL(fileURLWithPath: path).resourceValues(forKeys: [.isExcludedFromBackupKey])
      return values.isExcludedFromBackup ?? false
    }
  }
}
