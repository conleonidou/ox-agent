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
  public func definition() -> ModuleDefinition {
    Name("OxStorage")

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
