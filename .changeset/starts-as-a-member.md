---
'@objectstack/runtime': patch
'@objectstack/service-messaging': patch
'@objectstack/plugin-approvals': patch
'@objectstack/spec': patch
---

fix(runtime)!: who starts a flow by name is a member of an organization, and an organization's notices go to its members

Clause-②: yes (narrowing)
Metadata-protocol: none
Skills-docs: follow-up owed — `skills/objectstack-automation/references/examples-flows.md` states who may not start a flow by name, and not yet that a person who is a member of no organization may not; `content/docs/automation/flows.mdx`, `content/docs/automation/approvals.mdx` and `content/docs/api/declarative-endpoints.mdx` carry the rule and are updated here

<!-- adr-0087: not-required (no-migration-prescription) no authorable key, accepted value or public export is removed or reshaped, and no stored row is rewritten; what narrows is who the start, inbox and link doors serve, a standing an administrator gives with a membership -->

**BREAKING** A signed-in person who starts a flow by name has to be a member of an organization, and a person who gets an organization's notices has to be a current member of that organization (ADR-0093 D8.1), under every tenancy posture.

- **Starting a flow by name**: the trigger routes, a `type: 'flow'` action (REST and MCP `run_action`), a flow-bound tool record and a declared `type: 'flow'` endpoint answer a person who is a member of no organization `403` `PERMISSION_DENIED`, with one message, before the name is looked up. A member of any organization, an external user (role `external`), a platform administrator and the system are served as before. An AI service account that holds no membership is answered as such a person is, and so is an API key whose owner holds none. A flow that starts on its own trigger (a record change, a schedule, a signed inbound hook) is not judged by this rule.
- **An endpoint declared `authRequired: false`** whose target is a flow serves such a person as the guest it serves signed out: the run, its record checks, its rate limit and what is stored of it are the guest's. A member of any organization runs it as themselves; an AI service account without a membership is refused there too.
- **Approval notices** to a slot written as an email address: the address names the person who holds it, who is mailed while they are a member of the request's organization. An address no user holds is mailed as written. The slot itself stays open, and an administrator still sees it.
- **Queued notices**: the dispatcher asks for the membership again before it sends, on every channel and in a digest. A notice of an organization its recipient has left ends as `suppressed`, with the reason in `error`. A row that holds an email address instead of a person is sent as written. While the memberships cannot be read, nothing is sent and nothing is dropped: the claim runs out, the row is claimed again, and no delivery attempt is spent.
- **Inbox rows at the data door**: `sys_inbox_message` and `sys_notification_receipt` serve a person the rows of the organizations they are a member of, by list, id, count and aggregate. Marking read (`POST /notifications/read`, `POST /notifications/read/all`) reaches the same rows.
- **Action links in a message** are issued to, and accepted from, a person: none for a slot that names a position or the platform administrators. A link of a person who is banned answers as one to a request that is not there, and is not spent.

A deployment that keeps no `sys_member` rows at all: its people are members of no organization, so they start no flow by name; its queued notices, its email slots and its action links are not judged by membership.

What to do: a person who is to start flows needs a membership. Add them with an invitation, or `POST /api/v1/auth/organization/add-member`. An endpoint declared `authRequired: false`, with its rate limit armed, serves people without one as guests, within the limits of a guest's run: the flow has to be `runAs: 'user'` (publish refuses `'system'` there), and its data steps are refused before a human decision, because the run names no user. A flow that reads or writes records for these people needs the membership.

`INotificationService.markRead` and `markAllRead` take an optional `organizations` (`MarkReadOptions`); a caller that passes none marks every notice addressed to the person. An implementation of your own: apply it to the rows both methods touch.
