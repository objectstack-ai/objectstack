// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0106 D1] The second half of "remove an unreadable field WHOLE": the
 * field's REFERENCES elsewhere in the served object document.
 *
 * {@link applyObjectSchemaMask} deletes a denied field's entry from `fields`.
 * That alone is not D1's promise — "a field the caller cannot read does not
 * exist for that caller, on any plane" — because an object schema names its
 * fields in many more places than the `fields` map: object-level rule entries
 * (`validations`, `indexes`, `activityMilestones`), role pointers
 * (`nameField`, `stageField`, …), name lists (`highlightFields`, …),
 * expressions (`titleFormat`, field-group `visibleWhen`, …), and the
 * definitions of the fields that STAY (`lookupAutofill`, `dependsOn`, the
 * formula `expression`, `visibleWhen` / `readonlyWhen` / `requiredWhen`, …).
 * This module removes those references, for the one caller being served.
 *
 * ## The four dispositions
 *
 * Every position is classified once, in the two tables below, by what a
 * reference there MEANS — so the disposition is the one that keeps the served
 * document truthful for a caller who cannot see the field:
 *
 * | Position kind | What a reference to a denied field does |
 * |---|---|
 * | **pointer** (a string naming one field) | the key is deleted — the role falls back to its default, derived from the fields the caller IS served |
 * | **name list** (`string[]`, or object entries where the spec admits them) | the entry is filtered out — an object entry when ANY facet reads the field (a list column's own `field`, its `prefix.field`, its `summary.field`); an emptied list is deleted |
 * | **expression** (CEL / template / filter) | the key is deleted — the caller cannot evaluate it meaningfully (the denied value is stripped from every record it reads), and the platform still evaluates the stored one server-side |
 * | **rule entry** (`validations[i]`, `indexes[i]`, …) | the entry is dropped — a rule over a field the caller cannot read is server policy the caller cannot evaluate, and its text describes the field |
 *
 * A position that names fields of ANOTHER object (`lookupColumns`,
 * `displayField`, `summaryOperations`, …) is kept as is: those names are
 * governed by that object's own projection, and filtering them against THIS
 * object's denied set would delete unrelated columns that merely share a name.
 * The child FK's inline master-detail grid keys (`inlineColumns`,
 * `inlineAmountField`) are NOT such a position: declared on the child's own
 * `master_detail` field, they name the child's own columns, so they are
 * scrubbed against this object. @objectstack/spec 19.1.0 retired both (#41414:
 * the placing group's `formColumns` / `amountField` below carry them now, and
 * the ADR-0087 conversion moves a stored value there); they stay classified so
 * a body that still carries one is scrubbed, not dropped whole.
 *
 * An action param's `field` under `objectOverride` is the one such position
 * that is still JUDGED rather than kept: it is a field of the object the
 * override names, so it is read against the caller's readable set on THAT
 * object ({@link MaskScope.related}), and the action is dropped when the field
 * is not in it — or when that set could not be determined (fail closed). It is
 * not a reference to this object's fields (see {@link actionParamReadsDenied}).
 *
 * A placing field group's table keys (`tableColumns`, `formColumns`,
 * `amountField`; #41414) are judged the same way: they name fields of the CHILD
 * the group places, so each name — and each child field a `formColumns` entry
 * computes from or predicates on — is read against the caller's readable set on
 * the child, failing closed when that set is unknown (see
 * {@link scrubPlacedTableKeys}). A key emptied that way is deleted, and the
 * table falls back to what the list's tab draws: the `columns` of the
 * parent's `relatedLists` entry, else the child's derived columns.
 *
 * A `relatedLists` entry's `columns` are judged the same way, on the child the
 * entry's `list` names, failing closed (see {@link relatedListEntries}): since
 * `relatedListColumns` retired from the relationship field in
 * @objectstack/spec 19.1.0 (#41415), the parent's entry — and, folded onto it,
 * an object extension's list placement — is where a list's columns are
 * written, and column names a caller can't read stay withheld, as before.
 *
 * ## Fail-safe by construction
 *
 * A key neither table classifies is treated as an expression: it is served
 * unless it mentions a denied name, and deleted if it does. A new spec key
 * therefore over-masks rather than leaks until it is classified, and
 * `object-schema-fls-references.test.ts` pins both tables against the live
 * `ObjectSchema` / `FieldSchema` shapes so a new key is classified on the day
 * it lands.
 *
 * "Mentions" is an identifier-token test, not a substring test: a string
 * mentions `score` when one of its `[A-Za-z_][A-Za-z0-9_]*` tokens IS
 * `score` — so `record.score > 0` and `{score}` do, while `score_band`
 * and `Score` do not. In a classified position an object KEY is a reference
 * only where keys ARE field names — a `FilterCondition` (`relatedListFilter`,
 * a list view's `filter`), a `lifecycle` `onlyWhen` map, an action's `patch`;
 * elsewhere a key is a schema word, so a denied field called `type` or
 * `source` does not cost the caller every rule or every CEL envelope. The
 * unclassified path tests every key.
 *
 * ## Accepted limitations
 *
 * - A string LITERAL equal to a denied name in a classified position — a
 *   `defaultValue`, a filter comparand, a quoted CEL string — reads as a
 *   reference, so the position is deleted (over-masking, never a leak).
 * - A composite identifier (`score_positive`) is one token and is not
 *   matched, even where an author meant it to evoke the field.
 * - A list view or action that reads a denied field anywhere outside its
 *   column lists (a nested `kanban.groupByField`, a sort, a param) is dropped
 *   whole rather than partially rewritten. An action's handler is not such a
 *   position ({@link ACTION_SCRIPT_KEYS}), and neither are the holes of the
 *   sentences the handler says ({@link ACTION_SENTENCE_POSITIONS}).
 * - An action param whose `name` equals a denied field drops the action,
 *   although a param name is a request-body key rather than a field. It is
 *   kept a reference on purpose: it defaults to the param's `field`, and the
 *   body key it names is commonly the field the action writes. Under
 *   `objectOverride` a `name` that restates `field` is that field — a field of
 *   the other object, judged there; an explicit `name` that differs from
 *   `field` is a body key whose owner nothing here can verify, so it keeps
 *   this reading. So does `field` itself when `defaultFromRow` seeds the
 *   param from THIS object's row, which reads it here too.
 * - A name, pointer or field-keyed key is matched on its root segment as
 *   well as whole, so a dotted path through a denied lookup (`owner.city`
 *   with `owner` denied) is a reference to it.
 * - A `fieldGroups[].key` is a group name, not a field reference — the
 *   readable fields join a group through the group's own `fields` list or
 *   their own `group: <key>` — so a group keyed like a denied field is served;
 *   dropping it would regroup fields the caller IS entitled to. The `fields`
 *   list is a name list: a denied name is filtered out of it, and the readable
 *   names keep their place and order. A `listViews` key, by contrast, is the view's whole
 *   identity and nothing else points at it, so a view keyed like a denied field
 *   is dropped.
 *
 * Total: a cyclic document terminates (the reference walk guards its path),
 * and every table is finite, so no input overflows the stack by recursion
 * through the tables.
 *
 * Pure and non-mutating: the input is the shared cache's single full copy
 * (ADR-0106 D3), so every changed branch is a fresh object and every unchanged
 * branch is the same reference.
 */

import { celRootMemberReads, proseRootMemberReads, UNNAMED_MEMBER } from './cel-root-member-reads.js';

/** A scrubber's answer meaning "delete this key / drop this entry". */
const REMOVE: unique symbol = Symbol('remove');
type Scrubbed = unknown | typeof REMOVE;

/**
 * What a scrub needs beyond THIS object's denied set: the document's own object
 * name, and the caller's readable field set on each OTHER object an action
 * param reads through `objectOverride`. Only the action-param reading consults
 * it; every other scrub ignores it.
 */
export interface MaskScope {
    /** The served document's `name` — an `objectOverride` naming it is this object. */
    readonly objectName?: string;
    /**
     * The caller's readable fields on another object, by name. `undefined`, or
     * an object missing from the map, means the set could not be determined —
     * a param reading that object then drops its action (fail closed).
     */
    readonly related: ReadonlyMap<string, ReadonlySet<string> | undefined>;
}

/** No related object resolved: every `objectOverride` read fails closed. */
const NO_RELATED: MaskScope = { related: new Map() };

type Scrub = (value: unknown, denied: ReadonlySet<string>, scope?: MaskScope) => Scrubbed;

const IDENTIFIER = /[A-Za-z_][A-Za-z0-9_]*/g;

/** Does this string carry a denied name as an identifier token? */
function stringMentions(text: string, denied: ReadonlySet<string>): boolean {
    for (const token of text.match(IDENTIFIER) ?? []) {
        if (denied.has(token)) return true;
    }
    return false;
}

/**
 * Does `name` — a field name, or a dotted path ROOTED at one (`owner.city`) —
 * name a denied field of this object? A path's root segment is this object's
 * field (the rest walks the referenced record), so a path through a denied
 * lookup names the denied field as surely as the bare name does.
 */
function namesDeniedField(name: string, denied: ReadonlySet<string>): boolean {
    return denied.has(name) || denied.has(name.split('.', 1)[0]!);
}

/**
 * Keys whose values are display prose, skipped by {@link mentionsDenied} in
 * `prose: 'skip'` mode. A label or confirmation sentence is not a field
 * reference — a capitalised "Score" never matches anyway, and an English
 * word that happens to equal a field name must not cost a caller a whole
 * list view or action.
 */
const PROSE_KEYS: ReadonlySet<string> = new Set([
    'label', 'pluralLabel', 'description', 'title', 'message', 'helpText', 'inlineHelpText',
    'placeholder', 'nullLabel', 'confirmText', 'successMessage', 'errorMessage', 'outcomeMessages',
    'relatedListTitle', 'inlineTitle', 'icon',
]);

/**
 * Keys whose values are a closed vocabulary or a non-field namespace — a rule's
 * `type` / `severity` / `events`, an expression envelope's `dialect`, a filter
 * rule's `operator`, a sort's `order`, a state machine's state values, a
 * `format` rule's enum, a `regex` pattern, a `json_schema` rule's JSON Schema.
 * In a CLASSIFIED position their values never name a field of this object, so
 * a denied field that happens to be called `script`, `email` or `cel` must not
 * cost the caller every rule of that kind. Not consulted on the unclassified
 * fail-safe path, nor inside a field-keyed block (where `type` IS a field).
 */
const VOCABULARY_KEYS: ReadonlySet<string> = new Set([
    'type', 'dialect', 'severity', 'events', 'format', 'operator', 'order', 'direction',
    'transitions', 'initialStates', 'regex', 'schema',
]);

/**
 * Keys whose value is a FIELD-KEYED block: a Query-DSL `FilterCondition`
 * (`{ status: { $ne: 'x' }, $and: [...] }`), a `lifecycle.*.onlyWhen` map, an
 * action's `patch` (field → static value). Only there is an object KEY a field
 * reference; everywhere else in a classified position a key is a schema word
 * (`type`, `source`, `name`, …) and is never tested.
 */
const FIELD_KEYED_KEYS: ReadonlySet<string> = new Set(['filter', 'where', 'relatedListFilter', 'onlyWhen', 'patch']);

/** How {@link mentionsDenied} reads object keys. */
export type KeyReading =
    /** Every key is tested — the UNCLASSIFIED fail-safe path, where nothing is known about the shape. */
    | 'all'
    /** Keys are tested only inside a {@link FIELD_KEYED_KEYS} block; {@link VOCABULARY_KEYS} values are skipped. */
    | 'classified'
    /** The value itself is a field-keyed block (`relatedListFilter`, `onlyWhen`). */
    | 'field-keyed';

/**
 * Does `value` reference any denied field?
 *
 * `prose: 'include'` (rule entries) reads everything, because a rule's message
 * describes the field it guards; `prose: 'skip'` (list views, actions) ignores
 * {@link PROSE_KEYS}. `keys` says which object keys are field references —
 * see {@link KeyReading}; the default is the fail-safe `'all'`.
 *
 * Total on any input, cyclic ones included: a value already on the walk's
 * path is not re-entered (its answer is the one being computed above it), so a
 * self-referencing document terminates instead of overflowing the stack. The
 * guard is the current PATH, not every value ever seen, so a sub-object shared
 * by two positions is still read in each position's own key reading.
 */
export function mentionsDenied(
    value: unknown,
    denied: ReadonlySet<string>,
    prose: 'include' | 'skip' = 'include',
    keys: KeyReading = 'all',
): boolean {
    const onPath = new WeakSet<object>();

    const enter = (node: object, read: () => boolean): boolean => {
        if (onPath.has(node)) return false;
        onPath.add(node);
        try {
            return read();
        } finally {
            onPath.delete(node);
        }
    };

    /** A `FilterCondition` / field → value map: non-`$` keys are field names. */
    const fieldKeyed = (node: unknown): boolean => {
        if (typeof node === 'string') return stringMentions(node, denied);
        if (!node || typeof node !== 'object') return false;
        if (Array.isArray(node)) return enter(node, () => node.some(fieldKeyed));
        const rec = node as Record<string, unknown>;
        // A list-view filter RULE (`{ field, operator, value }`) keys on schema
        // words, not field names: its field is the `field` string.
        if (typeof rec.field === 'string') return walk(rec, false);
        return enter(rec, () => Object.entries(rec).some(([key, inner]) => (
            key.startsWith('$')
                ? fieldKeyed(inner) // `$and` / `$or` / `$not` nest conditions; `$gt: 5` is a literal
                : namesDeniedField(key, denied) || walk(inner, false)
        )));
    };

    const walk = (node: unknown, testKeys: boolean): boolean => {
        if (typeof node === 'string') return stringMentions(node, denied);
        if (!node || typeof node !== 'object') return false;
        if (Array.isArray(node)) return enter(node, () => node.some((entry) => walk(entry, testKeys)));
        return enter(node, () => {
            for (const [key, inner] of Object.entries(node as Record<string, unknown>)) {
                if (prose === 'skip' && PROSE_KEYS.has(key)) continue;
                if (testKeys) {
                    if (stringMentions(key, denied) || walk(inner, true)) return true;
                    continue;
                }
                if (VOCABULARY_KEYS.has(key)) continue;
                if (FIELD_KEYED_KEYS.has(key) ? fieldKeyed(inner) : walk(inner, false)) return true;
            }
            return false;
        });
    };

    if (keys === 'all') return walk(value, true);
    if (keys === 'field-keyed') return fieldKeyed(value);
    return walk(value, false);
}

// ── Building blocks ───────────────────────────────────────────────────────────

/** Served as is — the position carries no reference to a field of this object. */
const keep: Scrub = (value) => value;

/** A string naming ONE field of this object. */
const pointer: Scrub = (value, denied) => (typeof value === 'string' && namesDeniedField(value, denied) ? REMOVE : value);

/**
 * A CEL predicate / formula / template, bare or in its `{ dialect, source }`
 * envelope: deleted when a string in it names a denied field. Its object keys
 * are schema words, not field references (see {@link KeyReading}).
 */
const expression: Scrub = (value, denied) => (mentionsDenied(value, denied, 'include', 'classified') ? REMOVE : value);

/** A field-keyed block — a Query-DSL `FilterCondition`, an `onlyWhen` map: its KEYS are field names. */
const fieldKeyed: Scrub = (value, denied) => (mentionsDenied(value, denied, 'include', 'field-keyed') ? REMOVE : value);

/**
 * A key no table classifies, or a classified key holding a value of the wrong
 * shape: nothing is known about it, so every string AND every key is read as a
 * possible reference — the fail-safe path over-masks rather than leaks.
 */
const unclassified: Scrub = (value, denied) => (mentionsDenied(value, denied, 'include', 'all') ? REMOVE : value);

/**
 * Does one object-form name-list entry read a denied field through ANY facet?
 * `table` classifies the entry's keys (its own `field`, and nested same-object
 * pointers such as a list column's `prefix.field` / `summary.field`); a facet
 * whose scrub would change it reads a denied field. A key the table does not
 * classify goes the {@link unclassified} way, so a new nested pointer
 * over-masks until it is classified.
 */
function entryReadsDenied(
    entry: Record<string, unknown>,
    table: Readonly<Record<string, Scrub>>,
    denied: ReadonlySet<string>,
): boolean {
    for (const [key, inner] of Object.entries(entry)) {
        const scrub = Object.prototype.hasOwnProperty.call(table, key) ? table[key]! : unclassified;
        if (scrub(inner, denied) !== inner) return true;
    }
    return false;
}

/**
 * A list of field names of this object; an emptied list is deleted (every such
 * key is optional). A string entry is judged as a name (or a path rooted at
 * one). Where the spec also admits an OBJECT entry (`entryTable` given), the
 * entry is dropped when any of its facets reads a denied field — its own
 * `field` or a nested pointer — because serving the column without that facet
 * would render a different column. An object entry in a strings-only list is
 * the wrong shape and is read fail-safe: any mention drops it.
 */
function nameList(entryTable?: Readonly<Record<string, Scrub>>): Scrub {
    return (value, denied) => {
        if (!Array.isArray(value)) return pointer(value, denied);
        const kept = value.filter((entry) => {
            if (typeof entry === 'string') return !namesDeniedField(entry, denied);
            if (entryTable && entry && typeof entry === 'object' && !Array.isArray(entry)) {
                return !entryReadsDenied(entry as Record<string, unknown>, entryTable, denied);
            }
            return !mentionsDenied(entry, denied, 'include', 'all');
        });
        if (kept.length === value.length) return value;
        return kept.length === 0 ? REMOVE : kept;
    };
}

/** A strings-only list of field names of this object (see {@link nameList}). */
const names: Scrub = nameList();

/** An array whose elements are scrubbed one by one; `REMOVE` drops the element. */
function arrayOf(element: Scrub): Scrub {
    return (value, denied, scope) => {
        if (!Array.isArray(value)) return unclassified(value, denied);
        let changed = false;
        const out: unknown[] = [];
        for (const entry of value) {
            const next = element(entry, denied, scope);
            if (next !== entry) changed = true;
            if (next !== REMOVE) out.push(next);
        }
        if (!changed) return value;
        return out.length === 0 ? REMOVE : out;
    };
}

/**
 * Rule entries: an entry that mentions a denied field ANYWHERE — its pointers,
 * its condition, its message — is dropped whole. Its keys (`type`, `name`,
 * `severity`, …) and its vocabulary values are not references; see
 * {@link VOCABULARY_KEYS}.
 */
const ruleEntries: Scrub = arrayOf((entry, denied) => (mentionsDenied(entry, denied, 'include', 'classified') ? REMOVE : entry));

/** ONE rule entry outside an array, dropped whole on the same test {@link ruleEntries} applies per entry. */
const ruleEntry: Scrub = (entry, denied) => (mentionsDenied(entry, denied, 'include', 'classified') ? REMOVE : entry);

/** An object block scrubbed key by key; an unclassified key goes the {@link unclassified} way. */
function block(table: Readonly<Record<string, Scrub>>): Scrub {
    return (value, denied, scope) => {
        if (!value || typeof value !== 'object' || Array.isArray(value)) return unclassified(value, denied);
        return scrubRecord(value as Record<string, unknown>, table, denied, scope);
    };
}

/**
 * A `Record<string, entry>` whose values are scrubbed; `REMOVE` deletes the
 * entry. With `keyIsName`, an entry whose KEY names a denied field is deleted
 * too — for maps keyed by an author-chosen name the caller is shown
 * (`listViews`), where a key spelling a denied field discloses it.
 */
function recordOf(entry: Scrub, keyIsName = false): Scrub {
    return (value, denied, scope) => {
        if (!value || typeof value !== 'object' || Array.isArray(value)) return unclassified(value, denied);
        let changed = false;
        const out: Record<string, unknown> = {};
        for (const [key, inner] of Object.entries(value as Record<string, unknown>)) {
            if (keyIsName && stringMentions(key, denied)) {
                changed = true;
                continue;
            }
            const next = entry(inner, denied, scope);
            if (next !== inner) changed = true;
            if (next !== REMOVE) out[key] = next;
        }
        if (!changed) return value;
        return Object.keys(out).length === 0 ? REMOVE : out;
    };
}

/** Does a presentation entry's `key` read a denied field? */
type EntryRead = (value: unknown, denied: ReadonlySet<string>, scope: MaskScope) => boolean;

/** The default reading of a non-list key: every non-prose mention, as {@link mentionsDenied} reads it. */
const readsAsThisObject = (key: string): EntryRead => (value, denied) => (
    // Read as `{ [key]: value }` so the key's own kind applies: prose and
    // vocabulary keys are skipped, `filter` / `patch` are field-keyed.
    mentionsDenied({ [key]: value }, denied, 'skip', 'classified')
);

/**
 * A presentation entry (list view, action): its column-style name lists are
 * filtered, and any OTHER non-prose mention of a denied field — a filter, a
 * sort, a visibility predicate, a param — drops the entry, because serving it
 * without that part would silently change what it does. `reads` overrides how
 * one key is read; every other key is read as this object's
 * ({@link readsAsThisObject}).
 */
function presentationEntry(
    lists: Readonly<Record<string, Scrub>>,
    reads: Readonly<Record<string, EntryRead>> = {},
): Scrub {
    return (value, denied, scope = NO_RELATED) => {
        if (!value || typeof value !== 'object' || Array.isArray(value)) return unclassified(value, denied);
        const rec = value as Record<string, unknown>;
        let changed = false;
        const out: Record<string, unknown> = {};
        for (const [key, inner] of Object.entries(rec)) {
            if (Object.prototype.hasOwnProperty.call(lists, key)) {
                const next = lists[key]!(inner, denied, scope);
                if (next !== inner) changed = true;
                if (next !== REMOVE) out[key] = next;
                continue;
            }
            const read = Object.prototype.hasOwnProperty.call(reads, key) ? reads[key]! : readsAsThisObject(key);
            if (read(inner, denied, scope)) return REMOVE;
            out[key] = inner;
        }
        return changed ? out : value;
    };
}

/**
 * [#21884] Does one action param read a field the caller is denied?
 *
 * A param with no `objectOverride` (or one naming this object) is read as every
 * other key of an action is: any non-prose mention of a denied field of THIS
 * object, `field` and `name` included.
 *
 * With `objectOverride` naming ANOTHER object, its `field` is a field of that
 * object. It is judged against the caller's readable set THERE
 * ({@link MaskScope.related}) and is not a reference to this object's fields: a
 * field absent from that set, or a set that could not be determined, drops the
 * action — the ADR-0106 rule, applied to the object the field belongs to. The
 * override's value is an object name, never a field. Everything else on the
 * param is still read against this object — `visible`, `options[].visibleWhen`,
 * `defaultValue`, an explicit `name` that differs from `field` (a body key whose
 * owner cannot be verified here) — and so is `field` (with a `name` restating
 * it) when `defaultFromRow` seeds it from this object's row, which is a second
 * read of a field of this object.
 */
export function actionParamReadsDenied(param: unknown, denied: ReadonlySet<string>, scope: MaskScope): boolean {
    const asThisObject = (value: unknown): boolean => mentionsDenied({ params: [value] }, denied, 'skip', 'classified');
    if (!param || typeof param !== 'object' || Array.isArray(param)) return asThisObject(param);
    const rec = param as Record<string, unknown>;
    const other = rec.objectOverride;
    if (typeof other !== 'string' || other === scope.objectName) return asThisObject(rec);

    const rest: Record<string, unknown> = { ...rec };
    delete rest.objectOverride;
    if (typeof rec.field === 'string') {
        if (!scope.related.get(other)?.has(rec.field)) return true;
        if (rec.defaultFromRow !== true) {
            delete rest.field;
            if (rest.name === rec.field) delete rest.name;
        }
    }
    return asThisObject(rest);
}

/**
 * [#39182] How each key of one action notice (`ActionSchema.notices[name]`,
 * `ui/action-notices.ts`) is read: `title` / `body` are the sentence the dialog
 * draws — prose, like the action's own `confirmText` — `severity` is
 * `record:alert`'s closed set, and `visible` is the notice's condition, the
 * one reference a notice can make. A key this table does not name is read the
 * fail-safe way, as every other key of the action is.
 *
 * Kept apart from {@link PROSE_KEYS} on purpose: an action's top-level `body`
 * is its script body (`HookBodySchema`), which has a reading of its own
 * ({@link ACTION_SCRIPT_KEYS}).
 */
export const ACTION_NOTICE_POSITIONS = {
    severity: 'vocabulary',
    title: 'prose',
    body: 'prose',
    visible: 'expression',
} as const satisfies Record<string, 'vocabulary' | 'prose' | 'expression'>;

/**
 * [#39182] An action's `notices`: display only by contract, so a notice's
 * sentence never costs the caller the action — a body that says "no email will
 * be sent" on an object with a denied `email` field is prose, not a read. Only
 * a notice's `visible` (and a key {@link ACTION_NOTICE_POSITIONS} does not
 * classify) is read against this object, and a hit drops the action, the rule
 * every other predicate on it follows. The notice NAMES are map keys the
 * dialog never shows and the translation address carries; they are not read.
 * A value of the wrong shape is read whole, the fail-safe way.
 */
const actionNotices: EntryRead = (value, denied, scope) => {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return readsAsThisObject('notices')(value, denied, scope);
    return Object.values(value as Record<string, unknown>).some((notice) => {
        if (!notice || typeof notice !== 'object' || Array.isArray(notice)) return readsAsThisObject('notices')(notice, denied, scope);
        const read: Record<string, unknown> = {};
        for (const [key, inner] of Object.entries(notice as Record<string, unknown>)) {
            const position = (ACTION_NOTICE_POSITIONS as Record<string, string>)[key];
            if (position === 'prose' || position === 'vocabulary') continue;
            read[key] = inner;
        }
        return mentionsDenied(read, denied, 'skip', 'classified');
    });
};

/**
 * [#46075] The keys of an action that hold its handler: the script (`body`,
 * or the `handler` function `os build` lowers into it) and what the script may
 * use (`capabilities`, `timeoutMs`, `memoryMb`), and the note of the hidden
 * fields it was checked for (`handlerReads`, #47065), which every exit serves
 * with the handler's source alone. Never a read (ADR-0106,
 * amendment "an action's handler"): an action is withheld for what the caller
 * would be served of it, and a handler runs as the system, reads every field
 * of the record, and returns what its author decided. A field name in its
 * code, in a comment or a string of it, or as a key of another object's
 * record, says nothing of what the caller is shown. Who may run the action is
 * `requiredPermissions`.
 */
export const ACTION_SCRIPT_KEYS = ['body', 'handler', 'capabilities', 'timeoutMs', 'memoryMb', 'handlerReads'] as const;

/** An action's handler: never a read, whatever its shape. */
const actionScript: EntryRead = () => false;

const ACTION_SCRIPT_READS: Readonly<Record<string, EntryRead>> = Object.fromEntries(
    ACTION_SCRIPT_KEYS.map((key) => [key, actionScript]),
);

/**
 * [#47063] How each key of one entry of an action's sentence catalogues
 * (`refusals[CODE]`, `texts[key]`; `data/declared-entry.zod.ts`) is read.
 * `message` is prose, `status` a number and `locale` whose language the sentence
 * is in (`'caller'`, #47157). `params` names the holes of the
 * sentences, which the action's handler fills with what it decides to say: a
 * hole called like a field reads no field, so it is no more a position the
 * caller is served than the handler itself ({@link ACTION_SCRIPT_KEYS}).
 * `reasons` holds further sentences, each read by this same table. A key the
 * table does not name is read the fail-safe way.
 */
export const ACTION_SENTENCE_POSITIONS = {
    message: 'prose',
    status: 'vocabulary',
    locale: 'vocabulary',
    params: 'holes',
    reasons: 'sentences',
} as const satisfies Record<string, 'prose' | 'vocabulary' | 'holes' | 'sentences'>;

/**
 * [#47063] An action's `refusals` or `texts`. The codes, reasons and keys are
 * map keys the handler asks by, and are not read. A value of the wrong shape
 * is read whole, the fail-safe way.
 */
function actionSentences(catalogue: 'refusals' | 'texts'): EntryRead {
    const entryReads = (entry: unknown, denied: ReadonlySet<string>, nested: boolean): boolean => {
        if (!entry || typeof entry !== 'object' || Array.isArray(entry)) return mentionsDenied(entry, denied, 'skip', 'classified');
        const read: Record<string, unknown> = {};
        for (const [key, inner] of Object.entries(entry as Record<string, unknown>)) {
            const position = (ACTION_SENTENCE_POSITIONS as Record<string, string>)[key];
            if (position === 'prose' || position === 'vocabulary') continue;
            if (position === 'holes' && Array.isArray(inner) && inner.every((name) => typeof name === 'string')) continue;
            if (position === 'sentences' && !nested && inner && typeof inner === 'object' && !Array.isArray(inner)) {
                if (Object.values(inner as Record<string, unknown>).some((sentence) => entryReads(sentence, denied, true))) return true;
                continue;
            }
            read[key] = inner;
        }
        return mentionsDenied(read, denied, 'skip', 'classified');
    };
    return (value, denied, scope) => (
        !value || typeof value !== 'object' || Array.isArray(value)
            ? readsAsThisObject(catalogue)(value, denied, scope)
            : Object.values(value as Record<string, unknown>).some((entry) => entryReads(entry, denied, false))
    );
}

/** An action's `params`: the action reads a denied field when any one param does. */
const actionParams: EntryRead = (value, denied, scope) => (
    Array.isArray(value)
        ? value.some((param) => actionParamReadsDenied(param, denied, scope))
        : readsAsThisObject('params')(value, denied, scope)
);

/**
 * [#21884] Every `(object, field)` the document reads on ANOTHER object — the
 * reads judged against {@link MaskScope.related}: each action param's `field`
 * under an `objectOverride` naming another object ({@link actionParamReadsDenied}),
 * and [#41414] each child field a placing field group's table keys read on the
 * child it places ({@link placedTableFields}, judged by
 * {@link scrubPlacedTableKeys}), and [#41415] each child column a `relatedLists`
 * object entry names, and the one its `recordLink` does ({@link relatedListEntries}). The objects named here are the ones the caller
 * is related on, and an unreadable read changes the served body, so it enters
 * the fingerprint. In document order, duplicates kept.
 *
 * An object entry with `columns` the scrub removes whatever the caller reads
 * (no `list` naming a child, `columns` that is no list, a column that is no
 * string) adds the {@link UNATTRIBUTED_READ} read, which no caller is related
 * on, so the walk that removes it always runs and the removal enters the
 * fingerprint: fail closed, as {@link relatedListEntries} judges it.
 */
export function objectOverrideReads(document: unknown): Array<{ object: string; field: string }> {
    if (!document || typeof document !== 'object' || Array.isArray(document)) return [];
    const rec = document as Record<string, unknown>;
    const reads: Array<{ object: string; field: string }> = [];
    if (Array.isArray(rec.fieldGroups)) {
        for (const group of rec.fieldGroups) {
            if (!group || typeof group !== 'object' || Array.isArray(group)) continue;
            const child = placedChild((group as Record<string, unknown>).relatedList);
            // A group placing this object's own child list reads this object's
            // fields: judged against the denied set, not related.
            if (child === undefined || child === rec.name) continue;
            for (const field of placedTableFields(group as Record<string, unknown>)) reads.push({ object: child, field });
        }
    }
    if (Array.isArray(rec.relatedLists)) {
        for (const entry of rec.relatedLists) {
            if (!entry || typeof entry !== 'object' || Array.isArray(entry)) continue;
            const { columns } = entry as Record<string, unknown>;
            const link = recordLinkReads(entry as Record<string, unknown>);
            if (columns === undefined && link.length === 0) continue;
            const child = relatedListEntryChild(entry as Record<string, unknown>);
            if (child === undefined || (columns !== undefined && !Array.isArray(columns))) {
                reads.push(UNATTRIBUTED_READ);
                continue;
            }
            for (const name of [...(Array.isArray(columns) ? columns : []), ...link]) {
                if (typeof name !== 'string') reads.push(UNATTRIBUTED_READ);
                // A list of this object's own children reads this object's fields:
                // judged against the denied set, not related.
                else if (child !== rec.name) reads.push({ object: child, field: fieldRoot(name) });
            }
        }
    }
    if (!Array.isArray(rec.actions)) return reads;
    for (const action of rec.actions) {
        const params = action && typeof action === 'object' ? (action as Record<string, unknown>).params : undefined;
        if (!Array.isArray(params)) continue;
        for (const param of params) {
            if (!param || typeof param !== 'object' || Array.isArray(param)) continue;
            const { objectOverride, field } = param as Record<string, unknown>;
            if (typeof objectOverride === 'string' && objectOverride !== rec.name && typeof field === 'string') {
                reads.push({ object: objectOverride, field });
            }
        }
    }
    return reads;
}

/**
 * [#41415] The read a `relatedLists` object entry the scrub removes whatever
 * the caller reads adds to {@link objectOverrideReads}: an object no name can
 * be, which the relate step never asks about, so no caller is related on it
 * and the read is always unreadable.
 */
export const UNATTRIBUTED_READ: Readonly<{ object: string; field: string }> = Object.freeze({
    object: '(unattributed related list)',
    field: 'columns',
});

/** Apply `table` to every key of `rec`; same reference when nothing changed. */
function scrubRecord(
    rec: Record<string, unknown>,
    table: Readonly<Record<string, Scrub>>,
    denied: ReadonlySet<string>,
    scope?: MaskScope,
): Record<string, unknown> {
    let changed = false;
    const out: Record<string, unknown> = {};
    for (const [key, inner] of Object.entries(rec)) {
        const scrub = Object.prototype.hasOwnProperty.call(table, key) ? table[key]! : unclassified;
        const next = scrub(inner, denied, scope);
        if (next !== inner) changed = true;
        if (next !== REMOVE) out[key] = next;
    }
    return changed ? out : rec;
}

// ── The ADR-0010 protection envelope — present on objects and fields alike ───

const PROTECTION_ENVELOPE: Readonly<Record<string, Scrub>> = {
    _lock: keep, _lockReason: keep, _lockSource: keep, _provenance: keep,
    _packageId: keep, _packageVersion: keep, _lockDocsUrl: keep,
};

// ── Field level: the definition of a field the caller IS served ──────────────

/** A select option: its own `visibleWhen` is a predicate over sibling fields. */
const option = block({ label: keep, value: keep, description: keep, color: keep, default: keep, visibleWhen: expression, icon: keep });

/**
 * [ADR-0106 D1] Every `InlineGridColumnSchema` key, classified. A column's
 * `name` is a field of THIS object (the child the grid edits); its lookup
 * `reference` / `displayField` / `idField` name the referenced object and its
 * fields; its `readonlyWhen` / `requiredWhen` read the row as `record`, and its
 * `visibleWhen` (#46538) reads the header alone.
 * Pinned against the live schema shape by `object-schema-fls-references.test.ts`.
 */
export const INLINE_COLUMN_POSITIONS: Readonly<Record<string, Scrub>> = {
    name: keep, label: keep, type: keep, options: keep, prefix: keep, step: keep,
    reference: keep, displayField: keep, idField: keep, multiple: keep, accept: keep,
    defaultHidden: keep, computed: keep, scale: keep, autofill: keep, width: keep, required: keep,
    // A `rating` cell's star count (#36043): a number, never a field name.
    max: keep,
    // Judged by `inlineColumn` before the table runs: a denied one drops the column.
    expr: keep,
    visibleWhen: expression,
    readonlyWhen: expression,
    requiredWhen: expression,
};

/**
 * One inline-grid column: dropped whole when it IS a denied field (`name`) or
 * is computed from one (`expr` — a computed cell recomputed from sibling cells,
 * so serving it without the expression would show a different number). Its
 * other facets are scrubbed by {@link INLINE_COLUMN_POSITIONS}.
 */
const inlineColumn: Scrub = (value, denied) => {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return unclassified(value, denied);
    const rec = value as Record<string, unknown>;
    if (typeof rec.name === 'string' && namesDeniedField(rec.name, denied)) return REMOVE;
    if (rec.expr !== undefined && mentionsDenied(rec.expr, denied, 'include', 'classified')) return REMOVE;
    return scrubRecord(rec, INLINE_COLUMN_POSITIONS, denied);
};

// ── [#41414] A placing field group's table keys, judged on the child ─────────

/** The table keys a placing field group carries that name fields of the child it places. */
const PLACED_TABLE_KEYS = ['tableColumns', 'formColumns', 'amountField'] as const;

/** The roots a `formColumns` predicate reads the row through (`record.qty`): fields of the child. */
const ROW_ROOTS: ReadonlySet<string> = new Set(['record', 'previous']);

/** The root a `formColumns` predicate reads the header through (`parent.status`): fields of THIS object. */
const HEADER_ROOTS: ReadonlySet<string> = new Set(['parent']);

/** The child object a group's `relatedList` places (`child` or `child.field`), or `undefined`. */
function placedChild(relatedList: unknown): string | undefined {
    if (typeof relatedList !== 'string' || relatedList.length === 0) return undefined;
    return relatedList.split('.', 1)[0]!;
}

/**
 * The members of `roots` a predicate value reads (a bare string or a
 * `{ dialect, source }` envelope), whichever way each read is written, with
 * {@link UNNAMED_MEMBER} for a use of a root that names no field
 * ({@link celRootMemberReads}). A field named in the text around the reads
 * counts too: a comment, a quoted string, an envelope's `meta`, which is
 * `prose` throughout. An envelope may carry an `ast` beside its `source`: a
 * root's name in it is a use that names no field, since this reader knows no
 * tree.
 */
function predicateReads(value: unknown, roots: ReadonlySet<string>, prose = false): string[] {
    if (typeof value === 'string') return [...(prose ? [] : celRootMemberReads(value, roots)), ...proseRootMemberReads(value, roots)];
    if (!value || typeof value !== 'object') return [];
    if (Array.isArray(value)) return value.flatMap((inner) => predicateReads(inner, roots, prose));
    return Object.entries(value as Record<string, unknown>)
        .filter(([key]) => !VOCABULARY_KEYS.has(key))
        .flatMap(([key, inner]) => predicateReads(inner, roots, prose || key === 'meta'));
}

/** The predicates a `formColumns` entry carries, over the row (`record`) and the header (`parent`). */
const COLUMN_PREDICATES = ['visibleWhen', 'readonlyWhen', 'requiredWhen'] as const;

/**
 * A `formColumns` entry's facets other than its child reads, against THIS
 * object: {@link INLINE_COLUMN_POSITIONS}, except that the predicates are
 * read by scope in {@link placedFormColumn} — the row on the child, the header
 * here — so a row read sharing a denied name of this object is not taken for
 * one.
 */
const PLACED_FORM_COLUMN_POSITIONS: Readonly<Record<string, Scrub>> = {
    ...INLINE_COLUMN_POSITIONS,
    visibleWhen: keep,
    readonlyWhen: keep,
    requiredWhen: keep,
};

/** The child fields a computed column's `expr` reads: `record.qty` or bare `qty`. */
function exprFields(value: unknown): string[] {
    if (typeof value !== 'string') return [];
    return (value.match(IDENTIFIER) ?? []).filter((token) => token !== 'record');
}

/** Root segment of a field name or of a path rooted at one (`account.name` → `account`). */
const fieldRoot = (name: string): string => name.split('.', 1)[0]!;

/**
 * [#41414] Every child field a placing group's table keys read: the
 * `tableColumns` names, each `formColumns` entry's `name`, the fields its
 * `expr` computes from and its `visibleWhen` / `readonlyWhen` / `requiredWhen` read on the row,
 * and `amountField`. Root segments; duplicates kept.
 */
export function placedTableFields(group: Record<string, unknown>): string[] {
    const out: string[] = [];
    if (Array.isArray(group.tableColumns)) {
        for (const name of group.tableColumns) if (typeof name === 'string') out.push(fieldRoot(name));
    }
    if (Array.isArray(group.formColumns)) {
        for (const entry of group.formColumns) {
            if (!entry || typeof entry !== 'object' || Array.isArray(entry)) continue;
            const rec = entry as Record<string, unknown>;
            if (typeof rec.name === 'string') out.push(fieldRoot(rec.name));
            out.push(...exprFields(rec.expr), ...COLUMN_PREDICATES.flatMap((key) => predicateReads(rec[key], ROW_ROOTS)));
        }
    }
    if (typeof group.amountField === 'string') out.push(fieldRoot(group.amountField));
    return out;
}

/**
 * [#41414] One `formColumns` entry, judged on the child: dropped when its
 * `name` is not readable there or its `expr` computes from a field that is not
 * (serving it would show a different number); a `visibleWhen` /
 * `readonlyWhen` / `requiredWhen` that reads an unreadable field of the row, or
 * a denied field of THIS object on the header, is deleted, whichever way it is
 * written, and a column without its `visibleWhen` stays in the grid. A
 * predicate that uses the row or the header without naming a field is deleted
 * too. Its other facets are scrubbed against THIS object ({@link PLACED_FORM_COLUMN_POSITIONS}).
 */
function placedFormColumn(readable: (field: string) => boolean): Scrub {
    return (value, denied) => {
        if (!value || typeof value !== 'object' || Array.isArray(value)) return REMOVE;
        const rec = value as Record<string, unknown>;
        if (typeof rec.name !== 'string' || !readable(fieldRoot(rec.name))) return REMOVE;
        if (!exprFields(rec.expr).every(readable)) return REMOVE;
        const readableHere = notDenied(denied);
        let entry = rec;
        for (const key of COLUMN_PREDICATES) {
            if (entry[key] === undefined) continue;
            if (!predicateReads(entry[key], ROW_ROOTS).every(readable) || !predicateReads(entry[key], HEADER_ROOTS).every(readableHere)) {
                const { [key]: _dropped, ...rest } = entry;
                entry = rest;
            }
        }
        return scrubRecord(entry, PLACED_FORM_COLUMN_POSITIONS, denied);
    };
}

/**
 * [#41414] Judge a placing group's `tableColumns`, `formColumns` and
 * `amountField` against the caller's readable set on the CHILD the group
 * places ({@link MaskScope.related}; a child that is this object reads the
 * denied set). An unreadable `tableColumns` name and `formColumns` entry are
 * filtered out, an unreadable `amountField` is deleted, and a list emptied that
 * way is deleted. When the child's set is unknown — undetermined, or not
 * related — all three keys are deleted: fail closed. A deleted key leaves
 * the table on what it draws without it; for `tableColumns`, the list's tab
 * columns (the parent's `relatedLists` entry `columns`, else derived: the
 * relationship field's own `relatedListColumns` retired in 19.1.0). Same
 * reference when nothing changed.
 */
function scrubPlacedTableKeys(group: Record<string, unknown>, denied: ReadonlySet<string>, scope: MaskScope): Record<string, unknown> {
    if (!PLACED_TABLE_KEYS.some((key) => group[key] !== undefined)) return group;
    const readable = childReadable(placedChild(group.relatedList), denied, scope);
    const scrubs: Readonly<Record<(typeof PLACED_TABLE_KEYS)[number], Scrub>> = {
        tableColumns: (value) => {
            if (!Array.isArray(value)) return REMOVE;
            const kept = value.filter((name) => typeof name === 'string' && readable(fieldRoot(name)));
            if (kept.length === value.length) return value;
            return kept.length === 0 ? REMOVE : kept;
        },
        formColumns: (value, d) => (Array.isArray(value) ? arrayOf(placedFormColumn(readable))(value, d) : REMOVE),
        amountField: (value) => (typeof value === 'string' && readable(fieldRoot(value)) ? value : REMOVE),
    };
    let changed = false;
    const out: Record<string, unknown> = {};
    for (const [key, inner] of Object.entries(group)) {
        const scrub = (scrubs as Record<string, Scrub>)[key];
        if (scrub === undefined) {
            out[key] = inner;
            continue;
        }
        const next = scrub(inner, denied);
        if (next !== inner) changed = true;
        if (next !== REMOVE) out[key] = next;
    }
    return changed ? out : group;
}

/** Whether the caller reads a field of THIS object. A read that names none is readable only while nothing is denied. */
function notDenied(denied: ReadonlySet<string>): (field: string) => boolean {
    return (field) => (field === UNNAMED_MEMBER ? denied.size === 0 : !denied.has(field));
}

/**
 * Whether the caller reads a field of `child`, the object a list or a placing
 * group names: a child that is this object reads the denied set; any other
 * reads the caller's readable set on it ({@link MaskScope.related}), and a set
 * that is unknown (undetermined, not related, or no child named) reads
 * nothing: fail closed.
 */
function childReadable(child: string | undefined, denied: ReadonlySet<string>, scope: MaskScope): (field: string) => boolean {
    if (child !== undefined && child === scope.objectName) return notDenied(denied);
    const set = child === undefined ? undefined : scope.related.get(child);
    return (field) => set?.has(field) === true;
}

/** The child object a `relatedLists` object entry names (`list`: a child, or `object.field`). */
function relatedListEntryChild(entry: Record<string, unknown>): string | undefined {
    return placedChild(entry.list);
}

/**
 * [#46178] The child field a list's `recordLink` reads: none without the key,
 * its `recordId`, or `undefined` where that is no string, which no reader is
 * served.
 */
export function recordLinkReads(entry: Record<string, unknown>): unknown[] {
    const { recordLink } = entry;
    if (recordLink === undefined) return [];
    const recordId = recordLink && typeof recordLink === 'object' ? (recordLink as Record<string, unknown>).recordId : undefined;
    return [typeof recordId === 'string' ? recordId : undefined];
}

/**
 * [#46178] `entry` without its `recordLink` when the reader may not read the
 * child field it names: the row then leads to its own record, as it does for a
 * reader who is served no value of that field. Same reference otherwise.
 */
export function withJudgedRecordLink<E extends Record<string, unknown>>(entry: E, readable: (field: string) => boolean): E {
    if (recordLinkReads(entry).every((field) => typeof field === 'string' && readable(field))) return entry;
    const { recordLink: _dropped, ...rest } = entry;
    return rest as E;
}

/**
 * [#41415] The `relatedLists` entries. A bare entry (a child, `object.field`,
 * a built-in tab, `'*'`) names an object, never a field of this object, so it
 * is served as written (#27069). An object entry's `columns` name fields of the
 * CHILD its `list` names, so each is judged as a placing group's `tableColumns`
 * is ({@link scrubPlacedTableKeys}): against the caller's readable set on that
 * child, filtered out when unreadable, and the key deleted when the list is
 * emptied or the child's set is unknown (fail closed). A deleted `columns`
 * leaves the tab on the child's derived columns, which the child's own
 * projection governs. Column names a caller can't read stay withheld, as they
 * were while they lived on the child's relationship field. The entry's
 * `recordLink` names one child field and is judged by the same set
 * ({@link withJudgedRecordLink}). The entry's `label` is author text and is
 * kept. Same reference when nothing changed.
 */
const relatedListEntries: Scrub = (value, denied, scope = NO_RELATED) => {
    if (!Array.isArray(value)) return value;
    let changed = false;
    const out = value.map((entry) => {
        if (!entry || typeof entry !== 'object' || Array.isArray(entry)) return entry;
        const readable = childReadable(relatedListEntryChild(entry as Record<string, unknown>), denied, scope);
        const rec = withJudgedRecordLink(entry as Record<string, unknown>, readable);
        if (rec !== entry) changed = true;
        if (rec.columns === undefined) return rec;
        const columns = rec.columns;
        const kept = Array.isArray(columns)
            ? columns.filter((name) => typeof name === 'string' && readable(fieldRoot(name)))
            : [];
        if (Array.isArray(columns) && kept.length === columns.length) return rec;
        changed = true;
        if (kept.length > 0) return { ...rec, columns: kept };
        const { columns: _dropped, ...rest } = rec;
        return rest;
    });
    return changed ? out : value;
};

/** A `fieldGroups` entry: its keys by `table`, then its placed table keys judged on the child. */
function fieldGroupEntry(table: Readonly<Record<string, Scrub>>): Scrub {
    const inner = block(table);
    return (value, denied, scope = NO_RELATED) => {
        const scrubbed = inner(value, denied, scope);
        if (scrubbed === REMOVE || !scrubbed || typeof scrubbed !== 'object' || Array.isArray(scrubbed)) return scrubbed;
        return scrubPlacedTableKeys(scrubbed as Record<string, unknown>, denied, scope);
    };
}

/**
 * [ADR-0106 D1] The `{ field, param }` form of a `dependsOn` entry. `field` is
 * a sibling field of THIS object; `param` is the remote filter key on the
 * lookup's TARGET object — that object's name, not a reference here.
 */
export const DEPENDS_ON_ENTRY_POSITIONS: Readonly<Record<string, Scrub>> = {
    field: pointer,
    param: keep,
};

/**
 * [ADR-0106 D1] A field's `referenceDeletedWhen: { field, value }` (#23735).
 * `field` names a sibling `select` of THIS object; `value` is one of that
 * field's option values, never a field name. The predicate is deleted whole
 * when `field` names a denied field — a bare `value` would read nothing.
 */
const deletedWhen: Scrub = (value, denied) => {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return unclassified(value, denied);
    const { field } = value as { field?: unknown };
    return typeof field === 'string' && namesDeniedField(field, denied) ? REMOVE : value;
};

/**
 * [ADR-0106 D1] One `lookupAutofill` pair `{ target, source, overwrite? }`
 * (#27945). `target` is a field of THIS object the pick fills; `source` names a
 * field of the lookup's `reference` object — that object's projection governs
 * it, and this scrub cannot verify it, so it is kept. A pair whose `target` is
 * denied is dropped whole: a bare `source` would fill a column the caller is not
 * served. An emptied list is deleted by {@link arrayOf}.
 */
export const LOOKUP_AUTOFILL_PAIR_POSITIONS: Readonly<Record<string, Scrub>> = {
    target: pointer,
    source: keep,
    overwrite: keep,
};

const lookupAutofillPair: Scrub = (value, denied) => {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return unclassified(value, denied);
    const rec = value as Record<string, unknown>;
    if (typeof rec.target === 'string' && namesDeniedField(rec.target, denied)) return REMOVE;
    return scrubRecord(rec, LOOKUP_AUTOFILL_PAIR_POSITIONS, denied);
};

/**
 * [ADR-0106 D1] Every `FieldSchema` key, classified. Pinned against the live
 * schema shape by `object-schema-fls-references.test.ts`.
 */
export const FIELD_REFERENCE_POSITIONS: Readonly<Record<string, Scrub>> = {
    // Identity, type and value-shape facets of the field itself.
    name: keep, label: keep, type: keep, description: keep, format: keep, required: keep,
    storage: keep, searchable: keep, multiple: keep, unique: keep, maxLength: keep,
    minLength: keep, valueDomain: keep, rows: keep, precision: keep, scale: keep, min: keep,
    max: keep, useGrouping: keep, percentDisplay: keep, nullLabel: keep, accept: keep, maxSize: keep, picklist: keep, reference: keep,
    deleteBehavior: keep, transferBehavior: keep, inlineEdit: keep, inlineTitle: keep, relatedList: keep,
    relatedListTitle: keep, lookupPageSize: keep, allowCreate: keep, returnType: keep,
    language: keep, step: keep, currencyConfig: keep, dimensions: keep, trackHistory: keep,
    // The unit of this quantity, or this field's unit-code marker (ADR-0158
    // U4): kept as `currencyConfig` is, whose `currencyField` names a sibling
    // the way `unitConfig.unitField` does.
    unitConfig: keep,
    group: keep, widget: keep, hidden: keep, internal: keep, readonly: keep,
    // A boolean facet: whether a create surface asks for this field (#36425);
    // it names no field.
    showOnCreate: keep,
    // A boolean facet: whether a copy of a record takes the value (#48461); it
    // names no field.
    clone: keep,
    // A boolean facet: the console's hand lock (#36806); it names no field.
    uiReadonly: keep,
    requiredPermissions: keep, maskingRule: keep, ackPlaintextMasking: keep, system: keep,
    sortable: keep, inlineHelpText: keep, placeholder: keep, externalId: keep,
    // A boolean facet of this date field: it declares the field a deadline
    // (#22227) and names no field.
    dueLike: keep,
    // A boolean facet of this email field: it marks the field as a
    // correspondent address for inbound-mail matching (#22870) and names no
    // field.
    mailAssociation: keep,
    // The parts of this address that must be filled in: parts of the value,
    // never fields.
    requiredParts: keep,
    // A boolean facet of this lookup: it declares the target's name readable
    // by every reader of this record (#29171) and names no field.
    referenceNameVisible: keep,
    // A boolean facet: whether this field's old → new values show on the
    // record activity timeline (#36290). It names no field.
    fieldHistory: keep,
    // The earlier keys of THIS field (cloud#3652 ruling D3): names of columns
    // the field had in earlier package versions. The parse refuses any entry
    // that is a key another field of the object still declares, so no entry
    // can name a field a caller is denied — kept, like a boolean facet.
    renamedFrom: keep,
    // Names of ANOTHER object's fields — that object's projection governs them.
    // `displayField` / `descriptionField` / `lookupColumns` / `lookupFilters`
    // name fields of the `reference` target (the lookup picker reads them);
    // `summaryOperations` (`field`, `filter`) reads the CHILD object it rolls up.
    displayField: keep, descriptionField: keep, lookupColumns: keep, lookupFilters: keep,
    summaryOperations: keep,
    // A sibling field of THIS object. The inline grid is declared on the
    // child's `master_detail` field and its columns ARE the child's own fields —
    // this object, not the parent the field points at.
    referenceVia: pointer,
    // The pointer's platform-deleted predicate (#23735): its `field` names a
    // sibling `select` of this object (its `value` is that field's option, not
    // a field). Deleted when the sibling is denied: the caller is not served
    // the column the predicate reads, so it can never hold for them.
    referenceDeletedWhen: deletedWhen,
    // A create-time suggestion (ruling A on #39156): its `field` names the
    // sibling of this object the suggestion is computed from (its `transform`
    // is a closed word, never a field). Deleted whole when the source is
    // denied, as the predicate above is: the caller's form is not served the
    // value it would be computed from.
    suggestFrom: deletedWhen,
    // Retired in @objectstack/spec 19.1.0 (#41414), classified for a body that
    // still carries one: the child's own columns, scrubbed against this object.
    inlineAmountField: pointer,
    inlineColumns: arrayOf(inlineColumn),
    // A lookup's pick autofill pairs (#27945): each `target` is a field of this
    // object, each `source` one of the referenced object's.
    lookupAutofill: arrayOf(lookupAutofillPair),
    // Retired in @objectstack/spec 19.1.0 (#41415), classified for a body that
    // still carries one until the stored pass converts it: the child's own
    // columns, scrubbed against this object.
    relatedListColumns: names,
    dependsOn: nameList(DEPENDS_ON_ENTRY_POSITIONS),
    // Evaluated against this object's record.
    expression,
    visibleWhen: expression,
    readonlyWhen: expression,
    // The hand lock's predicate (#36806), CEL over this object's record as
    // `readonlyWhen` is. Deleted when it mentions a denied field, and the
    // field is then served `uiReadonly: true` (`readableField` below): no
    // server judges the hand lock, so a deleted predicate must not open it.
    uiReadonlyWhen: expression,
    requiredWhen: expression,
    // The deadline's settle predicate (#22227), a `visibleWhen`-family CEL over
    // this object's record. Deleted when it mentions a denied field: the caller
    // could not evaluate it, so their view keeps the overdue affordance.
    settledWhen: expression,
    // A field's cell formatting rules (#22228): each `{ condition, style }`
    // condition is CEL over this object's record (plus the field's own
    // `value`). A rule that mentions a denied field is dropped WHOLE — dropping
    // only its condition would leave a bare `style` that reads as always-on —
    // and an emptied list is deleted. The `style` map names CSS properties,
    // never a field.
    conditionalFormatting: ruleEntries,
    relatedListFilter: fieldKeyed,
    defaultValue: expression,
    autonumberFormat: expression,
    options: arrayOf(option),
    ...PROTECTION_ENVELOPE,
};

/**
 * [#36806] A served field whose hand lock's predicate (`uiReadonlyWhen`) the
 * caller may not evaluate — it mentions a field denied to them, so the table
 * deletes it — is served LOCKED by hand instead (`uiReadonly: true`). Every
 * other predicate the table deletes is still judged where it matters: the
 * server evaluates `readonlyWhen` / `requiredWhen` on the write. Nothing
 * judges the hand lock but the console, and the console fails it CLOSED, so
 * deleting the predicate outright would silently OPEN the field for exactly the
 * caller who cannot see why it is locked. A field already `readonly: true` is
 * locked harder and gains nothing (the spec refuses the pair).
 */
const readableFieldTable = block(FIELD_REFERENCE_POSITIONS);
const readableField: Scrub = (value, denied, scope) => {
    const out = readableFieldTable(value, denied, scope);
    if (out === value || !out || typeof out !== 'object' || Array.isArray(out)) return out;
    const before = value as Record<string, unknown>;
    const after = out as Record<string, unknown>;
    const lockDeleted = before.uiReadonlyWhen != null && !('uiReadonlyWhen' in after);
    if (!lockDeleted || after.readonly === true || after.uiReadonly === true) return out;
    return { ...after, uiReadonly: true };
};

// ── Object level ──────────────────────────────────────────────────────────────

/**
 * [#37402] The object's whole-record hand lock (`uiReadonlyWhen`, the object
 * level of {@link readableField}'s rule): a predicate that mentions a field
 * denied to the caller cannot be evaluated by them, and nothing judges the hand
 * lock but the console, which fails it CLOSED — so deleting it outright would
 * silently OPEN every record for exactly the caller who cannot see why it is
 * locked. It is served as the constant predicate `true` instead: every field
 * that declares no hand lock of its own stays locked by hand for that caller,
 * and a field's own `uiReadonlyWhen` still wins, as it does over the authored
 * predicate. Its text, which describes the denied field, is never served.
 */
const objectHandLock: Scrub = (value, denied) => {
    if (!mentionsDenied(value, denied, 'include', 'classified')) return value;
    return value !== null && typeof value === 'object' && !Array.isArray(value)
        ? { dialect: 'cel', source: 'true' }
        : 'true';
};

/** A row-CRUD override flag: `boolean`, or `{ enabled, visibleWhen, disabledWhen }`. */
const crudFlag: Scrub = (value, denied) => (
    value && typeof value === 'object' && !Array.isArray(value)
        ? block({ enabled: keep, visibleWhen: expression, disabledWhen: expression })(value, denied)
        : value
);

/** `lifecycle.ttl` measures from ONE field; a denied one leaves no ttl the caller can be told about. */
const ttl: Scrub = (value, denied) => {
    if (value && typeof value === 'object' && !Array.isArray(value)) {
        const rec = value as Record<string, unknown>;
        if (typeof rec.field === 'string' && namesDeniedField(rec.field, denied)) return REMOVE;
    }
    return block({ field: pointer, expireAfter: keep, onlyWhen: fieldKeyed })(value, denied);
};

/** `owningCompany` says one thing, a list of lookups; with none left to name, the declaration goes. */
const owningCompany: Scrub = (value, denied, scope) => {
    const served = block({ inheritFrom: names })(value, denied, scope);
    return served !== value && served !== REMOVE && Object.keys(served as object).length === 0 ? REMOVE : served;
};

/** `external.columnMap` is remote column → LOCAL field name; an entry mapping onto a denied field goes. */
const columnMap = recordOf(pointer);

/**
 * [ADR-0106 D1] Every `ColumnPrefixSchema` key, classified: `field` is a sibling
 * field of this object rendered before the cell value.
 */
export const COLUMN_PREFIX_POSITIONS: Readonly<Record<string, Scrub>> = { field: pointer, type: keep };

/**
 * [ADR-0106 D1] Every `ColumnSummaryConfigSchema` key, classified: `field` is
 * the field of this object the footer aggregates.
 */
export const COLUMN_SUMMARY_POSITIONS: Readonly<Record<string, Scrub>> = { type: keep, field: pointer };

/** `summary`: the bare aggregation (a closed vocabulary) or `{ type, field }`. */
const columnSummary: Scrub = (value, denied) => (
    typeof value === 'string' ? value : block(COLUMN_SUMMARY_POSITIONS)(value, denied)
);

/**
 * [ADR-0106 D1] Every `ListColumnSchema` key, classified. A column is dropped
 * when any facet reads a denied field — its own `field`, or the nested
 * pointers `prefix.field` / `summary.field` (see {@link nameList}). `action`
 * is a registered action id, `type` a renderer name; neither names a field.
 * Pinned against the live schema shape by `object-schema-fls-references.test.ts`.
 */
export const LIST_COLUMN_POSITIONS: Readonly<Record<string, Scrub>> = {
    field: pointer,
    label: keep, width: keep, align: keep, hidden: keep, sortable: keep, resizable: keep,
    wrap: keep, type: keep, pinned: keep, link: keep, action: keep,
    summary: columnSummary,
    prefix: block(COLUMN_PREFIX_POSITIONS),
};

/** The list-view keys that are column-style lists of this object's field names. */
const LIST_VIEW_NAME_LISTS: Readonly<Record<string, Scrub>> = {
    columns: nameList(LIST_COLUMN_POSITIONS),
    hiddenFields: names,
    fieldOrder: names,
    searchableFields: names,
    // `filterableFields` is not classified: @objectstack/spec 18 retired it, the
    // object door refuses it, and no list view reads it. A body that still
    // carries one goes the unclassified way (fail closed): a denied field it
    // names drops the whole list view.
};

/**
 * [ADR-0106 D1] Every top-level `ObjectSchema` key, classified. `fields` is
 * absent on purpose — {@link maskDeniedFieldReferences} owns it. Pinned against
 * the live schema shape by `object-schema-fls-references.test.ts`.
 */
export const OBJECT_REFERENCE_POSITIONS: Readonly<Record<string, Scrub>> = {
    // Identity and posture — no field names.
    name: keep, label: keep, pluralLabel: keep, description: keep, icon: keep, color: keep, actionLayout: keep, isSystem: keep,
    managedBy: keep, ownership: keep, systemFields: keep, datasource: keep, access: keep,
    requiredPermissions: keep, fileAccessDelegate: keep, schemaReadDelegate: keep, editMode: keep, enable: keep,
    // The record page layout switch (ADR-0085's Note of 2026-11-27): a boolean, no field name.
    pinOverview: keep,
    // The record page's field tabs (the same Note): tab keys and field GROUP keys, no field name.
    fieldTabs: keep,
    sharingModel: keep, externalSharingModel: keep, protection: keep,
    // [#25760] The per-object sharing opt-ins (`sharing.controlledByParent.ownerMayEdit`,
    // ADR-0055 §3 amendment): a block of booleans that names no field.
    sharing: keep,
    // [#22386] Read attachments: a block name and its leaf keys name what a
    // service attaches to a served row, never a field — the spec refuses a
    // block that repeats a declared field name — so nothing here can be denied.
    attachedOnRead: keep,
    // Role pointers.
    nameField: pointer,
    displayNameField: pointer,
    imageField: pointer,
    stageField: pointer,
    // Name lists.
    // [ADR-0117] The lookups a new record takes its company from: names of this
    // object's own fields. An emptied list goes with its block.
    owningCompany,
    highlightFields: names,
    searchableFields: names,
    // [#27069] Related-list order: each entry names a CHILD object, or
    // `object.field` for one of that child's FKs to this object, never a field
    // of this object, so nothing here is this object's to deny. Read as
    // unclassified it would over-mask an entry whose child shares a denied
    // field's name. [#35899 · #41415] An object entry's `columns` name fields
    // of that CHILD: never judged against THIS object's denied set, but against
    // the caller's readable set on the child, fail closed (`relatedListEntries`).
    // Its `label` is author text, and the built-in tab names (`sys_attachment`,
    // …) name objects.
    relatedLists: relatedListEntries,
    // Expressions.
    titleFormat: expression,
    uiReadonlyWhen: objectHandLock,
    // [ADR-0162 D1] The closed states: KEYED by a field of this object, each
    // value a list of that field's option codes (literals, never a field
    // reference). An entry whose key is a denied field goes — the field does
    // not exist for that caller, nor do the states it closes on — and an
    // emptied map is deleted. The engine judges the stored declaration
    // whoever is served what; this is the served document only.
    closedStates: recordOf(keep, true),
    // Rule entries — dropped whole when they mention a denied field.
    validations: ruleEntries,
    indexes: ruleEntries,
    activityMilestones: ruleEntries,
    // [#24338] The object's default row scope: ONE row-level security policy whose
    // `using` / `check` are CEL over this object's record, so a rule entry in all
    // but arity, dropped whole when it mentions a denied field. It is server
    // policy the caller cannot evaluate, and its text describes the field.
    defaultRowScope: ruleEntry,
    // [#25234] Declarative membership keys: each entry names a user column, a
    // value column and an optional CEL `filter` over this object's record, so a
    // rule entry per key (keyed by the key name, never a field), dropped whole
    // when it mentions a denied field: server policy the caller cannot evaluate.
    membershipKeys: recordOf(ruleEntry),
    // Blocks.
    // `transfer` (the Change Owner switch) is the same boolean-or-predicates union
    // as the four CRUD flags, so it takes their disposition.
    userActions: block({ create: crudFlag, import: crudFlag, edit: crudFlag, delete: crudFlag, exportCsv: keep, transfer: crudFlag }),
    external: block({
        remoteName: keep, remoteSchema: keep, writable: keep, introspectedAt: keep, ignoreColumns: keep,
        columnMap,
    }),
    fieldGroups: arrayOf(fieldGroupEntry({
        key: keep, label: keep, icon: keep, description: keep, collapse: keep,
        defaultExpanded: keep, collapsible: keep, collapsed: keep, visibleWhen: expression,
        // [#27069] A child relationship (child object, or `object.field`), as a
        // `relatedLists` entry is: no field of this object.
        relatedList: keep,
        // [#35900] The group's own member list: field names of this object, so
        // a denied one is filtered out and the readable rest keep their order.
        fields: names,
        // [#41414] The placed table's columns, entry columns and totals column
        // name fields of the CHILD the group places: never judged against THIS
        // object's denied set (an unrelated child column sharing a denied
        // name would go), but against the caller's readable set on the child,
        // by `fieldGroupEntry` after this table runs (`scrubPlacedTableKeys`).
        // `inlineEdit` is a form factor.
        tableColumns: keep, formColumns: keep, amountField: keep, inlineEdit: keep,
    })),
    tenancy: block({ enabled: keep, tenantField: pointer }),
    lifecycle: block({
        class: keep, storage: keep, archive: keep, reclaim: keep,
        retention: block({ maxAge: keep, onlyWhen: fieldKeyed }),
        ttl,
    }),
    publicSharing: block({
        enabled: keep, allowedAudiences: keep, allowedPermissions: keep, maxExpiryDays: keep,
        redactFields: names, eligibility: expression,
    }),
    // Presentation entries.
    // A view KEYED by a denied field's name goes too: the key is shown to the caller.
    listViews: recordOf(presentationEntry(LIST_VIEW_NAME_LISTS), true),
    // An action's `params` are read one by one: a param's `field` under
    // `objectOverride` belongs to the object it names (see `actionParamReadsDenied`).
    // An action's `notices` are display only: only each notice's `visible` is
    // read (see `actionNotices`); its `title` / `body` are prose.
    // An action's handler is never a read (see `ACTION_SCRIPT_KEYS`).
    // The holes of its declared sentences are not either (see `ACTION_SENTENCE_POSITIONS`).
    actions: arrayOf(presentationEntry({}, {
        ...ACTION_SCRIPT_READS,
        params: actionParams,
        notices: actionNotices,
        refusals: actionSentences('refusals'),
        texts: actionSentences('texts'),
    })),
    ...PROTECTION_ENVELOPE,
};

/**
 * Remove every reference to a `denied` field from an object document whose
 * `fields` map has ALREADY been projected (so every field left in it is
 * readable). Returns the same reference when nothing referenced a denied field.
 *
 * [#21884] `related` is the caller's readable set on each OTHER object an
 * action param reads through `objectOverride` (see {@link MaskScope.related});
 * a read of an object it does not resolve drops its action. So a document with
 * such a read is walked even when nothing of THIS object is denied.
 */
export function maskDeniedFieldReferences(
    document: Record<string, unknown>,
    denied: ReadonlySet<string>,
    related: MaskScope['related'] = NO_RELATED.related,
): Record<string, unknown> {
    if (denied.size === 0 && objectOverrideReads(document).length === 0) return document;
    const scope: MaskScope = {
        ...(typeof document.name === 'string' ? { objectName: document.name } : {}),
        related,
    };
    const { fields, ...rest } = document;
    const scrubbedRest = scrubRecord(rest, OBJECT_REFERENCE_POSITIONS, denied, scope);

    let scrubbedFields = fields;
    if (fields && typeof fields === 'object' && !Array.isArray(fields)) {
        const scrubbed = recordOf(readableField)(fields, denied);
        // A field definition is never REMOVEd by its own scrub (only keys inside
        // it are), so the map keeps exactly the projected field set.
        scrubbedFields = scrubbed === REMOVE ? {} : scrubbed;
    }

    if (scrubbedRest === rest && scrubbedFields === fields) return document;
    // Rebuilt in the document's own key order, so a masked body differs from
    // the full one only where a reference was removed.
    const out: Record<string, unknown> = {};
    for (const key of Object.keys(document)) {
        if (key === 'fields') out.fields = scrubbedFields;
        else if (Object.prototype.hasOwnProperty.call(scrubbedRest, key)) out[key] = scrubbedRest[key];
    }
    return out;
}
