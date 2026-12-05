// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The Webhooks subtitle in Setup is the `sys_webhook` object description, and
 * an administrator reads it (#27853). It used to explain the object in code —
 * `defineStack({ webhooks })` / `defineWebhook()`, the "webhook auto-enqueuer",
 * the "HTTP outbox". The source description and every shipped locale's copy
 * now say it in business words; the code-level account lives in the comment
 * beside the description in `sys-webhook.object.ts`.
 *
 * Pins SHAPES, never wording.
 */

import { describe, it, expect } from 'vitest';
import { SysWebhook } from './sys-webhook.object.js';
import { enObjects } from './translations/en.objects.generated.js';
import { zhCNObjects } from './translations/zh-CN.objects.generated.js';
import { jaJPObjects } from './translations/ja-JP.objects.generated.js';
import { esESObjects } from './translations/es-ES.objects.generated.js';
import { zhHantObjects } from './translations/zh-Hant.objects.generated.js';
import { koObjects } from './translations/ko.objects.generated.js';
import { ptBRObjects } from './translations/pt-BR.objects.generated.js';
import { frObjects } from './translations/fr.objects.generated.js';
import { deObjects } from './translations/de.objects.generated.js';
import { ruObjects } from './translations/ru.objects.generated.js';
import { arObjects } from './translations/ar.objects.generated.js';

const DEVELOPER_SHAPES: Array<[string, RegExp]> = [
  ['code call', /\b[A-Za-z_$][\w$]*\(\s*[\w{}\s,]*\)/],
  ['camelCase code identifier', /\b[a-z][a-z0-9]*[A-Z][A-Za-z0-9]*\b/],
  ['object API name', /\b[a-z][a-z0-9]*_[a-z0-9_]*[a-z0-9]\b/],
  ['internal component', /auto-enqueuer|outbox/i],
];

const shapesIn = (text: string) =>
  DEVELOPER_SHAPES.filter(([, re]) => re.test(text)).map(([name]) => name);

describe('sys_webhook description reads as business words (#27853)', () => {
  it('the sweep has teeth on the old subtitle', () => {
    expect(
      shapesIn('declared in code via defineStack({ webhooks }) / defineWebhook() by the webhook auto-enqueuer'),
    ).toEqual(['code call', 'camelCase code identifier', 'internal component']);
  });

  it('the source description carries no code', () => {
    expect(typeof SysWebhook.description).toBe('string');
    expect(shapesIn(SysWebhook.description as string)).toEqual([]);
  });

  for (const [locale, objects] of [
    ['en', enObjects],
    ['zh-CN', zhCNObjects],
    ['ja-JP', jaJPObjects],
    ['es-ES', esESObjects],
  ] as const) {
    it(`the ${locale} bundle's description carries no code`, () => {
      const description = (objects as any).sys_webhook?.description;
      expect(typeof description).toBe('string');
      expect(shapesIn(description)).toEqual([]);
    });
  }
});

// [#39423] The field help on the webhook form is read by the same administrator,
// and it used to name the developer's vocabulary: `snake_case`, the
// `bulk_update` / `bulk_delete` option values, the `sys_secret` table, the
// `X-Objectstack-Signature` header and an `@objectstack/spec` path. The sweep
// above, widened by the two shapes those last two took, now runs over every
// field's help in the source and in every shipped locale. Pins SHAPES, never
// wording, like the description sweep.
const FIELD_HELP_SHAPES: Array<[string, RegExp]> = [
  ...DEVELOPER_SHAPES,
  ['wire header name', /\bX-[A-Z][A-Za-z]*-[A-Z]/],
  ['package path', /@[a-z][\w-]*\/[a-z]/],
  ['option-value wildcard', /\b[a-z]+_\*/],
];

const helpShapesIn = (text: string) =>
  FIELD_HELP_SHAPES.filter(([, re]) => re.test(text)).map(([name]) => name);

const ALL_BUNDLES = [
  ['en', enObjects], ['zh-CN', zhCNObjects], ['zh-Hant', zhHantObjects], ['ja-JP', jaJPObjects],
  ['ko', koObjects], ['es-ES', esESObjects], ['pt-BR', ptBRObjects], ['fr', frObjects],
  ['de', deObjects], ['ru', ruObjects], ['ar', arObjects],
] as const;

describe('sys_webhook field help reads as business words (#39423)', () => {
  it('the sweep has teeth on each kind of the old help', () => {
    expect(helpShapesIn('snake_case name, unique per organization')).toEqual(['object API name']);
    expect(helpShapesIn('Record events that fire this webhook (bulk_* deliver a count)')).toEqual(['option-value wildcard']);
    expect(helpShapesIn('Record events (bulk_update / bulk_delete)')).toEqual(['object API name']);
    expect(helpShapesIn('Encrypted at rest into sys_secret')).toEqual(['object API name']);
    expect(helpShapesIn('HMAC-SHA256 key (X-Objectstack-Signature)')).toEqual(['wire header name']);
    expect(helpShapesIn('Serialised Webhook JSON (see @objectstack/spec/automation/webhook)')).toEqual(['package path']);
  });

  it('the source help of every field carries no code', () => {
    const offenders = Object.entries(SysWebhook.fields as Record<string, { description?: unknown }>)
      .filter(([, f]) => typeof f.description === 'string')
      .map(([name, f]) => [name, helpShapesIn(f.description as string)] as const)
      .filter(([, hits]) => hits.length > 0);
    expect(offenders).toEqual([]);
  });

  for (const [locale, objects] of ALL_BUNDLES) {
    it(`the ${locale} bundle's field help carries no code`, () => {
      const fields = (objects as any).sys_webhook?.fields as Record<string, { help?: unknown }> | undefined;
      expect(fields).toBeDefined();
      const helps = Object.entries(fields ?? {}).filter(([, f]) => typeof f.help === 'string');
      expect(helps.length).toBeGreaterThanOrEqual(9);
      const offenders = helps
        .map(([name, f]) => [name, helpShapesIn(f.help as string)] as const)
        .filter(([, hits]) => hits.length > 0);
      expect(offenders).toEqual([]);
    });
  }
});
