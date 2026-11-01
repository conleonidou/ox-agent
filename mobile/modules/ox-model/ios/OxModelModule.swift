import ExpoModulesCore
import Foundation
#if canImport(FoundationModels)
import FoundationModels
#endif

/**
 OX's language model: Apple's on-device Foundation Model (Apple Intelligence, iOS 26 and later). It
 runs entirely on this iPhone; this module has no networking. The instructions come from the app's
 TypeScript core, which also validates every output before it counts, so the model only proposes.
 Each call is a fresh session with greedy sampling, so the same facts give the same answer.
 */
public class OxModelModule: Module {
  public func definition() -> ModuleDefinition {
    Name("OxModel")

    /// "available", or why not: deviceNotEligible, appleIntelligenceNotEnabled, modelNotReady,
    /// unavailable (another reason) or unsupported (system older than iOS 26).
    Function("availability") { () -> String in
      #if canImport(FoundationModels)
      if #available(iOS 26.0, *) {
        return OxLanguageModel.availability()
      }
      #endif
      return "unsupported"
    }

    AsyncFunction("respond") { (instructions: String, prompt: String) async throws -> String in
      #if canImport(FoundationModels)
      if #available(iOS 26.0, *) {
        return try await OxLanguageModel.respond(instructions: instructions, prompt: prompt)
      }
      #endif
      throw Self.unavailable
    }

    AsyncFunction("proposePurchase") { (instructions: String, message: String) async throws -> [String: Any] in
      #if canImport(FoundationModels)
      if #available(iOS 26.0, *) {
        return try await OxLanguageModel.proposePurchase(instructions: instructions, message: message)
      }
      #endif
      throw Self.unavailable
    }
  }

  private static let unavailable = Exception(name: "ModelUnavailable", description: "Apple Intelligence is not available")
}

#if canImport(FoundationModels)
@available(iOS 26.0, *)
@Generable
struct PurchaseProposal {
  @Guide(description: "True only if the message reports a completed card purchase")
  var isPurchase: Bool
  @Guide(description: "The merchant name exactly as written in the message, or empty")
  var merchant: String
  @Guide(description: "The amount exactly as written in the message, digits and separators only, or empty")
  var amount: String
  @Guide(description: "The three-letter currency code of the amount, such as EUR, GBP or USD, or empty")
  var currency: String
}

@available(iOS 26.0, *)
enum OxLanguageModel {
  static func availability() -> String {
    switch SystemLanguageModel.default.availability {
    case .available: return "available"
    case .unavailable(.deviceNotEligible): return "deviceNotEligible"
    case .unavailable(.appleIntelligenceNotEnabled): return "appleIntelligenceNotEnabled"
    case .unavailable(.modelNotReady): return "modelNotReady"
    case .unavailable: return "unavailable"
    }
  }

  static func respond(instructions: String, prompt: String) async throws -> String {
    let session = LanguageModelSession(instructions: instructions)
    let response = try await session.respond(to: prompt, options: GenerationOptions(sampling: .greedy))
    return response.content
  }

  static func proposePurchase(instructions: String, message: String) async throws -> [String: Any] {
    let session = LanguageModelSession(instructions: instructions)
    let response = try await session.respond(
      to: message, generating: PurchaseProposal.self, options: GenerationOptions(sampling: .greedy)
    )
    let p = response.content
    return ["isPurchase": p.isPurchase, "merchant": p.merchant, "amount": p.amount, "currency": p.currency]
  }
}
#endif
