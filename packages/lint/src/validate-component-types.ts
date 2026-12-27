// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0078] The page-component TYPE gate — the author-time rejection the open
 * `type` union never had (commit 225e7690f, riding the #12183 ruling of 2026-08-26).
 *
 * ## What was missing
 *
 * `PageComponentSchema.type` is `z.union([PageComponentType, z.string()])`, so
 * an arbitrary string parses. The open arm is deliberate and load-bearing —
 * see `component-type-vocabulary.ts` for the measured inventory of what a
 * union collapse would break — but it also swallowed the spec's OWN
 * namespaces: `global:serch` parsed as happily as `global:search`, every
 * authoring command validated it clean, and the console drew the literal
 * "Component Placeholder" scaffold in front of an end user. The origin card
 * measured that in a real browser: two published pages whose entire content
 * was placeholder, with zero diagnostics anywhere on the authoring path.
 *
 * ## What this rule does
 *
 * One namespace-shaped judgment per authored component node: a `type` inside a
 * namespace the enum itself populates (derived, never restated) must be a type
 * the spec answers for — an enum member, a `ComponentPropsMap` row (which
 * carries the measured string-arm registrations, including the tombstoned
 * `element:filter` / `element:form`), or a `STRING_ARM_REGISTERED_TYPES`
 * ledger entry. Anything else is refused with `severity: 'error'` and the
 * closest declared spellings.
 *
 * Types OUTSIDE the reserved namespaces are never refused — plugin widgets
 * (`mcp:connect-agent`), kebab SDUI blocks (`flex`, `object-chart`,
 * `page-header`), dot shapes (`custom.widget`) all keep the open-arm contract.
 * This rule closes nothing the extension story declares open; it closes the
 * spec's own vocabulary, which nothing ever declared open — it was merely
 * unchecked.
 *
 * ## The NEAR-MISS arm: a warning on a name without a namespace (#43572)
 *
 * `object-metirc` is in the open arm, so nothing may refuse it, and it is also
 * one slip away from `object-metric`: saved and published, every user of the
 * page met a hole where the metric belongs. So a type WITHOUT a namespace that
 * no known list carries and that {@link isNearMiss} reads as a slip of a known
 * one draws a `warning` naming that one. A name that resembles nothing known is
 * a custom component and stays silent, and so does every namespaced name.
 *
 * The known names are the SDUI component manifest's (`ctx.sduiManifest`), which
 * is what the served console registers for authors; the spec's own list holds
 * only a few of the names without a namespace. With no manifest the arm says
 * nothing: a name cannot be called unknown against a list nobody handed over.
 *
 * The measure is strict on short names because short real names sit close
 * together (`card` / `mark`, `tabs` / `table`): below
 * {@link NEAR_MISS_MIN_LENGTH} characters only a swap of two adjacent letters
 * or a case or separator difference counts. Two tests hold the number of false
 * warnings at zero: the one beside this file over the shipped manifest's names,
 * and `blockTypeNearMiss.registeredNames.test.ts` in `ui/packages/app-shell`
 * over every name without a namespace that the repository registers.
 *
 * ## Why `error` from birth (contrast #5068's warning-first)
 *
 * The props gate launched advisory because the live corpus VIOLATED the
 * declarations it enforced. This rule's live corpus is clean, measured before
 * severity was chosen: across `examples/**` and `packages/**` page sources the
 * only reserved-namespace strings outside the accept set are conversion-fixture
 * stand-ins (`record:detail`, `record:list`, `element:custom` in
 * `conversions/registry.ts` — replayed by the conversion harness, never fed to
 * the authoring commands) and the ledgered `record:line_items`. An error gate
 * with zero live findings breaks no one and refuses the next `global:serch` at
 * the door instead of in front of a user.
 *
 * ## The EXACT-name arm: a retired type, reported with the spec's own words
 *
 * A type the vocabulary RETIRED is `isKnownComponentType` — deliberately, so
 * the kept `ComponentPropsMap` row keeps carrying the prescription at the props
 * door — and it was therefore the one reserved-namespace string this rule
 * walked past in silence, while `PageComponentSchema.type` refuses it by name
 * at the parse. Lint saying "the stack is fine" about a name the parser then
 * refuses is the declared-not-enforced shape inverted: the author's EARLIEST
 * feedback channel was the one that stayed quiet. So the arm below reports it,
 * and the reported text is `RETIRED_PAGE_COMPONENT_TYPES`'s own entry, quoted
 * to its head ({@link retiredTypeHead}, [#22161]: one verdict line) — cut,
 * never re-authored, so this file cannot drift from the enum error map and the
 * kept props row that carry the whole string. The pin is that the verdict
 * opens with a prefix of the map's entry (`validate-component-types.test.ts`),
 * which is also what makes a member retired tomorrow arrive here already
 * covered.
 *
 * ⛔ `isKnownComponentType` is NOT the seam for this. Flipping it would MOVE
 * the refusal out of the props door instead of ADDING a report here, and would
 * strip the retired row of the dispatch that makes its prescription reachable.
 *
 * ### Why the arm runs BEFORE the namespace guard
 *
 * `RESERVED_COMPONENT_TYPE_NAMESPACES` is derived from the enum, and a
 * retirement can take the namespace out with the member: `user:profile` was the
 * `user:` namespace's ONLY member, so since its removal
 * `hasReservedComponentNamespace('user:profile')` is `false` — measured, not
 * assumed — and a retired-type check placed after that guard would report the
 * two elements and stay silent on exactly the member that has been refused
 * longest. Retirement is an EXACT-name fact and needs no namespace claim to be
 * true, so it is judged first. The guard keeps its own job unchanged for every
 * other string: what is outside a reserved namespace and not retired is the
 * open arm's declared story and stays untouched.
 *
 * The corpus this arm landed on was measured the way severity was: zero
 * authored instances of any retirement-map member across the in-repo page
 * sources (`examples/**`, `packages/platform-objects/src/pages/**`), with live
 * types as the lit control in the same query. Every in-tree occurrence of a
 * retired name is the map itself, a tombstone prescription, conversion or
 * migration registry data, a test, or prose. ⚠️ That reading covers authored
 * config-file metadata only, not stored tenant rows. The rule runs on the
 * runtime save door too (the ruling of record on #23388): a stored row is
 * judged on its next save, never on load.
 */

import {
  hasReservedComponentNamespace,
  isKnownComponentType,
  KNOWN_COMPONENT_TYPE_CANDIDATES,
  RETIRED_PAGE_COMPONENT_TYPES,
} from '@objectstack/spec/ui';
import { findClosestMatches, formatSuggestion, levenshteinDistance } from '@objectstack/spec/shared';
import type { UserTextParams } from './finding-user-text.js';
import { walkPageComponents, type AnyRec } from './page-walk.js';
import { recordsOf } from './object-graph.js';

/**
 * A component `type` the platform does not know: an `error` inside a
 * spec-reserved namespace, a `warning` on a name without a namespace that is a
 * near miss of a known one.
 */
export const COMPONENT_TYPE_UNKNOWN = 'component-type-unknown';

export interface ComponentTypeFinding {
  severity: 'error' | 'warning';
  /** Diagnostic rule id. */
  rule: string;
  /** Human-readable location, e.g. `page "app_launcher" · global:serch`. */
  where: string;
  /** Config path, e.g. `pages[0].regions[1].components[0].type`. */
  path: string;
  /** What is wrong. */
  message: string;
  /** How to fix it. */
  hint: string;
  /**
   * What the finding's user sentence interpolates; the sentence is
   * `validate-component-types.user-text.ts`'s. The near-miss warning alone
   * carries it: it is the one finding of this rule a save returns as advice.
   */
  userTextParams?: UserTextParams;
}

function isRec(v: unknown): v is AnyRec {
  return !!v && typeof v === 'object' && !Array.isArray(v);
}

function strName(v: unknown): string | undefined {
  return typeof v === 'string' && v.length > 0 ? v : undefined;
}

/**
 * [#22161] A retired type's prescription, cut to its HEAD — the clause before
 * its first ` — ` (`\`element:filter\` was removed in @objectstack/spec 17
 * (ADR-0049)`, `\`user:profile\` is not a page-placeable element`), else its
 * first sentence, else the whole entry. It cuts and never rewrites, so the
 * verdict is still a prefix of `RETIRED_PAGE_COMPONENT_TYPES`' own text and no
 * second copy of the guidance exists; the whole prescription is what the parse
 * door (`PageComponentSchema.type`) answers the same name with.
 */
export function retiredTypeHead(prescription: string): string {
  const dash = prescription.indexOf(' — ');
  if (dash > 0) return prescription.slice(0, dash);
  const stop = prescription.indexOf('. ');
  return stop > 0 ? prescription.slice(0, stop) : prescription.replace(/\.$/, '');
}

/**
 * [#22161] A retired type's REMEDY, cut from its prescription for the `fix:`
 * line: the sentence that says what to do — every entry has one that opens
 * "delete the …" (`Delete the \`element:form\` component and use the
 * object-bound \`object-form\` block instead`) — up to its end, and up to its
 * first ` — ` as well when the whole sentence would run past 200 characters.
 * Like {@link retiredTypeHead} it cuts and never rewrites (the first letter is
 * capitalised, nothing else), so the `fix:` line is a piece of
 * `RETIRED_PAGE_COMPONENT_TYPES`' own text and no second copy of the guidance
 * exists. It replaces a hint that said "Apply the prescription above" after
 * the verdict had been cut to the prescription's head. An entry with no such
 * sentence gets the one remedy every retirement shares.
 */
export function retiredTypeRemedy(prescription: string): string {
  const at = prescription.search(/\bdelete the /i);
  if (at < 0) return 'Delete the component node: the type is retired and the parse refuses it by name';
  let remedy = prescription.slice(at);
  const stop = remedy.indexOf('. ');
  remedy = stop >= 0 ? remedy.slice(0, stop) : remedy.replace(/\.$/, '');
  if (remedy.length > 200) {
    const dash = remedy.indexOf(' — ');
    if (dash > 0) remedy = remedy.slice(0, dash);
  }
  return remedy.charAt(0).toUpperCase() + remedy.slice(1);
}

/** A shorter swap is another word (`dt` / `td`). */
const NEAR_MISS_SWAP_MIN_LENGTH = 4;

/** Below this many characters, two edits is another word: only a swap or a case or separator slip counts. */
const NEAR_MISS_MIN_LENGTH = 8;

/** A differing part at least this long may hold two edits; a shorter one (`object-tile` / `object-tree`) one. */
const NEAR_MISS_TWO_EDIT_LENGTH = 5;

/** Case and the dash, space and underscore spellings of a separator are never what tells two names apart. */
const foldName = (name: string): string => name.toLowerCase().replace(/[\s_]/g, '-');

/** Are the two one swap of two adjacent letters apart (`metirc` / `metric`)? */
function isAdjacentSwap(a: string, b: string): boolean {
  if (a.length !== b.length || a.length < NEAR_MISS_SWAP_MIN_LENGTH) return false;
  let i = 0;
  while (i < a.length && a[i] === b[i]) i++;
  return a[i] === b[i + 1] && a[i + 1] === b[i] && a.slice(i + 2) === b.slice(i + 2);
}

/** The dash-separated parts of two names that differ, the parts they share at either end left out. */
function differingParts(a: string, b: string): [string, string] {
  const [x, y] = [a.split('-'), b.split('-')];
  while (x.length > 1 && y.length > 1 && x[0] === y[0]) { x.shift(); y.shift(); }
  while (x.length > 1 && y.length > 1 && x[x.length - 1] === y[y.length - 1]) { x.pop(); y.pop(); }
  return [x.join('-'), y.join('-')];
}

/**
 * Is `type` a slip of the known name `known`: a case or separator difference, a
 * swap of two adjacent letters, or — for a name long enough that the slip is
 * not another word — at most two edits. The edits are allowed for by the part
 * that differs, so the shared `object-` prefix of a block family does not make
 * two short words behind it look alike.
 */
export function isNearMiss(type: string, known: string): boolean {
  const [a, b] = [foldName(type), foldName(known)];
  if (a === b || isAdjacentSwap(a, b)) return true;
  if (a.length < NEAR_MISS_MIN_LENGTH) return false;
  const [x, y] = differingParts(a, b);
  return levenshteinDistance(a, b) <= (Math.min(x.length, y.length) >= NEAR_MISS_TWO_EDIT_LENGTH ? 2 : 1);
}

/** The names without a namespace an SDUI component manifest carries; none when no usable manifest is given. */
function manifestNamesWithoutNamespace(sduiManifest: unknown): string[] {
  if (!isRec(sduiManifest) || !isRec(sduiManifest.components)) return [];
  return Object.keys(sduiManifest.components).filter((name) => !name.includes(':'));
}

/** What the author calls a block: its own title, label or id, the first that is plain text. */
export function blockName(component: AnyRec): string | undefined {
  const props = isRec(component.properties) ? component.properties : {};
  return [props.title, props.label, component.label, component.id].map(strName).find((v) => v?.trim());
}

/**
 * `sduiManifest` is the host's SDUI component manifest
 * (`AuthoringRuleContext.sduiManifest`). Only the near-miss warning reads it.
 */
export function validateComponentTypes(stack: AnyRec, sduiManifest?: unknown): ComponentTypeFinding[] {
  const findings: ComponentTypeFinding[] = [];
  if (!isRec(stack)) return findings;
  const known = manifestNamesWithoutNamespace(sduiManifest);

  const pages = recordsOf(stack.pages);
  for (let pi = 0; pi < pages.length; pi++) {
    const page = pages[pi];
    if (!isRec(page)) continue;
    const pageName = strName(page.name) ?? `#${pi}`;

    for (const { component, path } of walkPageComponents(page, `pages[${pi}]`)) {
      const type = strName(component.type);
      if (!type) continue;

      // EXACT-name arm, judged before the namespace guard (header: `user:`
      // stopped being a reserved namespace when its only member was retired).
      // The message QUOTES the map's entry — cut to its head, never re-authored.
      const prescription = RETIRED_PAGE_COMPONENT_TYPES.get(type);
      if (prescription !== undefined) {
        findings.push({
          severity: 'error',
          rule: COMPONENT_TYPE_UNKNOWN,
          where: `page "${pageName}" · ${type}`,
          path: `${path}.type`,
          message: `${retiredTypeHead(prescription)}, so the parse refuses this node by name (\`os validate\` prints the prescription)`,
          // [#22161] The remedy itself, cut from the same entry ("above" pointed
          // at the prescription the verdict no longer quotes).
          hint: retiredTypeRemedy(prescription),
        });
        continue;
      }

      if (isKnownComponentType(type)) continue;
      if (!hasReservedComponentNamespace(type)) {
        // The open arm's half: never refused, and warned about only on a near miss.
        if (type.includes(':') || known.includes(type)) continue;
        const near = known.filter((name) => isNearMiss(type, name));
        const nearest = findClosestMatches(type, near, Number.POSITIVE_INFINITY, 1)[0];
        if (nearest === undefined) continue;
        const named = blockName(component);
        findings.push({
          severity: 'warning',
          rule: COMPONENT_TYPE_UNKNOWN,
          where: `page "${pageName}" · ${named === undefined ? '' : `block "${named}" · `}${type}`,
          path: `${path}.type`,
          message:
            `\`${type}\` is not a component the console knows, so the page shows a notice in its place. ` +
            `Did you mean '${nearest}'?`,
          hint:
            `Rename \`${type}\` → \`${nearest}\`. For a component your own plugin registers, a name with a ` +
            `namespace (e.g. \`my-plugin:${type}\`) is never compared`,
          userTextParams: {
            page: strName(page.label)?.trim() ? strName(page.label)! : pageName,
            block: named ?? '',
            type,
            suggestion: nearest,
          },
        });
        continue;
      }

      const suggestions = findClosestMatches(type, KNOWN_COMPONENT_TYPE_CANDIDATES);
      const suggestion = formatSuggestion(suggestions);
      findings.push({
        severity: 'error',
        rule: COMPONENT_TYPE_UNKNOWN,
        where: `page "${pageName}" · ${type}`,
        path: `${path}.type`,
        // [#22161] One verdict sentence; why a reserved namespace is closed
        // while the open arm stays open is the id's `os explain` entry.
        message:
          `\`${type}\` is not a declared type of the reserved \`${type.slice(0, type.indexOf(':'))}:\` ` +
          'namespace, so the page draws a placeholder in its place.' +
          (suggestion ? ` ${suggestion}` : ''),
        // [#22161] One line; why a custom component needs its own namespace is
        // the explanation's.
        hint: suggestions.length
          ? `Rename \`${type}\` → \`${suggestions[0]}\`.`
          : `Use a declared component type, or — for a custom component registered by your own plugin — ` +
            `give it its own namespace (e.g. \`my-plugin:${type.slice(type.indexOf(':') + 1)}\`)`,
      });
    }
  }

  return findings;
}
