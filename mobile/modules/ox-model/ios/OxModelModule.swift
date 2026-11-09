import ExpoModulesCore
import Foundation
#if canImport(FoundationModels)
import FoundationModels
#endif
import MLXFoundationModels
import MLXHuggingFace
import MLXLLM
import MLXLMCommon
import Tokenizers
import UIKit

/**
 OX's on-device language model. It has two backends behind the same calls:
 - `system`: the language model built into iOS (iOS 26 and later, on supported iPhones);
 - `ox`: the OX model, bundled with the app and run with MLX (iOS 27 and later). It is built on
   LFM3-1.7B (Liquid AI, LFM Open License v1.0); see docs/ox-model-design.md.
 `OXModelBackend` in Info.plist chooses the default; the Model check screen can ask either.
 Both receive exactly the instructions the app's TypeScript core sends, and the core validates every
 output before it counts, so the model only proposes. Each call is a fresh session with greedy
 sampling, so the same facts give the same answer. This module has no networking: the OX model is
 read from the app bundle only (owner decision M4, docs/ox-model-design.md section 5.3).
 */
public class OxModelModule: Module {
  public func definition() -> ModuleDefinition {
    Name("OxModel")

    /// "available", or why not: deviceNotEligible, notEnabled, modelNotReady, modelMissing,
    /// unavailable (another reason) or unsupported (system too old for that backend).
    Function("availability") { (backend: String?) -> String in
      Self.availability(Backend.named(backend))
    }

    /// The backend used when a call names none.
    Function("defaultBackend") { () -> String in
      Backend.default.rawValue
    }

    /// The app's memory footprint in megabytes, for the Model check screen.
    Function("memoryFootprintMB") { () -> Double in
      var info = task_vm_info_data_t()
      var count = mach_msg_type_number_t(MemoryLayout<task_vm_info_data_t>.size / MemoryLayout<natural_t>.size)
      let result = withUnsafeMutablePointer(to: &info) {
        $0.withMemoryRebound(to: integer_t.self, capacity: Int(count)) { task_info(mach_task_self_, task_flavor_t(TASK_VM_INFO), $0, &count) }
      }
      return result == KERN_SUCCESS ? Double(info.phys_footprint) / 1_048_576 : -1
    }

    /// Releases the OX model from memory, so the next call measures a cold load.
    AsyncFunction("release") { () async in
      if #available(iOS 27.0, *), Self.availability(.ox) == "available" {
        await MLXLanguageModel.evictAll()
      }
    }

    AsyncFunction("respond") { (instructions: String, prompt: String, backend: String?) async throws -> String in
      switch Backend.named(backend) {
      case .system:
        #if canImport(FoundationModels)
        if #available(iOS 26.0, *) {
          return try await OxLanguageModel.respond(instructions: instructions, prompt: prompt)
        }
        #endif
      case .ox:
        if #available(iOS 27.0, *), Self.availability(.ox) == "available" {
          return try await OxModelRuntime.shared.respond(instructions: instructions, prompt: prompt)
        }
      }
      throw Self.unavailable
    }

    AsyncFunction("proposePurchase") { (instructions: String, message: String, backend: String?) async throws -> [String: Any] in
      switch Backend.named(backend) {
      case .system:
        #if canImport(FoundationModels)
        if #available(iOS 26.0, *) {
          return try await OxLanguageModel.proposePurchase(instructions: instructions, message: message)
        }
        #endif
      case .ox:
        if #available(iOS 27.0, *), Self.availability(.ox) == "available" {
          return try await OxModelRuntime.shared.proposePurchase(instructions: instructions, message: message)
        }
      }
      throw Self.unavailable
    }
  }

  private static func availability(_ backend: Backend) -> String {
    switch backend {
    case .system:
      #if canImport(FoundationModels)
      if #available(iOS 26.0, *) {
        return OxLanguageModel.availability()
      }
      #endif
      return "unsupported"
    case .ox:
      guard #available(iOS 27.0, *) else { return "unsupported" }
      #if targetEnvironment(simulator)
      // MLX needs a Metal GPU, which the Simulator doesn't give it: loading the model aborts the app
      // in MLX's C++ (no Metal device). Report it so OX falls back as on any ineligible device.
      return "deviceNotEligible"
      #else
      return OxModelRuntime.weightsFolder == nil ? "modelMissing" : "available"
      #endif
    }
  }

  static let unavailable = Exception(name: "ModelUnavailable", description: "The on-device model is not available")
}

enum Backend: String {
  case system, ox

  /// From Info.plist; `system` when unset or unknown.
  static let `default` = Backend(rawValue: Bundle.main.object(forInfoDictionaryKey: "OXModelBackend") as? String ?? "") ?? .system

  static func named(_ name: String?) -> Backend {
    name.flatMap(Backend.init(rawValue:)) ?? .default
  }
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

  var dictionary: [String: Any] {
    ["isPurchase": isPurchase, "merchant": merchant, "amount": amount, "currency": currency]
  }
}

@available(iOS 26.0, *)
enum OxLanguageModel {
  static func availability() -> String {
    switch SystemLanguageModel.default.availability {
    case .available: return "available"
    case .unavailable(.deviceNotEligible): return "deviceNotEligible"
    case .unavailable(.appleIntelligenceNotEnabled): return "notEnabled"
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
    return response.content.dictionary
  }
}
#endif

/**
 The OX model (docs/ox-model-design.md, sections 3 and 7). Loaded from the app bundle on first use,
 kept while the app is in the foreground, and released on a memory warning or when the app goes to
 the background. One request at a time, at most 15 seconds each.
 */
@available(iOS 27.0, *)
actor OxModelRuntime {
  static let shared = OxModelRuntime()

  /// The bundled weights (`OXModel.bundle`), or nil when the app was built without them.
  static let weightsFolder: URL? = {
    guard let url = Bundle.main.url(forResource: "OXModel", withExtension: "bundle"),
      let folder = Bundle(url: url)?.resourceURL,
      FileManager.default.fileExists(atPath: folder.appendingPathComponent("model.safetensors").path)
    else { return nil }
    return folder
  }()

  /**
   Whether the OX model reasons before answering. Off in every shipped build; `OXModelThinking` in
   Info.plist turns it on only for a Model check build that measures it (docs/ox-model-design.md,
   section 10). Reasoning then gets its own budget and is routed apart from the answer.
   */
  private static let thinking = Bundle.main.object(forInfoDictionaryKey: "OXModelThinking") as? Bool ?? false
  private static let answerTokens = thinking ? 1_024 : 160
  private static let purchaseTokens = 128
  private static let timeLimit: Duration = .seconds(thinking ? 60 : 15)

  private let model: MLXLanguageModel?

  private init() {
    guard let folder = Self.weightsFolder else {
      model = nil
      return
    }
    // Loads only from the bundled folder, with Hugging Face's tokenizer reading the bundled
    // tokenizer.json (owner decision M4); nothing is downloaded. Without `.reasoning`, the adapter
    // renders the chat template with thinking off.
    model = MLXLanguageModel(
      configuration: ModelConfiguration(directory: folder),
      capabilities: Self.thinking ? [.guidedGeneration, .reasoning] : [.guidedGeneration],
      weightsLocation: { _ in folder },
      load: { _, _ in try await loadModelContainer(from: folder, using: #huggingFaceTokenizerLoader()) }
    )
    for name in [UIApplication.didReceiveMemoryWarningNotification, UIApplication.didEnterBackgroundNotification] {
      NotificationCenter.default.addObserver(forName: name, object: nil, queue: nil) { _ in
        Task { await MLXLanguageModel.evictAll() }
      }
    }
  }

  /// The request before this one; each waits for it, so calls run one at a time.
  private var last: Task<Void, Never> = Task {}

  func respond(instructions: String, prompt: String) async throws -> String {
    let session = try session(instructions)
    // Thinking builds sample as Liquid AI recommends for LFM3's reasoning (temperature 1.0, top-p
    // 0.95), with a fixed seed so a run can be repeated; shipped builds stay greedy.
    let options =
      Self.thinking
      ? GenerationOptions(
        sampling: .random(probabilityThreshold: 0.95, seed: 7), temperature: 1.0, maximumResponseTokens: Self.answerTokens)
      : GenerationOptions(sampling: .greedy, maximumResponseTokens: Self.answerTokens)
    let text = try await serialized { try await session.respond(to: prompt, options: options).content }
    return Self.finalAnswer(text)
  }

  /**
   The answer without any reasoning before it. LFM3 can still think when its template is told not
   to, writing its reasoning, then `</think>`, then the answer; only the part after the last
   `</think>` is the answer. The app's validation also refuses any markup left over.
   */
  static func finalAnswer(_ text: String) -> String {
    guard let end = text.range(of: "</think>", options: .backwards) else { return text }
    return String(text[end.upperBound...]).trimmingCharacters(in: .whitespacesAndNewlines)
  }

  func proposePurchase(instructions: String, message: String) async throws -> [String: Any] {
    let session = try session(instructions)
    let options = GenerationOptions(sampling: .greedy, maximumResponseTokens: Self.purchaseTokens)
    let proposal = try await serialized {
      try await session.respond(to: message, generating: PurchaseProposal.self, options: options).content
    }
    return proposal.dictionary
  }

  private func serialized<T: Sendable>(_ work: @escaping @Sendable () async throws -> T) async throws -> T {
    let previous = last
    let task = Task {
      await previous.value
      return try await Self.limited(work)
    }
    last = Task { _ = try? await task.value }
    return try await task.value
  }

  private func session(_ instructions: String) throws -> LanguageModelSession {
    guard let model else { throw OxModelModule.unavailable }
    return LanguageModelSession(model: model, instructions: instructions)
  }

  /// Runs `work`, failing after the time limit.
  private static func limited<T: Sendable>(_ work: @escaping @Sendable () async throws -> T) async throws -> T {
    try await withThrowingTaskGroup(of: T.self) { group in
      group.addTask { try await work() }
      group.addTask {
        try await Task.sleep(for: timeLimit)
        throw OxModelModule.unavailable
      }
      defer { group.cancelAll() }
      return try await group.next()!
    }
  }
}
