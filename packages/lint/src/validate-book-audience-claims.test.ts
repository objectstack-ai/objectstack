// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0046 §6.7] `book-gated-catch-all-include`: a book gated by `audience`
 * never claims docs by `include: '*'`. One positive and one negative pin per
 * gated form, the passing claims by name, and the two doors the rule runs at
 * (the CLI registry and the runtime publish gate).
 */

import { describe, expect, it } from 'vitest';
import { resolveBookClaimedDocs, type Book } from '@objectstack/spec/system';
import { AUTHORING_RULES, runAuthoringRules } from './authoring-rules.js';
import { runRuntimeAuthoringRules } from './runtime-gate.js';
import {
  BOOK_GATED_CATCH_ALL_INCLUDE,
  BOOK_PUBLIC_CATCH_ALL_INCLUDE,
  validateBookAudienceClaims,
} from './validate-book-audience-claims.js';

const book = (audience: unknown, include: unknown, extra: Record<string, unknown> = {}) => ({
  name: 'crm_admin_guide',
  label: 'Admin Guide',
  ...(audience === undefined ? {} : { audience }),
  groups: [{ key: 'all', label: 'All', ...(include === undefined ? {} : { include }), ...extra }],
});

const rulesOf = (stack: Record<string, unknown>) => validateBookAudienceClaims(stack).map((f) => f.rule);

describe('validateBookAudienceClaims — a gated book claims its pages by name', () => {
  const GATES = [
    { permissionSet: 'crm_admin' },
    { systemPermission: 'setup.access' },
  ];

  for (const gate of GATES) {
    const form = Object.keys(gate)[0];

    it(`refuses the catch-all on a { ${form} } book`, () => {
      const findings = validateBookAudienceClaims({ books: [book(gate, '*')] });
      expect(findings).toHaveLength(1);
      expect(findings[0]).toMatchObject({
        severity: 'error',
        rule: BOOK_GATED_CATCH_ALL_INCLUDE,
        where: 'book "crm_admin_guide"',
        path: 'books[0].groups[0].include',
      });
      expect(findings[0].message).toContain(`${form}:`);
      expect(findings[0].message).toContain('group "all"');
      expect(findings[0].hint).toContain('namespace glob');
    });

    it(`accepts a { ${form} } book that claims by namespace glob, tag or pinned pages`, () => {
      expect(rulesOf({ books: [book(gate, 'crm_admin_*')] })).toEqual([]);
      expect(rulesOf({ books: [book(gate, { tag: 'admin' })] })).toEqual([]);
      expect(rulesOf({ books: [book(gate, undefined, { pages: ['crm_admin_setup'] })] })).toEqual([]);
    });
  }

  it('refuses every all-star spelling and names the group that carries it', () => {
    const stack = {
      books: [{
        name: 'ops_manual',
        audience: { systemPermission: 'ops.access' },
        groups: [
          { key: 'intro', label: 'Intro', include: 'ops_intro_*' },
          { key: 'rest', label: 'Rest', include: '**' },
        ],
      }],
    };
    const findings = validateBookAudienceClaims(stack);
    expect(findings.map((f) => f.path)).toEqual(['books[0].groups[1].include']);
    expect(findings[0].message).toContain('group "rest"');
    expect(findings[0].message).toContain("include: '**'");
  });

  it('leaves an org book, or one with no audience, alone, whatever it claims', () => {
    for (const audience of [undefined, 'org']) {
      expect(rulesOf({ books: [book(audience, '*')] }), String(audience)).toEqual([]);
    }
  });

  it('reads a map-shaped books collection as well as an array', () => {
    const findings = validateBookAudienceClaims({
      books: { crm_admin_guide: { audience: { permissionSet: 'crm_admin' }, groups: [{ key: 'all', label: 'All', include: '*' }] } },
    });
    expect(findings.map((f) => f.where)).toEqual(['book "crm_admin_guide"']);
  });
});

describe('book-gated-catch-all-include refuses every pattern that matches every doc name', () => {
  // The rule's catch-all is the resolver's: a pattern is refused exactly when
  // the resolver reads it as claiming every name. Asked of the resolver, never
  // of a list of spellings, so a pattern the resolver widens is caught here.
  const META = ['.', '+', '?', '^', '$', '{', '}', '(', ')', '|', '[', ']', '\\'];
  const patterns = [
    '*', '**', '***', 'crm_*', 'crm_admin_*', '*_guide',
    ...META.flatMap((m) => [m, `*${m}`, `${m}*`, `*${m}*`, `**${m}`]),
    '.*', '*.*', '^*$', '(*)', '[*]', '*|*', '*?*', '*{0}', '*+', 'a{0}*', '[^]*',
  ];
  const names = ['crm_intro', 'crm_admin_setup', 'ops_manual', 'a', 'zz_guide', ...META.flatMap((m) => [`x${m}`, `${m}x`])];
  const corpus = names.map((name) => ({ name }));
  const gate = { permissionSet: 'crm_admin' };

  it('refuses a pattern exactly when the resolver reads it as matching every name', () => {
    for (const include of patterns) {
      const probe: Book = { name: 'probe', groups: [{ key: 'all', label: 'All', include }] };
      const claimsAll = resolveBookClaimedDocs(probe, corpus).size === names.length;
      const refused = rulesOf({ books: [book(gate, include)] }).includes(BOOK_GATED_CATCH_ALL_INCLUDE);
      expect([include, refused], include).toEqual([include, claimsAll]);
    }
  });
});

describe('book-gated-catch-all-include at the authoring doors', () => {
  it('is a gating rule on all three commands and on the runtime publish gate for books', () => {
    const entry = AUTHORING_RULES.find((r) => r.name === 'validateBookAudienceClaims');
    expect(entry).toBeDefined();
    expect(entry!.tier).toBe('gating');
    expect(entry!.surfaces).toContain('runtime-publish');
    expect(entry!.runtimeTypes).toEqual(['book']);
    for (const command of ['validate', 'build', 'lint'] as const) {
      const found = runAuthoringRules(command, { normalized: { books: [book({ permissionSet: 'crm_admin' }, '*')] } });
      expect(found.map((f) => f.rule), command).toContain(BOOK_GATED_CATCH_ALL_INCLUDE);
    }
  });

  it('refuses the write of a catch-all gated book at the runtime door, and passes the named claim', () => {
    const refused = runRuntimeAuthoringRules({ type: 'book', item: book({ systemPermission: 'setup.access' }, '*') });
    expect(refused.rulesRun).toContain('validateBookAudienceClaims');
    expect(refused.errors.map((f) => f.rule)).toContain(BOOK_GATED_CATCH_ALL_INCLUDE);

    const named = runRuntimeAuthoringRules({ type: 'book', item: book({ systemPermission: 'setup.access' }, 'crm_admin_*') });
    expect(named.rulesRun).toContain('validateBookAudienceClaims');
    expect(named.errors.map((f) => f.rule)).not.toContain(BOOK_GATED_CATCH_ALL_INCLUDE);
  });
});

describe('book-public-catch-all-include — a public book claims its pages by name', () => {
  it('refuses the catch-all on a public book, in every all-star spelling, at the group that carries it', () => {
    for (const include of ['*', '**', ' * ']) {
      const findings = validateBookAudienceClaims({ books: [book('public', include)] });
      expect(findings.map((f) => f.rule), include).toEqual([BOOK_PUBLIC_CATCH_ALL_INCLUDE]);
      expect(findings[0]).toMatchObject({
        severity: 'error',
        where: 'book "crm_admin_guide"',
        path: 'books[0].groups[0].include',
      });
      expect(findings[0].message).toContain('group "all"');
      expect(findings[0].hint).toContain('namespace glob');
    }
  });

  it('accepts a public book that claims by namespace glob, tag or pinned pages', () => {
    expect(rulesOf({ books: [book('public', 'crm_guide_*')] })).toEqual([]);
    expect(rulesOf({ books: [book('public', { tag: 'guide' })] })).toEqual([]);
    expect(rulesOf({ books: [book('public', undefined, { pages: ['crm_guide_intro', '...'] })] })).toEqual([]);
  });

  it('refuses a pattern on a public book exactly when it refuses it on a gated one', () => {
    for (const include of ['*', '**', '***', 'crm_*', '*_guide', '.*', '*.*', '(*)', '[*]']) {
      const onGated = rulesOf({ books: [book({ permissionSet: 'crm_admin' }, include)] }).length > 0;
      const onPublic = rulesOf({ books: [book('public', include)] }).length > 0;
      expect([include, onPublic], include).toEqual([include, onGated]);
    }
  });

  it('refuses the write of a public catch-all book at the runtime door, and passes the named claim', () => {
    const refused = runRuntimeAuthoringRules({ type: 'book', item: book('public', '*') });
    expect(refused.rulesRun).toContain('validateBookAudienceClaims');
    expect(refused.errors.map((f) => f.rule)).toContain(BOOK_PUBLIC_CATCH_ALL_INCLUDE);

    const named = runRuntimeAuthoringRules({ type: 'book', item: book('public', 'crm_guide_*') });
    expect(named.errors.map((f) => f.rule)).not.toContain(BOOK_PUBLIC_CATCH_ALL_INCLUDE);
  });

  it('is refused by every authoring command', () => {
    for (const command of ['validate', 'build', 'lint'] as const) {
      const found = runAuthoringRules(command, { normalized: { books: [book('public', '*')] } });
      expect(found.map((f) => f.rule), command).toContain(BOOK_PUBLIC_CATCH_ALL_INCLUDE);
    }
  });
});
