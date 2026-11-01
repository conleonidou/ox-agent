// Round-trip check for LeadSealer, run on a Mac (CryptoKit, macOS 14+):
//   swiftc -parse-as-library modules/ox-crypto/ios/LeadSealer.swift modules/ox-crypto/checks/lead-sealer-check.swift -o /tmp/lead-sealer-check && /tmp/lead-sealer-check
import CryptoKit
import Foundation

@main
struct LeadSealerCheck {
  static func expect(_ condition: Bool, _ what: String) {
    if !condition {
      print("FAIL: \(what)")
      exit(1)
    }
    print("ok: \(what)")
  }

  static func main() throws {
    let partner = Curve25519.KeyAgreement.PrivateKey()
    let lead = Data(#"{"campaignId":null,"schema":"lead.v1","summary":"I’m a regular."}"#.utf8)
    let sealed = try LeadSealer.seal(plaintext: lead, recipientKey: partner.publicKey.rawRepresentation, partnerId: "coffee-lab")
    expect(sealed.encapsulatedKey.count == 32, "the encapsulated key is one X25519 public key")
    expect(sealed.ciphertext.count == lead.count + 16, "the ciphertext is the lead plus a 16-byte tag")
    expect(!sealed.ciphertext.contains(lead.prefix(16)), "the lead does not appear in the ciphertext")
    let opened = try LeadSealer.open(encapsulatedKey: sealed.encapsulatedKey, ciphertext: sealed.ciphertext, privateKey: partner, partnerId: "coffee-lab")
    expect(opened == lead, "the partner opens exactly the lead")
    expect((try? LeadSealer.open(encapsulatedKey: sealed.encapsulatedKey, ciphertext: sealed.ciphertext, privateKey: partner, partnerId: "other")) == nil, "another partner ID cannot open it")
    expect((try? LeadSealer.open(encapsulatedKey: sealed.encapsulatedKey, ciphertext: sealed.ciphertext, privateKey: .init(), partnerId: "coffee-lab")) == nil, "another key cannot open it")
    var tampered = Data(sealed.ciphertext)
    tampered[tampered.startIndex] ^= 1
    expect((try? LeadSealer.open(encapsulatedKey: sealed.encapsulatedKey, ciphertext: tampered, privateKey: partner, partnerId: "coffee-lab")) == nil, "a changed ciphertext is rejected")

    let ox = Curve25519.Signing.PrivateKey()
    let catalog = Data(#"{"issuedAt":"2026-11-01T10:00:00Z","partners":[],"schema":"catalog.v1"}"#.utf8)
    let signature = try ox.signature(for: catalog)
    expect(LeadSealer.verify(message: catalog, signature: signature, publicKey: ox.publicKey.rawRepresentation), "OX's signature verifies")
    expect(!LeadSealer.verify(message: catalog + Data(" ".utf8), signature: signature, publicKey: ox.publicKey.rawRepresentation), "a changed catalog does not")
    expect(!LeadSealer.verify(message: catalog, signature: signature, publicKey: Data(count: 31)), "a malformed key does not")
  }
}
