// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.
//
// The producer/consumer pin for settings `visible` (#7327, the alignment half
// of #7169).
//
// There are two checks on a `visible` predicate and they live in different
// packages. The DECLARATION — `SettingsManifestSchema` in `@objectstack/spec`
// — refuses an unsupported predicate at publish/parse. The EVALUATOR —
// `evaluateVisibility` in this package — refuses it at save (#7310, fail
// closed). Those two agreeing is not a nice-to-have: #7169 was caused by a
// producer and a consumer disagreeing about what parses, and answering it by
// adding a SECOND grammar statement would have reproduced the bug class if the
// two were left free to drift.
//
// So this file asserts the pairing directly, from the consumer side (spec
// cannot import a service — Prime Directive #2, the spec declares, it does not
// execute). Two facts:
//
//   1. The corpus. Every bundled manifest still parses. This is the #7169
//      measurement (94 predicates / 10 manifests) carried onto the declaration
//      side: narrowing that refused even one of them would brick publishing of
//      a builtin namespace, and the whole reason direction (b) was chosen over
//      direction (a) is that this number is 0 rather than 93.
//   2. The agreement table. For a spread of in-grammar and out-of-grammar
//      sources, "the schema accepts it" and "the evaluator can parse it" are
//      the same bit.

import { describe, it, expect } from 'vitest';
import { SettingsManifestSchema, SpecifierSchema } from '@objectstack/spec/system';
import { builtinSettingsManifests, knowledgeSettingsManifest, withAiEmbedderSection } from './manifests/index.js';
import { evaluateVisibility, visibilitySource } from './visibility-eval.js';

/** Wrap a predicate in the smallest specifier that carries one. */
const specifierWith = (visible: unknown) => ({
  type: 'text' as const,
  key: 'some_key',
  label: 'Some key',
  visible,
});

const declarationAccepts = (visible: unknown): boolean =>
  SpecifierSchema.safeParse(specifierWith(visible)).success;

const evaluatorParses = (visible: unknown): boolean => {
  try {
    evaluateVisibility(visible, {});
    return true;
  } catch {
    return false;
  }
};

/**
 * The bundled corpus: every manifest declaration this package ships. #33933
 * took the `knowledge` manifest and the `ai` embedder section out of the
 * default aggregate; `@objectstack/service-knowledge` registers them from these
 * same declarations, so they stay in the corpus the ruling measured.
 */
const corpus = [
  ...builtinSettingsManifests.map((m) => (m.namespace === 'ai' ? withAiEmbedderSection(m) : m)),
  knowledgeSettingsManifest,
];

describe('settings `visible` — declaration ⇄ evaluator', () => {
  it('the corpus: every bundled manifest parses against the narrowed declaration', () => {
    // The #7169 corpus, on the declaration side. Expected refusals: 0.
    const refusals: string[] = [];
    for (const manifest of corpus as Array<Record<string, any>>) {
      const parsed = SettingsManifestSchema.safeParse(manifest);
      if (!parsed.success) {
        refusals.push(`${manifest.namespace}: ${parsed.error.issues.map((i) => `${i.path.join('.')} — ${i.message}`).join(' | ')}`);
      }
    }
    expect(refusals).toEqual([]);
  });

  it('the corpus is still the size the ruling measured — 11 manifests, 106 predicates', () => {
    // If a bundled manifest gains or loses a `visible`, this number moves and
    // the reader is sent back to the measurement rather than trusting a stale
    // one. It is a tripwire on the premise, not a rule about how many
    // predicates a manifest may have — move it deliberately.
    const predicates = (corpus as Array<Record<string, any>>).flatMap((m) => [
      ...(typeof m.visible === 'undefined' ? [] : [m.visible]),
      ...(m.specifiers ?? []).filter((s: any) => typeof s.visible !== 'undefined').map((s: any) => s.visible),
    ]);
    // 10 -> 9 at #30204: the `feature_flags` manifest was removed; it declared
    // no `visible`, so the predicate count does not move.
    // 9 -> 10 with the `access_policy` manifest (an organization's own access
    // policy, ADR-0069 TL;DR 6); it declares no `visible`, so the predicate
    // count does not move. `auth.mfa_grace_period_days` keeps its one
    // predicate, now over the three-level `mfa_required`.
    // #33933: the aggregate is 9 now, and the corpus is still 10 with the
    // `knowledge` manifest the knowledge service registers.
    // 9 -> 10 (corpus 10 -> 11) with the `calendar_feeds` manifest (#39920);
    // it declares no `visible`, so the predicate count does not move.
    expect(builtinSettingsManifests).toHaveLength(10);
    expect(corpus).toHaveLength(11);
    // 94 -> 96 at #11768: the `audience` group added two gated fields
    // (`audience_allowed_email_domains`, `audience_self_registration_permission_set`),
    // each with one `visible` predicate over `data.audience_posture`.
    // 96 -> 90 at #31960: `ai.provider` no longer offers `memory`, so the six
    // `${data.provider !== 'memory'}` predicates on the generation-default and
    // title fields went with it (they now always show), and `title_max_length`
    // keeps only its `title_generation_enabled` term.
    // 90 -> 87 at #37098: `knowledge.chunk_overlap` was retired with its
    // predicate, and the `indexing` group and `chunk_target` lost their
    // `${data.adapter !== 'memory'}` terms — the in-memory adapter takes the
    // service's passages too, so the target size applies to it.
    // 87 -> 83 with the retired third `knowledge.adapter` option: its group and
    // its three keys each carried one predicate over `data.adapter`.
    // 83 -> 110 when `ai` took several providers at once: each of its nine
    // providers gained an on/off toggle (shown beside the default provider), a
    // model list and its own Test connection, each with one predicate; the
    // existing per-provider predicates kept their count, now read as "the
    // default provider or turned on".
    // 110 -> 106 at #37104: `knowledge.adapter` itself was retired (nothing read
    // it), so the four predicates over it went too: the `turso` group and its
    // two keys now always show, and `over_fetch` was retired with its own.
    expect(predicates).toHaveLength(106);
  });

  it('every bundled predicate is accepted by BOTH sides', () => {
    for (const manifest of corpus as Array<Record<string, any>>) {
      for (const spec of manifest.specifiers ?? []) {
        if (typeof spec.visible === 'undefined') continue;
        const where = `${manifest.namespace}.${spec.key ?? '(layout)'}: ${visibilitySource(spec.visible)}`;
        expect(declarationAccepts(spec.visible), `declaration refused ${where}`).toBe(true);
        expect(evaluatorParses(spec.visible), `evaluator refused ${where}`).toBe(true);
      }
    }
  });

  describe('the two sides answer the same bit', () => {
    const IN_GRAMMAR = [
      // Every shape the bundled corpus actually uses.
      "${data.provider === 'smtp'}",
      "${data.provider !== 'memory'}",
      '${data.email_password_enabled !== false}',
      '${data.mfa_required === true}',
      '${data.lockout_threshold > 0}',
      "${data.provider === 'resend' || data.provider === 'postmark'}",
      "${data.embedder_provider && data.embedder_provider !== 'none'}",
      "${data.provider !== 'memory' && data.title_generation_enabled !== false}",
      // Reachable but unused by the bundled set — declared is declared.
      '${!data.disabled}',
      '${data.count <= 10 && (data.a == 1 || data.b != null)}',
      '${data.ratio >= 0.5}',
      "${data.mode < 'z'}",
      // Both accepted envelopes, and the unwrapped spelling.
      "data.provider === 'smtp'",
      { dialect: 'cel' as const, source: "${data.provider === 'smtp'}" },
      { dialect: 'cel' as const, source: "data.provider === 'smtp'" },
    ];

    const OUT_OF_GRAMMAR = [
      // Real CEL an author would reasonably reach for — the case #7327 exists
      // to move from a save-time failure to a publish-time one.
      "${data.provider in ['smtp', 'resend']}",
      '${size(data.recipients) > 0}',
      "${data.provider.startsWith('s')}",
      '${data.nested.field === 1}',
      "${current_user.role === 'admin'}",
      "${has(data.provider) ? 'a' : 'b'}",
      // Malformed rather than mis-dialected.
      "${data.provider === 'smtp'",
      '${data.provider ===}',
      "${data.a === 'x'} && ${data.b === 'y'}",
      '${data.provider === }{',
      '${-5 > data.x}',
    ];

    const labelled = (xs: unknown[]) => xs.map((v) => [JSON.stringify(v), v] as const);

    it.each(labelled(IN_GRAMMAR))('accepts %s on both sides', (_label, visible) => {
      expect(evaluatorParses(visible)).toBe(true);
      expect(declarationAccepts(visible)).toBe(true);
    });

    it.each(labelled(OUT_OF_GRAMMAR))('refuses %s on both sides', (_label, visible) => {
      expect(evaluatorParses(visible)).toBe(false);
      expect(declarationAccepts(visible)).toBe(false);
    });
  });

  it('the publish-time refusal prescribes the grammar instead of just naming a violation', () => {
    const result = SpecifierSchema.safeParse(specifierWith("${data.provider in ['smtp', 'resend']}"));
    expect(result.success).toBe(false);
    const message = result.success ? '' : result.error.issues.map((i) => i.message).join('\n');
    // The offending source, why, and — the point of the card — what to write.
    expect(message).toContain("data.provider in ['smtp', 'resend']");
    expect(message).toContain('unsupported identifier "in"');
    expect(message).toContain('not CEL');
    expect(message).toContain('`===`');
    expect(message).toContain('one-level member access');
  });

  it('the manifest-level slot carries the same grammar as the specifier-level one', () => {
    const base = {
      namespace: 'demo',
      label: 'Demo',
      specifiers: [{ type: 'text' as const, key: 'some_key', label: 'Some key' }],
    };
    expect(SettingsManifestSchema.safeParse({ ...base, visible: "${data.tier === 'pro'}" }).success).toBe(true);
    expect(SettingsManifestSchema.safeParse({ ...base, visible: "${data.tier in ['pro']}" }).success).toBe(false);
  });
});
