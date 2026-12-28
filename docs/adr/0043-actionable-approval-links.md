# ADR-0043: Actionable approval links — single-use tokens with a session-less confirm page

**Status**: Accepted — implemented (proposed 2026-06-12 · calibrated 2026-06-12) · **Amended** (2026-10-10, #22631 — open-time notification is the approvals service's own `approval.requested` topic, not a flow-authored `notify` node; see the Issue bullet under Mechanics. One-tap links stay `remind()`-only; the token table and every decision below are unchanged) · **Amended** (2026-12-11, #35844 — absolute links are built under the deployment's one public origin, read from the kernel's `public-origin` resolver; `publicBaseUrl` registers that origin and is no longer a source of its own; see the URLs bullet under Mechanics. Relative-by-default, the token table and every decision below are unchanged) · **Amended** (2026-12-24, [#44328](https://github.com/objectstack-ai/objectstack/pull/44328) and [#44496](https://github.com/objectstack-ai/objectstack/pull/44496) — issue and redemption also ask whether the person the token names may decide: a current member of the request's organization, not banned; see the invalidation row of the TL;DR table and the Note of that date under Non-goals)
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
