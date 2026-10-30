# platform:sms

Two-way SMS between the agent and the user's own opted-in number (PR-015). The decision logic lives in `domain:agent` (`AgentSms`); this module is the Android adapter.

- **`AndroidSmsSender`** sends through `SmsManager` (multipart) and refuses without the runtime permission.
- **`AgentSmsReceiver`** receives `SMS_RECEIVED`. It is guarded by `BROADCAST_SMS`, so only the system can deliver to it. It joins message parts per sender and hands them to the app through `SmsRuntimeOwner`; the app queues work and checks the sender against the opt-in.
- **`SmsGate`** is the only code allowed to enable `SELF_SMS_V1` (enforced by `checkArchitecture`).
- **Permissions:** `SEND_SMS` and `RECEIVE_SMS` are dangerous runtime permissions, requested only when the user turns SMS on in the Privacy Center.
- **Distribution:** Google Play restricts these permissions to default SMS apps or approved exceptions, so this ships for sideloaded builds; Play distribution needs a policy exception or a different channel.
- **Carrier visibility:** the carrier can read every message.
