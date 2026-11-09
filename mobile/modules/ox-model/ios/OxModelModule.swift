import ExpoModulesCore
import Foundation
#if canImport(FoundationModels)
import FoundationModels
#endif
import MLX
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
        await OxModelRuntime.shared.release()
      }
    }

    /// `options.think` (OX model only, default off) lets the OX model reason before it answers, for
    /// place proposals (owner decision, 9 November 2026; docs/place-kinds-design.md, section 3.2).
    AsyncFunction("respond") { (instructions: String, prompt: String, backend: String?, options: [String: Any]?) async throws -> String in
      let think = options?["think"] as? Bool ?? false
      switch Backend.named(backend) {
      case .system:
        #if canImport(FoundationModels)
        if #available(iOS 26.0, *) {
          return try await OxLanguageModel.respond(instructions: instructions, prompt: prompt)
        }
        #endif
      case .ox:
        if #available(iOS 27.0, *), Self.availability(.ox) == "available" {
          return try await OxModelRuntime.shared.respond(instructions: instructions, prompt: prompt, think: think)
        }
      }
      throw Self.unavailable
    }

    /// The OX model's last request, for the Model check screen: whether it thought, how many tokens it
    /// generated, how long it took and whether it reached the ceiling; nil before any request.
    AsyncFunction("lastRun") { () async -> [String: Any]? in
      if #available(iOS 27.0, *), Self.availability(.ox) == "available" {
        return await OxModelRuntime.shared.lastRun?.dictionary
      }
      return nil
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
        // The OX model names only the merchant, through `respond`; fixed rules read the money
        // (owner decision M9, as amended on 3 November 2026).
        break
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
  /// A background (thinking-first) request stopped so the person's request could run; ask again later.
  static let cancelled = Exception(name: "ModelCancelled", description: "Stopped for a request from the person", code: "ERR_MODEL_CANCELLED")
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
 the background. One request at a time: at most 160 tokens and 15 seconds each, or, thinking first
 (place proposals only), up to a safety ceiling of 8,192 tokens and 5 minutes.

 It runs through MLX's own `ChatSession`, not the FoundationModels adapter (the fallback named in
 decision M5): the adapter builds its sampling from Apple's options alone, so LFM3's own settings in
 its generation_config.json (temperature 0.1, top-k 50, repetition penalty 1.1, Liquid AI's
 recommendation for chat) never reached the model. `ChatSession` starts from them. A fixed seed
 keeps the same facts giving the same answer, and thinking is turned off in the chat template.

 Place proposals may think first (owner decision, 9 November 2026): they run in the background and
 aren't time-sensitive, so they get no reasoning budget, only a ceiling the healthy case never reaches.
 Thinking uses LFM3's reasoning sampling from its model card (temperature 1.0, top-p 0.95, top-k 20,
 no repetition penalty) with the same fixed seed, so the same evidence gives the same proposal.

 The person always comes first: a thinking-first request is background work, so any other request
 (a chat answer, the Home briefing, a bank message) cancels it, running or queued, and runs at once.
 Generation stops within a token: this loop checks for cancellation after every event, and ending
 the stream cancels MLX's generation task, whose token loop checks `Task.isCancelled` each step. The
 cancelled request fails with `ModelCancelled` (`ERR_MODEL_CANCELLED`), so its caller can tell it
 from a failure and ask again later.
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

  private static let answerTokens = 160
  private static let timeLimit: Duration = .seconds(15)
  private static let thinkingTokens = 8_192
  private static let thinkingTimeLimit: Duration = .seconds(300)
  private static let seed: UInt64 = 7

  /// The last request's measures (lastRun on the JS side).
  private(set) var lastRun: RunMeasure?

  struct RunMeasure: Sendable {
    let think: Bool
    /// Generated tokens, reasoning included; counted from the stream when it ended before its summary.
    let tokens: Int
    let millis: Double
    /// True when it stopped at the token ceiling or the time limit.
    let ceiling: Bool
    /// True when a request from the person stopped it.
    let cancelled: Bool

    var dictionary: [String: Any] { ["think": think, "tokens": tokens, "millis": millis, "ceiling": ceiling, "cancelled": cancelled] }
  }

  private var container: ModelContainer?

  private init() {
    for name in [UIApplication.didReceiveMemoryWarningNotification, UIApplication.didEnterBackgroundNotification] {
      NotificationCenter.default.addObserver(forName: name, object: nil, queue: nil) { _ in
        Task { await OxModelRuntime.shared.release() }
      }
    }
  }

  /// Drops the model from memory; the next request loads it again.
  func release() {
    container = nil
    MLX.Memory.clearCache()
  }

  /// The request before this one; each waits for it, so calls run one at a time.
  private var last: Task<Void, Never> = Task {}

  /// Thinking-first requests running or queued, and those a request from the person stopped.
  private var background: [UUID: Task<Run, Error>] = [:]
  private var stopped: Set<UUID> = []

  /// Stops every background request at once, so the person's request runs next.
  private func stopBackground() {
    for (id, task) in background {
      stopped.insert(id)
      task.cancel()
    }
  }

  func respond(instructions: String, prompt: String, think: Bool = false) async throws -> String {
    if !think { stopBackground() }
    let container = try await loaded()
    var parameters = container.defaultGenerateParameters
    parameters.seed = Self.seed
    if think {
      parameters.maxTokens = Self.thinkingTokens
      parameters.temperature = 1.0
      parameters.topP = 0.95
      parameters.topK = 20
      parameters.repetitionPenalty = nil  // 1.0: none
    } else {
      parameters.maxTokens = Self.answerTokens
    }
    let generateParameters = parameters
    let limit = think ? Self.thinkingTimeLimit : Self.timeLimit
    let started = ContinuousClock.now
    let id = UUID()
    let task = enqueue(limit: limit + .seconds(5)) {
      // Stopped while it waited for the request before it: never starts.
      if Task.isCancelled { return Run(answer: "", tokens: 0, ceiling: false, timedOut: false, cancelled: true) }
      let session = ChatSession(
        container, instructions: instructions, generateParameters: generateParameters,
        additionalContext: ["enable_thinking": think])
      // The answer is the text chunks alone, exactly as ChatSession.respond collects them; reasoning
      // the template frames arrives apart from them and is only counted.
      var answer = ""
      var tokens: Int?
      var pieces = 0
      var stoppedAtLength = false
      var timedOut = false
      var cancelled = false
      let deadline = ContinuousClock.now + limit
      for try await event in session.streamDetails(to: prompt) {
        // Leaving the loop ends the stream, which cancels MLX's generation between tokens.
        if Task.isCancelled {
          cancelled = true
          break
        }
        switch event {
        case .chunk(let text):
          answer += text
          pieces += 1
        case .reasoning: pieces += 1
        case .info(let info):
          tokens = info.generationTokenCount
          stoppedAtLength = info.stopReason == .length
        default: break
        }
        if ContinuousClock.now > deadline {
          timedOut = true
          break
        }
      }
      return Run(answer: answer, tokens: tokens ?? pieces, ceiling: stoppedAtLength || timedOut, timedOut: timedOut, cancelled: cancelled || Task.isCancelled)
    }
    if think { background[id] = task }
    defer {
      background[id] = nil
      stopped.remove(id)
    }
    let run: Run
    do {
      run = try await task.value
    } catch {
      // A stopped request can also end in the time limit's or MLX's cancellation error.
      if stopped.contains(id) { throw OxModelModule.cancelled }
      throw error
    }
    let elapsed = ContinuousClock.now - started
    lastRun = RunMeasure(think: think, tokens: run.tokens, millis: elapsed / .milliseconds(1), ceiling: run.ceiling, cancelled: run.cancelled)
    if run.cancelled || stopped.contains(id) { throw OxModelModule.cancelled }
    // Without the chat limits, a request that hit its time limit failed, as before. A thought cut
    // off at the ceiling has no answer, so it gives none rather than half a thought.
    if run.timedOut && !think { throw OxModelModule.unavailable }
    if think && run.ceiling { return "" }
    return Self.finalAnswer(run.answer)
  }

  private struct Run: Sendable {
    let answer: String
    let tokens: Int
    let ceiling: Bool
    let timedOut: Bool
    let cancelled: Bool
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

  /// Loads only from the bundled folder, with Hugging Face's tokenizer reading the bundled
  /// tokenizer.json (owner decision M4); nothing is downloaded.
  private func loaded() async throws -> ModelContainer {
    if let container { return container }
    guard let folder = Self.weightsFolder else { throw OxModelModule.unavailable }
    let loaded = try await loadModelContainer(from: folder, using: #huggingFaceTokenizerLoader())
    container = loaded
    return loaded
  }

  /// Queues `work` after the request before it, so calls run one at a time; cancelling the returned
  /// task stops `work` (the time limit's group passes the cancellation on).
  private func enqueue<T: Sendable>(limit: Duration, _ work: @escaping @Sendable () async throws -> T) -> Task<T, Error> {
    let previous = last
    let task = Task {
      await previous.value
      return try await Self.limited(limit, work)
    }
    last = Task { _ = try? await task.value }
    return task
  }

  /// Runs `work`, failing after `limit`.
  private static func limited<T: Sendable>(_ limit: Duration, _ work: @escaping @Sendable () async throws -> T) async throws -> T {
    try await withThrowingTaskGroup(of: T.self) { group in
      group.addTask { try await work() }
      group.addTask {
        try await Task.sleep(for: limit)
        throw OxModelModule.unavailable
      }
      defer { group.cancelAll() }
      return try await group.next()!
    }
  }
}
