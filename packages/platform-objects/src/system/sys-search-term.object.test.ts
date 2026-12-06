// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { describe, it, expect } from 'vitest';
import { celEngine } from '@objectstack/formula';
import { ObjectSchema, resolveCrudAffordances } from '@objectstack/spec/data';
import type { SegmenterEntryKind, SegmenterEntryPurpose } from '@objectstack/spec/contracts';
import { PLATFORM_SEARCH_WORDS, SysSearchTerm } from './sys-search-term.object.js';

/**
 * 检索词条 (`sys_search_term`, objectstack#38710 step 1): its declaration,
 * asserted on the built value. Who may read and write (the capability gate),
 * the deployment-wide row and the platform-word refusal through the engine
 * are pinned on a real stack in `@objectstack/service-segmenter`
 * (`search-term-object.integration.test.ts`), the package that registers it.
 * The import door is pinned in `@objectstack/rest`
 * (`import-search-term-csv.test.ts`), the package that owns the route.
 * The rules here are EVALUATED: the format rule's regex through `RegExp`, the
 * cross-field predicate through the canonical CEL engine in the scope the rule
 * validator binds.
 */
describe('sys_search_term — declaration', () => {
  const fields = SysSearchTerm.fields as Record<string, any>;
  const rules = (SysSearchTerm.validations ?? []) as Array<Record<string, any>>;
  const rule = (name: string): Record<string, any> => {
    const found = rules.find((r) => r.name === name);
    if (!found) throw new Error(`no rule ${name}`);
    return found;
  };
  const values = (field: string): string[] => (fields[field].options as Array<{ value: string }>).map((o) => o.value);

  it('parses as an ObjectSchema', () => {
    expect(() => ObjectSchema.parse(SysSearchTerm)).not.toThrow();
  });

  it("maps onto the segmenter contract's entry one to one, plus the scope the contract leaves to its caller", () => {
    expect(Object.keys(fields).sort()).toEqual(['enabled', 'id', 'kind', 'knowledge_source', 'note', 'purpose', 'term', 'term_key']);
    // Every option is a value of the contract's type, and every value of the
    // type is an option: the arrays below are typed by the contract, so a
    // value the contract drops fails to compile, and the equality fails on a
    // value the object adds.
    const kinds: SegmenterEntryKind[] = ['word', 'stop_word'];
    const purposes: SegmenterEntryPurpose[] = ['knowledge', 'record_search', 'both'];
    expect(values('kind')).toEqual(kinds);
    expect(values('purpose')).toEqual(purposes);
    expect(fields.term).toMatchObject({ type: 'text', required: true });
    expect(fields.kind).toMatchObject({ required: true, defaultValue: 'word' });
    // The card: only knowledge retrieval is implemented, and it is the default.
    expect(fields.purpose).toMatchObject({ required: true, defaultValue: 'knowledge' });
    expect(fields.enabled).toMatchObject({ type: 'boolean', required: true, defaultValue: true });
    // The scope is a knowledge source's name (a governed metadata item, not a
    // record), empty for every source.
    expect(fields.knowledge_source).toMatchObject({ type: 'text' });
    expect(fields.knowledge_source.required).toBeFalsy();
  });

  it('is one set for the deployment, gated on the platform capability for every operation', () => {
    expect(SysSearchTerm.systemFields).toEqual({ tenant: false });
    // The flat list form: it gates reads AND writes (create, update, delete).
    expect(SysSearchTerm.requiredPermissions).toEqual(['manage_platform_settings']);
  });

  it("uses the platform's import, export and history (system-data, import opted in)", () => {
    expect(SysSearchTerm.managedBy).toBe('system-data');
    expect(SysSearchTerm.userActions).toEqual({ import: true });
    expect(resolveCrudAffordances(SysSearchTerm as any)).toMatchObject({
      create: true, import: true, edit: true, delete: true, exportCsv: true,
    });
    // Without the opt-in, system-data offers no import: the key above is what opens it.
    const { userActions: _optIn, ...withoutOptIn } = SysSearchTerm as Record<string, unknown>;
    expect(resolveCrudAffordances(withoutOptIn as any).import).toBe(false);
    expect(SysSearchTerm.enable?.trackHistory).toBe(true);
  });

  describe('a term has no space at either edge', () => {
    const re = new RegExp(rule('search_term_no_edge_space').regex);
    it.each(['年假', 'OA审批', 'work order', 'R&D'])('accepts %j', (term) => expect(re.test(term)).toBe(true));
    it.each([' 年假', '年假 ', '\t年假', ''])('refuses %j', (term) => expect(re.test(term)).toBe(false));
  });

  describe('a platform word cannot be disabled; it can be made a stop word', () => {
    const fails = (record: Record<string, unknown>): boolean | string => {
      const r = rule('search_term_platform_word_not_disabled');
      const source = typeof r.condition === 'string' ? r.condition : r.condition?.source;
      const out = celEngine.evaluate({ dialect: 'cel', source }, { record, previous: null } as any);
      if (!out.ok) return `FAULT ${out.error.message.split('\n')[0].trim()}`;
      return out.value as boolean;
    };

    it('refuses every platform word disabled as a word', () => {
      for (const term of PLATFORM_SEARCH_WORDS) {
        expect(fails({ term, kind: 'word', enabled: false }), term).toBe(true);
      }
    });

    it('admits the same words enabled, made stop words, or disabled as stop words', () => {
      for (const term of PLATFORM_SEARCH_WORDS) {
        expect(fails({ term, kind: 'word', enabled: true }), term).toBe(false);
        expect(fails({ term, kind: 'stop_word', enabled: true }), term).toBe(false);
        expect(fails({ term, kind: 'stop_word', enabled: false }), term).toBe(false);
      }
    });

    it("admits an administrator's own word disabled", () => {
      expect(fails({ term: '明规条款', kind: 'word', enabled: false })).toBe(false);
    });

    // That each platform word is its own comparison key is pinned against the
    // segmenter's exported `keyOf` itself, in service-segmenter's
    // segmenter-service.test.ts, which can import both (this package cannot).

    it('spells every platform word as a plain CEL string literal', () => {
      // The condition quotes each word with single quotes and no escaping.
      for (const term of PLATFORM_SEARCH_WORDS) expect(term).toMatch(/^[^'\\]+$/u);
      expect(PLATFORM_SEARCH_WORDS.length).toBeGreaterThan(0);
      expect(Object.isFrozen(PLATFORM_SEARCH_WORDS)).toBe(true);
    });
  });
});

describe('sys_search_term — Preview Terms, the administrator\'s split preview', () => {
  const action = (SysSearchTerm.actions ?? []).find((a: any) => a.name === 'preview_terms') as Record<string, any> | undefined;

  it('is a list-toolbar script action, gated at the action door on the capability that guards the object', () => {
    expect(action).toBeDefined();
    expect(action).toMatchObject({
      type: 'script',
      target: 'preview_terms',
      locations: ['list'],
      requiredPermissions: ['manage_platform_settings'],
    });
    // Read-only: it writes no record, so nothing is refreshed and no AI tool is exposed.
    expect(action!.refreshAfter).toBeFalsy();
    expect(action!.ai).toBeUndefined();
  });

  it('asks the question, and optionally one knowledge source, as dialog params', () => {
    const params = action!.params as Array<Record<string, any>>;
    expect(params.map((p) => [p.name, p.required === true])).toEqual([['question', true], ['knowledge_source', false]]);
  });

  it('draws the terms as a table with their passage counts, and the dropped stop words as a list', () => {
    const fields = action!.resultDialog.fields as Array<Record<string, any>>;
    const terms = fields.find((f) => f.path === 'terms');
    expect(terms).toMatchObject({ format: 'table' });
    expect(terms!.columns.map((c: any) => c.path)).toEqual(['term', 'passages']);
    expect(fields.find((f) => f.path === 'stopWords')).toMatchObject({ format: 'code-list' });
  });
});

describe('sys_search_term — Add as Stop Word, one stop word the preview offers', () => {
  const actions = (SysSearchTerm.actions ?? []) as Array<Record<string, any>>;
  const action = actions.find((a) => a.name === 'add_stop_word');

  it('the preview draws the terms it offers as stop words as a list', () => {
    const preview = actions.find((a) => a.name === 'preview_terms');
    const fields = preview!.resultDialog.fields as Array<Record<string, any>>;
    expect(fields.find((f) => f.path === 'stopWordCandidates')).toMatchObject({ format: 'code-list' });
  });

  it('is a list-toolbar script action, gated at the action door on the capability that guards the object', () => {
    expect(action).toBeDefined();
    expect(action).toMatchObject({
      type: 'script',
      target: 'add_stop_word',
      locations: ['list'],
      requiredPermissions: ['manage_platform_settings'],
      refreshAfter: true,
    });
    // The administrator's click only: no AI tool is exposed.
    expect(action!.ai).toBeUndefined();
  });

  it('asks the question, the source and the term, all required: a stop word is added to one source', () => {
    const params = action!.params as Array<Record<string, any>>;
    expect(params.map((p) => [p.name, p.required === true])).toEqual([['question', true], ['knowledge_source', true], ['term', true]]);
  });

  it('draws what was done, and the question cut again', () => {
    const fields = action!.resultDialog.fields as Array<Record<string, any>>;
    expect(fields.map((f) => f.path)).toEqual(['message', 'terms', 'stopWords', 'note']);
    expect(fields.find((f) => f.path === 'terms')!.columns.map((c: any) => c.path)).toEqual(['term', 'passages']);
  });
});
