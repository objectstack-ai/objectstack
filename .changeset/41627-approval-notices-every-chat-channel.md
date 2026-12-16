---
'@objectstack/service-messaging': patch
'@objectstack/plugin-approvals': patch
---

feat(messaging, approvals): a channel declares itself a chat channel, and an approval request goes to every chat channel the deployment mounts

Clause-②: yes (widening)
Metadata-protocol: none

An approval request used to go by chat message only on the one chat channel the approval notifier named by its id. A chat channel another package adds was never asked. Now the channel says what it is, and the notifier asks every channel that says so:

- **`MessagingChannel.kind`** (`@objectstack/service-messaging`). A new optional member. `'chat'` means the channel delivers to a person's own account in a chat product, a direct message to a user the person linked. The type of its values is exported as `MessagingChannelKind`. A channel that does not set it is not a chat channel and is asked for exactly what it was asked for before. The Slack channel declares `kind: 'chat'`.
- **`MessagingService.getChatChannels()`** (`@objectstack/service-messaging`). A new method. It answers the ids of the chat channels mounted right now, read per call like `getRegisteredChannels()`: a channel provider whose transport is absent is not listed.
- **An approval request reaches every mounted chat channel** (`@objectstack/plugin-approvals`). An `approval.requested` notice goes to the inbox, by e-mail, and to each id `getChatChannels()` answers. The approvals plugin's messaging view (`ApprovalMessagingSurface`) gains the optional `getChatChannels?()` it reads. As before, a recipient with no link on a chat channel is skipped there, not failed, and a chat channel that is not mounted is not asked, so nothing is refused or logged on every request.

With no chat channel mounted, the request goes to the inbox and by e-mail, as before. With Slack mounted, it also goes by Slack DM, as before.

To have a chat channel you ship receive approval requests, add `kind: 'chat'` to the channel object you register.

A messaging service without `getChatChannels()` (another implementation of the view) is asked for no chat channel. `ApprovalMessagingSurface.getChannel?()` is no longer read by the notifier; it stays on the type, so a surface that spells it still matches.
