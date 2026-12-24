// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * `notify` / `http` config contracts — the #4001 批 9 closure (#4045, #4277).
 *
 * These are LIVE execute-time contracts (`parse-config.ts`), so what is pinned
 * here is behaviour: a shape accepted runs, a shape rejected refuses the node
 * as a guard. Before this batch an undeclared key was deleted in silence at
 * this seam and the step reported success without it.
 *
 * The `guidance` assertions are the load-bearing half. This campaign's finding
 * 7 is that a rejection's PROSE is behaviour — it tells the author what to do
 * next, and a confidently wrong prescription is worse than none, because the
 * author has no reason to doubt it. Every entry asserted below was measured
 * against real payloads in the repo before it was written.
 */

import { describe, expect, it } from 'vitest';
import { z } from 'zod';

import { HttpConfigSchema, NotifyConfigSchema } from './io-node-config.zod.js';
import { flowNodeConfigRefusals } from './flow-node-config-refusals.js';
import { FlowSchema } from './flow.zod.js';
import {
  TYPED_EXPRESSION_DIALECT_ONLY,
  TYPED_EXPRESSION_SOURCE_REQUIRED,
  tmpl,
} from '../shared/expression.zod.js';
import { TEXT_SLOT_TEMPLATE_REFUSAL } from './flow-text-slot-template.js';
import { VALUE_SLOT_TEMPLATE_REFUSAL } from './flow-value-slot-template.js';
import { VALUE_ENVELOPE_REFUSAL } from './builtin-node-config.zod.js';
import { getSchemalessNodeConfigJsonSchemas } from './schemaless-node-config.zod.js';

/** The unknown-key message, or `undefined` when the shape was accepted. */
function unknownKeyMessage(schema: { safeParse(v: unknown): { success: boolean; error?: { issues: ReadonlyArray<{ code: string; message: string }> } } }, value: unknown): string | undefined {
  const result = schema.safeParse(value);
  if (result.success) return undefined;
  return result.error!.issues.find((i) => i.code === 'unrecognized_keys')?.message;
}

describe('NotifyConfigSchema — an unknown key is refused, not stripped', () => {
  // Since #9205 the declared keys split into TWO content paths that cannot
  // coexist on one node (see the mutual-exclusion pins below), so "accepts
  // every declared key" is two configs: the inline path carries every key
  // except `template`/`templateData`; the template path carries those two in
  // place of `title`/`message`.
  it('accepts every declared key (inline content path — unchanged by the template path)', () => {
    // [#19939] The value slots take a CEL value envelope or a literal,
    // `actionUrl` and `dedupKey` are text slots with `{{ }}` holes, and
    // `sourceObject`, `actorId` and `payload` are literals; a `{…}` token in any of them is
    // refused (pinned below).
    const full = {
      recipients: ['team:ops', { dialect: 'cel', source: 'record.assignee' }],
      title: 'New task',
      message: 'You have been assigned a task.',
      channels: ['inbox'],
      topic: 'notify',
      severity: 'info',
      sourceObject: 'showcase_task',
      sourceId: { dialect: 'cel', source: 'record.id' },
      actorId: 'usr_admin',
      actionUrl: '/task/{{ record.id }}',
      dedupKey: 'task-{{ record.id }}',
      payload: { taskName: 'Review', kind: 'task' },
    };
    // Every key survives the parse; `title`/`message` are template slots, so
    // their bare strings come back as the `{ dialect: 'template', source }`
    // envelope the slot normalizes to (pinned on its own below).
    expect(NotifyConfigSchema.parse(full)).toEqual({
      ...full,
      title: { dialect: 'template', source: 'New task' },
      message: { dialect: 'template', source: 'You have been assigned a task.' },
    });
  });

  it('accepts every declared key (template content path)', () => {
    const full = {
      recipients: { dialect: 'cel', source: 'record.watchers' },
      template: 'crm.large_deal_won',
      templateData: { dealName: { dialect: 'cel', source: 'record.name' }, amount: { dialect: 'cel', source: 'record.amount' } },
      channels: ['inbox', 'email'],
      topic: 'notify',
      severity: 'info',
      sourceObject: 'showcase_task',
      sourceId: 'task_1',
      actorId: 'usr_1',
      actionUrl: '/task/{{ record.id }}',
      dedupKey: 'task-{{ record.id }}',
      payload: { taskName: 'literal' },
    };
    expect(NotifyConfigSchema.parse(full)).toEqual(full);
  });

  it('rejects an undeclared key instead of dropping it', () => {
    // The pre-批-9 behaviour, stated as the thing that is no longer true:
    // this parsed clean and the notification went out without a click target.
    const message = unknownKeyMessage(NotifyConfigSchema, {
      recipients: ['u1'], title: 'hi', sourceObjectt: 'showcase_task',
    });
    expect(message).toContain('this notify node config');
    expect(message).toContain('`sourceObjectt`');
    // A one-character typo IS reachable by edit distance, so the suggestion
    // must fire — this is the cheap half the curated table does not cover.
    expect(message).toContain('`sourceObjectt` → `sourceObject`');
  });

  it.each([
    ['to', ['u1'], '`recipients`'],
    ['subject', 'New task', '`title`'],
    ['body', 'Body text', '`message`'],
    ['url', '/task/1', '`actionUrl`'],
    ['source', { object: 'showcase_task', id: '1' }, '`sourceObject` + `sourceId`'],
  ] as ReadonlyArray<[string, unknown, string]>)(
    'names the canonical key AND the disagreeing-pair case for the retired `%s` alias',
    (key, value, canonical) => {
      const message = unknownKeyMessage(NotifyConfigSchema, {
        recipients: ['u1'], title: 'hi', [key]: value,
      });
      expect(message).toContain(canonical);
      // Both readings must be served. An author meets this refusal for the
      // retired spelling itself — the conversion left the load path at 18 —
      // so the prescription is the rename, naming the release. A stored flow
      // reaches it after the rehydration seam replayed the conversion, so it
      // still carries the alias only beside a canonical key holding a
      // DIFFERENT value (#4923: an identical twin is deleted by the
      // conversion). Without this half the rename is wrong for that population.
      expect(message).toContain('was removed in @objectstack/spec 18');
      expect(message).toMatch(/delete|reconcile/i);
      // The reconciliation reading has to name the OTHER key too, or the
      // author cannot see which two spellings disagree.
      expect(message).toMatch(/DIFFERENT|differ/i);
    },
  );

  it('lists every violated key in one refusal', () => {
    const message = unknownKeyMessage(NotifyConfigSchema, {
      recipients: ['u1'], title: 'hi', to: ['u2'], subject: 'x',
    });
    expect(message).toContain('`to`');
    expect(message).toContain('`subject`');
  });

  it('never suggests a key the schema does not accept (finding 12)', () => {
    const message = unknownKeyMessage(NotifyConfigSchema, {
      recipients: ['u1'], title: 'hi', nonsense: 1,
    })!;
    const suggested = [...message.matchAll(/→ `([^`]+)`/g)].map((m) => m[1]!);
    for (const key of suggested) {
      expect(NotifyConfigSchema.safeParse({ recipients: ['u1'], title: 'hi', [key]: 'x' })
        .error?.issues.some((i) => i.code === 'unrecognized_keys')).not.toBe(true);
    }
  });

  it('sourceObject/sourceId describes state the documented pair tolerance, not a phantom requirement', () => {
    const shape = (NotifyConfigSchema as unknown as { shape: Record<string, { description?: string }> }).shape;
    for (const [key, partner] of [
      ['sourceObject', 'sourceId'],
      ['sourceId', 'sourceObject'],
    ] as const) {
      const doc = shape[key]!.description ?? '';

      // Non-empty arm FIRST — the negative arm below passes vacuously on ''
      // (the #6918 demonstration), so this arm is what gives it teeth.
      expect(doc.length, `${key} .describe() must not be empty`).toBeGreaterThan(0);

      // Substance, by idiom borrowed from the module JSDoc (#6881 — no third
      // spelling): the pair only takes effect together, and a half-specified
      // click-through target is DROPPED at execute time rather than rejected
      // at the gate.
      expect(doc).toMatch(/only takes effect together/i);
      expect(doc).toContain(partner);
      expect(doc).toMatch(/dropped at execute time/i);

      // The #7085 defect: "Requires <partner>." read as gate-enforced
      // requiredness, while the schema deliberately keeps both keys optional
      // (module JSDoc: the executor tolerates/drops the half pair). The
      // phantom-requirement wording must not return in any casing or tense.
      expect(doc).not.toMatch(/\brequire[sd]?\b/i);
    }

    // The tolerance the describes now document, proven live on the same
    // schema — this is the acceptance face this change must NOT move: each
    // half pair still parses green.
    expect(NotifyConfigSchema.safeParse({ recipients: 'u1', title: 't', sourceObject: 'showcase_task' }).success).toBe(true);
    expect(NotifyConfigSchema.safeParse({ recipients: 'u1', title: 't', sourceId: 'r1' }).success).toBe(true);
  });

  // ── #7086 — severity is a CLOSED vocabulary, at the gate and not only in prose ──
  //
  // Until this change `severity` was a bare `z.string()` whose `.describe()`
  // read `'info | warning | critical'`. The enumeration lived only in the
  // sentence, so `'urgent'` parsed green here, was forwarded raw by the
  // executor, and was blind-cast by the dispatcher
  // (`(p.severity as Notification['severity']) ?? 'info'`) into a union that
  // declares those values impossible — silently falling through every
  // downstream `switch`. The three surfaces that already agreed on the closed
  // set: this describe, `Notification['severity']`, and the
  // `sys_inbox_message.severity` select field.
  describe('severity — the closed info | warning | critical vocabulary', () => {
    /** The `severity` issues of a failed parse, or `[]` when it was accepted. */
    function severityIssues(value: unknown): ReadonlyArray<{ code: string; message: string }> {
      const result = NotifyConfigSchema.safeParse({ recipients: 'u1', title: 't', severity: value });
      if (result.success) return [];
      return result.error.issues.filter((i) => i.path.length === 1 && i.path[0] === 'severity');
    }

    // Green BOTH before and after this change — pre-fix everything parsed, so
    // these prove nothing about the tightening. Stated plainly because the
    // template presumes before-green/after-red: their real job is the opposite
    // direction, that closing the gate did not OVERSHOOT and take a legal
    // spelling with it.
    it.each(['info', 'warning', 'critical'])('accepts the declared value %s', (value) => {
      expect(NotifyConfigSchema.safeParse({ recipients: 'u1', title: 't', severity: value }).success).toBe(true);
    });

    // The pins that carry the change. Measured RED on `origin/main` before the
    // fix — all three parsed green there (probe on 3e8e669c0).
    //
    // `code` + `path`, never a bare `success === false`: a strictObject rejects
    // for several reasons, so an assertion that only asks "did it fail" would
    // stay green if the refusal ever came from an unknown key instead of the
    // vocabulary — the two defects this file has to keep apart.
    it.each([
      ['urgent', 'an out-of-vocabulary spelling'],
      ['INFO', 'a casing variant — the vocabulary is lower-case'],
      ['', 'the empty string, which used to degrade to `info` two layers down'],
    ])('rejects %s (%s)', (value) => {
      const issues = severityIssues(value);
      expect(issues.map((i) => i.code)).toEqual(['invalid_value']);
      // The prescription is behaviour (this file's stated load-bearing half):
      // the refusal has to tell the author what IS legal, or an AI author who
      // guessed `urgent` has nothing to correct towards (ADR-0033).
      for (const legal of ['info', 'warning', 'critical']) {
        expect(issues[0]!.message).toContain(legal);
      }
    });

    it('declares the vocabulary in the TYPE, not only in the sentence', () => {
      const shape = (NotifyConfigSchema as unknown as {
        shape: Record<string, { description?: string; unwrap(): { options?: readonly string[] } }>;
      }).shape;

      // The gate itself carries the closed set — this is what `'urgent'`
      // now collides with, and what the generated reference renders as the
      // `Enum<...>` type column instead of a free-text `string`.
      expect(shape.severity!.unwrap().options).toEqual(['info', 'warning', 'critical']);

      // …and the describe is now a sentence about the field rather than a
      // bare value list standing in for a gate that did not exist. Non-empty
      // arm first, so the negative arm below cannot pass vacuously (#6918).
      const doc = shape.severity!.description ?? '';
      expect(doc.length, 'severity .describe() must not be empty').toBeGreaterThan(0);
      expect(doc).toMatch(/messaging service/i);
      expect(doc, 'the vocabulary belongs in the enum, not smuggled back into prose').not.toMatch(/\|/);
    });
  });

  // ── #9205 — the localizable content path: `template` + `templateData` ──
  //
  // Ruled 「立项，走 emailTemplates 路线」: a notify node references a
  // `sys_email_template` bundle by name and the delivery path resolves
  // `(name, locale)` at delivery time. Inline `title`/`message`
  // stay fully valid (the acceptance faces above) as the non-localizable
  // path; the two paths are mutually exclusive — loud refusal over silent
  // precedence, following `objectNavTargetExclusivity` (ui/app.zod.ts).
  //
  // The `locale` half of that pair is pinned below to the PER-RECIPIENT chain
  // the delivery path enforces since #13881 (maintainer ruling 2026-09-01):
  // the recipient's own `sys_user.locale`, else the deployment default.
  // Until that ruling these strings pinned the OPPOSITE — one value for the
  // whole notification (`payload.locale`, interpolated once before fan-out,
  // else the deployment default), because the 2026-08-13 ruling had deferred
  // a per-user locale until measured pull. The assertions pin the substance
  // of the chain, both rungs named, and REFUSE the retired single-value
  // wording: a future edit that says "one value for the whole notification"
  // or "not one per recipient" again turns these RED, because the wording an
  // author reads is the whole contract here — declared must equal enforced.
  describe('template reference — notify content localized through an email template', () => {
    /** Custom (superRefine) issues at exactly `path`, or `[]` when accepted. */
    function customIssuesAt(value: unknown, path: string): ReadonlyArray<{ code: string; message: string }> {
      const result = NotifyConfigSchema.safeParse(value);
      if (result.success) return [];
      return result.error.issues.filter(
        (i) => i.code === 'custom' && i.path.length === 1 && i.path[0] === path,
      );
    }

    it('accepts a template-only node (no inline title) — RED before the template path existed, when `template` was an unrecognized key', () => {
      expect(NotifyConfigSchema.safeParse({
        recipients: ['u1'],
        template: 'crm.large_deal_won',
        // [#19939] A templateData value is a value slot: a CEL envelope (a
        // `{…}` token there is refused, pinned below).
        templateData: { dealName: { dialect: 'cel', source: 'record.name' } },
      }).success).toBe(true);
    });

    it('accepts a template reference without templateData (a template may need no variables)', () => {
      expect(NotifyConfigSchema.safeParse({
        recipients: ['u1'],
        template: 'crm.weekly_digest',
      }).success).toBe(true);
    });

    it('refuses template + inline title/message, naming both paths and which to keep', () => {
      for (const inline of [{ title: 'Deal won' }, { message: 'Body' }, { title: 'Deal won', message: 'Body' }]) {
        const issues = customIssuesAt({ recipients: ['u1'], template: 'crm.large_deal_won', ...inline }, 'template');
        // `code` + `path`, never a bare `success === false` (the #7086 lesson):
        // a strictObject refuses for several reasons, and this pin must stay
        // apart from an unknown-key refusal.
        expect(issues, `combo ${Object.keys(inline).join('+')} must be refused at ['template']`).toHaveLength(1);
        const msg = issues[0]!.message;
        // The prescription is behaviour: both keys named, the localizable path
        // identified, and the fix stated.
        expect(msg).toContain('`template`');
        expect(msg).toContain('`title`');
        // The localizable path is identified by what it actually resolves —
        // `(name, locale)` with both rungs of the per-recipient chain named
        // (#13881): the recipient's own column, then the deployment default.
        expect(msg).toMatch(/\(name, locale\)/);
        expect(msg).toContain('`sys_user.locale`');
        expect(msg).toMatch(/deployment default/);
        expect(msg).toMatch(/per recipient/);
        expect(msg).not.toMatch(/not per recipient/);
        expect(msg).not.toMatch(/one locale per notification/);
        expect(msg).toMatch(/delete `title`\/`message`/);
        expect(msg).toMatch(/silently ignore/);
      }
    });

    it('refuses templateData without template — nothing would ever read it', () => {
      const issues = customIssuesAt({ recipients: ['u1'], title: 'hi', templateData: { a: 1 } }, 'templateData');
      expect(issues).toHaveLength(1);
      expect(issues[0]!.message).toContain('`template`');
    });

    it('refuses a node with NEITHER inline title NOR template (at-least-one; a bare missing title was refused before the template path too, as invalid_type)', () => {
      const issues = customIssuesAt({ recipients: ['u1'] }, 'title');
      expect(issues).toHaveLength(1);
      expect(issues[0]!.message).toContain('`template`');
      expect(issues[0]!.message).toContain('`title`');
    });

    it('states the localization contract in the describes, plainly', () => {
      const shape = (NotifyConfigSchema as unknown as { shape: Record<string, { description?: string }> }).shape;

      // Non-empty arms first, so the pattern arms cannot pass vacuously (#6918).
      const templateDoc = shape.template!.description ?? '';
      expect(templateDoc.length, 'template .describe() must not be empty').toBeGreaterThan(0);
      // The contract: resolves by (name, locale) at delivery time…
      expect(templateDoc).toMatch(/\(name, locale\)/);
      expect(templateDoc).toMatch(/delivery time/);
      // …among the email templates themselves (ADR-0131 D6/D10): the
      // `email_template` items the registry serves — built-in, declared by an
      // app, or authored in App Studio — and never the retired `sys_email_template`
      // rows, which no send reads any more.
      expect(templateDoc).toContain('`email_template`');
      expect(templateDoc).toMatch(/built-in, declared by an app, or authored in App Studio/);
      expect(templateDoc).not.toContain('sys_email_template');
      // …with the locale named as what it IS since #13881 — resolved per
      // recipient, after fan-out, from the recipient's own `sys_user.locale`
      // with the deployment default underneath. Both rungs are pinned by
      // name, and the retired single-value wording is refused: "one value for
      // the whole notification" would tell an author that converting the
      // nodes does NOT localize per user, which is now false.
      expect(templateDoc).toMatch(/per recipient/);
      expect(templateDoc).toContain('`sys_user.locale`');
      expect(templateDoc).toMatch(/deployment default/);
      // Studio renders this describe as form help: the rung is named in product
      // words, never as the service interface that implements it (#22093).
      expect(templateDoc).not.toMatch(/\bI[A-Z]\w*Service\b/);
      expect(templateDoc).not.toMatch(/not one per recipient/);
      expect(templateDoc).not.toMatch(/one value for the whole notification/i);
      // The producer's pre-ruling knob is named as NOT consulted, so an author
      // who still writes `payload.locale` learns from the contract that it is
      // inert rather than from a recipient who got the wrong language.
      expect(templateDoc).toMatch(/`payload\.locale` is not consulted/);
      // The ruling's provenance lives in the code comment above the key, not
      // in the help text an author reads (#22093).
      expect(templateDoc).not.toMatch(/\bruling\b|\b20\d\d-\d\d-\d\d\b/i);
      // …and it is a RAW cross-reference, like topic/channels.
      expect(templateDoc).toMatch(/no `\{token\}` interpolation/i);

      // Inline strings are the non-localizable path, said out loud on both.
      for (const key of ['title', 'message'] as const) {
        const doc = shape[key]!.description ?? '';
        expect(doc.length, `${key} .describe() must not be empty`).toBeGreaterThan(0);
        expect(doc).toMatch(/not localizable/i);
      }

      // templateData names its coupling to template.
      const dataDoc = shape.templateData!.description ?? '';
      expect(dataDoc.length, 'templateData .describe() must not be empty').toBeGreaterThan(0);
      expect(dataDoc).toMatch(/together with `template`/);
    });
  });

  // The dialect table in `shared/expression.zod.ts` lists notification
  // subjects/bodies as `template` slots, and the executor already interpolated
  // `title`/`message` — but both were `z.string()`, so the envelope `tmpl`
  // builds was refused at the execute-time parse (`expected string, received
  // object`). They are typed with the shared template input now: both
  // spellings parse, to ONE value, and everything else is still refused.
  describe('title / message — template slots (the bare string and the template envelope)', () => {
    const TEXT = '[{{ record.priority }}] {{ record.subject }}';

    /** Issues at exactly `[key]`, as `{ code, message }`, or `[]` when accepted. */
    function issuesAt(value: unknown, key: string): ReadonlyArray<{ code: string; message: string }> {
      const result = NotifyConfigSchema.safeParse(value);
      if (result.success) return [];
      return result.error.issues
        .filter((i) => i.path.length === 1 && i.path[0] === key)
        .map((i) => ({ code: i.code, message: i.message }));
    }

    it('parses both spellings on both keys, and they parse to the same value', () => {
      const bare = NotifyConfigSchema.safeParse({ recipients: ['u1'], title: TEXT, message: TEXT });
      const envelope = NotifyConfigSchema.safeParse({
        recipients: ['u1'],
        title: { dialect: 'template', source: TEXT },
        message: tmpl`[{{ record.priority }}] {{ record.subject }}`,
      });
      expect(bare.success, JSON.stringify(bare.error?.issues)).toBe(true);
      expect(envelope.success, JSON.stringify(envelope.error?.issues)).toBe(true);
      // The executor reads this parsed value, so one value is what makes the
      // two spellings render one notification (pinned end to end in
      // service-automation's `notify-template-slots.test.ts`).
      const expected = { dialect: 'template', source: TEXT };
      expect(bare.data?.title).toEqual(expected);
      expect(bare.data?.message).toEqual(expected);
      expect(envelope.data?.title).toEqual(expected);
      expect(envelope.data?.message).toEqual(expected);
    });

    // A refusal is the one place an author is told exactly what to write, and
    // an AI author writes it verbatim. Since protocol 18 these two slots'
    // renderer is the formula template engine (#22110, ADR-0032 D3), so their
    // refusals prescribe its `{{ }}` hole — never the 17.x single-brace
    // `{record.name}`, which is now refused on this very slot. The lint round
    // trip of each prescribed spelling is pinned in `@objectstack/lint`
    // (`lint-flow-patterns.test.ts`).
    const BARE_PRESCRIPTION = "`'{{ record.name }}'`";
    const ENVELOPE_PRESCRIPTION = "`{ dialect: 'template', source: '{{ record.name }}' }`";
    /** A single-brace `{record.name}` placeholder — the 17.x prescription. */
    const SINGLE_BRACE_PLACEHOLDER = /(^|[^{])\{record\.name\}(?!\})/;
    const BLANK = ['', '   '];
    const FOREIGN = [42, true, ['a'], { source: TEXT }, { dialect: 'cel', source: 'record.x' }];

    /** Every message in the refusal's tree: the union's own, then each branch issue beneath it. */
    function messagesIn(issue: { message: string; errors?: ReadonlyArray<ReadonlyArray<unknown>> }): string[] {
      const nested = (issue.errors ?? []).flat() as Array<{ message: string; errors?: ReadonlyArray<ReadonlyArray<unknown>> }>;
      return [issue.message, ...nested.flatMap(messagesIn)];
    }

    it('refuses a blank bare string, or a value that is neither a string nor a template envelope, with one issue prescribing `{{ record.name }}`', () => {
      for (const key of ['title', 'message'] as const) {
        const sentences = new Map<'blank' | 'foreign', Set<string>>([['blank', new Set()], ['foreign', new Set()]]);
        for (const [kind, values] of [['blank', BLANK], ['foreign', FOREIGN]] as const) {
          for (const value of values) {
            const label = `${key} = ${JSON.stringify(value)}`;
            const issues = issuesAt({ recipients: ['u1'], title: 'x', [key]: value }, key);
            expect(issues.map((i) => i.code), label).toEqual(['invalid_union']);
            const message = issues[0]!.message;
            expect(message, label).toContain(`\`${key}\``);
            expect(message, label).toContain(BARE_PRESCRIPTION);
            expect(message, label).toContain(ENVELOPE_PRESCRIPTION);
            sentences.get(kind)!.add(message);
          }
        }
        // One sentence per kind, and the two kinds are told apart.
        expect(sentences.get('blank')!.size, key).toBe(1);
        expect(sentences.get('foreign')!.size, key).toBe(1);
        expect([...sentences.get('blank')!][0]).not.toBe([...sentences.get('foreign')!][0]);
      }
    });

    it('prescribes no single-brace placeholder anywhere in the refusal — the branch issues the formatters expand included', () => {
      // `formatZodIssue` and the wire mapper both expand an `invalid_union`'s
      // branches beneath its own line, so a branch still naming the 17.x
      // `{record.name}` would reach the author under the right one.
      for (const key of ['title', 'message'] as const) {
        for (const value of [...BLANK, ...FOREIGN]) {
          const result = NotifyConfigSchema.safeParse({ recipients: ['u1'], title: 'x', [key]: value });
          const refusal = result.error!.issues.find((i) => i.path.length === 1 && i.path[0] === key)!;
          const messages = messagesIn(refusal as unknown as { message: string });
          expect(messages.length, `${key} = ${JSON.stringify(value)}: the tree was not read`).toBeGreaterThan(0);
          expect(messages.filter((m) => SINGLE_BRACE_PLACEHOLDER.test(m)), `${key} = ${JSON.stringify(value)}`).toEqual([]);
        }
      }
    });

    it('refuses a single-brace token left from the 17.x dialect, in either spelling, naming its hole spelling', () => {
      for (const key of ['title', 'message'] as const) {
        for (const value of ['Deal {record.name} won', tmpl`Deal {record.name} won`]) {
          const label = `${key} = ${JSON.stringify(value)}`;
          const issues = issuesAt({ recipients: ['u1'], title: 'x', [key]: value }, key);
          expect(issues.map((i) => i.code), label).toEqual(['custom']);
          expect(issues[0]!.message.startsWith(TEXT_SLOT_TEMPLATE_REFUSAL), label).toBe(true);
          expect(issues[0]!.message, label).toContain('`Deal {{ record.name }} won`');
        }
      }
      // A hole is the spelling, and a hole whose path starts with `$` is one.
      expect(NotifyConfigSchema.safeParse({ recipients: ['u1'], title: 'Failed: {{ $error.message }}' }).success).toBe(true);
    });

    it('reaches the build with the same prescription — the flow judge `FlowSchema`, `registerFlow` and `os validate` share', () => {
      for (const key of ['title', 'message'] as const) {
        for (const value of ['   ', 42]) {
          const refusals = flowNodeConfigRefusals('notify', { recipients: ['u1'], title: 'x', [key]: value })
            .filter((r) => r.path === key);
          expect(refusals.map((r) => r.code), `${key} = ${JSON.stringify(value)}`).toEqual(['node-config-refused-by-contract']);
          expect(refusals[0]!.message).toContain(BARE_PRESCRIPTION);
          expect(refusals[0]!.message).not.toMatch(SINGLE_BRACE_PLACEHOLDER);
        }
      }
    });

    it('control — the shared template input keeps its own sentences: the notify ones name the slot', () => {
      // The notify slots take their own sentences; the shared one did not
      // move. `typed-expression-envelope-dialect.test.ts` pins it at the slots
      // that answer with it (`titleFormat`, the prompt template).
      expect(TYPED_EXPRESSION_SOURCE_REQUIRED.template).toContain("`'{{record.name}}'`");
      expect(TYPED_EXPRESSION_DIALECT_ONLY.template).toContain("`'{{record.name}}'`");
      for (const key of ['title', 'message'] as const) {
        const blank = issuesAt({ recipients: ['u1'], title: 'x', [key]: '' }, key)[0]!.message;
        const foreign = issuesAt({ recipients: ['u1'], title: 'x', [key]: 42 }, key)[0]!.message;
        expect(blank).not.toBe(TYPED_EXPRESSION_SOURCE_REQUIRED.template);
        expect(foreign).not.toBe(TYPED_EXPRESSION_DIALECT_ONLY.template);
      }
    });

    it('refuses an envelope with no non-blank `source` — the executor renders `source` and nothing else', () => {
      // The shared envelope arm is the persistence contract and admits both of
      // these; this slot's executor cannot render either, so the slot refuses
      // them by its own rule rather than letting a `title` fail every run or a
      // `message` go out empty.
      for (const key of ['title', 'message'] as const) {
        for (const value of [
          { dialect: 'template', ast: { kind: 'text' } },
          { dialect: 'template', source: '   ' },
        ]) {
          const issues = issuesAt({ recipients: ['u1'], title: 'x', [key]: value }, key);
          expect(issues.map((i) => i.code), `${key} = ${JSON.stringify(value)}`).toEqual(['custom']);
          expect(issues[0]!.message).toContain('`source`');
        }
      }
    });

    it('keeps the content-path rules exactly: an envelope title still excludes `template`, and one still satisfies "needs a content source"', () => {
      const combined = issuesAt(
        { recipients: ['u1'], template: 'crm.large_deal_won', title: tmpl`Deal {{ record.name }} won` },
        'template',
      );
      expect(combined.map((i) => i.code)).toEqual(['custom']);
      expect(NotifyConfigSchema.safeParse({ recipients: ['u1'], title: tmpl`Deal {{ record.name }} won` }).success)
        .toBe(true);
    });

    it('says what the slot takes and which placeholder spelling its renderer reads', () => {
      const shape = (NotifyConfigSchema as unknown as { shape: Record<string, { description?: string }> }).shape;
      for (const key of ['title', 'message'] as const) {
        const doc = shape[key]!.description ?? '';
        expect(doc.length, `${key} .describe() must not be empty`).toBeGreaterThan(0);
        expect(doc).toContain('`{ dialect: \'template\', source }`');
        expect(doc).toContain('`{{ }}`');
        // The text is interpolated, so "sent verbatim" was never true of it.
        expect(doc).not.toMatch(/verbatim/);
      }
    });
  });
});

// ── #19939 — the notify computed values are VALUE slots, its link a TEXT slot ──
//
// `recipients` (the value, or each entry of a list), the `templateData` and
// `payload` maps, `sourceObject`, `sourceId` and `actorId` take a CEL value
// envelope or a literal; a `{…}` token is refused by the one value-slot judge,
// naming its CEL spelling. `actionUrl` renders `{{ }}` holes; a `{…}` token is
// refused by the one text-slot judge.
describe('NotifyConfigSchema — the value slots, the literals and the `actionUrl` text slot (#19939)', () => {
  const CEL = (source: string) => ({ dialect: 'cel', source });
  const base = { recipients: 'u1', title: 'T' };

  /** The issues at exactly `path`. */
  function issuesAtPath(value: unknown, path: ReadonlyArray<string | number>): ReadonlyArray<{ code: string; message: string }> {
    const result = NotifyConfigSchema.safeParse(value);
    if (result.success) return [];
    return result.error.issues
      .filter((i) => JSON.stringify(i.path) === JSON.stringify(path))
      .map((i) => ({ code: i.code, message: i.message }));
  }

  /** Each value position: the config holding `value` there, and the path a refusal names. */
  const POSITIONS: ReadonlyArray<[string, (value: unknown) => Record<string, unknown>, ReadonlyArray<string | number>]> = [
    ['recipients', (value) => ({ ...base, recipients: value }), ['recipients']],
    ['recipients entry', (value) => ({ ...base, recipients: ['u1', value] }), ['recipients', 1]],
    ['templateData', (value) => ({ recipients: 'u1', template: 'crm.t', templateData: { who: value } }), ['templateData', 'who']],
    ['sourceId', (value) => ({ ...base, sourceId: value }), ['sourceId']],
  ];

  /**
   * Each LITERAL position — read as written, never evaluated: no flow computed
   * one, so no value slot is built there (the S4 ruling). The config holding
   * `value` there, the path a refusal names, and how the refusal names it.
   */
  const LITERALS: ReadonlyArray<[string, (value: unknown) => Record<string, unknown>, ReadonlyArray<string | number>, string]> = [
    ['sourceObject', (value) => ({ ...base, sourceObject: value }), ['sourceObject'], '`sourceObject` is the name of the object the notification links to, a literal the executor reads as written:'],
    ['actorId', (value) => ({ ...base, actorId: value }), ['actorId'], '`actorId` is the id of the user who caused the event, a literal the executor reads as written:'],
    ['payload', (value) => ({ ...base, payload: { who: value } }), ['payload', 'who'], '`payload.who` is a value merged into the notification payload, a literal the executor reads as written:'],
  ];

  it.each(POSITIONS)('%s: a CEL value envelope parses, newly accepted where the slot was string-typed', (_label, configOf) => {
    expect(NotifyConfigSchema.safeParse(configOf(CEL('record.owner'))).success).toBe(true);
  });

  it.each(POSITIONS)('%s: a literal string parses, written as it is', (_label, configOf) => {
    expect(NotifyConfigSchema.safeParse(configOf('usr_1')).success).toBe(true);
  });

  it.each(POSITIONS)('%s: a `{…}` token is refused at its own path, naming its CEL spelling', (_label, configOf, path) => {
    const issues = issuesAtPath(configOf('{record.owner}'), path);
    expect(issues.map((i) => i.code)).toEqual(['custom']);
    expect(issues[0]!.message.startsWith(VALUE_SLOT_TEMPLATE_REFUSAL)).toBe(true);
    expect(issues[0]!.message).toContain("Write `{record.owner}` as { dialect: 'cel', source: 'record.owner' }.");
  });

  it.each(POSITIONS)('%s: a malformed envelope is refused, leading with the value-envelope sentence', (_label, configOf) => {
    const result = NotifyConfigSchema.safeParse(configOf({ dialect: 'template', source: 'x' }));
    expect(result.success).toBe(false);
    expect(result.error!.issues.some((i) => i.message.startsWith(VALUE_ENVELOPE_REFUSAL))).toBe(true);
  });

  it('recipients: a list mixes strings and envelopes; anything else is refused naming the entry', () => {
    expect(NotifyConfigSchema.safeParse({ ...base, recipients: ['team:ops', CEL('record.watchers'), 'u2'] }).success).toBe(true);
    for (const entry of [42, null, ['u1'], { id: 'u1' }]) {
      const issues = issuesAtPath({ ...base, recipients: ['u1', entry] }, ['recipients']);
      expect(issues, JSON.stringify(entry)).toHaveLength(1);
      expect(issues[0]!.message).toContain('`recipients` is who the notification goes to');
      expect(issues[0]!.message).toContain('The entry at `[1]`');
    }
    expect(issuesAtPath({ ...base, recipients: 42 }, ['recipients'])[0]!.message).toContain('This one is a number.');
  });

  it('sourceId: a value that is neither a string nor an envelope is refused with the slot\'s rule', () => {
    const issues = issuesAtPath({ ...base, sourceId: 42 }, ['sourceId']);
    expect(issues).toHaveLength(1);
    expect(issues[0]!.message).toContain('`sourceId` is the');
    expect(issues[0]!.message).toContain('This one is a number.');
  });

  it.each(LITERALS)('%s (a literal): a string parses, written as it is', (_label, configOf) => {
    const parsed = NotifyConfigSchema.safeParse(configOf('crm_case'));
    expect(parsed.success).toBe(true);
  });

  it.each(LITERALS)('%s (a literal): a `{…}` token is refused at its own path with the literal remedy', (_label, configOf, path, lead) => {
    const issues = issuesAtPath(configOf('{record.owner}'), path);
    expect(issues.map((i) => i.code)).toEqual(['custom']);
    expect(issues[0]!.message.startsWith(lead)).toBe(true);
    expect(issues[0]!.message).toContain('a single-brace token is not resolved here; write the value.');
    expect(issues[0]!.message).toContain('Read as written, `{record.owner}` would reach the messaging service with its braces.');
    // Not the value slots' remedy: nothing evaluates here, so no envelope is offered.
    expect(issues[0]!.message).not.toContain(VALUE_SLOT_TEMPLATE_REFUSAL);
    expect(issues[0]!.message).not.toContain("dialect: 'cel'");
  });

  it.each(LITERALS)('%s (a literal): a CEL value envelope is refused — nothing evaluates it', (_label, configOf, path, lead) => {
    const issues = issuesAtPath(configOf(CEL('record.owner')), path);
    expect(issues).toHaveLength(1);
    expect(issues[0]!.message).toBe(`${lead} a CEL value envelope is not evaluated here; write the value.`);
  });

  it('payload (a literal): a token in a string at any depth of a value is refused at that string; data without one parses', () => {
    const issues = NotifyConfigSchema.safeParse({ ...base, payload: { meta: { by: ['x', 'for {name}'] }, n: 3 } });
    expect(issues.success).toBe(false);
    expect(issues.error!.issues.map((i) => i.path)).toEqual([['payload', 'meta', 'by', 1]]);
    expect(issues.error!.issues[0]!.message.startsWith('`payload.meta.by[1]` is a value merged into the notification payload')).toBe(true);
    // An envelope deeper in a value is data, as it always was: only a value itself was ever evaluated.
    expect(NotifyConfigSchema.safeParse({ ...base, payload: { meta: { by: ['x'], inner: { dialect: 'cel', source: 'x' } }, n: 3 } }).success).toBe(true);
  });

  it('sourceObject / actorId (literals): a value that is not a string is refused for its type', () => {
    for (const key of ['sourceObject', 'actorId'] as const) {
      const issues = issuesAtPath({ ...base, [key]: 42 }, [key]);
      expect(issues.map((i) => i.code), key).toEqual(['invalid_type']);
    }
  });

  it('actionUrl: a `{{ }}` hole parses; a single-brace token is refused with its hole spelling', () => {
    expect(NotifyConfigSchema.safeParse({ ...base, actionUrl: '/crm_case/{{ record.id }}' }).success).toBe(true);
    expect(NotifyConfigSchema.safeParse({ ...base, actionUrl: '/crm_case' }).success).toBe(true);
    const issues = issuesAtPath({ ...base, actionUrl: '/crm_case/{record.id}' }, ['actionUrl']);
    expect(issues.map((i) => i.code)).toEqual(['custom']);
    expect(issues[0]!.message.startsWith(TEXT_SLOT_TEMPLATE_REFUSAL)).toBe(true);
    expect(issues[0]!.message).toContain('`/crm_case/{{ record.id }}`');
  });

  it('dedupKey: a `{{ }}` hole and plain text parse; a single-brace token, a blank and a non-string are refused', () => {
    for (const dedupKey of ['low-stock-{{ record.id }}', 'daily']) {
      expect(NotifyConfigSchema.parse({ ...base, dedupKey }).dedupKey).toBe(dedupKey);
    }
    const token = issuesAtPath({ ...base, dedupKey: 'low-stock-{record.id}' }, ['dedupKey']);
    expect(token.map((i) => i.code)).toEqual(['custom']);
    expect(token[0]!.message.startsWith(TEXT_SLOT_TEMPLATE_REFUSAL)).toBe(true);
    expect(token[0]!.message).toContain('`low-stock-{{ record.id }}`');
    for (const blank of ['', '   ']) {
      const issues = issuesAtPath({ ...base, dedupKey: blank }, ['dedupKey']);
      expect(issues.map((i) => i.code), JSON.stringify(blank)).toEqual(['custom']);
      expect(issues[0]!.message).toContain('`dedupKey` is blank, so it names no key.');
    }
    // A CEL value envelope is a value slot's form; this slot is text.
    for (const value of [42, CEL('record.id')]) {
      expect(issuesAtPath({ ...base, dedupKey: value }, ['dedupKey']).map((i) => i.code)).toEqual(['invalid_type']);
    }
  });

  it('the build doors: a literal the contract refuses is the value arm\'s; an envelope and a token are their own judges\'', () => {
    // `[42]` has no other judge — the value arm refuses it, at the slot.
    expect(flowNodeConfigRefusals('notify', { ...base, recipients: ['u1', 42] }).map((r) => r.path)).toEqual(['recipients']);
    // A malformed envelope entry is the envelope pass's at `registerFlow` and
    // `objectstack validate` (at `recipients[0]`), and a token the value-slot
    // judge's: neither is reported a second time here.
    expect(flowNodeConfigRefusals('notify', { ...base, recipients: [{ dialect: 'template', source: 'x' }] })).toEqual([]);
    expect(flowNodeConfigRefusals('notify', { ...base, recipients: [CEL('   ')] })).toEqual([]);
    expect(flowNodeConfigRefusals('notify', { ...base, recipients: ['{record.owner}'] })).toEqual([]);
    expect(flowNodeConfigRefusals('notify', { ...base, sourceId: { dialect: 'cel' } })).toEqual([]);
    expect(flowNodeConfigRefusals('notify', { ...base, sourceId: 42 }).map((r) => r.path)).toEqual(['sourceId']);
  });

  it.each(LITERALS)('%s (a literal): the build doors refuse a token and an envelope in the contract\'s words — the run reads it as written', (_label, configOf, path, lead) => {
    const where = path.join('.');
    for (const value of ['{record.owner}', CEL('record.owner')]) {
      const refusals = flowNodeConfigRefusals('notify', configOf(value));
      expect(refusals.map((r) => [r.code, r.path]), JSON.stringify(value)).toEqual([['node-config-refused-by-contract', where]]);
      expect(refusals[0]!.message).toContain(`refused at \`${where}\` by the notify contract: ${lead}`);
    }
    // …and `FlowSchema.parse`, which reports through the same judge.
    const flow = {
      name: 'f', label: 'F', type: 'autolaunched',
      nodes: [
        { id: 'start', type: 'start', label: 'Start' },
        { id: 'n', type: 'notify', label: 'N', config: configOf('{record.owner}') },
        { id: 'end', type: 'end', label: 'End' },
      ],
      edges: [{ id: 'e1', source: 'start', target: 'n' }, { id: 'e2', source: 'n', target: 'end' }],
    };
    const parsed = FlowSchema.safeParse(flow);
    expect(parsed.success).toBe(false);
    expect(parsed.error!.issues.some((i) => i.message.includes(lead))).toBe(true);
    // A literal with no token passes every door.
    expect(flowNodeConfigRefusals('notify', configOf('crm_case'))).toEqual([]);
  });

  it('declares each value slot to the expression ledger through the spec Zod channel, keeping the literal arm', () => {
    type Node = { properties?: Record<string, Node>; additionalProperties?: Node; anyOf?: Node[]; type?: string; xExpression?: string };
    for (const json of [
      z.toJSONSchema(NotifyConfigSchema, { target: 'draft-2020-12', io: 'input', unrepresentable: 'any' }) as Node,
      getSchemalessNodeConfigJsonSchemas().notify as Node,
    ]) {
      for (const key of ['recipients', 'sourceId']) {
        expect(json.properties?.[key]?.xExpression, key).toBe('value');
      }
      expect(json.properties?.templateData?.additionalProperties?.xExpression).toBe('value');
      // The literal arms stay in the published shape, beside the envelope.
      // The fourth arm is the email-field recipient, `{ emailField }` — a closed object, no envelope.
      expect(json.properties?.recipients?.anyOf?.map((arm) => arm.type)).toEqual(['string', 'array', 'object', 'object']);
      expect(Object.keys(json.properties?.recipients?.anyOf?.[3]?.properties ?? {})).toEqual(['emailField']);
      expect(json.properties?.sourceId?.anyOf?.map((arm) => arm.type)).toEqual(['string', 'object']);
      // The literals publish their 17.x shapes, with no marker and no envelope arm.
      for (const key of ['sourceObject', 'actorId']) {
        expect(json.properties?.[key]?.type, key).toBe('string');
        expect(json.properties?.[key]?.xExpression, key).toBeUndefined();
        expect(json.properties?.[key]?.anyOf, key).toBeUndefined();
      }
      expect(json.properties?.payload?.type).toBe('object');
      expect(json.properties?.payload?.xExpression).toBeUndefined();
      expect(json.properties?.payload?.additionalProperties?.xExpression).toBeUndefined();
      // The text slots carry no value marker.
      for (const key of ['title', 'message', 'actionUrl', 'dedupKey']) expect(json.properties?.[key]?.xExpression, key).toBeUndefined();
    }
  });

  it('says in each describe what the slot takes, and that a `{…}` token is refused', () => {
    const shape = (NotifyConfigSchema as unknown as { shape: Record<string, { description?: string }> }).shape;
    for (const key of ['recipients', 'templateData', 'sourceId'] as const) {
      const doc = shape[key]!.description ?? '';
      expect(doc.length, `${key} .describe() must not be empty`).toBeGreaterThan(0);
      expect(doc, key).toContain('CEL value envelope');
      expect(doc, key).toMatch(/template token is refused/);
    }
    for (const key of ['sourceObject', 'actorId', 'payload'] as const) {
      const doc = shape[key]!.description ?? '';
      expect(doc, key).toContain('read as written');
      expect(doc, key).toContain('is not resolved here and is refused');
      expect(doc, key).toContain('write the value');
    }
    expect(shape.actionUrl!.description).toContain('`{{ }}`');
    expect(shape.recipients!.description).toContain('adds each of its recipients');
  });
});

describe('HttpConfigSchema — an unknown key is refused, not stripped', () => {
  it('accepts every declared key', () => {
    const full = {
      url: 'https://example.test/hook',
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: { hello: 'world' },
      durable: true,
      timeoutMs: 5000,
      signingSecret: 'shh',
    };
    expect(HttpConfigSchema.parse(full)).toEqual(full);
  });

  it('rejects an undeclared key and names the surface', () => {
    const message = unknownKeyMessage(HttpConfigSchema, { url: 'https://x.test', retries: 3 });
    expect(message).toContain('this http node config');
    expect(message).toContain('`retries`');
  });

  it('reaches the two plausible typos by edit distance, which is why it carries no curated table', () => {
    // The claim in the schema's comment, pinned. If either of these stops
    // being reachable, the comment is wrong and an entry is owed.
    expect(unknownKeyMessage(HttpConfigSchema, { url: 'https://x.test', timeout: 5000 }))
      .toContain('`timeout` → `timeoutMs`');
    expect(unknownKeyMessage(HttpConfigSchema, { url: 'https://x.test', header: {} }))
      .toContain('`header` → `headers`');
  });

  it('does not leak `notify`\'s vocabulary — `body` is canonical HERE', () => {
    expect(HttpConfigSchema.safeParse({ url: 'https://x.test', body: { a: 1 } }).success).toBe(true);
    // …and wrong on notify, where the guidance says so explicitly.
    expect(unknownKeyMessage(NotifyConfigSchema, { recipients: ['u1'], title: 'hi', body: 'text' }))
      .toContain('`body` IS canonical on an `http` node');
  });
});

describe('HttpConfigSchema — the text slots, the body value slot and the literals (#19939)', () => {
  const CEL = (source: string) => ({ dialect: 'cel', source });
  const base = { url: 'https://api.example.test/v1/hook' };

  /** The issues at exactly `path`. */
  function issuesAtPath(value: unknown, path: ReadonlyArray<string | number>): ReadonlyArray<{ code: string; message: string; params?: unknown }> {
    const result = HttpConfigSchema.safeParse(value);
    if (result.success) return [];
    return result.error.issues
      .filter((i) => JSON.stringify(i.path) === JSON.stringify(path))
      .map((i) => ({ code: i.code, message: i.message, params: (i as { params?: unknown }).params }));
  }

  /** Each TEXT slot: the config holding `value` there, and the path a refusal names. */
  const TEXT_SLOTS: ReadonlyArray<[string, (value: unknown) => Record<string, unknown>, ReadonlyArray<string | number>]> = [
    ['url', (value) => ({ url: value }), ['url']],
    ['a headers value', (value) => ({ ...base, headers: { 'X-Ref': value } }), ['headers', 'X-Ref']],
  ];

  /** Each typed LITERAL: the config holding `value` there, its literal value, and how a refusal names it. */
  const LITERALS: ReadonlyArray<[string, (value: unknown) => Record<string, unknown>, unknown, string]> = [
    ['method', (value) => ({ ...base, method: value }), 'POST', '`method` is the request method (`GET`, `POST`, …), a literal the executor reads as written:'],
    ['durable', (value) => ({ ...base, durable: value }), true, '`durable` is whether the call goes through the durable outbox, `true` or `false`, a literal the executor reads as written:'],
    ['timeoutMs', (value) => ({ ...base, timeoutMs: value }), 5000, '`timeoutMs` is the per-request timeout in milliseconds, a number, a literal the executor reads as written:'],
  ];

  it.each(TEXT_SLOTS)('%s (a text slot): a `{{ }}` hole and a plain text parse', (_label, configOf) => {
    expect(HttpConfigSchema.safeParse(configOf('https://api.example.test/v1/orders/{{ record.id }}')).success).toBe(true);
    expect(HttpConfigSchema.safeParse(configOf('https://api.example.test/v1/orders')).success).toBe(true);
  });

  it.each(TEXT_SLOTS)('%s (a text slot): a single-brace token is refused at its own path with its hole spelling', (_label, configOf, path) => {
    const issues = issuesAtPath(configOf('https://api.example.test/v1/orders/{record.id}'), path);
    expect(issues.map((i) => i.code)).toEqual(['custom']);
    expect(issues[0]!.message.startsWith(TEXT_SLOT_TEMPLATE_REFUSAL)).toBe(true);
    expect(issues[0]!.message).toContain('`https://api.example.test/v1/orders/{{ record.id }}`');
  });

  it.each(TEXT_SLOTS)('%s (a text slot): a hole over a `$` root the engine does not bind is refused', (_label, configOf, path) => {
    const issues = issuesAtPath(configOf('https://api.example.test/{{ $User.Id }}'), path);
    expect(issues.map((i) => i.code)).toEqual(['custom']);
    expect(issues[0]!.message).toContain('may name a `$` variable only when the flow engine binds it');
  });

  it('headers: a token written as the whole map is refused with the map\'s remedy, beside its type', () => {
    const issues = issuesAtPath({ ...base, headers: '{headers}' }, ['headers']);
    expect(issues.map((i) => i.code).sort()).toEqual(['custom', 'invalid_type']);
    const custom = issues.find((i) => i.code === 'custom')!;
    expect(custom.message).toContain('`headers` is a map of header name to text, read as written');
    expect(custom.message).toContain("{ 'X-Request-Id': '{{ $runId }}' }");
  });

  it('body (a value slot): a CEL value envelope, a literal object, a literal string and a nested envelope (data) parse', () => {
    for (const body of [
      CEL("{'id': record.id, 'text': dyn('Done: ' + record.title)}"),
      { id: 'r1', lines: ['a', 'b'], n: 3 },
      'hello',
      { inner: CEL('x') },
    ]) {
      expect(HttpConfigSchema.safeParse({ ...base, body }).success, JSON.stringify(body)).toBe(true);
    }
  });

  it('body (a value slot): a whole `{…}` token is refused with its envelope; a nested one names the whole-value envelope', () => {
    const whole = issuesAtPath({ ...base, body: '{payload}' }, ['body']);
    expect(whole.map((i) => i.code)).toEqual(['custom']);
    expect(whole[0]!.message.startsWith(VALUE_SLOT_TEMPLATE_REFUSAL)).toBe(true);
    expect(whole[0]!.message).toContain("Write `{payload}` as { dialect: 'cel', source: 'payload' }.");
    const nested = issuesAtPath({ ...base, body: { id: '{record.id}', status: 'done' } }, ['body', 'id']);
    expect(nested.map((i) => i.code)).toEqual(['custom']);
    expect(nested[0]!.message.startsWith(VALUE_SLOT_TEMPLATE_REFUSAL)).toBe(true);
    expect(nested[0]!.message).toContain('Compute the whole value as one CEL envelope that builds it');
    expect(nested[0]!.message).toContain("{'id': record.id}");
  });

  it('body (a value slot): a malformed envelope is refused, leading with the value-envelope sentence', () => {
    const result = HttpConfigSchema.safeParse({ ...base, body: { dialect: 'template', source: 'x' } });
    expect(result.success).toBe(false);
    expect(result.error!.issues.some((i) => i.message.startsWith(VALUE_ENVELOPE_REFUSAL))).toBe(true);
  });

  it.each(LITERALS)('%s (a literal): its value parses, written as it is', (_label, configOf, literal) => {
    expect(HttpConfigSchema.safeParse(configOf(literal)).success).toBe(true);
  });

  it.each(LITERALS)('%s (a literal): a `{…}` token is refused at its own path with the literal remedy, marked read-as-written', (label, configOf, _literal, lead) => {
    const issues = issuesAtPath(configOf('{record.verb}'), [label]);
    const custom = issues.filter((i) => i.code === 'custom');
    expect(custom).toHaveLength(1);
    expect(custom[0]!.message.startsWith(lead)).toBe(true);
    expect(custom[0]!.message).toContain('a single-brace token is not resolved here; write the value. Read as written, `{record.verb}`');
    expect(custom[0]!.params).toEqual({ readAsWritten: true });
    // Not the value slots' remedy: nothing evaluates here, so no envelope is offered.
    expect(custom[0]!.message).not.toContain(VALUE_SLOT_TEMPLATE_REFUSAL);
    expect(custom[0]!.message).not.toContain("dialect: 'cel'");
    // A typed literal refuses the string by its type too; `method` takes strings.
    expect(issues.map((i) => i.code).sort()).toEqual(label === 'method' ? ['custom'] : ['custom', 'invalid_type']);
  });

  it.each(LITERALS)('%s (a literal): a CEL value envelope is refused — nothing evaluates it', (label, configOf, _literal, lead) => {
    const issues = issuesAtPath(configOf(CEL('record.verb')), [label]);
    expect(issues).toHaveLength(1);
    expect(issues[0]!.message).toBe(`${lead} a CEL value envelope is not evaluated here; write the value.`);
  });

  it('signingSecret (a literal): a secret parses; a token is refused without echoing the value, and so is an envelope', () => {
    expect(HttpConfigSchema.safeParse({ ...base, signingSecret: 's3cret' }).success).toBe(true);
    expect(HttpConfigSchema.safeParse({ ...base, signingSecret: '' }).success).toBe(true);
    const issues = issuesAtPath({ ...base, signingSecret: 'ab{signing_key}cd' }, ['signingSecret']);
    expect(issues.map((i) => i.code)).toEqual(['custom']);
    expect(issues[0]!.message).toContain('`signingSecret` is the HMAC-SHA256 secret that signs the request, read as written');
    expect(issues[0]!.message).toContain("or `''` to send unsigned on purpose");
    expect(issues[0]!.message).not.toContain('signing_key');
    // Unmarked: the build doors leave this key to the run (the credential store may hold the secret).
    expect(issues[0]!.params).toBeUndefined();
    const envelope = issuesAtPath({ ...base, signingSecret: CEL('vars.k') }, ['signingSecret']);
    expect(envelope).toHaveLength(1);
    expect(envelope[0]!.message).toContain('a CEL value envelope is not evaluated here');
  });

  it('the build doors: a literal\'s token and envelope are refused in the contract\'s words — the run reads them as written', () => {
    for (const [label, configOf, , lead] of LITERALS) {
      for (const value of ['{record.verb}', CEL('record.verb')]) {
        const refusals = flowNodeConfigRefusals('http', configOf(value));
        expect(refusals.map((r) => [r.code, r.path]), `${label} ${JSON.stringify(value)}`).toEqual([['node-config-refused-by-contract', label]]);
        expect(refusals[0]!.message).toContain(`refused at \`${label}\` by the http contract: ${lead}`);
      }
    }
    const headers = flowNodeConfigRefusals('http', { ...base, headers: '{headers}' });
    expect(headers.map((r) => [r.code, r.path])).toEqual([['node-config-refused-by-contract', 'headers']]);
    expect(headers[0]!.message).toContain('`headers` is a map of header name to text');
    // …and `FlowSchema.parse`, which reports through the same judge.
    const flow = {
      name: 'f', label: 'F', type: 'autolaunched',
      nodes: [
        { id: 'start', type: 'start', label: 'Start' },
        { id: 'n', type: 'http', label: 'N', config: { ...base, timeoutMs: '{t}' } },
        { id: 'end', type: 'end', label: 'End' },
      ],
      edges: [{ id: 'e1', source: 'start', target: 'n' }, { id: 'e2', source: 'n', target: 'end' }],
    };
    const parsed = FlowSchema.safeParse(flow);
    expect(parsed.success).toBe(false);
    expect(parsed.error!.issues.some((i) => i.message.includes(LITERALS[2]![3]))).toBe(true);
    // CONTROL: the literals as written pass every door.
    expect(flowNodeConfigRefusals('http', { ...base, method: 'POST', durable: true, timeoutMs: 5000, signingSecret: 's' })).toEqual([]);
  });

  it('the build doors leave the text slots, the body and the signing secret to their own judges', () => {
    // A token in a text slot or the body is the text-slot / value-slot judge's,
    // at `registerFlow` and `objectstack validate` — never reported twice here.
    expect(flowNodeConfigRefusals('http', { url: '/x/{record.id}' })).toEqual([]);
    expect(flowNodeConfigRefusals('http', { ...base, headers: { 'X-Ref': '{record.id}' } })).toEqual([]);
    expect(flowNodeConfigRefusals('http', { ...base, body: { id: '{record.id}' } })).toEqual([]);
    // `signingSecret` is run-resolved: the credential store may hold what the
    // run signs with, so its refusal is the executor's parse alone.
    expect(flowNodeConfigRefusals('http', { ...base, signingSecret: '{k}' })).toEqual([]);
    expect(HttpConfigSchema.safeParse({ ...base, signingSecret: '{k}' }).success).toBe(false);
  });

  it('declares the body to the expression ledger through the spec Zod channel; the text slots and literals carry no marker', () => {
    type Node = { properties?: Record<string, Node>; additionalProperties?: Node; anyOf?: Node[]; type?: string; xExpression?: string };
    for (const json of [
      z.toJSONSchema(HttpConfigSchema, { target: 'draft-2020-12', io: 'input', unrepresentable: 'any' }) as Node,
      getSchemalessNodeConfigJsonSchemas().http as Node,
    ]) {
      expect(json.properties?.body?.xExpression).toBe('value');
      for (const key of ['url', 'headers', 'method', 'durable', 'timeoutMs', 'signingSecret']) {
        expect(json.properties?.[key]?.xExpression, key).toBeUndefined();
        expect(json.properties?.[key]?.anyOf, key).toBeUndefined();
      }
      // The 17.x published shapes of the text slots and the literals stand.
      expect(json.properties?.url?.type).toBe('string');
      expect(json.properties?.headers?.type).toBe('object');
      expect(json.properties?.method?.type).toBe('string');
      expect(json.properties?.durable?.type).toBe('boolean');
      expect(json.properties?.timeoutMs?.type).toBe('number');
      expect(json.properties?.signingSecret?.type).toBe('string');
    }
  });

  it('says in each describe what the key takes, and that a `{…}` token is refused', () => {
    const shape = (HttpConfigSchema as unknown as { shape: Record<string, { description?: string }> }).shape;
    for (const key of ['url', 'headers'] as const) {
      expect(shape[key]!.description, key).toContain('`{{ }}` holes');
      expect(shape[key]!.description, key).toContain('single-brace `{token}` is refused');
    }
    expect(shape.body!.description).toContain('CEL value envelope');
    expect(shape.body!.description).toMatch(/template token in a string of a literal is refused/);
    for (const key of ['method', 'durable', 'timeoutMs', 'signingSecret'] as const) {
      expect(shape[key]!.description, key).toContain('read as written');
    }
  });
});
