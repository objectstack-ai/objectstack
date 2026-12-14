// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { SemanticMigration } from '../../types.js';

// #41301 — `${ctx.browserTimeZone}`, the viewer's browser time zone, joins the
// `${ctx.X}` scope an action `target` interpolates. A hole that misspells it
// (`${ctx.timezone}`, `${ctx.tz}`, `${ctx.browserTimezone}`, …) is refused at
// parse, naming the member. It narrows what the authoring doors accept; no key
// is removed, so there is no tombstone. Every other `ctx` hole is untouched.
// Not converted: whether `${ctx.timezone}` meant the browser's zone or a host's
// own `context.ctx` extension is a judgement.
export const entry: SemanticMigration = {
  id: 'action-target-browser-time-zone-misspelling-refused',
  surface:
    'actions[].target, objects[].actions[].target and an inline page action\'s target: a `${ctx.X}` hole whose X is '
    + 'a misspelling of `browserTimeZone` (timezone, timeZone, time_zone, tz, zone, browserTimezone, '
    + 'browser_time_zone, userTimeZone, clientTimeZone, localTimeZone, ianaTimeZone and their case and separator '
    + 'variants)',
  replacement:
    '`${ctx.browserTimeZone}`, the viewer\'s IANA time zone from the browser (for example `Asia/Singapore`), filled '
    + 'by the console\'s action runner and, for a target the action door forwards, by the door from the '
    + '`browserTimeZone` member of the `/actions` body the console sends.',
  reason:
    'No `${ctx.*}` member named a time zone before this change, so such a hole sent nothing: the console blanks a '
    + '`ctx` hole it cannot fill, and the action door refused it at the click (400). Once the zone has one name, a '
    + 'near miss of it is refused where the author writes it. No first-party stack (example apps, skills, docs '
    + 'samples) carries one.',
  acceptanceCriteria:
    '`os validate` passes, and a click on the action sends the viewer\'s zone in place of the hole.',
  relevantWhen: { kind: 'stack-declares', keys: ['actions', 'objects', 'pages'] },
};
