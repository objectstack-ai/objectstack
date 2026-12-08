// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * What an authored navigation target may open — ONE grammar, stated once, for
 * every authoring door whose value the console's action runner navigates to on
 * a click.
 *
 * The admitted set is closed:
 *
 * - an address that opens with one of {@link ADMITTED_SCHEMES} — `http://`,
 *   `https://` or `mailto:`, the scheme compared case-insensitively, as the URL
 *   parser compares it. The two web schemes need the `//` that introduces the
 *   host: `https:example.com` names no host;
 * - an in-app path that starts with `/` or `./`;
 * - a template that opens with `${` (`${ctx.origin}/x`, `${param.url}`). Its
 *   value exists only after interpolation, at click, where the runner judges
 *   the interpolated string against this same set. The door leaves it alone.
 *
 * Everything else is refused: `javascript:`, `data:`, `tel:` and every other
 * scheme; a protocol-relative `//host`; `/` followed by a backslash, which the
 * browser reads as `//host`; any target that holds an ASCII tab, line feed or
 * carriage return, since the URL parser deletes those three before it reads
 * anything; and a bare relative target that opens with neither a scheme nor
 * `/` nor `./` (`thanks`, `../thanks`, `?tab=2`, `#top`).
 *
 * ## Why the door answers exactly what the runner answers
 *
 * The runner's half is objectui's `classifyNavigationTarget` (read point
 * recorded in `liveness/action.json`, row `target`), which both the action
 * runner and the entitlement CTA call. For a
 * literal target this function admits exactly what that classifier admits and
 * refuses exactly what it refuses. A door wider than the runner is the trap the
 * set exists to close: the target publishes clean and fails at click. A door
 * narrower than the runner refuses metadata that would have worked. ⛔ A change
 * to the set is made on both sides, never on one.
 *
 * Decided by ruling A+ on objectstack-ai/objectui#12191 (spec half: this
 * repository's #23010). `tel:` is outside the set because no producer was
 * measured writing one; admitting it is one row in {@link ADMITTED_SCHEMES}
 * plus the runner's matching change. The customer-facing sentences below carry
 * neither the ruling nor a tracker id: each states the rule, why it exists and
 * the repair.
 *
 * {@link navigationTargetRefusal} is published from the `ui` entry by name
 * (objectstack#40180), so a door outside this package that opens a target on
 * the same runner — `@object-ui/types`' `row-table` row action — judges it by
 * this grammar by reference instead of restating it. The table and the
 * sentences stay module-internal.
 *
 * ## The app navigation entry's `url`: the same schemes, a narrower path set
 *
 * {@link appNavUrlRefusal} judges a `type: 'url'` app navigation entry's `url`
 * with the same scheme table and the same refusals of `//host`, `/` followed
 * by a backslash and the three parser-deleted characters. It admits two forms
 * fewer, because the console opens that url as written, from every menu
 * surface, on whatever page the member is on: no `${` template (nothing
 * interpolates a navigation url) and no `./` path (relative to the page the
 * member happens to be on, so one entry would open a different address from
 * each page). An in-app path there starts with a single `/`. The console's
 * half is `@object-ui/core`'s `classifyNavItemUrl`, which every navigation
 * opener reaches through `@object-ui/layout`'s `resolveHref`. ⛔ A change to
 * either set is made on both sides, never on one.
 */

/**
 * The admitted schemes, each with what must follow its colon. One row per
 * scheme; the refusal text below is built from this table, so a row added here
 * is admitted and named in every refusal at once.
 */
const ADMITTED_SCHEMES: Readonly<Record<string, string>> = {
  http: '//',
  https: '//',
  mailto: '',
};

/** A leading `scheme:` — the URL grammar's scheme production. */
const SCHEME_RE = /^([a-z][a-z0-9+.-]*):/i;

/** The three characters the URL parser deletes before it reads an address. */
const PARSER_DELETED_RE = /[\t\n\r]/;

/** The admitted scheme forms, as an author writes them: `` `http://`, `https://` or `mailto:` ``. */
const ADMITTED_FORMS = (() => {
  const forms = Object.entries(ADMITTED_SCHEMES).map(([scheme, after]) => `\`${scheme}:${after}\``);
  return forms.length < 2 ? forms.join('') : `${forms.slice(0, -1).join(', ')} or ${forms[forms.length - 1]}`;
})();

/** The closing sentence of every refusal: the admitted set, as the fix to write. */
const ADMITTED_SET_SENTENCE =
  `Write an address that opens with ${ADMITTED_FORMS} (an \`http(s)://\` URL or a \`mailto:\` address), `
  + 'or an in-app path that starts with `/` or `./`, such as `/thanks`. A target that opens with `${…}` '
  + 'is checked when it is clicked, after interpolation.';

/** The closing sentence of every app navigation url refusal: its admitted set, as the fix to write. */
const NAV_URL_SET_SENTENCE =
  `Write an address that opens with ${ADMITTED_FORMS} (an \`http(s)://\` URL or a \`mailto:\` address), `
  + 'or an in-app path that starts with a single `/`, such as `/apps/crm/lead`.';

/**
 * One grammar's differences from the other: which forms it admits beyond the
 * scheme table and rooted paths, and the sentences its refusals end with.
 */
interface TargetGrammar {
  /** A target opening with `${` is left to the hop, which judges it after interpolation. */
  readonly templates: boolean;
  /** A `./` path is admitted. */
  readonly dotRelative: boolean;
  /** The closing sentence: the admitted set, as the fix to write. */
  readonly setSentence: string;
  /** What follows "a scheme a url target never opens." on a refused scheme. */
  readonly schemeRefusalTail: string;
  /** Why a tab, line feed or carriage return is refused: the sentence after the rule. */
  readonly parserDeletedWhy: string;
  /** The repair a bare relative target is told to write. */
  readonly bareRelativeFix: string;
  /**
   * An empty target, and one starting with a space or a control character,
   * get a sentence of their own. Without it both still refuse, by the
   * bare-relative sentence.
   */
  readonly namesEmptyAndLeading: boolean;
}

const ACTION_GRAMMAR: TargetGrammar = {
  templates: true,
  dotRelative: true,
  setSentence: ADMITTED_SET_SENTENCE,
  schemeRefusalTail: `Only ${ADMITTED_FORMS} are admitted, compared case-insensitively: \`javascript:\` and \`data:\` `
    + 'would run or render content inside the app, and every other scheme is refused here rather than '
    + 'at the click. ',
  parserDeletedWhy: 'The browser deletes those three characters before it reads an address, so they can hide what '
    + 'the target really opens with: `java`, a tab, then `script:` is read as `javascript:`. ',
  bareRelativeFix: 'Write the rooted in-app path, `/thanks`, or a `./` path. ',
  namesEmptyAndLeading: false,
};

const NAV_URL_GRAMMAR: TargetGrammar = {
  templates: false,
  dotRelative: false,
  setSentence: NAV_URL_SET_SENTENCE,
  schemeRefusalTail: `Only ${ADMITTED_FORMS} are admitted, compared case-insensitively, and every other scheme `
    + 'is refused here rather than at the click. ',
  parserDeletedWhy: 'The browser deletes those three characters before it reads an address, so the address it '
    + 'opens is not the one written. ',
  bareRelativeFix: 'Write the rooted in-app path, `/thanks`. ',
  namesEmptyAndLeading: true,
};

/**
 * A leading character the URL parser strips before it reads an address: a
 * space or any C0 control character (U+0000 to U+001F).
 */
const PARSER_STRIPPED_LEADING_RE = /^[\u0000-\u0020]/;

/**
 * Judge an authored navigation target against the admitted set.
 *
 * `subject` names the field as the author wrote it, and opens the refusal —
 * "A `type: 'url'` action's `target`". Returns the author-facing refusal, or
 * `undefined` when the target is admitted. Ordered so the most specific reason
 * is reported: a `java`-tab-`script:` target is told about the tab, not about
 * its scheme.
 */
export function navigationTargetRefusal(raw: string, subject: string): string | undefined {
  return judgeTarget(raw, subject, ACTION_GRAMMAR);
}

/**
 * Judge a `type: 'url'` app navigation entry's `url` against its admitted set:
 * an `http://` or `https://` URL, a `mailto:` address, or an in-app path that
 * starts with a single `/` (see the module comment for why a `./` path and a
 * `${` template are not in it).
 *
 * Module-internal to the package (not on the `ui` entry): `UrlNavItemSchema`
 * is its one mount, so every door that parses a navigation item (an app's
 * `navigation`, an area's, a package's navigation contribution) applies it.
 */
export function appNavUrlRefusal(raw: string, subject: string): string | undefined {
  return judgeTarget(raw, subject, NAV_URL_GRAMMAR);
}

function judgeTarget(raw: string, subject: string, grammar: TargetGrammar): string | undefined {
  const ADMITTED_SET_SENTENCE = grammar.setSentence;

  if (raw.startsWith('${')) {
    if (grammar.templates) return undefined;
    return `${subject} opens with \`\${\`, a template, and a navigation url is opened exactly as written. `
      + 'Nothing interpolates it, so the console would open the placeholder text itself. Write the address. '
      + ADMITTED_SET_SENTENCE;
  }

  if (PARSER_DELETED_RE.test(raw)) {
    return `${subject} must not contain a tab, line feed or carriage return. `
      + grammar.parserDeletedWhy
      + 'Percent-encode one that belongs in the address (`%09`, `%0A`, `%0D`). '
      + ADMITTED_SET_SENTENCE;
  }

  if (grammar.namesEmptyAndLeading && PARSER_STRIPPED_LEADING_RE.test(raw)) {
    return `${subject} starts with a space or a control character. `
      + 'The browser strips those before it reads an address, so what the entry opens is not what it '
      + 'starts with. Write the address with nothing before it. '
      + ADMITTED_SET_SENTENCE;
  }

  if (raw.startsWith('./')) {
    if (grammar.dotRelative) return undefined;
    return `${subject} opens with \`./\`, a path relative to whichever page the member is on. `
      + 'A navigation entry is shown on every page, so it would open a different address from each one. '
      + 'Write the rooted in-app path instead, such as `/apps/crm/lead`. '
      + ADMITTED_SET_SENTENCE;
  }

  if (raw.startsWith('/')) {
    if (raw[1] === '/') {
      return `${subject} opens with \`//\`, which is protocol-relative, not an in-app path. `
        + 'The browser reads `//example.com/x` as ANOTHER ORIGIN despite the leading slash. Use a single '
        + 'leading slash for an in-app path, or the full `https://` URL for a deliberate external link. '
        + ADMITTED_SET_SENTENCE;
    }
    if (raw[1] === '\\') {
      return `${subject} opens with \`/\` followed by a backslash, which the browser reads as \`//\`. `
        + 'So `/\\example.com` leaves the app exactly like the protocol-relative `//example.com`. Write an '
        + 'in-app path with forward slashes only. '
        + ADMITTED_SET_SENTENCE;
    }
    return undefined;
  }

  const scheme = SCHEME_RE.exec(raw)?.[1];
  if (scheme !== undefined) {
    const lower = scheme.toLowerCase();
    // Own keys only: an inherited member (`constructor`, `toString`, ...) names no admitted scheme.
    const after = Object.prototype.hasOwnProperty.call(ADMITTED_SCHEMES, lower) ? ADMITTED_SCHEMES[lower] : undefined;
    if (after === undefined) {
      return `${subject} opens with \`${scheme}:\`, a scheme a url target never opens. `
        + grammar.schemeRefusalTail
        + ADMITTED_SET_SENTENCE;
    }
    if (raw.slice(scheme.length + 1).startsWith(after)) return undefined;
    return `${subject} opens with \`${scheme}:\` but not \`${scheme}:${after}\`. `
      + `The \`${after}\` introduces the host, so \`${scheme}:example.com\` names no host and the runner `
      + `refuses it at the click. Write the full form, \`${scheme}:${after}example.com\`. `
      + ADMITTED_SET_SENTENCE;
  }

  if (raw === '' && grammar.namesEmptyAndLeading) {
    return `${subject} is empty. An entry with no address opens nothing. `
      + ADMITTED_SET_SENTENCE;
  }
  const leading = grammar.dotRelative ? '`/` or `./`' : '`/`';
  return `${subject} opens with neither an admitted scheme nor ${leading}. `
    + 'A bare relative target such as `thanks`, `../thanks`, `?tab=2` or `#top` is not one the runner '
    + 'opens. ' + grammar.bareRelativeFix
    + ADMITTED_SET_SENTENCE;
}
