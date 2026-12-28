// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The flow's TEXT-slot renderer, and the variable map every node executor
 * reads.
 *
 * A text slot — a notify `title` / `message` / `actionUrl` / `dedupKey`, an
 * http `url` and each `headers` value, a screen `title` / `description`, a refusing `end`
 * node's `message` (#22110, ADR-0032 D3; #19939) — renders ADR-0032 §3's
 * `{{ }}` holes through the formula template engine, via
 * {@link renderTextSlot} below. A single-brace `{…}` token there is refused
 * before a run starts (`@objectstack/spec/automation`'s
 * `flow-text-slot-template.ts`).
 *
 * Nothing in a flow reads the single-brace `{…}` template dialect any more.
 * The 17.x interpolator that lived here — `interpolate`, `interpolateString`,
 * `resolveToken` and its function table — is deleted (#19939, ADR-0032
 * Sequencing 6: "delete the single-brace resolver"): every position that read
 * it is a VALUE slot (a CEL value envelope, or a literal handed on as written,
 * `value-slot-map.ts`), a TEXT slot (`{{ }}` holes), or a literal read as
 * written, and the doors refuse a `{…}` token at each with its replacement.
 * The spec's `flow-template-token.ts` keeps the judges' frozen reading of the
 * retired grammar, so a refusal can still name each token's replacement.
 */

import { templateEngine } from '@objectstack/formula';
import { markGuardRefusal } from '../guard-refusal.js';
import { bindPath, isPlainObject, isSkippedScopeKey, scopeContainer } from '../scope-key-segments.js';

export type VariableMap = Map<string, unknown>;

/**
 * A text slot's `{{ }}` template that does not compile (#22110) — a hole
 * holding logic or an unknown formatter (`{{ a + b }}`, `{{ x | bogus }}`), or
 * unbalanced delimiters. The doors (`registerFlow`, `objectstack validate`)
 * compile every text slot first, so this is met only by a flow that reached the
 * executor without them. A guard refusal (#3863): the metadata is wrong,
 * re-running the flow unchanged can never succeed, and a `fault` edge must not
 * swallow it into a notification sent with its holes unfilled. The same error
 * carries a `{{ amount | currency }}` hole with no argument met by a run whose
 * organization has no default currency ({@link renderTextSlot}): nothing is
 * sent until the organization sets one or the hole names its code.
 */
export class FlowTextTemplateError extends Error {
    /** The template text as authored. */
    readonly source: string;

    constructor(source: string, message: string) {
        super(message);
        this.name = 'FlowTextTemplateError';
        this.source = source;
        markGuardRefusal(this);
    }
}

/**
 * The flow's variables as the scope a text slot's `{{ }}` holes read — each
 * variable a root (`{{ record.name }}`, `{{ summary }}`, `{{ $error.message }}`),
 * and a node output stored under a flat dotted key (`n1.result`) reachable as
 * the path it spells (`{{ n1.result }}`).
 *
 * The nesting follows the 17.x interpolator's precedence: a declared variable
 * wins over a flat key sharing its head (`{a.b}` walked `a`'s value and never
 * read a flat `a.b`), so such a key is not merged into the variable. Between two
 * flat dotted keys where one lies inside an object held under the other, the one
 * that entered the run later is read, as a condition reads it (`celScope`): what
 * an assignment sets as `n1.calc.fee` is read over the `fee` of an object held as
 * `n1.calc`. Any other value held on the way (a list, a text, `null`) is read as
 * it is. And no value the run holds is written into.
 *
 * It follows the rule `../scope-key-segments.ts` states for every scope
 * builder here, the CEL one included: every container it creates (the root
 * too) has no prototype, and a key with a skipped segment binds nothing.
 */
export function textTemplateScope(variables: VariableMap): Record<string, unknown> {
    const scope = scopeContainer();
    const owned = new WeakSet<object>([scope]);
    const dotted: Array<[string[], unknown]> = [];
    for (const [key, value] of variables) {
        const segments = key.split('.');
        if (isSkippedScopeKey(segments)) continue;
        if (segments.length > 1) dotted.push([segments, value]);
        else scope[key] = value;
    }
    const undeclared = dotted.filter(([[head]]) => scope[head!] === undefined);
    for (const [segments, value] of undeclared) {
        if (!runsThroughValue(scope, segments)) bindPath(scope, segments, value, owned);
    }
    return scope;
}

/** Whether the path `segments` runs through a value that is no plain object. */
function runsThroughValue(scope: Record<string, unknown>, segments: readonly string[]): boolean {
    let at = scope;
    for (const segment of segments.slice(0, -1)) {
        const next = at[segment];
        if (next === undefined) return false;
        if (!isPlainObject(next)) return true;
        at = next;
    }
    return false;
}

/**
 * Render a flow TEXT slot — a notify `title` / `message`, a screen `title` /
 * `description`, a refusing `end` node's `message` — through the formula
 * template engine (#22110, ADR-0032 D3): `{{ path }}` and
 * `{{ path | formatter[:arg] }}` holes over {@link textTemplateScope}, every
 * other character literal. ONE renderer for every text slot — ⛔ never a second
 * template engine: the refusing `end` node's message "goes through the same
 * interpolation a screen `description` gets" (#15788), and so does a
 * notification.
 *
 * Value→string is the engine's, defined per value (ADR-0032 §3): `null` /
 * absent renders nothing, an object or array renders as JSON, a `Date` as its
 * ISO text, and a formatter makes the rest explicit (`{{ amount | currency }}`,
 * `{{ due | date:iso }}`). The formatters render in the engine's default
 * `en-US`: a flow variable named `locale` is a value like any other, never the
 * formatters' locale (#26232 — the engine reads that from its own reserved
 * channel, not from a root).
 *
 * `currency` is the run's tenant default currency
 * (`AutomationContext.currency`, seeded at run setup from the
 * organization's `localization.currency` setting), the code a
 * `{{ amount | currency }}` hole with no argument formats in. It rides the
 * engine's reserved `currency` channel, so a flow variable named `currency` is
 * a value like any other. Without one such a hole does not render: the throw
 * below names the hole, and nothing goes out with the amount in a guessed
 * currency.
 *
 * Absent in, absent out: a slot the author left unset — or one that renders
 * no text at all — returns `undefined`, so a screen falls back to its node
 * label and a notification with no title fails its own guard.
 *
 * A template that does not compile throws {@link FlowTextTemplateError}, a
 * guard refusal. A single-brace `{token}` is NOT read here: it is refused by
 * every door before a run starts (`flow-text-slot-template.ts`), and reaching
 * this renderer it is literal text.
 */
export function renderTextSlot(value: unknown, variables: VariableMap, currency?: string): string | undefined {
    if (value == null) return undefined;
    const source = String(value);
    const result = templateEngine.evaluate(
        { dialect: 'template', source },
        { extra: textTemplateScope(variables), ...(currency ? { currency } : {}) },
    );
    if (!result.ok) {
        throw new FlowTextTemplateError(source, `flow text template \`${source}\`: ${result.error.message}`);
    }
    const text = String(result.value);
    return text === '' ? undefined : text;
}

/**
 * [#28056] The run contexts whose tenant-currency read FAILED, each with the
 * read's error text. Run setup notes a context here when the
 * `FlowTenantCurrencyResolver` rejects, so a text slot's refusal can tell "the
 * organization has no default" from "the read learned nothing". Held beside the
 * context, never on it: `AutomationContext` has no member for it, and a
 * persisted context must not carry one run's transient fault into the next.
 */
const tenantCurrencyReadFaults = new WeakMap<object, string>();

/**
 * Stands in for the tenant default when a refusal is probed. `XXX` is ISO
 * 4217's "no currency" code, so a hole formats with it. Never shown: the probe
 * only renders.
 */
const NO_CURRENCY_PROBE = 'XXX';

/** Record that `context`'s run could not read its organization's default currency. */
export function noteTenantCurrencyReadFault(context: object, err: unknown): void {
    tenantCurrencyReadFaults.set(context, err instanceof Error ? err.message : String(err));
}

/** `context` with the note of `from`, whose copy it is: a copy is another object, and holds none of its own. */
export function carryTenantCurrencyReadFault<C extends object>(from: object, context: C): C {
    const fault = tenantCurrencyReadFaults.get(from);
    if (fault !== undefined) tenantCurrencyReadFaults.set(context, fault);
    return context;
}

/**
 * [#28056] Grade a node's thrown failure against a failed tenant-currency read.
 *
 * A {@link FlowTextTemplateError} is a guard refusal. That is right when the
 * read succeeded: the organization has no default, and only a setting or the
 * hole's own code cures it. When the read FAILED for this run's `context`, the
 * slot is rendered once more with {@link NO_CURRENCY_PROBE} as the default:
 *
 * - The probe renders: the only refusal was the missing default, which the read
 *   would have supplied. A plain `Error` is returned instead, without the guard
 *   brand, so a `fault` edge routes it like any runtime failure, and the run
 *   can succeed once the read does.
 * - The probe still refuses: a default cannot cure the slot, and the refusal is
 *   returned as it stands.
 *
 * Any other failure, and every refusal after a read that succeeded, is returned
 * unchanged. The messaging channels grade the same refusal the same way
 * (#27257).
 */
export function gradeAfterTenantCurrencyReadFault(err: unknown, variables: VariableMap, context: unknown): unknown {
    if (!(err instanceof FlowTextTemplateError) || typeof context !== 'object' || context === null) return err;
    const fault = tenantCurrencyReadFaults.get(context);
    if (fault === undefined) return err;
    try {
        renderTextSlot(err.source, variables, NO_CURRENCY_PROBE);
    } catch {
        return err;
    }
    return new Error(
        `flow text template \`${err.source}\`: a hole formats in the tenant default currency, and the ` +
        `organization's \`localization.currency\` setting could not be read (${fault}), so the text was not ` +
        'rendered. The read failure is transient: the run can succeed once the setting can be read.',
    );
}
