// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#40935 — AI Skill → New, on the real page with a stubbed client,
 * served the form `/api/v1/meta/types` serves: the spec's `skillForm`,
 * localized by the platform's own `metadataForms` pack for the reader's locale,
 * over the JSON Schema the server derives from `SkillSchema`.
 *
 *  - the create form offers the AI Instructions rows (`instructions`, `tools`,
 *    `optionalTools`, `context`, `answersFrom`) before the first save, and keeps
 *    the Triggers section collapsed until it is opened;
 *  - no help text the skill form renders, in en or zh-CN, names an ADR;
 *  - no locale of the platform pack carries an ADR number in a skill help text.
 */

import '@testing-library/jest-dom/vitest';
// The source loads these lazily; pay that load at collection, not inside a
// case's clocked window.
import '@objectstack/formula';
import '@objectstack/formula/eval-permissions';
import '@objectstack/formula/formula-return';
import '@objectstack/lint';
import '@objectstack/metadata-core';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, cleanup, fireEvent } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { z } from 'zod';
import { SkillSchema, skillForm } from '@objectstack/spec/ai';
import { resolveMetadataFormLabels } from '@objectstack/spec/system';
import type { TranslationData } from '@objectstack/spec/system';

type FormsTable = NonNullable<TranslationData['metadataForms']>;
type Locale = 'en-US' | 'zh-CN';

// The platform packs, read from the checkout's source (data-only modules whose
// one import is type-only) through Vite's `import.meta.glob`, which Vitest
// resolves at transform time.
const PACK_MODULES = import.meta.glob<Record<string, FormsTable>>(
  '../../../../../../packages/platform-objects/src/apps/translations/*.metadata-forms.generated.ts',
  { eager: true },
);
const packs = new Map<string, FormsTable>();
for (const [file, mod] of Object.entries(PACK_MODULES)) {
  const code = /([^/]+)\.metadata-forms\.generated\.ts$/.exec(file)?.[1];
  const table = Object.values(mod).find((v) => v && typeof v === 'object');
  if (!code || !table) throw new Error(`no metadataForms table in ${file}`);
  packs.set(code, table);
}

/** The schema `/meta/types` derives for `skill` (the output-mode derivation). */
const SCHEMA = z.toJSONSchema(SkillSchema, { unrepresentable: 'any' }) as Record<string, unknown>;

/** The form `/meta/types` serves to a reader in `locale`. */
function servedForm(locale: Locale) {
  if (locale === 'en-US') return skillForm;
  return resolveMetadataFormLabels(skillForm, 'skill', { 'zh-CN': { metadataForms: packs.get('zh-CN')! } }, {
    locale: 'zh-CN',
  });
}

let localeFixture: Locale = 'en-US';
vi.mock('./i18n', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useMetadataLocale: () => localeFixture,
}));

const mockClient = {
  list: vi.fn(async (_type: string, _opts?: unknown) => [] as unknown[]),
  listDrafts: vi.fn(async () => []),
  get: vi.fn(async () => null),
  getDraft: vi.fn(async () => null),
  references: vi.fn(async () => []),
  layered: vi.fn(async (): Promise<unknown> => null),
};

vi.mock('./useMetadata', async (importOriginal) => {
  const mod = await importOriginal<typeof import('./useMetadata')>();
  return {
    ...mod,
    useMetadataClient: () => mockClient,
    useMetadataTypes: () => ({
      loading: false,
      error: null,
      entries: [
        {
          type: 'skill',
          name: 'skill',
          label: 'AI Skill',
          allowEnvironmentOverlay: false,
          allowRuntimeCreate: true,
          schema: SCHEMA,
          form: servedForm(localeFixture),
        },
      ],
    }),
  };
});

import { MetadataResourceEditPage } from './ResourceEditPage';
import { registerDefaultMetadataSchemas } from './default-schemas';

registerDefaultMetadataSchemas();

/** The served field spec of a top-level row, by key. */
function servedField(locale: Locale, key: string): { helpText?: string } {
  for (const section of servedForm(locale).sections ?? []) {
    for (const f of section.fields ?? []) {
      if (typeof f !== 'string' && f.field === key) return f as { helpText?: string };
    }
  }
  throw new Error(`skill form has no ${key} row`);
}

/** The served label of a section, by its position in the form. */
function sectionLabel(locale: Locale, index: number): string {
  return String(servedForm(locale).sections?.[index]?.label ?? '');
}

function openNewSkill(locale: Locale) {
  localeFixture = locale;
  render(
    <MemoryRouter initialEntries={['/metadata/skill/new']}>
      <MetadataResourceEditPage type="skill" name="" createMode />
    </MemoryRouter>,
  );
}

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe('New AI Skill offers the edit form’s instruction rows before the first save (objectstack#40935)', () => {
  for (const locale of ['en-US', 'zh-CN'] as const) {
    it(`${locale}: AI Instructions rows are drawn, Triggers starts collapsed, and no help text names an ADR`, async () => {
      openNewSkill(locale);
      for (const key of ['instructions', 'tools', 'optionalTools', 'context', 'answersFrom', 'surface']) {
        const help = servedField(locale, key).helpText;
        expect(help, `${key} carries a help text`).toBeTruthy();
        expect(await screen.findByText(help!)).toBeInTheDocument();
      }
      // The Triggers section: its header is drawn, its row is not, until opened.
      const triggers = sectionLabel(locale, 2);
      const triggerHelp = servedField(locale, 'triggerConditions').helpText!;
      expect(screen.getByText(triggers)).toBeInTheDocument();
      expect(screen.queryByText(triggerHelp)).toBeNull();
      fireEvent.click(screen.getByText(triggers));
      expect(await screen.findByText(triggerHelp)).toBeInTheDocument();
      // Every row is open now: nothing on the page names an ADR.
      expect(document.body.textContent ?? '').not.toMatch(/ADR-\d/);
    });
  }

  it('zh-CN: the surface help text the server serves is the pack’s Chinese, not the English source', () => {
    expect(servedField('zh-CN', 'surface').helpText).toBe(packs.get('zh-CN')!.skill?.fields?.surface?.helpText);
    expect(servedField('zh-CN', 'surface').helpText).not.toBe(servedField('en-US', 'surface').helpText);
  });

  it('no locale of the platform pack carries an ADR number in a skill help text', () => {
    // en plus the ten translated locales.
    expect(packs.size).toBeGreaterThanOrEqual(11);
    const offenders: string[] = [];
    for (const [code, table] of packs) {
      for (const [path, field] of Object.entries(table.skill?.fields ?? {})) {
        const help = (field as { helpText?: unknown }).helpText;
        if (typeof help === 'string' && /ADR-\d/.test(help)) offenders.push(`${code}:${path}`);
      }
    }
    expect(offenders).toEqual([]);
  });
});
