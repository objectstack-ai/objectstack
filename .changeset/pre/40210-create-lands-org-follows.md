---
'@objectstack/spec': minor
'@object-ui/components': patch
'@object-ui/auth': patch
'@object-ui/app-shell': patch
---

feat(console): a page button that creates something can land on it, the console follows an organization the server made active, and a refusal's next step is on screen

Clause-②: yes (widening)
Metadata-protocol: added

Who sees it: anyone using a page button that creates a record or an organization (cloud's 「创建组织」 on 我的组织 is the first), and anyone whose create is refused with a next step.

- **A create lands where it says** (`@objectstack/spec`, `@object-ui/components`). An inline page action (`element:button`'s `action`, `InlineActionSchema`) may declare the same `onSuccess` block a registered action has: `{ navigate, openIn }`, where `navigate` reads `${result.*}` from the call's answer, so `onSuccess: { navigate: '/apps/APP/page/get_started?org=${result.id}' }` lands the person on what they created. The button now hands it to the action runner, which performs the hop after the call succeeds, as for a registered action; a refused call performs none. The rules are the registered action's, with the same words: only beside `api`, `script` and `flow`, the same scheme guard on `navigate`, and not beside `opensInNewTab: true` on a `script` action.
- **The console follows an organization the server made active** (`@object-ui/auth`). better-auth's `organization/create` makes the new organization active (unless `keepCurrentActiveOrganization` is set), and `organization/set-active` and `organization/accept-invitation` make theirs active, without a token rotation the console could see. When a metadata action runs one of these three and it succeeds, the console reads the session and the organization list once and adopts the organization the server names: the switcher lists the new organization, the active organization, its `X-Tenant-ID` stamp and the member row follow, without a reload. Any other organization call (rename, members, invitations sent) changes nothing, and a create that kept the current organization only adds the row.
- **A refusal's next step is on screen** (`@object-ui/app-shell`). A refusal whose text the server marked as written for the person (`userMessage`) is shown whole in the action dialog, line breaks kept, with no 更多 / More: its second sentence is the next step (upgrade a plan, the address to write to). An unmarked diagnostic still leads with its first sentence and keeps the rest one click away.
