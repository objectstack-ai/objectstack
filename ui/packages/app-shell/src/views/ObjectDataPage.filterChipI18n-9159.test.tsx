/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectui#9159 round 2 — the is-null filter chip is drawn from the locale
 * packs, like every other user-visible string on this page.
 *
 * The operator landed with its chip text finished inside `groupFilterChips` as
 * the literal `'is null'`. That breaks two rules at once and "make it English"
 * answers only the first: a user-facing literal in a renderer is unlocalized for
 * every reader on every locale, and the defect survives verbatim in whatever
 * language it was written in. So the grouper now hands out the filter builder's
 * existing operator key and this page resolves it at the same half-chip seam
 * that already draws the field name through `fieldLabel`.
 *
 * ## Why this file renders the page instead of asserting the key
 *
 * A test on the grouper's return value can only pin that a key is handed OUT
 * (`drillUrlFilters.test.ts` does that). It stays green if the render site never
 * calls `t` — which is the whole defect, one layer down. So the observation
 * point is the DOM of the real page, under a real `I18nProvider`, and the
 * assertion is on the chip's own text node reached through the remove button
 * beside it rather than on the chip row's whole `textContent`, which also holds
 * the "Filtered by" lead-in and the translated field name.
 *
 * ## Why a NON-English locale, and what each control rules out
 *
 * English cannot tell the two worlds apart: a hardcoded `'is null'` and a
 * correctly resolved `en` pack value render the same pixels. Under `zh` they
 * differ, so the assertion has the power to fail for the reason it exists. The
 * controls below rule out the two ways this could pass vacuously — the packs
 * agreeing (they are asserted to differ, live) and the key failing to resolve
 * (i18next would render the key itself, so the text is asserted not to contain
 * the key's own prefix). ⇒ a pack that loses this key is VISIBLE here rather
 * than silently falling back to English.
 */

import * as React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, cleanup, waitFor, act } from '@testing-library/react';
import { MemoryRouter, Routes, Route } from 'react-router-dom';

vi.mock('@object-ui/permissions', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@object-ui/permissions')>();
  return {
    ...actual,
    usePermissions: () => ({
      check: () => ({ allowed: true }),
      checkField: () => true,
      getFieldPermissions: () => [],
      getRowFilter: () => undefined,
      getObjectApiOperations: () => undefined,
      roles: [],
      isLoaded: false,
      hasCapabilities: () => true,
      can: () => true,
      cannot: () => false,
    }),
    useFieldPermissions: () => ({ canRead: () => true, canWrite: () => true, permissions: [] }),
  };
});

vi.mock('@object-ui/auth', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useAuth: () => ({ user: { id: 'u1', name: 'Ada' }, activeOrganization: null }),
  useWorkspaceAdminStatus: () => ({ isAdmin: false, isResolved: true }),
  createAuthenticatedFetch: () => vi.fn(),
}));

// Heavy children, all orthogonal to the chip row under test and each dragging in
// a plugin bundle — the same posture as the sibling create-affordance test on
// this page.
vi.mock('@object-ui/plugin-list', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@object-ui/plugin-list')>()),
  ListView: () => null,
}));
vi.mock('./RecordDetailView', () => ({ RecordDetailView: () => null }));
vi.mock('./CreateViewDialog', () => ({ CreateViewDialog: () => null }));
vi.mock('./metadata-admin/useMetadata', () => ({ useMetadataClient: () => ({}) }));

import { I18nProvider } from '@object-ui/i18n';
import { builtInLocales } from '@object-ui/i18n/locales';
import { ObjectDataPage } from './ObjectDataPage';
import { ExpressionProvider } from '../providers/ExpressionProvider';
import { NULL_FILTER, EMPTY_FILTER, BOOLEAN_FILTER } from './drillUrlFilters';

// `ObjectDataPage` reaches a dynamic `import('@objectstack/lint')`: pay its load at
// collection, never inside a case's clocked window (`check:test-source-alias`).
import '@objectstack/lint';

const h = React.createElement;
const OBJECT_NAME = 'showcase_invoice';
const FIELD = 'owner';

const OBJECTS = [
  {
    name: OBJECT_NAME,
    label: 'Invoice',
    managedBy: 'platform',
    fields: {
      id: { type: 'text', label: 'Id' },
      owner: { type: 'text', label: 'Owner' },
      category: {
        type: 'select',
        label: 'Category',
        options: [
          { value: 'software', label: 'Software' },
          { value: 'hardware', label: 'Hardware' },
        ],
      },
      account: { type: 'lookup', label: 'Account', reference: 'showcase_account' },
      paid: { type: 'boolean', label: 'Paid' },
    },
  },
];

function makeDataSource() {
  return {
    find: vi.fn(async () => ({ data: [], total: 0 })),
    findOne: vi.fn(async () => null),
    create: vi.fn(async () => ({})),
    update: vi.fn(async () => ({})),
    delete: vi.fn(async () => ({})),
  } as any;
}

/** What the pack itself says this operator is called, in one language. */
function packLabel(language: string): unknown {
  const pack = (builtInLocales as Record<string, any>)[language];
  return NULL_FILTER.labelKey.split('.').reduce<any>((node, part) => node?.[part], pack);
}

/**
 * Render the page at one `filter[...]` query string, in one language.
 *
 * `children` rides in the PROPS object rather than in `createElement`'s third
 * argument: both providers declare it required, and the third-argument overload
 * does not satisfy that (objectui#4040, the same fix the sibling i18n render
 * tests carry).
 */
function renderAt(
  language: string,
  search: string,
  resources?: Record<string, Record<string, unknown>>,
  dataSource: unknown = makeDataSource(),
) {
  const page = h(
    MemoryRouter,
    { initialEntries: [`/apps/demo/${OBJECT_NAME}/data?${search}`] },
    h(
      Routes,
      null,
      h(Route, {
        path: '/apps/:appName/:objectName/data',
        element: h(ObjectDataPage, { dataSource, objects: OBJECTS }),
      }),
    ),
  );
  return render(
    h(I18nProvider, {
      config: { defaultLanguage: language, detectBrowserLanguage: false, resources },
      children: h(ExpressionProvider, {
        user: { id: 'u1', name: 'Ada', profile: 'admin' },
        children: page,
      }),
    }),
  );
}

/** The empty-bucket drill's own query string, spelled from the contract. */
const EMPTY_BUCKET_SEARCH = `filter[${FIELD}][${NULL_FILTER.param}]=${NULL_FILTER.flag}`;

/**
 * The chip's operator half. Reached through the remove button that sits beside
 * it, so this cannot drift onto the field-name half or the row's lead-in.
 */
function chipOperatorText(field: string = FIELD): string {
  const remove = document.querySelector(`[data-testid="object-data-remove-filter-${field}"]`);
  expect(remove, 'the empty-bucket chip did not render at all').toBeTruthy();
  return remove!.previousElementSibling?.textContent ?? '';
}

beforeEach(() => {
  cleanup();
  vi.stubGlobal(
    'fetch',
    vi.fn(
      async () =>
        new Response(JSON.stringify({ data: [] }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        }),
    ),
  );
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

describe('the is-null filter chip is translated (objectui#9159)', () => {
  it('renders the zh pack copy, not an English literal', () => {
    renderAt('zh-Hans', EMPTY_BUCKET_SEARCH);
    const rendered = chipOperatorText();

    // The rendered copy IS the pack copy. Read from the pack rather than
    // written out here: this card owns whether the chip is TRANSLATED, while
    // the wording of the operator label belongs to the catalogue and to the
    // filter builder that shares this key.
    expect(rendered).toBe(packLabel('zh-Hans'));
    // A key that failed to resolve renders as itself — the exact user-visible
    // symptom the filter-builder operator family's locale-parity pin names.
    expect(rendered).not.toContain('filterBuilder.operators');
    // And the two defects this arm replaced, neither of which can come back
    // through a pack: the bare comparand, and the deleted English literal.
    expect(rendered).not.toContain('true');
    expect(rendered).not.toBe('is null');
  });

  it('CONTROL: the English pack renders too, and the two packs really differ', () => {
    // Without this pair the zh assertion could pass on a page that never called
    // `t` at all, if the packs happened to agree.
    renderAt('en', EMPTY_BUCKET_SEARCH);
    expect(chipOperatorText()).toBe(packLabel('en'));
    expect(packLabel('zh-Hans')).not.toBe(packLabel('en'));
  });

  it('CONTROL: an equality chip is NOT translated, because its text is the user\'s own comparand', () => {
    // The other half of the split: a comparand has no catalogue entry and must
    // reach the DOM verbatim in every locale. A change that routed every chip
    // through `t` would turn this red.
    renderAt('zh-Hans', `filter[${FIELD}]=alice`);
    expect(chipOperatorText()).toBe('= alice');
  });
});

/**
 * objectui#11547 — the "is empty" pair's chips, through the same real page and
 * the same real packs. The arm hands out the filter builder's existing
 * `is_empty` / `is_not_empty` keys; a key that did not resolve would render as
 * itself, and a shared key would draw both directions with one label.
 */
describe('the is-empty filter chips are translated (objectui#11547)', () => {
  /** What the pack itself calls one operator, in one language. */
  const packLabelOf = (language: string, key: string): unknown =>
    key.split('.').reduce<unknown>(
      (node, part) => (node as Record<string, unknown> | undefined)?.[part],
      (builtInLocales as Record<string, unknown>)[language],
    );

  it.each([
    [EMPTY_FILTER.flag, EMPTY_FILTER.labelKey],
    [EMPTY_FILTER.notFlag, EMPTY_FILTER.notLabelKey],
  ])('`[empty]=%s` renders the zh pack copy of `%s`', (flag, key) => {
    renderAt('zh-Hans', `filter[${FIELD}][${EMPTY_FILTER.param}]=${flag}`);
    const rendered = chipOperatorText();
    expect(rendered).toBe(packLabelOf('zh-Hans', key));
    expect(rendered).not.toContain('filterBuilder.operators');
    expect(rendered).not.toContain('true');
    expect(rendered).not.toContain('false');
  });

  it('CONTROL: the en pack renders too, the packs differ, and the two directions differ', () => {
    renderAt('en', `filter[${FIELD}][${EMPTY_FILTER.param}]=${EMPTY_FILTER.flag}`);
    expect(chipOperatorText()).toBe(packLabelOf('en', EMPTY_FILTER.labelKey));
    expect(packLabelOf('zh-Hans', EMPTY_FILTER.labelKey)).not.toBe(packLabelOf('en', EMPTY_FILTER.labelKey));
    expect(packLabelOf('zh-Hans', EMPTY_FILTER.notLabelKey)).not.toBe(packLabelOf('zh-Hans', EMPTY_FILTER.labelKey));
    // And neither is the is-null label: "is empty" is a different question.
    expect(packLabelOf('zh-Hans', EMPTY_FILTER.labelKey)).not.toBe(packLabelOf('zh-Hans', NULL_FILTER.labelKey));
  });
});

/**
 * objectstack#30743 — a membership or negation chip draws its operator through
 * the filter builder's label and its comparand verbatim, on the real page and
 * the real packs: the label half translated, the comparand half not.
 */
describe('the membership and negation chips (objectstack#30743)', () => {
  const packLabelOf = (language: string, key: string): unknown =>
    key.split('.').reduce<unknown>(
      (node, part) => (node as Record<string, unknown> | undefined)?.[part],
      (builtInLocales as Record<string, unknown>)[language],
    );

  it.each([
    ['in', 'filterBuilder.operators.in'],
    ['nin', 'filterBuilder.operators.not_in'],
  ])('`[%s]` renders the zh label of `%s` beside the members, joined', (suffix, key) => {
    renderAt('zh', `filter[${FIELD}][${suffix}]=alice&filter[${FIELD}][${suffix}]=bob`);
    expect(chipOperatorText()).toBe(`${packLabelOf('zh-Hans', key)} alice, bob`);
  });

  it('`[ne]` renders the zh "does not equal" label beside the comparand', () => {
    renderAt('zh', `filter[${FIELD}][ne]=alice`);
    const rendered = chipOperatorText();
    expect(rendered).toBe(`${packLabelOf('zh-Hans', 'filterBuilder.operators.not_equals')} alice`);
    expect(rendered).not.toContain('filterBuilder.operators');
  });

  it('CONTROL: the en pack differs, so the label half really went through `t`', () => {
    renderAt('en', `filter[${FIELD}][in]=alice`);
    expect(chipOperatorText()).toBe(`${packLabelOf('en', 'filterBuilder.operators.in')} alice`);
    expect(packLabelOf('zh-Hans', 'filterBuilder.operators.in')).not.toBe(packLabelOf('en', 'filterBuilder.operators.in'));
  });
});

/**
 * objectstack#37259 — a chip on an options-bearing field draws each whole-value
 * comparand as its option's TRANSLATED label, the text the grid cell shows for
 * that value (`translateOptions` over the field's declared `options`), instead
 * of the stored code. Same real page, same real packs, plus an app bundle that
 * translates one object's option the way a served app bundle does
 * (`{appNamespace}.fieldOptions.{object}.{field}.{value}`).
 */
describe('a URL filter chip on a select field draws the option label (objectstack#37259)', () => {
  const OPTION_FIELD = 'category';
  /** An app namespace carrying the zh label of both declared options. */
  const ZH_APP_BUNDLE = {
    'zh-Hans': {
      testapp: {
        // Marks `testapp` as an app namespace for `getAppNamespaces`.
        fields: {},
        fieldOptions: { [OBJECT_NAME]: { [OPTION_FIELD]: { software: '软件', hardware: '硬件' } } },
      },
    },
  };
  const packLabelOf = (language: string, key: string): unknown =>
    key.split('.').reduce<unknown>(
      (node, part) => (node as Record<string, unknown> | undefined)?.[part],
      (builtInLocales as Record<string, unknown>)[language],
    );

  it('an equality chip draws the zh option label, not the stored code', () => {
    renderAt('zh-Hans', `filter[${OPTION_FIELD}]=software`, ZH_APP_BUNDLE);
    expect(chipOperatorText(OPTION_FIELD)).toBe('= 软件');
  });

  it('an equality chip draws the declared en option label', () => {
    renderAt('en', `filter[${OPTION_FIELD}]=software`, ZH_APP_BUNDLE);
    expect(chipOperatorText(OPTION_FIELD)).toBe('= Software');
  });

  it('a membership chip draws each member as its option label', () => {
    renderAt(
      'zh-Hans',
      `filter[${OPTION_FIELD}][in]=software&filter[${OPTION_FIELD}][in]=hardware`,
      ZH_APP_BUNDLE,
    );
    expect(chipOperatorText(OPTION_FIELD)).toBe(
      `${packLabelOf('zh-Hans', 'filterBuilder.operators.in')} 软件, 硬件`,
    );
  });

  it('a negation chip draws its comparand as the option label', () => {
    renderAt('zh-Hans', `filter[${OPTION_FIELD}][ne]=software`, ZH_APP_BUNDLE);
    expect(chipOperatorText(OPTION_FIELD)).toBe(
      `${packLabelOf('zh-Hans', 'filterBuilder.operators.not_equals')} 软件`,
    );
  });

  it('CONTROL: a comparand that names no declared option stays the raw value', () => {
    renderAt('zh-Hans', `filter[${OPTION_FIELD}]=legacy_code`, ZH_APP_BUNDLE);
    expect(chipOperatorText(OPTION_FIELD)).toBe('= legacy_code');
  });

  it('CONTROL: a text-operator comparand is a fragment, not an option, and stays raw', () => {
    renderAt('zh-Hans', `filter[${OPTION_FIELD}][contains]=software`, ZH_APP_BUNDLE);
    expect(chipOperatorText(OPTION_FIELD)).toBe(
      `${packLabelOf('zh-Hans', 'filterBuilder.operators.contains')} software`,
    );
  });

  it('CONTROL: a field without options keeps today\'s text', () => {
    renderAt('zh-Hans', `filter[${FIELD}]=software`, ZH_APP_BUNDLE);
    expect(chipOperatorText(FIELD)).toBe('= software');
  });
});

/** What the pack itself says one key reads, in one language. */
function packText(language: string, key: string): unknown {
  return key.split('.').reduce<unknown>(
    (node, part) => (node as Record<string, unknown> | undefined)?.[part],
    (builtInLocales as Record<string, unknown>)[language],
  );
}

/**
 * objectstack#37288 (a) — a chip on a lookup field names the record its id
 * points at, read the way the list's own condition chips read it (the
 * target's records by id, named through the target's `nameField`), and keeps
 * the raw id when that read names nothing.
 */
describe('a URL filter chip on a lookup field names the record (objectstack#37288)', () => {
  const LOOKUP_FIELD = 'account';
  const TARGET = 'showcase_account';
  const ACCOUNTS: Record<string, { id: string; title: string }> = {
    acc_1: { id: 'acc_1', title: 'Globex' },
    acc_2: { id: 'acc_2', title: 'Initech' },
  };

  /** A data source that answers the target's records and definition. */
  function lookupDataSource() {
    const base = makeDataSource();
    base.find = vi.fn(async (object: string, query?: { $filter?: { id?: { $in?: string[] } } }) => {
      if (object !== TARGET) return { data: [], total: 0 };
      const ids = query?.$filter?.id?.$in ?? [];
      const data = ids.map((id) => ACCOUNTS[id]).filter(Boolean);
      return { data, total: data.length };
    });
    base.getObjectSchema = vi.fn(async (object: string) =>
      object === TARGET
        ? { name: TARGET, label: 'Account', nameField: 'title', fields: { title: { type: 'text', label: 'Title' } } }
        : OBJECTS[0]);
    return base;
  }

  /** Wait until the target read has been made and has settled. */
  async function targetReadSettled(ds: { find: ReturnType<typeof vi.fn> }) {
    await waitFor(() => expect(ds.find).toHaveBeenCalledWith(TARGET, expect.anything()));
    await act(async () => {});
  }

  it('an equality chip draws the record name in zh, not its id', async () => {
    renderAt('zh-Hans', `filter[${LOOKUP_FIELD}]=acc_1`, undefined, lookupDataSource());
    await waitFor(() => expect(chipOperatorText(LOOKUP_FIELD)).toBe('= Globex'));
  });

  it('a membership chip draws each member as its record name in en', async () => {
    renderAt('en', `filter[${LOOKUP_FIELD}][in]=acc_1&filter[${LOOKUP_FIELD}][in]=acc_2`, undefined, lookupDataSource());
    await waitFor(() =>
      expect(chipOperatorText(LOOKUP_FIELD)).toBe(`${packText('en', 'filterBuilder.operators.in')} Globex, Initech`),
    );
  });

  it('a membership chip draws each member as its record name in zh', async () => {
    renderAt('zh-Hans', `filter[${LOOKUP_FIELD}][in]=acc_1&filter[${LOOKUP_FIELD}][in]=acc_2`, undefined, lookupDataSource());
    await waitFor(() =>
      expect(chipOperatorText(LOOKUP_FIELD)).toBe(`${packText('zh-Hans', 'filterBuilder.operators.in')} Globex, Initech`),
    );
  });

  it('CONTROL: an id the read does not name stays the raw id once the read settles', async () => {
    const ds = lookupDataSource();
    renderAt('zh-Hans', `filter[${LOOKUP_FIELD}][in]=acc_1&filter[${LOOKUP_FIELD}][in]=acc_gone`, undefined, ds);
    await targetReadSettled(ds);
    await waitFor(() =>
      expect(chipOperatorText(LOOKUP_FIELD)).toBe(`${packText('zh-Hans', 'filterBuilder.operators.in')} Globex, acc_gone`),
    );
  });

  it('CONTROL: a failed read keeps the raw id', async () => {
    const ds = lookupDataSource();
    ds.find = vi.fn(async () => {
      throw new Error('network down');
    });
    renderAt('en', `filter[${LOOKUP_FIELD}]=acc_1`, undefined, ds);
    await targetReadSettled(ds);
    expect(chipOperatorText(LOOKUP_FIELD)).toBe('= acc_1');
  });
});

/**
 * objectstack#37288 (b) — a chip on the `[bool]` slot draws its comparand as
 * the filter builder's own true / false words in the reader's language.
 */
describe('a URL filter chip on a boolean draws the true / false words (objectstack#37288)', () => {
  const BOOL_FIELD = 'paid';
  const at = (flag: string) => `filter[${BOOL_FIELD}][${BOOLEAN_FILTER.param}]=${flag}`;

  it.each([
    [BOOLEAN_FILTER.flag, 'filterBuilder.trueLabel'],
    [BOOLEAN_FILTER.notFlag, 'filterBuilder.falseLabel'],
  ])('`[bool]=%s` draws the zh pack copy of `%s`', (flag, key) => {
    renderAt('zh-Hans', at(flag));
    const rendered = chipOperatorText(BOOL_FIELD);
    expect(rendered).toBe(`= ${packText('zh-Hans', key)}`);
    expect(rendered).not.toContain('filterBuilder');
    expect(rendered).not.toContain(flag);
  });

  it('`[bool]=true` draws the en pack copy, and the packs differ', () => {
    renderAt('en', at(BOOLEAN_FILTER.flag));
    expect(chipOperatorText(BOOL_FIELD)).toBe(`= ${packText('en', 'filterBuilder.trueLabel')}`);
    expect(packText('zh-Hans', 'filterBuilder.trueLabel')).not.toBe(packText('en', 'filterBuilder.trueLabel'));
  });

  it('CONTROL: the word "true" on a text field is the user\'s own comparand and stays raw', () => {
    renderAt('zh-Hans', `filter[${FIELD}]=true`);
    expect(chipOperatorText()).toBe('= true');
  });
});

/**
 * objectstack#37288 (d) — the `[nin]` arm draws its member as the option's
 * translated label, as the `[in]` arm does.
 */
describe('a `[nin]` chip on a select field draws the option label (objectstack#37288)', () => {
  const OPTION_FIELD = 'category';
  const ZH_APP_BUNDLE = {
    'zh-Hans': {
      testapp: {
        fields: {},
        fieldOptions: { [OBJECT_NAME]: { [OPTION_FIELD]: { software: '软件', hardware: '硬件' } } },
      },
    },
  };

  it('draws the zh option label beside the zh "not in" label', () => {
    renderAt('zh-Hans', `filter[${OPTION_FIELD}][nin]=software`, ZH_APP_BUNDLE);
    expect(chipOperatorText(OPTION_FIELD)).toBe(`${packText('zh-Hans', 'filterBuilder.operators.not_in')} 软件`);
  });

  it('draws the declared en option label beside the en "not in" label', () => {
    renderAt('en', `filter[${OPTION_FIELD}][nin]=software`, ZH_APP_BUNDLE);
    expect(chipOperatorText(OPTION_FIELD)).toBe(`${packText('en', 'filterBuilder.operators.not_in')} Software`);
  });

  it('CONTROL: a member that names no declared option stays the raw value', () => {
    renderAt('zh-Hans', `filter[${OPTION_FIELD}][nin]=legacy_code`, ZH_APP_BUNDLE);
    expect(chipOperatorText(OPTION_FIELD)).toBe(`${packText('zh-Hans', 'filterBuilder.operators.not_in')} legacy_code`);
  });
});
