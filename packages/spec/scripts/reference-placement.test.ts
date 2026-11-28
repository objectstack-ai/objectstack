// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Pins `lib/reference-placement.ts`: which categories leave the docs site for
 * repo markdown, how a link between two reference pages is spelled once the two
 * can sit in different places, and that the docs app's redirect table and this
 * module name the same folder and the same origins.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

import {
  DOCS_SITE_ORIGIN,
  placeDocsLinks,
  placementOf,
  isRepoPartFile,
  REPO_BLOB_BASE,
  REPO_PAGE_BYTE_BUDGET,
  REPO_REFERENCE_CATEGORIES,
  REPO_REFERENCES_REL,
  REPO_TREE_BASE,
  REPO_WEB_ROOT,
  renderRepoCategoryReadme,
  repoPartSlug,
  spellDocsLink,
  splitRepoPage,
} from './lib/reference-placement';

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = resolve(HERE, '../../..');

const site = { placement: 'site' as const, category: 'data' };
const repo = { placement: 'repo' as const, category: 'api' };

describe('placementOf', () => {
  it('publishes the nine platform and wire-contract namespaces in the repo, the authoring five on the site', () => {
    expect([...REPO_REFERENCE_CATEGORIES].sort()).toEqual([
      'api', 'identity', 'integration', 'kernel', 'marketplace', 'qa', 'shared', 'studio', 'system',
    ]);
    for (const c of ['data', 'ui', 'automation', 'security', 'ai']) expect(placementOf(c)).toBe('site');
    expect(placementOf('kernel')).toBe('repo');
  });
});

describe('spellDocsLink', () => {
  it('leaves a site page linking a site page alone', () => {
    expect(spellDocsLink('/docs/references/data/object#field', site)).toBe('/docs/references/data/object#field');
    expect(spellDocsLink('/docs/permissions/locked-items', site)).toBe('/docs/permissions/locked-items');
  });

  it('sends a site page to GitHub for a repo page, anchor kept, and to the folder for a category', () => {
    expect(spellDocsLink('/docs/references/api/protocol#getdatarequest', site)).toBe(
      `${REPO_BLOB_BASE}/api/protocol.md#getdatarequest`,
    );
    expect(spellDocsLink('/docs/references/kernel', site)).toBe(`${REPO_TREE_BASE}/kernel`);
  });

  it('links repo pages to each other relatively, so GitHub stays on the branch the reader is viewing', () => {
    expect(spellDocsLink('/docs/references/api/batch#batchrequest', repo)).toBe('batch.md#batchrequest');
    expect(spellDocsLink('/docs/references/shared/http#httpmethod', repo)).toBe('../shared/http.md#httpmethod');
    expect(spellDocsLink('/docs/references/shared', repo)).toBe('../shared/README.md');
  });

  it('spells every site page absolutely from a repo page', () => {
    expect(spellDocsLink('/docs/references/data/object#object', repo)).toBe(
      `${DOCS_SITE_ORIGIN}/docs/references/data/object#object`,
    );
    expect(spellDocsLink('/docs/kernel', repo)).toBe(`${DOCS_SITE_ORIGIN}/docs/kernel`);
  });
});

describe('spellDocsLink into a split page', () => {
  const partOf = (category: string, slug: string, anchor: string) =>
    category === 'api' && slug === 'protocol' && anchor === 'getmetaitemresponse' ? 'protocol.part-2' : undefined;

  it('names the part that holds the anchor, from either place, and keeps the page file otherwise', () => {
    expect(spellDocsLink('/docs/references/api/protocol#getmetaitemresponse', { ...site, partOf })).toBe(
      `${REPO_BLOB_BASE}/api/protocol.part-2.md#getmetaitemresponse`,
    );
    expect(spellDocsLink('/docs/references/api/protocol#getmetaitemresponse', { ...repo, partOf })).toBe(
      'protocol.part-2.md#getmetaitemresponse',
    );
    expect(spellDocsLink('/docs/references/api/protocol#aichatrequest', { ...repo, partOf })).toBe(
      'protocol.md#aichatrequest',
    );
    expect(spellDocsLink('/docs/references/api/protocol', { ...site, partOf })).toBe(`${REPO_BLOB_BASE}/api/protocol.md`);
  });
});

describe('splitRepoPage', () => {
  const section = (name: string, bytes: number) => `## ${name}\n\n${'x'.repeat(bytes)}\n\n---\n\n`;
  const banner = '<!-- banner -->';
  const page = (names: string[], bytes: number) => ({
    slug: 'protocol',
    schemaNames: names,
    markdown: `# Protocol\n\n${banner}\n\nAbout the module.\n\n${names.map(n => section(n, bytes)).join('')}`,
  });
  const anchorOf = (n: string) => n.toLowerCase();

  it('leaves a page within the budget whole', () => {
    const p = page(['A', 'B'], 100);
    expect(splitRepoPage(p, anchorOf, 10_000)).toEqual([{ slug: 'protocol', markdown: p.markdown, anchors: ['a', 'b'] }]);
  });

  it('cuts at schema sections, never inside one, and lists every part on part 1', () => {
    const parts = splitRepoPage(page(['A', 'B', 'C', 'D'], 4_000), anchorOf, 10_000);
    expect(parts.map(p => p.slug)).toEqual(['protocol', 'protocol.part-2']);
    expect(parts.flatMap(p => p.anchors)).toEqual(['a', 'b', 'c', 'd']);
    for (const p of parts) for (const a of p.anchors) expect(p.markdown).toContain(`\n## ${a.toUpperCase()}\n\n${'x'.repeat(4_000)}\n`);
    expect(parts[0].markdown.startsWith(`# Protocol\n\n${banner}\n\n> This reference is split into 2 files`)).toBe(true);
    expect(parts[0].markdown).toContain('- Part 2: [C](protocol.part-2.md#c), [D](protocol.part-2.md#d)');
    expect(parts[0].markdown).toContain('About the module.');
    expect(parts[1].markdown.startsWith(`# Protocol (part 2 of 2)\n\n${banner}\n\n> Part 2 of [Protocol](protocol.md)`)).toBe(true);
  });

  it('names continuation files so the redirect table can tell them from pages', () => {
    expect(repoPartSlug('protocol', 1)).toBe('protocol');
    expect(isRepoPartFile(`${repoPartSlug('protocol', 3)}.md`)).toBe(true);
    expect(isRepoPartFile('protocol.md')).toBe(false);
  });
});

describe('the generated repo tree', () => {
  // GitHub showed the 349 KB `api/protocol` page as source, not as a document;
  // the budget is what every file the generator writes must stay within.
  it('holds no file over the GitHub rendering budget', () => {
    const root = resolve(REPO, REPO_REFERENCES_REL);
    const files = readdirSync(root, { recursive: true, encoding: 'utf8' }).filter(f => f.endsWith('.md'));
    expect(files.length).toBeGreaterThan(100);
    const over = files.filter(f => statSync(join(root, f)).size > REPO_PAGE_BYTE_BUDGET);
    expect(over).toEqual([]);
  });

  it('the docs app skips the same continuation files the generator names', () => {
    const redirects = readFileSync(resolve(REPO, 'apps/docs/reference-redirects.mjs'), 'utf8');
    expect(redirects).toContain(String.raw`!/\.part-\d+\.md$/.test(f)`);
  });
});

describe('placeDocsLinks', () => {
  it('respells markdown links and JSX hrefs, and leaves fenced code alone', () => {
    const page = [
      'See [Batch](/docs/references/api/batch#batchrequest) and [Objects](/docs/references/data/object).',
      '<Card href="/docs/references/system/logging" title="Logging" />',
      '```md',
      '[example](/docs/references/api/batch)',
      '```',
    ].join('\n');
    expect(placeDocsLinks(page, site).split('\n')).toEqual([
      `See [Batch](${REPO_BLOB_BASE}/api/batch.md#batchrequest) and [Objects](/docs/references/data/object).`,
      `<Card href="${REPO_BLOB_BASE}/system/logging.md" title="Logging" />`,
      '```md',
      '[example](/docs/references/api/batch)',
      '```',
    ]);
    expect(placeDocsLinks('[Batch](/docs/references/api/batch)', repo)).toBe('[Batch](batch.md)');
  });
});

describe('renderRepoCategoryReadme', () => {
  it('lists the declared pages under the sidebar section headings, linking each file', () => {
    const md = renderRepoCategoryReadme({
      category: 'qa',
      title: 'QA',
      heading: 'QA protocol reference',
      pages: ['---Suites---', 'testing', 'misc'],
      label: s => s.toUpperCase(),
      source: s => (s === 'misc' ? undefined : `packages/spec/src/qa/${s}.zod.ts`),
      banner: '<!-- banner -->\n\n',
    });
    expect(md.startsWith('# QA protocol reference\n\n<!-- banner -->\n\n')).toBe(true);
    expect(md).toContain('## Suites\n\n- [TESTING](testing.md) — `packages/spec/src/qa/testing.zod.ts`\n- [MISC](misc.md)\n');
  });
});

describe('the docs app names the same folder and origins', () => {
  // Read as text: the docs app is another package, and this pin is about two
  // spellings agreeing, not about running its module.
  const redirects = readFileSync(resolve(REPO, 'apps/docs/reference-redirects.mjs'), 'utf8');
  const siteOrigins = readFileSync(resolve(REPO, 'apps/docs/redirects.mjs'), 'utf8');

  it('reference-redirects.mjs walks the folder the generator writes, under the same repository', () => {
    expect(redirects).toContain(`export const REPO_REFERENCES_REL = '${REPO_REFERENCES_REL}';`);
    expect(redirects).toContain(`export const REPO_WEB_ROOT = '${REPO_WEB_ROOT}';`);
  });

  it('a repo page links back to the origin the site declares', () => {
    expect(siteOrigins).toContain(`export const DOCS_SITE_ORIGIN = '${DOCS_SITE_ORIGIN}';`);
  });
});
