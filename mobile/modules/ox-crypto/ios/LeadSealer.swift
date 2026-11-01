import CryptoKit
import Foundation

/**
 Public-key operations for lead delivery (L-2). Plain CryptoKit with no Expo dependency, so the
 round trip can be checked with swiftc on a Mac (modules/ox-crypto/checks/lead-sealer-check.swift).
 - Catalog signatures: Ed25519, against the OX key pinned in the app.
 - Leads: HPKE (RFC 9180) base mode, X25519 + HKDF-SHA256 + ChaCha20-Poly1305, sealed to the
   partner's catalog key. The info string names the schema and the partner ID is authenticated, so
   a lead sealed for one partner cannot be passed off as another's.
 No networking.
 */
enum LeadSealer {
  static let info = Data("OX lead.v1".utf8)

  static func verify(message: Data, signature: Data, publicKey: Data) -> Bool {
    guard let key = try? Curve25519.Signing.PublicKey(rawRepresentation: publicKey) else { return false }
    return key.isValidSignature(signature, for: message)
  }

  /// Returns the encapsulated key and the ciphertext (with its tag).
  @available(iOS 17.0, macOS 14.0, *)
  static func seal(plaintext: Data, recipientKey: Data, partnerId: String) throws -> (encapsulatedKey: Data, ciphertext: Data) {
    let recipient = try Curve25519.KeyAgreement.PublicKey(rawRepresentation: recipientKey)
    var sender = try HPKE.Sender(recipientKey: recipient, ciphersuite: .Curve25519_SHA256_ChachaPoly, info: info)
    let ciphertext = try sender.seal(plaintext, authenticating: Data(partnerId.utf8))
    return (sender.encapsulatedKey, ciphertext)
  }

  /// The partner side, used only by the round-trip check; the app never holds a partner's private key.
  @available(iOS 17.0, macOS 14.0, *)
  static func open(encapsulatedKey: Data, ciphertext: Data, privateKey: Curve25519.KeyAgreement.PrivateKey, partnerId: String) throws -> Data {
    var recipient = try HPKE.Recipient(
      privateKey: privateKey, ciphersuite: .Curve25519_SHA256_ChachaPoly, info: info, encapsulatedKey: encapsulatedKey
    )
    return try recipient.open(ciphertext, authenticating: Data(partnerId.utf8))
  }
}
