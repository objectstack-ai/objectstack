/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * @object-ui/types/zod - ADR-0049 retirement tombstone helper, and its two
 * named-refusal siblings (handler keys, alias spellings)
 *
 * @module zod/tombstone
 * @packageDocumentation
 */

import { z } from 'zod';
import { RETIRED_KEY_UPGRADE_GUIDE_SENTENCE } from '@objectstack/spec/shared';

/**
 * Declare an ADR-0049 RETIREMENT TOMBSTONE: a key that stays declared but is
 * unwritable, so an authored value is REFUSED loudly instead of being silently
 * stripped the way an undeclared key would be (the convention `crud.zod.ts`
 * `confirm` established; objectui#5474's ruling records loud refusal as the
 * intended outcome).
 *
 * `guidance` is written ONCE and carried into BOTH author-facing channels:
 *
 *   1. `.describe()` — schema METADATA, which feeds generated JSON-Schema and
 *      the docs surface. This is where the text already lived.
 *   2. `z.never({ error })` — the parse-time ISSUE MESSAGE, which is what an
 *      author who trips the tombstone actually reads. Without it zod emits its
 *      own generic `"Invalid input: expected never, received string"`, which
 *      names WHICH key is wrong (via the issue path) but says nothing about why
 *      it was retired or what to write instead — so half of the loud refusal's
 *      payload was being dropped (objectui#6105). `DashboardConfigSchema.aria`
 *      (`complex.zod.ts`, `e7957ab87`) landed the spelling by hand first;
 *      this is that spelling as one shared mechanism.
 *
 * ONE argument feeding TWO channels is the point: the message an author reads
 * and the text generated docs publish cannot drift apart, because there is only
 * one string.
 *
 * ## What this deliberately does NOT change: the accept set
 *
 * `z.never({ error })` customises the MESSAGE only. The issue `code` stays
 * `invalid_type` and the issue `path` still names the key — exactly what a bare
 * `z.never()` reports — and `z.input` still types the key `never`, so `tsc`
 * refuses it at the authoring site before anything runs. Nothing that parsed
 * green parses red, or the reverse. Pinned member-by-member against the
 * pre-change readings in `../__tests__/static-table-narrow-surface.test.ts`.
 *
 * ## Not `@objectstack/spec`'s `retiredKey`
 *
 * The spec has a same-shaped helper (`shared/retired-key.ts`) for keys removed
 * from the SPEC, and it deliberately prefixes its describe text with
 * `[REMOVED] `. This one must not: these describe strings are already-published
 * metadata and stay byte-identical through this conversion. Same shape,
 * different describe contract — do not swap one for the other.
 *
 * Internal to this package's zod modules — deliberately NOT re-exported from
 * `index.zod.ts`, since nothing outside `@object-ui/types` declares these
 * schemas.
 */
export function retirementTombstone(guidance: string) {
  return z.never({ error: guidance }).optional().describe(guidance);
}

/**
 * Declare the console's OWN refusal for a key whose `@objectstack/spec`
 * tombstone AGED OUT (objectstack#25767, ADR-0087 one major on). A key the spec
 * retired at major N is a `retiredKey()` tombstone through N+1.x and leaves the
 * spec's shape at the next major's cut; from then on the spec's strict
 * container refuses it as an UNKNOWN key — `unrecognized_keys` at the
 * container's own path, naming the key and the protocol upgrade guide.
 *
 * A twin derived from that shape by reference (`specFieldsExcept(...)` over
 * `BaseSchema`, which is `.passthrough()`) inherits nothing under the name once
 * the tombstone is gone: a refusal the console gave at the key's own path for
 * two majors would turn into a silent KEEP. So the refusal moves to this side
 * as the console's own arm, in the posture `app.zod.ts`'s `mobileNavMode` and
 * `actions` set: {@link retirementTombstone}'s primitive, `invalid_type` at the
 * key's own path, one string feeding both channels. The guidance opens with the
 * sentence the spec answers the key with and the guide sentence the spec's
 * refusal carries — `RETIRED_KEY_UPGRADE_GUIDE_SENTENCE`, imported from
 * `@objectstack/spec/shared` rather than restated (ui's `check:spec-symbols`
 * refuses a hand-written declaration under a spec export's name); the mirrors'
 * import boundary (`../__tests__/imported-defaults-8317.test.ts`) admits the
 * read as a declared TEXT exception, a sentence being unable to write a value
 * into a parsed document — then says what happened to the key and where its
 * value went. The TS twin is `?: never`.
 *
 * ⛔ Asserts no spec behaviour that does not exist: the spec's tombstone text is
 * gone and is not restated; the unknown-key refusal is the only spec verdict
 * named. The other case keeps its rule — a key the twin NEVER refused gets no
 * hand-written refusal (`complex.ts` `DashboardComponentSchema`, `title`).
 *
 * @param container the noun the spec's refusal uses (`'app'`, `'dashboard'`)
 * @param def       the spec def and key as its ledger spelled it (`'App.version'`)
 * @param key       the member name, spelled into the lead sentence
 * @param retiredIn the spec version that retired the key (`'17.0.0'`)
 * @param remedy    where the value went — one or two sentences ending in `Delete the key.`
 */
export function agedOutSpecKeyRefusal(container: string, def: string, key: string, retiredIn: string, remedy: string) {
  const agedOutGuidance =
    `Unrecognized key(s) on this ${container}: \`${key}\`. ${RETIRED_KEY_UPGRADE_GUIDE_SENTENCE} `
    + `\`${def}\` was retired in @objectstack/spec ${retiredIn}, and its tombstone aged out of the spec's shape one `
    + 'major on (objectstack#25767, ADR-0087): the spec refuses the key as an unknown one, and this node — derived '
    + 'from that shape by reference over a `.passthrough()` base — refuses it by name here rather than keeping it in '
    + `silence. ${remedy}`;
  return retirementTombstone(agedOutGuidance);
}

/** How a handler key sits on the TypeScript face (objectui#6124, measured per key). */
export type HandlerKeyDisposition =
  /** A host-supplied function REACHES a renderer at runtime — the TS twin keeps its function type. */
  | 'runtime-slot'
  /** Nothing reads the key — the TS twin is a `?: never` tombstone. */
  | 'retired';

/**
 * Declare a NAMED REFUSAL ARM for an `on*` handler key (objectui#6124,
 * maintainer ruling 2026-08-30: Q2 → A with C).
 *
 * The mirrors declared 58 handler keys as `z.function()` — a declaration no
 * JSON document can satisfy on a JSON-authored vocabulary. Deleting them was
 * measured and refused: `BaseSchema` is `.passthrough()`, so an undeclared key
 * is not refused, it is KEPT, and `onClick` rides `SDUI_DOM_PASS_THROUGH_KEYS`
 * into the DOM listener slot where React throws at click. So the key stays
 * DECLARED and refuses BY NAME, in the shape #5099 landed for
 * `FieldConstraintsSchema.pattern.value` (`form.zod.ts`): a `z.custom`
 * predicate whose message names the key, says why JSON cannot author it, and
 * points at the spelling that runs — the node-type form PR #6498 established.
 *
 * The predicate refuses EVERYTHING, a live function included. The JSON face
 * has no function value, and the programmatic face reaches renderers through
 * the TypeScript interface and React props, never through `safeParse`; a
 * function that parsed green here was only ever the instrument's positive
 * control. That is the accept-set change objectui#6124's changeset declares.
 *
 * Same discipline as {@link retirementTombstone}: ONE string feeds BOTH
 * author-facing channels — the parse-time issue message and the `.describe()`
 * metadata — so they cannot drift apart. Deliberately NOT that helper: a
 * tombstone retires a key from the contract on both faces and reports
 * `invalid_type`; this arm reports `custom` (the #5099 code) and, for a
 * `'runtime-slot'` key, the TypeScript twin stays callable. The two are pinned
 * apart in `../__tests__/handler-keys-json-refusal-6124.test.ts`.
 *
 * @param key         the member name, spelled into the message so the issue is
 *                    addressed even when read without its path
 * @param disposition what the TypeScript twin does — see {@link HandlerKeyDisposition}
 * @param label       the human label the site carried before (`'Click handler'`),
 *                    kept as the message's lead so docs surfaces keep their noun
 * @param retirement  a `'retired'` key's own remedy — what replaced it, FROM →
 *                    TO, and what to do with the value — in place of the
 *                    node-type remedy. That remedy fits a handler whose
 *                    behaviour an author can declare as a node; a key retired
 *                    with a host-supplied save path is pointed at its
 *                    successor instead. Omitted, the message is unchanged. A
 *                    runtime slot takes none: its remedy is the node type.
 */
export function handlerKeyRefusal(key: string, disposition: HandlerKeyDisposition, label?: string, retirement?: string) {
  if (retirement !== undefined && disposition !== 'retired') {
    throw new Error(`handlerKeyRefusal('${key}'): a retirement remedy is for a 'retired' key, not a '${disposition}' one.`);
  }
  const what =
    disposition === 'runtime-slot'
      ? `\`${key}\` is a RUNTIME SLOT for a host-supplied function, not authorable metadata ` +
        '(objectui#6124): JSON has no function value, and no handler key consumes a declarative ' +
        'action object. A React host supplies it through the TypeScript interface / props, never ' +
        'through this validator, which refuses it by name.'
      : `\`${key}\` is RETIRED (objectui#6124, ADR-0049): JSON has no function value, and no ` +
        'renderer reads this key, so nothing could ever run it.';
  const remedy = retirement ??
    'Author behaviour as a NODE TYPE instead — e.g. { "type": "toast", ... } or an action:button ' +
    'node with a declared action, the spelling PR #6498 established.';
  const guidance = `${label ? `${label} — ` : ''}${what} ${remedy}`;
  return z.custom<never>(() => false, { error: guidance }).optional().describe(guidance);
}

/**
 * Declare a NAMED ALIAS REFUSAL ARM: a key that is a sibling SPELLING of a
 * declared member — never a member itself — kept declared and unwritable so an
 * authored value is refused by name and pointed at the canonical spelling,
 * instead of being STRIPPED in silence by a non-strict `z.object`
 * (objectui#7694, `domain:ui` PM ruling on objectui#7546: option A). The lead
 * sentence is the one `@objectstack/spec`'s `strictObject({ aliases })` answers
 * with, so an author meets the same remedy on both faces:
 *
 *     Unrecognized key(s) on this chart series: `chartType`. Did you mean
 *     `chartType` → `type`? …
 *
 * The third member of this file's family, and deliberately neither of the
 * other two by NAME — while sharing {@link retirementTombstone}'s PRIMITIVE:
 *
 *   - not {@link retirementTombstone} by name: that helper's guidance is a
 *     MIGRATION NOTE for a key the contract is withdrawing (ADR-0049), while an
 *     alias arm's guidance has to carry the canonical spelling instead.
 *     ⚠️ What separates the two is NOT declaration history. Measured on this
 *     tree: `MenuItemSchema.type` (`overlay.zod.ts:196`, objectui#6523) is a
 *     `retirementTombstone` whose own guidance reads "`type` ('separator' or
 *     'label') was an undeclared spelling two renderers used to read and is now
 *     a declared refusal, not a strip", and `overlay.ts:458-464` states it
 *     again ("a spelling the type never declared"). A never-declared,
 *     renderer-read spelling turned into a named refusal pointing at the
 *     canonical key therefore ALREADY had a precedent in this package, and it
 *     was filed under `retirementTombstone`.
 *     What is new here is the MESSAGE: this helper composes the lead sentence
 *     `@objectstack/spec`'s `strictObject({ aliases })` answers with, so one
 *     remedy meets the author on both faces. Same `z.never` primitive, same
 *     `invalid_type` code, a three-line composer — a VOCABULARY, not a shape.
 *   - not {@link handlerKeyRefusal}: that says why JSON cannot author a
 *     function-valued key; an alias has a perfectly authorable value under the
 *     other name. And not its `z.custom` primitive either — measured:
 *     `z.toJSONSchema` THROWS on a `z.custom` arm ("Custom types cannot be
 *     represented in JSON Schema") and represents a `z.never` arm as
 *     `{ not: {} }` carrying the description. `z.toJSONSchema(ChartDataSeriesSchema)`
 *     succeeded before the first alias arm landed and goes on succeeding.
 *   - not a FOLD (`.overwrite()`, the shape `foldChartXAxisAlias` takes in
 *     `data-display.zod.ts`): a fold is only honest where the canonical key is
 *     the READER's first limb, so "canonical wins when both are written" restates
 *     a precedence already running. Where the reader takes the ALIAS first, a
 *     fold would let it overwrite the canonical key; the refusal is the shape
 *     there (objectui#7113's precedence rule, not inverted).
 *
 * Same discipline as its siblings: ONE string feeds BOTH author-facing
 * channels — the parse-time issue message and the `.describe()` metadata — so
 * they cannot drift apart. The issue `code` is `invalid_type` at the key's own
 * path, `z.input` is `undefined`, so the TypeScript twin is a `?: never`
 * tombstone and the pair does not drift in `zod-mirror-parity.test.ts`.
 * Pinned in `../__tests__/chart-series-chart-type-alias-refusal-7694.test.ts`.
 *
 * @param alias     the refused spelling, spelled into the message so the issue
 *                  is addressed even when read without its path
 * @param canonical the declared member the author meant
 * @param surface   the object being authored, phrased as the spec phrases it
 *                  (`'this chart series'`)
 * @param detail    the site's own reason and remedy — why the alias is not a
 *                  member HERE, and what to write instead
 */
export function aliasKeyRefusal(alias: string, canonical: string, surface: string, detail: string) {
  const guidance =
    `Unrecognized key(s) on ${surface}: \`${alias}\`. Did you mean \`${alias}\` → \`${canonical}\`? ${detail}`;
  return z.never({ error: guidance }).optional().describe(guidance);
}

/**
 * Declare a RETIRED NODE TYPE arm: a component `type` literal the vocabulary no
 * longer serves, kept in the discriminated union ONLY so an authored document
 * naming it is refused BY NAME and pointed at the surviving spelling
 * (objectui#8802, maintainer ruling 2026-09-09).
 *
 * ## Why an arm rather than a deletion — and why that is not the passthrough rule
 *
 * The family's other three retirements in that batch (`gantt` objectui#8008,
 * `kanban-ui` / `kanban-enhanced` objectui#8257) are registration-only: no
 * schema face ever declared them, so unregistering IS the retirement. This
 * helper exists for the fourth case, where a face DID declare the literal.
 *
 * ⚠️ Two different mechanisms, and conflating them is how a retirement ships as
 * a silent accept:
 *
 *   - a dropped MEMBER key is KEPT, not refused — {@link retirementTombstone}'s
 *     whole reason, because `BaseSchemaCore` ends `.passthrough()`;
 *   - a dropped TYPE LITERAL on a DISCRIMINATED union IS refused, because
 *     `AnyComponentSchema` selects one arm from the authored literal and an
 *     unclaimed literal matches none.
 *
 * ⇒ Deleting the arm would already refuse. What it would NOT do is say why, or
 * what to write instead: the union answers a missed discriminator with its own
 * `Invalid input`, naming no remedy. Measured on zod 4.4.3: an arm carrying the
 * literal plus a failing check reports `custom` at `path: ['type']` with this
 * guidance, while the same document against a union without the arm reports
 * `invalid_union` / "No matching discriminator" and nothing else.
 *
 * ⛔ Not {@link retirementTombstone}: that helper's `z.never()` sits at a MEMBER
 * position inside an arm. A discriminated union needs the arm itself to claim
 * the literal (`propValues`), so the refusal has to be a check on the object,
 * not a member type.
 *
 * Same discipline as its three siblings in this file: ONE string feeds BOTH
 * author-facing channels — the parse-time issue message and the `.describe()`
 * metadata — so they cannot drift apart.
 *
 * @param type     the retired literal, spelled into the message so the issue is
 *                 addressed even when read without its path
 * @param guidance why it retired and what to author instead
 */
export function retiredNodeType(type: string, guidance: string) {
  const text = `\`${type}\` is a RETIRED node type (ADR-0049). ${guidance}`;
  return z
    .object({ type: z.literal(type) })
    .catchall(z.unknown())
    .check((ctx) => {
      ctx.issues.push({ code: 'custom', message: text, input: ctx.value, path: ['type'] });
    })
    .describe(text);
}

/**
 * The guidance for a DURATION KEY RENAMED so its name carries its unit
 * (objectstack#25762, maintainer decision E of the objectui → objectstack merge,
 * objectstack#25677). After the merge, `@objectstack/spec`'s
 * `check:duration-unit-keys` judges this package's mirrors too, and it refuses a
 * numeric key whose unit lives only in its `.describe()` prose — the
 * `timeout: 300` that reads as either milliseconds or seconds. objectstack
 * renamed its own population the same way (objectstack#15679 / objectstack#15680:
 * `…Ms` / `…Seconds`, the unit the describe already stated). Feed the ONE string
 * to a {@link retirementTombstone} under the old spelling, beside the renamed key:
 *
 * ```ts
 * durationMs: z.number().optional().describe('Auto-dismiss duration (ms)'),
 * duration: retirementTombstone(durationKeyRenamedGuidance('duration', 'durationMs', 'milliseconds')),
 * ```
 *
 * It is ADR-0087's rename-with-refusal shape adapted to this package: the old
 * key stays DECLARED and refuses by name, pointing at the new one, so an author
 * who still writes it is told what to write instead rather than having the value
 * kept unread by `.passthrough()`. objectui keeps no conversion registry (the
 * ADR-0087 D2 table lives in `@objectstack/spec`), so the refusal plus the
 * changeset's FROM → TO table is the conversion. Only the key moves; the value
 * and its unit are unchanged, and the guidance says so.
 *
 * @param retired the spelling an author may still write
 * @param renamed the unit-carrying spelling that replaces it
 * @param unit    the unit both spellings carry, spelled out in words
 */
export function durationKeyRenamedGuidance(
  retired: string,
  renamed: string,
  unit: 'milliseconds' | 'seconds',
): string {
  return `RENAMED (objectstack#25762, ADR-0087) — \`${retired}\` is now \`${renamed}\`: a duration carries `
    + 'its unit in its key name, never only in its description. '
    + `Rename the key to \`${renamed}\`; the value (${unit}) is unchanged.`;
}

/**
 * The guidance for a node whose renderer reads NEITHER content channel
 * (objectui#9256, family D; the E3 residual moved there by the maintainer's
 * ruling on objectui#8284, Q2 A). Feed the ONE string to both members, each a
 * {@link retirementTombstone}:
 *
 * ```ts
 * const OBJECT_GRID_NEITHER_CHANNEL = neitherContentChannelGuidance('object-grid', route, renders);
 * BaseSchema.extend({
 *   …,
 *   body: retirementTombstone(OBJECT_GRID_NEITHER_CHANNEL),
 *   children: retirementTombstone(OBJECT_GRID_NEITHER_CHANNEL),
 * })
 * ```
 *
 * Each key stays a MEMBER, so the parity ratchet's key sets stay equal against
 * the TypeScript twin's `?: never` pair, and the refusal is BY NAME at the key's
 * own path with code `invalid_type`. It returns a string rather than the two
 * members to spread, on purpose: a computed spread is a shape
 * `scripts/check-handler-key-read-sites.mjs` cannot follow, and that gate stops
 * judging an arm whose member set it cannot resolve.
 *
 * Why `body` is restated although `BaseSchema` already refuses it
 * (objectui#6771): that refusal names `children` as the remedy, and on these
 * nodes `children` is dead too. The string names what the node renders instead.
 *
 * @param node    the registered `type`, spelled into the message
 * @param route   how the node reaches the component that reads it, so the
 *                reader can re-derive the measurement
 * @param renders what the node renders instead of a child list
 */
export function neitherContentChannelGuidance(node: string, route: string, renders: string): string {
  return 'REFUSED (objectui#9256, ADR-0049) — `' + node + '` reads NEITHER content channel: measured with the '
    + 'TypeScript type checker over one program per workspace package on a BUILT tree, no renderer read '
    + 'consumes `body` or `children` for this node — ' + route + ' — and `SchemaRenderer` strips both out '
    + 'of the props bag it spreads. An authored value therefore rendered NOTHING — no render-time error '
    + 'or warning and no element; only the parser tier\'s `not-a-container` warning (objectui#9910) '
    + 'noticed it. What it renders instead: ' + renders + '.';
}
