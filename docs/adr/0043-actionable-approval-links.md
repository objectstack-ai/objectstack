# ADR-0043: Actionable approval links — single-use tokens with a session-less confirm page

**Status**: Accepted — implemented (proposed 2026-06-12 · calibrated 2026-06-12) · **Amended** (2026-10-10, #22631 — open-time notification is the approvals service's own `approval.requested` topic, not a flow-authored `notify` node; see the Issue bullet under Mechanics. One-tap links stay `remind()`-only; the token table and every decision below are unchanged) · **Amended** (2026-12-11, #35844 — absolute links are built under the deployment's one public origin, read from the kernel's `public-origin` resolver; `publicBaseUrl` registers that origin and is no longer a source of its own; see the URLs bullet under Mechanics. Relative-by-default, the token table and every decision below are unchanged) · **Amended** (2026-12-24, [#44328](https://github.com/objectstack-ai/objectstack/pull/44328) and [#44496](https://github.com/objectstack-ai/objectstack/pull/44496) — issue and redemption also ask whether the person the token names may decide: a current member of the request's organization, not banned; see the invalidation row of the TL;DR table and the Note of that date under Non-goals) · **Amended** (2026-12-29, [#45768](https://github.com/objectstack-ai/objectstack/issues/45768) — this plugin builds no action link and no message it sends carries one (PRs [#24620](https://github.com/objectstack-ai/objectstack/pull/24620) and [#44426](https://github.com/objectstack-ai/objectstack/pull/44426)), and of the "audit-first discipline" the "Builds on" line names, only the escalation's marker is still written first (PR [#42978](https://github.com/objectstack-ai/objectstack/pull/42978)); see the Note of that date under Mechanics. The token table, the two pages and every row of the TL;DR table are unchanged)
**Deciders**: ObjectStack Protocol Architects
**Builds on**: [ADR-0042](./0042-approval-sla-escalation.md) (reserved system actors, audit-first discipline), thread interactions (#1740), [ADR-0012/0030](./0030-notification-platform-convergence.md) (messaging + outbox)
**Closes**: [#1743](https://github.com/objectstack-ai/objectstack/issues/1743)
**Consumers**: `@objectstack/plugin-approvals` (token store + redemption + pages), messaging templates, future email channel wiring

---

## TL;DR

Approvers should act from an email/IM message without signing in — the
biggest lever on approval latency. The button behind that experience is a
URL whose bearer has **no session**, so the token in it must carry the
entire authorization, deliberately weakened on every axis:

| axis | decision | failure it prevents |
|---|---|---|
| scope | one token = one request + one action + one approver | leaked token ≠ account takeover |
| storage | only the **SHA-256 hash** is stored (`sys_approval_token`) | a DB leak yields no usable links |
| single-use | `consumed_at` set transactionally before deciding | forwarded email replayed |
| TTL | 72 h default | months-old mail approving today's request |
| identity | token binds `approver_id`; the decision is audited as that approver | anonymous decisions |
| invalidation | redemption re-checks the request is still pending **and** the approver still holds the slot **and** (since 2026-12-24) is a current member of the request's organization and not banned | stale links after reassign / recall / decision |
| scanner-proof | **GET never executes** — it renders a confirm page whose button POSTs | mail-gateway link prefetchers approving requests |

The last row is the classic production incident: enterprise mail security
(Outlook SafeLinks et al.) pre-fetches every link in a message. Any
GET-executes design gets requests approved by robots.

## Mechanics

- **`sys_approval_token`** (new object — table creation only, no
  migrations): `token_hash`, `request_id`, `action`
  (`approve`/`reject`), `approver_id`, `expires_at`, `consumed_at`.
- **Issue** (`issueActionTokens`): 256-bit random raw tokens, returned
  once, hashes stored. Wired into `remind()` — each pending approver with
  a concrete identity (not `role:*` literals) gets their **own**
  notification carrying their own approve/reject links. (Amended
  2026-10-10, #22631: open-time notification is the approvals service's
  `approval.requested` topic, published by `openNodeRequest` to each
  concrete approver on the slate the request opens on — PR #22625; it
  carries no links, and one-tap links remain `remind()`-only.)
- **Confirm page** (`GET /api/v1/approvals/act?token=…`): session-less
  minimal HTML rendered by the plugin on the host Hono app — request
  summary (flow label, record title, action) + a POST form. Invalid /
  expired / consumed tokens render an explanatory page with a Console
  deep link; the GET **never** mutates.
- **Redeem** (`POST /api/v1/approvals/act`): hash lookup → not consumed →
  not expired → request still `pending` → `approver_id` still in
  `pending_approvers` → mark consumed → `decide()` **as that approver**
  (system context carries the bound identity). Every check failure maps
  to a distinct, non-enumerable result page.
- **URLs**: relative by default (works inside Console/IM webviews);
  deployments set `publicBaseUrl` (plugin option) for absolute links in
  outbound email. (Amended 2026-12-11, #35844: a deployment has ONE
  public origin, and every absolute link these messages carry is built
  under it — the e-mail's link to the request, the action links, and the
  link a channel outside the Console, such as the Slack DM, makes
  absolute when it sends. The origin is asked of the kernel's
  `public-origin` resolver (`publicOriginService`, `@objectstack/core`),
  never copied from one plugin into another, at two moments: a channel
  outside the Console asks on every send, and this plugin asks once, in
  its `start()`, and builds the e-mail's link and the action links
  under that answer for as long as it runs. `publicBaseUrl` REGISTERS
  that origin, in the plugin's `init()`; it is one registrant, not a
  source private to this plugin, so a host that sets only this option
  gets the same absolute destination in the e-mail and in the DM. With
  nothing registered the resolver answers the deployment's configured
  address — `OS_AUTH_URL`, legacy `BETTER_AUTH_URL`, then `OS_BASE_URL`,
  the fallback the option has had since #30509 — normalised the same
  way for every reader, and never a guessed `localhost`; with none of
  them set, links stay relative, as above. Two registrants naming
  different origins are an error that fails the boot and names both
  settings, and so is a registration that arrives after the origin was
  read and would change it, which is what lets the plugin's one reading
  in `start()` stand. Amended 2026-12-20 (#40836, ruling B′): a
  registration is the kernel's own declaration and outranks the
  process-wide `OS_AUTH_URL` / `BETTER_AUTH_URL` / `OS_BASE_URL`, which
  are only its fallback; plugin-auth's configured `baseUrl` is a
  registrant, so a `publicBaseUrl` that disagrees with it fails the boot
  as above, except a loopback `baseUrl` (`localhost`, `127.0.0.0/8`,
  `::1`), which is no declaration of the deployment's address and
  registers nothing; and the e-mail template's `{{baseUrl}}` reads the
  same origin as these links. A notification's own `actionUrl` stays relative: a channel outside the
  Console makes it absolute under this origin and the Console's mount.)

Note (2026-12-29, card [#45768](https://github.com/objectstack-ai/objectstack/issues/45768)):
two places where this record is out of step with `main`. No decision
changes, and the "Builds on" line and the bullets above are left as
written.

1. **The "Builds on" line names ADR-0042's "audit-first discipline".**
   Since PR [#42978](https://github.com/objectstack-ai/objectstack/pull/42978)
   (merge `1a183806b`) that order is the escalation's alone: a sweep
   still writes its `escalate` row before it changes the request. Every
   other action of the service takes the request first, and its action
   row follows
   (`packages/plugins/plugin-approvals/src/approval-service/request-transition.ts#claimTransition`).
   A decision by a link is one of those: its `approve` or `reject` row
   follows the request's new state.
   [ADR-0042](./0042-approval-sla-escalation.md)'s Notes of 2026-12-25
   and of this date under its §1 have the detail.
2. **The URLs bullet has this plugin build the action links.** As
   amended 2026-12-11 it counts "the action links" among the absolute
   links these messages carry, and says the plugin "builds the e-mail's
   link and the action links" under the public origin. On `main` the
   plugin builds no action link, and no message it sends carries one.
   - **No notification carries an action link or a raw token**, since PR
     [#24620](https://github.com/objectstack-ai/objectstack/pull/24620)
     (merge `65a8eeb7d4`). Messaging keeps the payload it is handed, so
     by the storage row of the TL;DR table a payload carries neither
     (`packages/plugins/plugin-approvals/src/approval-service/notice.ts#ApprovalNotificationPayload`).
     So `remind()` issues no token. "Wired into `remind()`" and "one-tap
     links remain `remind()`-only" in the Issue bullet, "One-tap links
     stay `remind()`-only" on the Status line, "the links ride the
     existing messaging payloads" in the second bullet under Non-goals,
     and the first bullet under Consequences describe the slice as it
     was first built.
   - **The method that joined a link is gone.** PR
     [#44426](https://github.com/objectstack-ai/objectstack/pull/44426)
     (merge `81e3f26072`) removed `ApprovalService.actionLinkUrl`,
     which nothing called.
   - **What the plugin builds under the public origin** is the approval
     e-mail's link to the request page and the inbox link on the two
     action pages
     (`packages/plugins/plugin-approvals/src/public-base-url.ts#consolePageLink`).
     The origin, its one resolver and what fails the boot are as the
     bullet says.
   - **Who builds an action link.** A host that issues tokens with
     `issueActionTokens` joins the link itself: the deployment's public
     origin, the confirm page's path (`/api/v1/approvals/act`) and the
     token as `token`. A raw token, or a link that carries one, may
     travel only in a message that is sent and not kept
     (`packages/plugins/plugin-approvals/src/approval-service.ts#issueActionTokens`).
     Where the Note of 2026-12-24 under Non-goals says that "a link is
     issued" for a slot, what `issueActionTokens` issues is that slot's
     two tokens; the rule that Note gives is theirs.
     The token table, the confirm page, redemption and every row of the
     TL;DR table are unchanged.

Note (2026-12-30, card [#47180](https://github.com/objectstack-ai/objectstack/issues/47180)):
the `publicBaseUrl` option the URLs bullet names is deprecated since PR
[#47183](https://github.com/objectstack-ai/objectstack/pull/47183)
(merge `71a388009`). No decision changes: a deployment has one public
origin, read from the one resolver, and until the option is removed it
registers that origin as the bullet says.

- **What to set instead.** `OS_BASE_URL`, the recommended name for the
  deployment's address. `OS_AUTH_URL` and `BETTER_AUTH_URL` are its older
  names. They keep working and are still read first, in the order the
  bullet gives. A host that builds several kernels in one process, each
  on its own address, passes that address to plugin-auth's `baseUrl`.
- **When it goes.** In the next major (20), card
  [#47184](https://github.com/objectstack-ai/objectstack/issues/47184),
  once `objectstack-ai/cloud` stops passing it to its tenant kernels
  (`approvalsOptionsForKernel`). Until then a host that passes it is
  warned at start
  (`packages/plugins/plugin-approvals/src/public-base-url.ts#PUBLIC_BASE_URL_OPTION_DEPRECATED`).

## Non-goals (v1)

- Comment capture on the confirm page (a decision comment field is a
  fast follow; the page ships decision-only).
- Email channel *delivery* configuration — the links ride the existing
  messaging payloads; SMTP setup is deployment concern.
- Rate limiting beyond single-use + TTL (the token space is 2^256;
  brute force is not the threat — leaked links are, and those die on
  first use / decision / reassign / expiry).

Note (2026-11-24): comment capture on the confirm page has shipped for
reject, in PR #36695. A reject link's confirm page carries a required
reason field, posted as `comment` beside the token, and the decision
records that text as its comment. A POST whose `comment` is missing, blank
or not a string is answered the same confirm page again with status `400`:
nothing is decided and the token is not consumed, so the approver can type
a reason and send the same link again. An approve link is unchanged: its
page has no comment field and the decision records the fixed comment "Via
action link". The first Non-goals bullet above stands as written for v1.

Note (2026-12-24, PRs [#44328](https://github.com/objectstack-ai/objectstack/pull/44328)
and [#44496](https://github.com/objectstack-ai/objectstack/pull/44496)):
a link has no session and decides as the person its token names, so that
person is asked about too.

- **Who may decide by a link.** A current member of the request's
  organization ([ADR-0093](./0093-tenancy-mode-and-membership-lifecycle.md)
  D8.1, as amended 2026-11-11), or of any organization where the request
  names none, who is not banned. A platform administrator needs no
  membership. A deployment that keeps no `sys_member` rows is not asked
  about membership; it is still asked about a ban.
- **When it is asked.** On GET and POST alike, after the token's own checks
  (known, not consumed, not expired) and before the request's (still
  `pending`, slot still held).
- **What anyone else is answered.** The page of a request that is not
  there: it shows no request summary, nothing is decided and the token is
  not consumed. If the member directory cannot be read, nobody is admitted
  and the link stays live.
- **Which slots get a link.** `issueActionTokens` makes the same check, so
  a link is issued only where it would be accepted. An e-mail address
  stands for the one account that holds it; where no single account does,
  a link is issued and accepted only in a deployment that keeps no
  `sys_member` rows. A `type:value` address, such as a position, names no
  one person: no link is issued for it and none decides on it, and whoever
  holds it decides signed in.

Enforced by
`packages/plugins/plugin-approvals/src/approval-service/action-link-slot.ts#linkMayDecideFor`.

## Consequences

- The remind nudge becomes genuinely actionable — one tap from the
  notification to a decision, with the audit trail showing the human
  approver (never a system actor).
- A deliberate, narrow bypass lane around session auth exists; its
  entire surface is this ADR's table, and every property is enforced in
  `redeemActionToken` with tests per row.
- Stale-link UX is explicit: recalled/decided/reassigned requests answer
  with "this link is no longer valid" + a Console deep link, not an
  error code.
