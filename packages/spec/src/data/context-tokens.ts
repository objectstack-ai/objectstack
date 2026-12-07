// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

// Moved verbatim out of `./context-tokens.zod.ts` (#40029), all but its two zod
// schemas and its module docblock (which stays there, where the generated
// reference page and the skill index read it — read it for the vocabulary), so a browser consumer can read the context-token vocabulary without
// linking zod. `./context-tokens.zod.ts` re-exports every name from here (the
// SAME objects), and `@objectstack/spec/browser-safe` serves the ones a first
// load reads. The one edit: the date-macro import reads the zod-free
// `./date-macros` instead of `./date-macros.zod.js`. This module is in the
// `./browser-safe` graph, which `check:browser-reachable-entries` holds
// zod-free — ⛔ no `zod` import here, direct or through a relative hop.

import { DATE_MACRO_WRAPPED_RE, isDateMacroToken, isPeriodKeyToken, type PeriodKeyToken } from './date-macros';

/**
 * The complete set of session-scoped filter tokens.
 *
 * Deliberately tiny. Every addition is a platform contract that three
 * surfaces and one lint pass must honour, so a token earns its place only
 * when it cannot be expressed as a plain field filter.
 */
export const CONTEXT_TOKENS = [
  'current_user_id',
  'current_org_id',
] as const;

export type ContextToken = (typeof CONTEXT_TOKENS)[number];

/**
 * Test helper: is `token` (without braces) a recognised context token?
 * Use in lint passes and AI-side validators.
 */
export function isContextToken(token: string): boolean {
  return (CONTEXT_TOKENS as readonly string[]).includes(token);
}

/**
 * The complete set of RECORD-scoped filter tokens: resolved against the
 * SURFACE, meaning the record a `type: 'record'` page is showing, never
 * against the caller's session.
 *
 * `record_id` is the id of that record. On a person's record page,
 * `{ assignee: '{record_id}' }` counts that person's tasks. Without it, the
 * only filter an author can write counts the whole organisation's, under
 * that person's name.
 *
 * A sibling of {@link CONTEXT_TOKENS}, not a member, because every consumer
 * of that list resolves it from the session: the client resolver fills it
 * from the signed-in user and org, and the server from `ExecutionContext`.
 * Neither knows which record a page is showing. So a record-context token
 * resolves only in the page renderer. `resolveFilterTokens()` refuses it by
 * name on every server path, and lint refuses it on every surface that is not
 * a record page.
 *
 * Deliberately tiny, for the reason `CONTEXT_TOKENS` is. A token for any
 * record other than the one in view (a related record, a parent) is its own
 * contract, not an entry here.
 */
export const RECORD_CONTEXT_TOKENS = [
  'record_id',
] as const;

export type RecordContextToken = (typeof RECORD_CONTEXT_TOKENS)[number];

/**
 * Is `token` (without braces) a record-context token, one that resolves only
 * where a record is in context? See {@link RECORD_CONTEXT_TOKENS}.
 */
export function isRecordContextToken(token: string): boolean {
  return (RECORD_CONTEXT_TOKENS as readonly string[]).includes(token);
}

/**
 * Match the **wrapped** form a filter author actually writes —
 * `{current_user_id}` or `${current_user_id}`. Shares the date-macro
 * grammar so a single walk over a filter tree can classify both.
 *
 * This is the **well-formed token NAME** grammar: what a spelling has to look
 * like before it can be a member of either vocabulary. It is deliberately NOT
 * the grammar that decides whether a value is a placeholder *attempt* — see
 * {@link FILTER_TOKEN_WRAPPED_RE}.
 */
export const CONTEXT_TOKEN_WRAPPED_RE = DATE_MACRO_WRAPPED_RE;

/**
 * Match a filter value that is a placeholder **by intent**: entirely wrapped
 * in one pair of braces, whatever the characters inside (#5586).
 *
 * # Why this is wider than {@link CONTEXT_TOKEN_WRAPPED_RE}
 *
 * Recognition and vocabulary are two different questions, and conflating them
 * left the diagnostic with a hole exactly where authors fall in. While
 * recognition used the token-NAME grammar (`[a-zA-Z0-9_]+`), any placeholder
 * carrying a non-word character — `{TODAY()}`, `{current-user-id}`,
 * `{30 days ago}`, `{user.id}` — was not classified as a token at all. It was
 * therefore handed to the driver verbatim and compared as a **literal string**:
 * the silent-wrong-result mode this vocabulary exists to abolish. The failure
 * was inverted against the author, too — misspelling `{today}` as `{TODAY}`
 * produced a loud `UnknownFilterTokenError`, while misspelling it as
 * `{TODAY()}` produced *rows*, and on a string comparison the wrong ones
 * (`'2026-…' < '{'` in lexicographic order, so a `<` window silently gained
 * every future-dated row).
 *
 * The shapes that leaked are precisely the ones an author migrating from
 * another system's macro syntax writes first: `TODAY()` (Salesforce/Excel-style
 * call syntax), kebab-case, natural language, dotted paths.
 *
 * So: wide in, strict out. Anything fully brace-wrapped is read as "the author
 * meant a placeholder", and the *vocabulary* check then either resolves it or
 * refuses it by name. No author writes a filter comparand whose intended
 * literal value is the six characters `{foo}`; a value that merely CONTAINS
 * braces (`'acme {x} deal'`) is untouched, as are `{a}{b}` and `{{x}}`, which
 * are not one wrapped token.
 *
 * A flow CRUD node's filter operand reads exactly this shape too
 * (`classifyFlowFilterOperandString` in `@objectstack/spec/automation`): a
 * value that is one whole wrapped token the server resolves is a query
 * placeholder, handed to the query untouched, and every other `{…}` token
 * there is the retired flow template dialect, refused. (The 17.x flow executor
 * used this shape to decide "is this string one whole token?" before
 * consulting the vocabulary; this diagnostic aligned with it.)
 */
export const FILTER_TOKEN_WRAPPED_RE = /^\$?\{([^{}]+)\}$/;

/**
 * Description table — feeds skill / docs generation. Pure data,
 * intentionally not exported through any zod schema.
 */
export const CONTEXT_TOKEN_DESCRIPTIONS: Record<ContextToken, string> = {
  current_user_id: "The signed-in user's id (`sys_user.id`).",
  current_org_id:  'The active organization id.',
};

/**
 * Near-miss spellings → the token the author meant.
 *
 * Every entry here is a real mistake observed in authored metadata, and
 * each one used to fail the same way: the literal string reached SQL,
 * matched nothing, and the surface rendered an empty result with no error
 * anywhere. Silent-zero is especially costly for AI authors, which read a
 * `0` as a successful query and build on it.
 *
 * `current_user` and `user_id` dominate because both are correct spellings
 * *somewhere else* in the platform — `current_user.id` is the RLS root, and
 * `{user_id}` is valid `titleFormat` field interpolation. Lint quotes the
 * suggestion so the author is corrected at authoring time, where an AI can
 * still see and act on it.
 *
 * The `record_id` rows follow the same rule. `recordid` is `{recordId}`
 * lower-cased, and `{recordId}` is the URL placeholder (`newTabUrl`), which
 * is a correct spelling somewhere else. `record.id` is a flow's path to its
 * triggering record. `record-id` is the kebab shape #5586 recognised, and
 * `current_record_id` is the `current_*` shape the session tokens teach.
 */
export const CONTEXT_TOKEN_SUGGESTIONS: Readonly<Record<string, ContextToken | RecordContextToken>> = {
  current_user:            'current_user_id',
  current_user_email:      'current_user_id',
  user_id:                 'current_user_id',
  userid:                  'current_user_id',
  me:                      'current_user_id',
  current_organization_id: 'current_org_id',
  org_id:                  'current_org_id',
  organization_id:         'current_org_id',
  current_tenant_id:       'current_org_id',
  recordid:                'record_id',
  'record.id':             'record_id',
  'record-id':             'record_id',
  current_record_id:       'record_id',
};

/**
 * Is `token` (without braces) resolvable inside a **filter value**?
 *
 * The union of the filter vocabularies the server resolves: context tokens,
 * date macros and period keys (`PERIOD_KEY_TOKENS` in `./date-macros.zod.ts`,
 * `{current_iso_week}`). This is the predicate a lint pass wants — anything
 * else in a filter value is passed through to the data engine verbatim and
 * will match nothing.
 *
 * Note this is deliberately narrower than what navigation accepts:
 * `recordId` / `params` also resolve `AppContextSelector` ids, which are
 * meaningless in a filter.
 *
 * It is deliberately narrower than {@link classifyFilterToken} too. The
 * record-context tokens ({@link RECORD_CONTEXT_TOKENS}) are NOT members,
 * because this predicate answers "can the server resolve it?", and no server
 * position has a record in context. Its one consumer is such a position: a
 * flow CRUD node's filter operand (`classifyFlowFilterOperandString` in
 * `@objectstack/spec/automation`) hands a whole wrapped token on to the query
 * engine untouched only when this predicate says the query engine resolves
 * it, and refuses every other `{…}` token there as the retired flow template
 * dialect — `{record_id}` included, which no server path resolves (a flow
 * computes its own record's id with a CEL value envelope, `record.id`).
 */
export function isKnownFilterToken(token: string): boolean {
  return isContextToken(token) || isDateMacroToken(token) || isPeriodKeyToken(token);
}

/**
 * Classify a filter *value*. Returns `null` when the value is not a
 * placeholder at all (a plain literal), so callers can walk a whole filter
 * tree and only act on the strings that look like placeholders.
 *
 * Distinguishing `unknown` from "not a placeholder" is what lets lint stay
 * quiet about ordinary values while still catching `{current_user}`.
 *
 * Recognition is {@link FILTER_TOKEN_WRAPPED_RE} — placeholder by INTENT, not
 * by well-formedness (#5586). A fully brace-wrapped value whose inside is not
 * a legal token name (`{TODAY()}`, `{user.id}`, `{30 days ago}`) is `unknown`,
 * NOT `null`: `null` would send it to the data engine to be compared as a
 * literal string, which is the silent-wrong-rows outcome this classification
 * exists to prevent. The token reported is the raw text between the braces, so
 * the caller's error names exactly what the author wrote.
 *
 * `record-context` is its own kind rather than a `context` token because the
 * verdict on it depends on WHERE it is written: it resolves on a record page
 * and nowhere else (see {@link RECORD_CONTEXT_TOKENS}). A caller that has no
 * record in context refuses it by name, never as `unknown`, because the
 * spelling is right and the surface is not.
 *
 * `period-key` (`{current_iso_week}`, `PERIOD_KEY_TOKENS`) is its own kind
 * rather than a `date-macro` because its value is a key such as `2026-W47`,
 * not a day: a caller that judges what a `date-macro` resolved to as a date
 * must not judge a period key that way.
 */
export function classifyFilterToken(
  value: unknown,
):
  | { kind: 'context'; token: ContextToken }
  | { kind: 'record-context'; token: RecordContextToken }
  | { kind: 'date-macro'; token: string }
  | { kind: 'period-key'; token: PeriodKeyToken }
  | { kind: 'unknown'; token: string; suggestion?: ContextToken | RecordContextToken }
  | null {
  if (typeof value !== 'string') return null;
  const m = value.match(FILTER_TOKEN_WRAPPED_RE);
  if (!m) return null;
  const token = m[1];
  if (isContextToken(token)) return { kind: 'context', token: token as ContextToken };
  if (isRecordContextToken(token)) return { kind: 'record-context', token: token as RecordContextToken };
  if (isDateMacroToken(token)) return { kind: 'date-macro', token };
  if (isPeriodKeyToken(token)) return { kind: 'period-key', token: token as PeriodKeyToken };
  // Own-property guard: the table is a plain object literal, so a bare index
  // resolves `Object.prototype`'s members for an off-vocabulary token —
  // `{constructor}` put the `Object` FUNCTION and `{__proto__}`
  // `Object.prototype` itself into `suggestion`, whose declared type is a
  // token-name union. A TypeScript consumer holds a compile-time guarantee that
  // is false at runtime, and nothing in the type system will ever flag it.
  //
  // The reach is not bounded by the identifier shapes: `FILTER_TOKEN_WRAPPED_RE`
  // captures `[^{}]+`, anything but braces. What bounds it is that the key is
  // lower-cased, so only the prototype members whose names are already
  // lower-case are namable — `constructor` and `__proto__` today. `toString` /
  // `valueOf` / `hasOwnProperty` are quiet by that casing accident alone, ⛔ not
  // by a guard, and a future lower-case prototype member would join the noisy
  // set silently.
  //
  // The refusal value is this branch's own declared one: `suggestion` is
  // optional, so its absence — `undefined` — is what "resembles nothing" already
  // means here. The guard narrows: every near-miss that answered before is an
  // own key.
  //
  // ⛔ Not a null-prototype table (TS2353 against the `Readonly<Record<…>>`
  // annotation, or a silent loss of its exhaustiveness check via
  // `Object.assign(Object.create(null), …)`) and ⛔ not a list of prototype
  // member names, which the next prototype member defeats.
  const lower = token.toLowerCase();
  const suggestion = Object.prototype.hasOwnProperty.call(CONTEXT_TOKEN_SUGGESTIONS, lower)
    ? CONTEXT_TOKEN_SUGGESTIONS[lower]
    : undefined;
  return { kind: 'unknown', token, suggestion };
}
