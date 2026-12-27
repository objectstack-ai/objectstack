---
'@objectstack/spec': minor
'@objectstack/formula': minor
'@objectstack/service-automation': minor
'@object-ui/app-shell': minor
---

feat(service-automation): `today()` in a screen field's `visibleWhen` is the organization's day, in the browser and at the submit

Clause-②: yes (widening)
Metadata-protocol: semantic

<!-- adr-0087: not-required (already-registered flow-cel-days-in-the-organization-zone) this change extends that unreleased entry to a screen field's visibleWhen -->

**Behaviour change for an organization whose effective time zone is not UTC.** The effective zone is the organization's own `localization.timezone`, else the deployment's default. In a flow screen field's `visibleWhen`, `today()`, `daysFromNow(n)` and `daysAgo(n)` still named the UTC day. They now name the day in that zone, as the rest of the flow does. In Asia/Shanghai, a field shown "from today" no longer appears eight hours late.

The paused screen carries the zone as `screen.timezone`, the console shows and hides the fields in it, and the submit is judged in it. So the two read one calendar, a change of the setting while the run is parked included.

Unchanged: an effective zone of `UTC`, a zone that cannot be read (UTC, and the log says so), and a run already parked when the server is upgraded: its screen carries no zone, so both sides keep the UTC day for it.

**A client that draws flow screens itself** (not the console of the same release) should evaluate `visibleWhen` in `screen.timezone`: pass it as the last argument of `evalFieldPredicate`. One that does not keeps showing the fields of the UTC day. In the hours where the organization's day is another one, its submit can be refused with `INVALID_SCREEN_INPUT` naming a required field it did not show; nothing is applied and the run stays parked. The same holds for a console tab left open across the upgrade, until it is reloaded. A new client on an older server gets no zone and reads the UTC day, as that server does.

## Migration

An expression that means the organization's own day needs no change. To keep the UTC day, compare `date(isoDate(now()))` in place of `today()`.

New and optional: `ScreenSpec.timezone`, and a seventh argument, `timezone`, on `evalFieldPredicate`; without it the function names the UTC day, as before.
