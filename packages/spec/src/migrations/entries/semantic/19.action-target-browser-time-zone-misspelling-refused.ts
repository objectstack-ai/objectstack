// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { SemanticMigration } from '../../types.js';

// #41301 — `${ctx.browserTimeZone}`, the viewer's browser time zone, joins the
// `${ctx.X}` scope an action `target` interpolates. A hole that misspells it
// (`${ctx.timezone}`, `${ctx.tz}`, `${ctx.browserTimezone}`, …) is refused at
// parse, naming the member, on a declared action, an inline action and the
// page-block rows. It narrows what the authoring doors accept; no key is
// removed, so there is no tombstone. Every other `ctx` hole is untouched.
// Not converted: whether `${ctx.timezone}` meant the browser's zone or a host's
// own `context.ctx` member of that name is a judgement, and a host member of a
// near-miss name is refused too, so it must be renamed.
export const entry: SemanticMigration = {
  id: 'action-target-browser-time-zone-misspelling-refused',
  surface:
    'actions[].target, objects[].actions[].target, an `element:button`\'s inline `action.target`, and the `target` '
    + 'of a page\'s `action:button` / `action:icon` block and of an `action:group` / `action:menu` member: a '
    + '`${ctx.X}` hole whose X is a misspelling of `browserTimeZone` (timezone, timeZone, time_zone, tz, '
    + 'browserTimezone, browser_time_zone, browserTz, browserZone, userTimeZone, userTz, clientTimeZone, '
    + 'localTimeZone, ianaTimeZone, in any case and with or without `_`)',
  replacement:
    '`${ctx.browserTimeZone}`, the viewer\'s IANA time zone from the browser (for example `Asia/Singapore`), filled '
    + 'by the console\'s action runner and, for a target the action door forwards, by the door from the '
    + '`browserTimeZone` member of the `/actions` body the console sends.',
  reason:
    'No built-in `${ctx.*}` member named a time zone before this change: unless a host supplied its own `context.ctx` '
    + 'member of that name, such a hole was blanked by the console (an empty value, with no error on a page block) or '
    + 'refused by the action door at the click (400). Once the zone has one name, a near miss of it is refused where '
    + 'the author writes it; a host member of one of those names is refused too and must be renamed. No first-party '
    + 'stack (example apps, skills, docs samples) carries one.',
  acceptanceCriteria:
    '`os validate` passes, and a click on the action sends the viewer\'s zone in place of the hole.',
  relevantWhen: { kind: 'stack-declares', keys: ['actions', 'objects', 'pages'] },
};
