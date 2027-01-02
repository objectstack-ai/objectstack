---
'@objectstack/spec': minor
'@objectstack/service-messaging': minor
'@objectstack/runtime': minor
'@objectstack/cli': patch
'@objectstack/lint': patch
'@objectstack/service-automation': patch
'@objectstack/plugin-audit': patch
'@objectstack/platform-objects': patch
'@object-ui/app-shell': patch
---

feat(runtime): a hook, an action or a job can notify the people who hold a position

Clause-②: yes (widening)
Metadata-protocol: added

A script body had no way to send a notification, and neither a body nor a flow could address a position. An app that wanted to tell whoever approves payouts read the position assignments itself, and had to remember validity dates, bans and people who had left.

- **`ctx.notification.send({ recipients, title, message })`**, under the new `notification.send` capability, sends one notification from a hook, an action or a job body. The door sends to the inbox only; other channels are a later decision. The input takes `recipients`, `title`, `message`, `topic`, `severity`, `related` and `actionUrl`; any other key, `channels` included, is refused, and so is a `topic` the deployment lists in `mandatoryTopics`. `os build` infers the capability. `os validate` refuses a hook or action body that calls it without one; a job body that does not declare it is refused by the runtime at the call. The recipients are those of a flow's `notify` step. An email address and a phone number are refused: use `ctx.email.send`. The answer is `{ id, delivered, enqueued, failed }`. The notification commits or rolls back with the write that runs the body.
- **`position:NAME`** is a new recipient, in a body and in a `notify` step: the people who hold that position in the notification's organization at that moment. An assignment that has ended or has not begun, a banned user and a person who left the organization are left out. A position nobody holds reaches nobody, with a line in the server log.

There is no recipient for a capability. A user who may do something only through a permission set assigned to them directly is reached once they are put in the position.

Nothing is sent unless an app asks for it. Before, `position:NAME` was no selector: the text was taken for a user id and reached nobody.
