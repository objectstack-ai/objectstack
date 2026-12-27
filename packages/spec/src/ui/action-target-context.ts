// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The `${ctx.X}` scope an action `target` interpolates (#41301).
 *
 * An action's `target` (and `onSuccess.navigate`) may carry `${ctx.X}` holes.
 * Two engines fill them, and this documents the scope both fill (neither
 * imports it; each spells its own scope, and this list is kept in step by review):
 *
 *  - the console's action runner (`ActionRunner.interpolateTarget` in
 *    `@object-ui/core`), for a target the browser fetches or opens itself;
 *  - the action door (`POST /api/v1/actions/:object/:action`,
 *    `buildApiActionRequest` in `@objectstack/runtime`), which REBUILDS a
 *    same-origin `type: 'api'` action's request from its declaration and
 *    forwards it in-process.
 *
 * This is a different grammar from the filter tokens of `../data/context-tokens`
 * (`{current_user_id}`, `{current_org_id}`): those are filter comparands the
 * server resolves from the caller's session; these are holes in a URL, filled
 * just before the request, each value percent-encoded.
 *
 * Zod-free and import-free, so a browser consumer can read it.
 */

/**
 * The members of the `${ctx.X}` scope, by their root name. A dotted hole reads
 * a member's own keys (`${ctx.user.id}`, `${ctx.record.FIELD}`,
 * `${ctx.selection.ids}`).
 *
 * `browserTimeZone` is the viewer's IANA time zone (for example
 * `Asia/Singapore`), read from the browser
 * (`Intl.DateTimeFormat().resolvedOptions().timeZone`). The browser is its only
 * holder, so at the action door it is filled from the `browserTimeZone` member
 * of the `/actions` request body the console sends; a call that sends none
 * (an agent, a host door, or a browser that reports no zone shaped like an IANA
 * name, see {@link isBrowserTimeZoneName}) is refused naming it, as an
 * unfillable hole always is there. A target the browser fetches or opens itself
 * gets an empty value for such a zone. It is NOT the organization's reference zone
 * (`ExecutionContext.timezone`), which is why it says `browser`.
 */
export const ACTION_TARGET_CONTEXT_MEMBERS = [
  'origin',
  'apiBase',
  'user',
  'org',
  'recordId',
  'record',
  'selection',
  'browserTimeZone',
] as const;

/** Slash-joined segments of letters, digits, `_`, `+` and `-`. */
const BROWSER_TIME_ZONE_SHAPE = /^[A-Za-z0-9_+-]+(?:\/[A-Za-z0-9_+-]+)*$/;

/**
 * Whether a string is shaped like an IANA time zone name, at most 64
 * characters: the one rule for the zone `${ctx.browserTimeZone}` is filled with.
 * The action door refuses a `browserTimeZone` body member that is not, and the
 * console withholds such a zone rather than send it. It judges the shape only,
 * not whether the zone exists. An offset such as `+01:00`, which a browser may
 * also report, is not one.
 */
export function isBrowserTimeZoneName(value: string): boolean {
  return value.length <= 64 && BROWSER_TIME_ZONE_SHAPE.test(value);
}

export type ActionTargetContextMember = (typeof ACTION_TARGET_CONTEXT_MEMBERS)[number];

/** What each member holds — feeds docs. */
export const ACTION_TARGET_CONTEXT_DESCRIPTIONS: Record<ActionTargetContextMember, string> = {
  origin: "The console's own origin (`window.location.origin`); `''` at the action door.",
  apiBase: "The server origin the console calls (`''` when same-origin, and at the action door).",
  user: 'The signed-in user: `${ctx.user.id}`, `${ctx.user.email}`.',
  org: 'The active organization: `${ctx.org.id}`.',
  recordId: 'The id of the record the action runs on.',
  record: 'The record the action runs on (`${ctx.record.FIELD}`); browser only.',
  selection: 'The grid selection: `${ctx.selection.ids}` (comma-joined), `${ctx.selection.count}`; browser only.',
  browserTimeZone: "The viewer's IANA time zone from the browser, for example `Asia/Singapore`.",
};

/**
 * The spellings of the zone member an author writes first: compared
 * case-insensitively with `_` removed. A hole named one of these is refused at
 * parse naming `${ctx.browserTimeZone}`. A misspelling would otherwise surface
 * only at the click, as an empty value on the direct road (the console blanks
 * an unknown `ctx` hole) or as a 400 at the action door. A host may extend the
 * scope (`context.ctx`), so a host's own member of one of these names is
 * refused too and must be renamed; plain nouns that are not a spelling of
 * "time zone" (`zone`, `region`) are left alone for that reason.
 */
const BROWSER_TIME_ZONE_NEAR_MISSES = new Set([
  // the member itself in another case or with separators (`browserTimezone`,
  // `browser_time_zone`); the exact spelling passes before this set is read
  'browsertimezone',
  'timezone',
  'tz',
  'browsertz',
  'browserzone',
  'usertimezone',
  'usertz',
  'clienttimezone',
  'localtimezone',
  'ianatimezone',
]);

const CTX_HOLE_RE = /\$\{ctx\.([A-Za-z_$][\w$]*)/g;

/**
 * The first `${ctx.X}` hole in `template` whose root is a misspelling of
 * `browserTimeZone`, or `undefined`. `browserTimeZone` itself, and every other
 * member, pass.
 */
export function misspeltBrowserTimeZoneHole(template: string): string | undefined {
  if (typeof template !== 'string' || template.indexOf('${ctx.') === -1) return undefined;
  for (const match of template.matchAll(CTX_HOLE_RE)) {
    const root = match[1];
    if (root === 'browserTimeZone') continue;
    if (BROWSER_TIME_ZONE_NEAR_MISSES.has(root.toLowerCase().replace(/_/g, ''))) return root;
  }
  return undefined;
}

/** The refusal for {@link misspeltBrowserTimeZoneHole}'s finding. */
export function misspeltBrowserTimeZoneHoleRefusal(subject: string, root: string): string {
  return `${subject} carries \`\${ctx.${root}}\`, a misspelling of the viewer's browser time zone, `
    + '`${ctx.browserTimeZone}` (an IANA name, for example `Asia/Singapore`). Without a fix it would send '
    + 'an empty value or be refused at the click. A host that adds its own `ctx` member of this name must '
    + 'rename it.';
}
