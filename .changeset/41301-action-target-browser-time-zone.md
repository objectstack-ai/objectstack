---
'@objectstack/spec': minor
'@objectstack/runtime': minor
'@object-ui/core': minor
'@object-ui/app-shell': minor
---

feat(actions)!: a page action can send the viewer's browser time zone, `${ctx.browserTimeZone}`

Clause-②: yes (narrowing)
Metadata-protocol: narrowed
Skills-docs: follow-up owed — skills/objectstack-ui/rules/actions.md

<!-- adr-0087: registered action-target-browser-time-zone-misspelling-refused -->

An action `target` may now carry `${ctx.browserTimeZone}`: the viewer's IANA time zone as the browser reports it (for example `Asia/Singapore`), percent-encoded like every other `${ctx.X}` hole. A create action can hand it to its endpoint, `target: '/api/v1/auth/organization/create?timezone=${ctx.browserTimeZone}'`, so the record it creates starts in the creator's zone rather than UTC.

- **Console.** The action runner fills the hole for a target the browser calls or opens itself (`@object-ui/core`, `readBrowserTimeZone()`). A same-origin declared `api` action goes through the action door, which rebuilds the request from the declaration, so the console sends the zone with the click as a new optional `browserTimeZone` member of the `POST /api/v1/actions/:object/:action` body (`createServerActionHandler`'s new `browserTimeZone` option; `@object-ui/app-shell` sends it on every api door click).
- **Action door.** `@objectstack/runtime` fills `${ctx.browserTimeZone}` from that member. A call that sends none (an agent over MCP, a REST call without it) is refused 400 naming the hole, as for any hole the door cannot fill, and the target is never called. A `browserTimeZone` that is not a string is refused as an invalid body. The zone is never added to the forwarded body.
- **Spec.** `ACTION_TARGET_CONTEXT_MEMBERS` / `ACTION_TARGET_CONTEXT_DESCRIPTIONS` (`@objectstack/spec/ui`) list the `${ctx.X}` scope both engines read; `misspeltBrowserTimeZoneHole()` names a near miss.

**BREAKING** accept-set narrowing of the action schema (every authoring door and `os validate`): a `${ctx.X}` hole in an action `target` whose X misspells `browserTimeZone` (`timezone`, `timeZone`, `time_zone`, `tz`, `zone`, `browserTimezone`, `browser_time_zone`, `userTimeZone`, `clientTimeZone`, `localTimeZone`, `ianaTimeZone`, in any case or separators) is refused at parse, naming `${ctx.browserTimeZone}`. Before, such a hole sent nothing: the console blanked it and the door refused it at the click. Every other `ctx` hole is untouched, a host's own `context.ctx` member included. No first-party stack carries one.

Fix: write `${ctx.browserTimeZone}`. `os migrate meta --from 18` lists the entry `action-target-browser-time-zone-misspelling-refused`.

It is not the organization's reference time zone (`ExecutionContext.timezone`), which the server reads from its localization settings.
