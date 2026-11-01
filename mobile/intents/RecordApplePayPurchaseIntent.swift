import AppIntents

/**
 The action the Shortcuts "Wallet transaction" automation calls: "When I tap any card → Record Apple
 Pay purchase in OX Agent", passing the transaction's Merchant and Amount. It runs without opening
 the app and only queues the fields; validation and recording happen in the app's deterministic
 TypeScript core. The card name is not requested, so it is never stored.
 */
struct RecordApplePayPurchaseIntent: AppIntent {
  static var title: LocalizedStringResource = "Record Apple Pay purchase"
  static var description = IntentDescription(
    "Adds an Apple Pay purchase to OX Agent's memory on this iPhone. Use it in a Wallet transaction automation."
  )
  static var openAppWhenRun = false

  @Parameter(title: "Merchant")
  var merchant: String

  @Parameter(title: "Amount")
  var amount: String

  static var parameterSummary: some ParameterSummary {
    Summary("Record \(\.$amount) at \(\.$merchant)")
  }

  func perform() async throws -> some IntentResult {
    try WalletInbox.shared.add(merchant: merchant, amount: amount)
    return .result()
  }
}
