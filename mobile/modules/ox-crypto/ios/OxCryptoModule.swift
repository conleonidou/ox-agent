import CryptoKit
import ExpoModulesCore
import Foundation
import Security

/**
 Encrypts reviewed lead summaries (iOS counterpart of the Android KeystoreSummaryCipher). AES-256-GCM
 with a key created on first use and kept in the Keychain as this-device-only, after first unlock,
 never synchronized: it is not in iCloud Keychain or backups, so ciphertext is unreadable anywhere
 else. The binding (the review hash) is authenticated as associated data, so a summary decrypts only
 under the exact review it was consented for. The key never reaches JavaScript. No networking.
 */
enum LeadKey {
  private static let service = "com.personalagent.oxagent.lead-summary"
  private static let account = "aes-gcm-v1"
  private static let lock = NSLock()

  static func load() throws -> SymmetricKey {
    lock.lock()
    defer { lock.unlock() }
    let query: [String: Any] = [
      kSecClass as String: kSecClassGenericPassword,
      kSecAttrService as String: service,
      kSecAttrAccount as String: account,
      kSecReturnData as String: true,
      kSecMatchLimit as String: kSecMatchLimitOne,
    ]
    var item: CFTypeRef?
    let status = SecItemCopyMatching(query as CFDictionary, &item)
    if status == errSecSuccess, let data = item as? Data, data.count == 32 {
      return SymmetricKey(data: data)
    }
    guard status == errSecItemNotFound else { throw keychain(status) }
    let key = SymmetricKey(size: .bits256)
    let add: [String: Any] = [
      kSecClass as String: kSecClassGenericPassword,
      kSecAttrService as String: service,
      kSecAttrAccount as String: account,
      kSecAttrAccessible as String: kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly,
      kSecAttrSynchronizable as String: false,
      kSecValueData as String: key.withUnsafeBytes { Data($0) },
    ]
    let added = SecItemAdd(add as CFDictionary, nil)
    guard added == errSecSuccess else { throw keychain(added) }
    return key
  }

  private static func keychain(_ status: OSStatus) -> Exception {
    Exception(name: "KeychainError", description: "Keychain status \(status)")
  }
}

public class OxCryptoModule: Module {
  public func definition() -> ModuleDefinition {
    Name("OxCrypto")

    /// Returns base64 of nonce ‖ ciphertext ‖ tag.
    Function("encrypt") { (text: String, binding: String) throws -> String in
      let sealed = try AES.GCM.seal(Data(text.utf8), using: LeadKey.load(), authenticating: Data(binding.utf8))
      guard let combined = sealed.combined else {
        throw Exception(name: "CryptoError", description: "Could not encode ciphertext")
      }
      return combined.base64EncodedString()
    }

    /// Fails if the ciphertext or the binding was changed.
    Function("decrypt") { (ciphertext: String, binding: String) throws -> String in
      guard let data = Data(base64Encoded: ciphertext) else {
        throw Exception(name: "CryptoError", description: "Malformed ciphertext")
      }
      let box = try AES.GCM.SealedBox(combined: data)
      let plain = try AES.GCM.open(box, using: LeadKey.load(), authenticating: Data(binding.utf8))
      guard let text = String(data: plain, encoding: .utf8) else {
        throw Exception(name: "CryptoError", description: "Invalid plaintext")
      }
      return text
    }

    /// Ed25519 over the canonical catalog bytes; all arguments base64. False for anything malformed.
    Function("verifySignature") { (message: String, signature: String, publicKey: String) -> Bool in
      guard let m = Data(base64Encoded: message), let s = Data(base64Encoded: signature), let k = Data(base64Encoded: publicKey) else {
        return false
      }
      return LeadSealer.verify(message: m, signature: s, publicKey: k)
    }

    /// HPKE-seals a canonical lead to a partner's key. Returns base64 { encapsulatedKey, ciphertext }.
    Function("sealLead") { (plaintext: String, recipientKey: String, partnerId: String) throws -> [String: String] in
      guard #available(iOS 17.0, *) else {
        throw Exception(name: "CryptoError", description: "Sealing leads needs iOS 17 or later")
      }
      guard let key = Data(base64Encoded: recipientKey) else {
        throw Exception(name: "CryptoError", description: "Malformed recipient key")
      }
      let sealed = try LeadSealer.seal(plaintext: Data(plaintext.utf8), recipientKey: key, partnerId: partnerId)
      return ["encapsulatedKey": sealed.encapsulatedKey.base64EncodedString(), "ciphertext": sealed.ciphertext.base64EncodedString()]
    }
  }
}
