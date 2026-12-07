// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

// Moved verbatim out of `./date-macros.zod.ts` (#40029), all but its two zod
// schemas and its module docblock (which stays there, where the generated
// reference page and the skill index read it — read it for the grammar), so a browser consumer can read the date-macro vocabulary without
// linking zod. `./date-macros.zod.ts` re-exports every name from here (the
// SAME objects), and `@objectstack/spec/browser-safe` serves the ones a first
// load reads. This module is in the `./browser-safe` graph, which
// `check:browser-reachable-entries` holds zod-free — ⛔ no `zod` import here,
// direct or through a relative hop.

/** Single-point tokens — moments in time. */
export const DATE_MACRO_INSTANT_TOKENS = [
  'today',
  'yesterday',
  'tomorrow',
  'now',
] as const;

/** Period boundaries for the current/last/next week/month/quarter/year. */
export const DATE_MACRO_PERIOD_TOKENS = [
  'current_week_start',  'current_week_end',
  'current_month_start', 'current_month_end',
  'current_quarter_start', 'current_quarter_end',
  'current_year_start',  'current_year_end',

  'last_week_start',     'last_week_end',
  'last_month_start',    'last_month_end',
  'last_quarter_start',  'last_quarter_end',
  'last_year_start',     'last_year_end',

  'next_week_start',     'next_week_end',
  'next_month_start',    'next_month_end',
  'next_quarter_start',  'next_quarter_end',
  'next_year_start',     'next_year_end',
] as const;

/**
 * Bare aliases — `{week_start}` means `{current_week_start}`, etc.
 * Provided because every other major dashboard tool accepts them and
 * AI agents reach for them by default.
 */
export const DATE_MACRO_ALIAS_TOKENS = [
  'week_start',   'week_end',
  'month_start',  'month_end',
  'quarter_start','quarter_end',
  'year_start',   'year_end',
] as const;

/** All fixed tokens — concat of the three groups above. */
export const DATE_MACRO_TOKENS = [
  ...DATE_MACRO_INSTANT_TOKENS,
  ...DATE_MACRO_PERIOD_TOKENS,
  ...DATE_MACRO_ALIAS_TOKENS,
] as const;

export type DateMacroToken = (typeof DATE_MACRO_TOKENS)[number];

/**
 * Period-key tokens — clock-based placeholders whose value is a period KEY
 * (text), not a day. See "A sibling list: period keys" in the module doc.
 *
 * Deliberately NOT spread into {@link DATE_MACRO_TOKENS}: a date-only
 * surface accepts every member of that list as a date. Deliberately tiny,
 * like the context tokens: each member is a contract that the client
 * resolver, the server resolver and lint must all honour.
 */
export const PERIOD_KEY_TOKENS = [
  'current_iso_week',
] as const;

export type PeriodKeyToken = (typeof PERIOD_KEY_TOKENS)[number];

/**
 * Is `token` (without braces) a period-key token? A period key is a known
 * filter placeholder and never a date macro: {@link isDateMacroToken}
 * answers `false` for every member.
 */
export function isPeriodKeyToken(token: string): boolean {
  return (PERIOD_KEY_TOKENS as readonly string[]).includes(token);
}

/**
 * Parameterised token grammar.
 *
 *     {<N>_<unit>(s)?_<direction>}
 *
 * Examples that match:
 *   - `30_days_ago`
 *   - `1_day_ago`
 *   - `90_days_from_now`
 *   - `2_weeks_ago`
 *   - `6_months_from_now`
 *   - `1_year_ago`
 *   - `15_minutes_ago`
 *   - `2_hours_from_now`
 *
 * Capture groups: 1=N (string of digits), 2=unit (singular or plural,
 * no trailing `s` stripped), 3=direction (`ago` | `from_now`).
 */
export const DATE_MACRO_PARAM_RE =
  /^(\d+)_(minutes?|hours?|days?|weeks?|months?|years?)_(ago|from_now)$/;

/**
 * Units recognised by the parameterised grammar. Listed here so the
 * resolver and any token-completion UI can share the source of truth.
 */
export const DATE_MACRO_UNITS = [
  'minute', 'hour', 'day', 'week', 'month', 'year',
] as const;

export type DateMacroUnit = (typeof DATE_MACRO_UNITS)[number];
export type DateMacroDirection = 'ago' | 'from_now';

export interface DateMacroParamMatch {
  readonly n: number;
  readonly unit: DateMacroUnit;
  readonly direction: DateMacroDirection;
}

/**
 * Test helper: return whether `token` (without braces) is a valid
 * date macro — either a fixed token or a parameterised one. Use
 * this in lint passes or AI-side validators.
 */
export function isDateMacroToken(token: string): boolean {
  return (
    (DATE_MACRO_TOKENS as readonly string[]).includes(token) ||
    DATE_MACRO_PARAM_RE.test(token)
  );
}

/** Parse a parameterised token. Returns null if the token isn't parameterised. */
export function parseDateMacroParam(token: string): DateMacroParamMatch | null {
  const m = token.match(DATE_MACRO_PARAM_RE);
  if (!m) return null;
  const unit = m[2].replace(/s$/, '') as DateMacroUnit;
  return {
    n: parseInt(m[1], 10),
    unit,
    direction: m[3] as DateMacroDirection,
  };
}

/**
 * Match the **wrapped** form, i.e. the literal a filter author writes:
 * `{today}` or `${30_days_ago}`. Used by lint passes that walk filter
 * trees looking for placeholder strings.
 */
export const DATE_MACRO_WRAPPED_RE = /^\$?\{([a-zA-Z0-9_]+)\}$/;

/**
 * Description table — handy for skill / docs generation. Pure data,
 * intentionally not exported through any zod schema.
 */
export const DATE_MACRO_DESCRIPTIONS: Record<DateMacroToken, string> = {
  today:    'Start of today (YYYY-MM-DD).',
  yesterday:'Start of yesterday.',
  tomorrow: 'Start of tomorrow.',
  now:      'Current timestamp (full ISO).',

  current_week_start:    'Monday 00:00 of this week.',
  current_week_end:      'Sunday of this week.',
  current_month_start:   '1st of this month.',
  current_month_end:     'Last day of this month.',
  current_quarter_start: '1st day of this quarter.',
  current_quarter_end:   'Last day of this quarter.',
  current_year_start:    'Jan 1 of this year.',
  current_year_end:      'Dec 31 of this year.',

  last_week_start:    'Monday of last week.',
  last_week_end:      'Sunday of last week.',
  last_month_start:   '1st of last month.',
  last_month_end:     'Last day of last month.',
  last_quarter_start: '1st day of last quarter.',
  last_quarter_end:   'Last day of last quarter.',
  last_year_start:    'Jan 1 of last year.',
  last_year_end:      'Dec 31 of last year.',

  next_week_start:    'Monday of next week.',
  next_week_end:      'Sunday of next week.',
  next_month_start:   '1st of next month.',
  next_month_end:     'Last day of next month.',
  next_quarter_start: '1st day of next quarter.',
  next_quarter_end:   'Last day of next quarter.',
  next_year_start:    'Jan 1 of next year.',
  next_year_end:      'Dec 31 of next year.',

  week_start:    'Alias for current_week_start.',
  week_end:      'Alias for current_week_end.',
  month_start:   'Alias for current_month_start.',
  month_end:     'Alias for current_month_end.',
  quarter_start: 'Alias for current_quarter_start.',
  quarter_end:   'Alias for current_quarter_end.',
  year_start:    'Alias for current_year_start.',
  year_end:      'Alias for current_year_end.',
};

/**
 * Description table for {@link PERIOD_KEY_TOKENS} — feeds skill / docs
 * generation, like {@link DATE_MACRO_DESCRIPTIONS}. Pure data.
 */
export const PERIOD_KEY_TOKEN_DESCRIPTIONS: Record<PeriodKeyToken, string> = {
  current_iso_week:
    'ISO-8601 week key of today in the workspace time zone (YYYY-Www, e.g. 2026-W47): Monday-start weeks, ' +
    'the ISO week-numbering year at the year edges. Text, not a date.',
};
