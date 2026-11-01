import AppIntents

/**
 The action a Shortcuts "Message" automation calls for texts from the person's bank: "When I get a
 message from <bank> → Record bank message in OX", passing the message content. It runs without
 opening the app and only queues the text; Apple's on-device model reads it in the app and the
 TypeScript core validates what it proposes. Nothing is sent anywhere.
 */
struct RecordBankMessageIntent: AppIntent {
  static var title: LocalizedStringResource = "Record bank message"
  static var description = IntentDescription(
    "Lets OX read a purchase from a bank text message on this iPhone. Use it in a Message automation for your bank."
  )
  static var openAppWhenRun = false

  @Parameter(title: "Message")
  var message: String

  static var parameterSummary: some ParameterSummary {
    Summary("Record \(\.$message)")
  }

  func perform() async throws -> some IntentResult {
    try WalletInbox.shared.add(message: message)
    return .result()
  }
}
