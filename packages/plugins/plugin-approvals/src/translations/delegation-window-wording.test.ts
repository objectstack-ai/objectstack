// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The out-of-office delegation form's help, and its Delegator field's lock.
 *
 * The help tooltips on the `sys_approval_delegation` form are the served
 * translations of the fields' `description`s. This file pins three facts:
 *
 *  1. "Valid Until" says when the rule stops, not which interval notation
 *     the check uses. It used to read "half-open [from, until)" (zh-CN
 *     「半开区间 [from, until)」): the shape of the check, which an
 *     administrator has no use for.
 *  2. "Valid From" and "Valid Until" state ONE time basis, and the true one.
 *     The console's date-time control reads and writes the browser's local
 *     clock and stores an instant (`@object-ui/core` `native-date-value.ts`),
 *     so a person filling the form in Asia/Shanghai enters Shanghai time.
 *     "Valid Until" used to say the time was UTC (zh-CN 「按 UTC 计」) and
 *     "Valid From" said nothing. Pinned in the English source and in every
 *     shipped locale as SERVED: a locale whose leaf went stale serves the
 *     English source instead (`withSourceFallback`), which reads as "not
 *     translated" here.
 *  3. The Delegator is locked BY HAND (`uiReadonly`), not by the server: a
 *     delegation names its own author as delegator, so the console draws no
 *     picker, no clear button and no browse button for a value that can only
 *     ever be the caller. A console create leaves the field out; the server
 *     fills it with the acting user (`defaultValue: 'current_user'`, and the
 *     delegation write guard stamps an omitted delegator). It is not
 *     `readonly`: the server lock would strip the field from every
 *     non-system write, and the write guard's FORBIDDEN on a foreign
 *     delegator would turn into a silent drop.
 */

import { describe, expect, it } from 'vitest';
import { FieldSchema } from '@objectstack/spec/data';
import { fieldStaticallyReadOnlyByHand } from '@objectstack/formula';
import { ApprovalsTranslations } from './index.js';
import { SysApprovalDelegation } from '../sys-approval-delegation.object.js';

const INTERVAL_NOTATION = /半开区间|half-open|\[from, until\)/i;
const UTC = /\bUTC\b/;
const WINDOW_FIELDS = ['valid_from', 'valid_until'] as const;

type ObjectCopy = { fields?: Record<string, { help?: string }> };
type FieldDef = {
  description?: string;
  readonly?: unknown;
  uiReadonly?: unknown;
  required?: unknown;
  defaultValue?: unknown;
};

const sourceField = (name: string): FieldDef =>
  (SysApprovalDelegation.fields as Record<string, FieldDef>)[name] ?? {};

const servedHelp = (locale: string, field: string): string => {
  const objects = (ApprovalsTranslations[locale] as { objects: Record<string, ObjectCopy> }).objects;
  return objects.sys_approval_delegation?.fields?.[field]?.help ?? '';
};

const TRANSLATED_LOCALES = Object.keys(ApprovalsTranslations).filter((locale) => locale !== 'en');

describe('sys_approval_delegation.valid_until: help reads as administrator wording', () => {
  it('the served zh-CN help is Chinese and carries no interval notation', () => {
    const help = servedHelp('zh-CN', 'valid_until');
    expect(help).toMatch(/[一-鿿]/);
    expect(help).not.toMatch(INTERVAL_NOTATION);
  });

  it('the English source carries no interval notation', () => {
    const description = sourceField('valid_until').description ?? '';
    expect(description.length).toBeGreaterThan(0);
    expect(description).not.toMatch(INTERVAL_NOTATION);
  });
});

describe('sys_approval_delegation.valid_from / valid_until: one time basis, the one the form uses', () => {
  it.each(WINDOW_FIELDS)('the English source of %s names local time and not UTC', (field) => {
    const description = sourceField(field).description ?? '';
    expect(description).toMatch(/local time/i);
    expect(description).not.toMatch(UTC);
  });

  it('the bundle set ships translated locales to check', () => {
    expect(TRANSLATED_LOCALES.length).toBeGreaterThan(0);
  });

  it.each(TRANSLATED_LOCALES.flatMap((locale) => WINDOW_FIELDS.map((field) => [locale, field])))(
    'the served %s help of %s is translated from the current source and does not say UTC',
    (locale, field) => {
      const help = servedHelp(locale, field);
      expect(help.length).toBeGreaterThan(0);
      expect(help).not.toBe(servedHelp('en', field));
      expect(help).not.toMatch(UTC);
    },
  );

  it('the served zh-CN help of both fields names local time', () => {
    for (const field of WINDOW_FIELDS) expect(servedHelp('zh-CN', field)).toContain('本地时间');
  });
});

describe('sys_approval_delegation.delegator_id: locked by hand, kept on every other write', () => {
  const field = sourceField('delegator_id');

  it('is hand-locked (`uiReadonly`), so no console surface draws an editable picker for it', () => {
    expect(field.uiReadonly).toBe(true);
    expect(fieldStaticallyReadOnlyByHand(field)).toBe(true);
  });

  it('is not server-locked, so the write guard keeps judging a supplied delegator', () => {
    expect(field.readonly).not.toBe(true);
  });

  it('a console create that leaves it out still gets a value: required, defaulted to the acting user', () => {
    expect(field.required).toBe(true);
    expect(field.defaultValue).toBe('current_user');
  });

  it('the declaration parses: the spec admits the hand lock on this lookup', () => {
    const parsed = FieldSchema.safeParse({ name: 'delegator_id', ...field });
    expect(parsed.success, JSON.stringify(parsed.error?.issues)).toBe(true);
  });

  it.each(['en', ...TRANSLATED_LOCALES])('the served %s help of the Delegator is present', (locale) => {
    expect(servedHelp(locale, 'delegator_id').length).toBeGreaterThan(0);
  });
});
