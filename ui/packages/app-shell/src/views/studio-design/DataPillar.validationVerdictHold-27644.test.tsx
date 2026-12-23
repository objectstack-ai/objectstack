// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#27644 — a served error at a validation rule's own path holds the
 * Data pillar's autosave, as objectstack#27482 made one hold the Permission
 * matrix's.
 *
 * The object draft read carries the publish's verdict in `_diagnostics`, and
 * since objectstack#27643 a rule guard's finding is located at the rule's key
 * path (`validations.1.condition`). The pillar dropped that verdict, so a
 * guard the publish refuses read clean and autosaved until Publish refused
 * it. The verdict judges the stored draft and nothing else: it holds while the
 * guard still shows the text it judged, and lets the edit that changes that
 * text go out. objectstack#36511 — Save is the draft and the item's publish, so
 * a guard the publish refuses is refused at Save, at the rule, edits kept. ⛔ The fake door
 * below is the only place the refusal is decided; the editor restates no rule.
 */

import '@testing-library/jest-dom/vitest';
import * as React from 'react';
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { render, screen, fireEvent, cleanup, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
// The CEL authoring code loads `@objectstack/lint` lazily; warmed here so its
// first load is paid at import, not inside a test's clock.
import '@objectstack/formula/eval-permissions';
import '@objectstack/formula/formula-return';
import { validateValidationRuleOptionLabels } from '@objectstack/lint';
import '@objectstack/metadata-core';
import '@object-ui/plugin-detail';

const REFUSED = 'record.amount > 100';
const ACCEPTED = 'record.amount != null && record.amount > 100';
const REFUSAL = "validation rule 'amount_cap' applies `>` to `record.amount`, which may be null";

const rule = (condition: string, message = 'Too much') => ({
  type: 'script',
  name: 'amount_cap',
  label: 'Amount cap',
  message,
  severity: 'error',
  active: true,
  condition,
});

const objectWith = (condition: string, message?: string) => ({
  name: 'showcase_task',
  label: 'Task',
  fields: [
    { name: 'status', label: 'Status', type: 'text' },
    { name: 'amount', label: 'Amount', type: 'number' },
  ],
  // A first rule, so the refused one sits at index 1, as the door spells it.
  validations: [
    { type: 'script', name: 'status_set', label: 'Status set', message: 'x', severity: 'error', active: true, condition: 'record.status != null' },
    rule(condition, message),
  ],
});

/** The door's publish verdict on a stored draft: it refuses the one guard. */
function verdictOf(body: Record<string, unknown>) {
  const rules = (body.validations ?? []) as Array<{ condition?: unknown }>;
  const errors = rules.flatMap((r, i) =>
    r?.condition === REFUSED ? [{ path: `validations.${i}.condition`, message: REFUSAL, code: 'expression-invalid' }] : [],
  );
  return errors.length ? { valid: false, errors } : { valid: true };
}

interface Server {
  draft: Record<string, unknown> | null;
  /** Every body a save sent. */
  sent: Array<Record<string, unknown>>;
}

let server: Server;
const PUBLISHED = objectWith(ACCEPTED);

const mockClient: Record<string, unknown> = {
  // objectstack#36511 — the Save's own publish: the door refuses the guard, and
  // the draft it judged stays pending; an accepted one goes live.
  publish: vi.fn(async () => {
    const errors = server.draft ? verdictOf(server.draft).errors : undefined;
    if (errors) {
      const issues = errors.map((e) => ({ ...e, path: `objects.showcase_task.${e.path}` }));
      throw Object.assign(new Error(REFUSAL), { status: 422, code: 'VALIDATION_FAILED', issues });
    }
    server.draft = null;
    return {};
  }),
  reset: vi.fn(async () => {
    server.draft = null;
    return {};
  }),
  save: vi.fn(async (_type: string, _name: string, body: Record<string, unknown>) => {
    const copy = JSON.parse(JSON.stringify(body)) as Record<string, unknown>;
    server.sent.push(copy);
    server.draft = copy;
    return {};
  }),
  get: vi.fn(async () => PUBLISHED),
  list: vi.fn(async () => [{ name: 'showcase_task', label: 'Task' }]),
  listDrafts: vi.fn(async () => []),
  // objectstack#29793 — the stored draft is the `draft` layer, the pillar's buffer.
  layered: vi.fn(async () => ({ effective: PUBLISHED, code: PUBLISHED, draft: server.draft })),
  getDraft: vi.fn(async () =>
    server.draft
      ? { type: 'object', name: 'showcase_task', item: { ...server.draft, _draft: true, _diagnostics: verdictOf(server.draft) } }
      : null,
  ),
};
mockClient.withPreviewDrafts = () => mockClient;

vi.mock('../metadata-admin/useMetadata', async (importOriginal) => {
  const mod = await importOriginal<typeof import('../metadata-admin/useMetadata')>();
  return {
    ...mod,
    useMetadataClient: () => mockClient,
    useMetadataTypes: () => ({ entries: [] }),
  };
});

vi.mock('./packages-io', async (importOriginal) => {
  const mod = await importOriginal<typeof import('./packages-io')>();
  return { ...mod, fetchPackages: vi.fn(async () => []) };
});

// The advanced tabs live in a Radix DropdownMenu; rendered as passthroughs, as
// in DataPillar.panelHold-27629.test.tsx.
type PassthroughProps = { children?: React.ReactNode; onSelect?: () => void };
vi.mock('@object-ui/components', async (importOriginal) => {
  const mod = await importOriginal<typeof import('@object-ui/components')>();
  return {
    ...mod,
    DropdownMenu: (p: PassthroughProps) => <div>{p.children}</div>,
    DropdownMenuTrigger: (p: PassthroughProps) => <div>{p.children}</div>,
    DropdownMenuContent: (p: PassthroughProps) => <div>{p.children}</div>,
    DropdownMenuItem: (p: PassthroughProps) => (
      <button type="button" onClick={() => p.onSelect?.()}>{p.children}</button>
    ),
    DropdownMenuRadioGroup: (p: PassthroughProps) => <div>{p.children}</div>,
    DropdownMenuRadioItem: (p: PassthroughProps) => (
      <button type="button" onClick={() => p.onSelect?.()}>{p.children}</button>
    ),
  };
});

vi.mock('@object-ui/react', async (importOriginal) => {
  const mod = await importOriginal<typeof import('@object-ui/react')>();
  return { ...mod, useAdapter: () => dataSource };
});

import { DataPillar } from './StudioDesignSurface';
import { StudioSaveHarness, pressStudioCancel, pressStudioSave } from './__tests__/studioSaveHarness';
import { createEmptyDataSource, failOnAbsorbedFetchError } from './__tests__/emptyDataSource';
import { registerBuiltinInspectors } from '../metadata-admin/inspectors';
import { __setCelFormulaLoader } from '../metadata-admin/celAuthoring';
import { t, tFormat } from '../metadata-admin/i18n';

const dataSource = createEmptyDataSource();
failOnAbsorbedFetchError();

registerBuiltinInspectors();

// The engine parses every guard here: the client lint holds nothing, so any
// hold below is the served verdict's.
function stubEngine() {
  __setCelFormulaLoader(() =>
    Promise.resolve({
      validateExpression: () => ({ ok: true, errors: [], warnings: [] }),
      introspectScope: () => ({ fields: ['status', 'amount'], roots: ['record'], functions: ['has'] }),
      inferExpressionType: () => 'boolean' as const,
    }),
  );
}

beforeEach(stubEngine);
afterEach(() => {
  cleanup();
  __setCelFormulaLoader(undefined);
  vi.mocked(mockClient.save as () => unknown).mockClear();
});

const AUTOSAVE = { timeout: 5000 };
const pause = (ms = 600) => new Promise((r) => setTimeout(r, ms));

function mount(draft: Record<string, unknown> | null) {
  server = { draft, sent: [] };
  render(
    <StudioSaveHarness><MemoryRouter initialEntries={['/studio/com.example.showcase/data']}>
      <DataPillar objectName="showcase_task" packageId="com.example.showcase" />
    </MemoryRouter></StudioSaveHarness>,
  );
}

/** The Validations tab, on the refused rule (the panel opens on the first). */
async function openRule() {
  fireEvent.click(await screen.findByTestId('data-tab-flat-rules'));
  fireEvent.click(await screen.findByText('Amount cap'));
}

const guardRaw = () =>
  screen.getAllByRole('combobox').find((el) => el.tagName === 'TEXTAREA') as HTMLTextAreaElement;

/** The guard in raw CEL: the builder opens a guard it cannot round-trip there. */
async function rawGuard(): Promise<HTMLTextAreaElement> {
  const open = screen.queryAllByRole('combobox').find((el) => el.tagName === 'TEXTAREA');
  if (open) return open as HTMLTextAreaElement;
  fireEvent.click(screen.getByText('Expression'));
  return waitFor(() => {
    expect(guardRaw()).toBeTruthy();
    return guardRaw();
  });
}

const editMessage = (value: string) =>
  fireEvent.change(screen.getByPlaceholderText(t('engine.studio.rules.messagePlaceholder', 'en')), { target: { value } });

describe('a server error at a validation rule\'s path holds the Data pillar Save (objectstack#27644)', () => {
  it('(a) a stored draft the publish refuses: another edit to the rule is held, no PUT, the message stays', async () => {
    mount(objectWith(REFUSED));
    await openRule();
    expect(await screen.findByText(REFUSAL)).toBeInTheDocument();

    editMessage('Amount is over the cap');

    await waitFor(() => expect(screen.getByTestId('studio-held-message')).toHaveTextContent('Amount cap'), AUTOSAVE);
    await pressStudioSave();
    expect(server.sent).toHaveLength(0);
    expect(screen.getByText(REFUSAL)).toBeInTheDocument();
  });

  it('(b) the card flow: Save sends the guard once; the publish refuses it with its reason, and the edit stays', async () => {
    mount(objectWith(ACCEPTED));
    await openRule();
    const box = await rawGuard();
    await screen.findByText('Valid CEL', {}, { timeout: 3000 });

    // No client copy of the rule: the lint passes it and Save sends it.
    fireEvent.change(box, { target: { value: REFUSED } });
    await pressStudioSave();
    expect(server.sent).toHaveLength(1);
    expect(mockClient.publish).toHaveBeenCalled();
    expect(await screen.findByTestId('studio-refusal', {}, AUTOSAVE)).toHaveTextContent(REFUSAL);
    // Refused, the edit is still the page's, unsaved; the draft that was pending carries it.
    expect(guardRaw().value).toBe(REFUSED);
    expect(screen.getByTestId('studio-save')).toBeInTheDocument();
    expect((server.draft?.validations as Array<{ condition?: string }>)[1]!.condition).toBe(REFUSED);
  });

  it('(c) editing the guard away releases: Save sends it, it goes live, and the re-read clears the verdict', async () => {
    mount(objectWith(REFUSED));
    await openRule();
    await screen.findByText(REFUSAL);

    fireEvent.change(await rawGuard(), { target: { value: ACCEPTED } });
    await pressStudioSave();

    await waitFor(() => expect(server.sent).toHaveLength(1), AUTOSAVE);
    const saved = server.sent[0]!.validations as Array<{ condition?: string }>;
    expect(saved[1]!.condition).toBe(ACCEPTED);
    await waitFor(() => expect(screen.queryByText(REFUSAL)).toBeNull(), AUTOSAVE);
    expect(screen.queryByTestId('studio-held')).toBeNull();
  });

  it('(d) typed back to the judged text before Save: held again, no PUT', async () => {
    mount(objectWith(REFUSED));
    await openRule();
    await screen.findByText(REFUSAL);

    const box = await rawGuard();
    fireEvent.change(box, { target: { value: 'record.amount > 50' } });
    fireEvent.change(box, { target: { value: REFUSED } });

    await waitFor(() => expect(screen.getByTestId('studio-held-message')).toHaveTextContent('Amount cap'), AUTOSAVE);
    await pressStudioSave();
    expect(server.sent).toHaveLength(0);
  });

  it('(e) leaving the Validations tab keeps the hold with the draft (objectstack#27629)', async () => {
    mount(objectWith(REFUSED));
    await openRule();
    await screen.findByText(REFUSAL);
    editMessage('Amount is over the cap');

    fireEvent.click(screen.getByRole('button', { name: 'Field layout' }));
    await waitFor(() => expect(screen.getByTestId('studio-held-message')).toHaveTextContent('Amount cap'), AUTOSAVE);
    await pressStudioSave();
    expect(server.sent).toHaveLength(0);
  });

  it('control: the verdict is the rule\'s own: the rule beside it shows none of it', async () => {
    mount(objectWith(REFUSED));
    fireEvent.click(await screen.findByTestId('data-tab-flat-rules'));
    fireEvent.click(await screen.findByText('Status set'));
    await screen.findByDisplayValue('x');
    await pause(600);
    expect(screen.queryByText(REFUSAL)).toBeNull();
  });
});

/**
 * objectstack#27482 — a rule the panel minted takes its name from its message
 * (`patchMessage`), so editing the message renames it. The panel keeps each
 * rule's verdict by name and the guard's editor reports only when its count
 * changes, so the verdict has to move with the name: left behind, it was
 * pruned with the old name and the refused guard autosaved on every edit.
 */
describe('a rename keeps the served verdict\'s hold on the rule (objectstack#27482)', () => {
  /** New → "Reject the save when…": a minted rule whose name follows its message. */
  async function newRejectWhenRule() {
    fireEvent.click(await screen.findByTestId('data-tab-flat-rules'));
    await screen.findByText('Amount cap');
    fireEvent.click(screen.getByText('New'));
    fireEvent.click(await screen.findByTestId('rule-preset-reject_when'));
  }

  it('(a) the minted rule: Save sends it under the name its message gives, and the refusal names it', async () => {
    mount(objectWith(ACCEPTED));
    await newRejectWhenRule();
    // The card's flow: the guard first, then the message, which settles the rule into the draft.
    fireEvent.change(await rawGuard(), { target: { value: REFUSED } });
    editMessage('Over the cap');
    expect(screen.getByDisplayValue('over_the_cap')).toBeInTheDocument();

    await pressStudioSave();
    expect(server.sent).toHaveLength(1);
    const first = server.sent[0]!.validations as Array<{ name?: string; condition?: string }>;
    expect(first[2]).toMatchObject({ name: 'over_the_cap', condition: REFUSED });
    expect(await screen.findByTestId('studio-refusal', {}, AUTOSAVE)).toBeInTheDocument();
  });

  it('(b) a rename through the name input is held the same way', async () => {
    mount(objectWith(REFUSED));
    await openRule();
    await screen.findByText(REFUSAL);

    fireEvent.change(screen.getByDisplayValue('amount_cap'), { target: { value: 'amount_limit' } });

    await waitFor(() => expect(screen.getByTestId('studio-held-message')).toHaveTextContent('Amount cap'), AUTOSAVE);
    await pressStudioSave();
    expect(server.sent).toHaveLength(0);
  });

  it('control: a rename does not hold a rule the verdict does not judge', async () => {
    mount(objectWith(REFUSED));
    fireEvent.click(await screen.findByTestId('data-tab-flat-rules'));
    fireEvent.click(await screen.findByText('Status set'));
    await screen.findByDisplayValue('x');

    fireEvent.change(screen.getByDisplayValue('status_set'), { target: { value: 'status_needed' } });
    await pressStudioSave();

    // The refused rule beside it was never opened, so nothing holds this edit.
    await waitFor(() => expect(server.sent).toHaveLength(1), AUTOSAVE);
    const sent = server.sent[0]!.validations as Array<{ name?: string }>;
    expect(sent[0]!.name).toBe('status_needed');
  });
});

/**
 * objectstack#42818 — the common Save: no draft was pending, so the refused one
 * is taken back and no draft read is left to carry the verdict. The refusal's
 * own findings are the rule's, on the same terms.
 */
describe('a refused Save with no draft left shows its reason at the rule and holds the next one (objectstack#42818)', () => {
  /** The gate's own spelling of the finding, rooted at its snapshot entry. */
  const gateRefuses = (
    stillRefused: (rule: { condition?: unknown; active?: unknown }, body: Record<string, unknown>) => boolean,
    pathOf = (_name: string, i: number) => `objects.showcase_task.validations[${i}].condition`,
  ) => {
    vi.mocked(mockClient.publish as () => Promise<unknown>).mockImplementation(async () => {
      const body = server.draft ?? {};
      const rules = (body.validations ?? []) as Array<{ name: string; condition?: unknown }>;
      const issues = rules.flatMap((r, i) =>
        stillRefused(r, body)
          ? [{ path: pathOf(r.name, i), message: REFUSAL, rule: 'expression-invalid' }]
          : [],
      );
      if (issues.length > 0) {
        throw Object.assign(new Error('object/showcase_task failed author-time validation'), {
          status: 422, code: 'INVALID_METADATA', issues,
        });
      }
      server.draft = null;
      return {};
    });
  };
  let published: ((...args: never[]) => unknown) | undefined;
  beforeEach(() => {
    published = vi.mocked(mockClient.publish as () => unknown).getMockImplementation();
    gateRefuses((r) => r.condition === REFUSED);
  });
  afterEach(() => {
    vi.mocked(mockClient.publish as () => unknown).mockImplementation(published as () => unknown);
  });

  /** The rule's guard set to the refused text, saved once and refused; the page on the Validations tab. */
  async function refuseOnce() {
    mount(null);
    await openRule();
    const box = await rawGuard();
    fireEvent.change(box, { target: { value: REFUSED } });
    await screen.findByText('Valid CEL', {}, { timeout: 3000 });
    await pressStudioSave();
    expect(server.sent).toHaveLength(1);
    expect(server.draft, 'the refused draft is taken back').toBeNull();
  }

  it('the edit stays, the rule says why instead of "Valid CEL", and the strip names the rule', async () => {
    await refuseOnce();
    expect(guardRaw().value).toBe(REFUSED);
    expect(await screen.findByTestId('cel-server-error')).toHaveTextContent(REFUSAL);
    expect(screen.queryByText('Valid CEL')).toBeNull();
    expect(screen.getByTestId('studio-refusal-message')).toHaveTextContent(
      tFormat('engine.studio.refusal.publishWhere', 'en', {
        where: tFormat('engine.studio.refusal.rule', 'en', { rule: 'Amount cap' }),
      }),
    );
    expect(screen.getByTestId('studio-refusal-detail')).toHaveTextContent(REFUSAL);
  });

  it('a second Save sends no request, nor does one after an edit beside the condition', async () => {
    await refuseOnce();
    await screen.findByTestId('cel-server-error');
    await pressStudioSave();
    expect(server.sent).toHaveLength(1);
    editMessage('Amount is over the cap');
    await pressStudioSave();
    expect(server.sent).toHaveLength(1);
    // One fault, one strip: the refusal's own names the rule.
    expect(screen.getAllByTestId('studio-refusal')).toHaveLength(1);
    expect(screen.queryByTestId('studio-held')).toBeNull();
  });

  it('it holds with the Validations tab left, and "Show me" comes back to the rule', async () => {
    await refuseOnce();
    fireEvent.click(screen.getByRole('button', { name: 'Field layout' }));
    await waitFor(() => expect(screen.queryByTestId('cel-server-error')).toBeNull());
    await pressStudioSave();
    expect(server.sent).toHaveLength(1);

    const strip = screen.getByTestId('studio-refusal');
    fireEvent.click(within(strip).getByRole('button', { name: t('engine.studio.refusal.show', 'en') }));
    expect(await screen.findByText(REFUSAL, { selector: '[data-testid="cel-server-error"] *' })).toBeInTheDocument();
  });

  it('changing the condition releases the hold: Save sends it and it goes live', async () => {
    await refuseOnce();
    await screen.findByTestId('cel-server-error');
    fireEvent.change(guardRaw(), { target: { value: ACCEPTED } });
    await waitFor(() => expect(screen.queryByTestId('cel-server-error')).toBeNull());
    await pressStudioSave();
    await waitFor(() => expect(server.sent).toHaveLength(2), AUTOSAVE);
    expect((server.sent[1]!.validations as Array<{ condition?: string }>)[1]!.condition).toBe(ACCEPTED);
    await waitFor(() => expect(screen.queryByTestId('studio-held')).toBeNull(), AUTOSAVE);
  });

  it('making the field required is the other repair the server names: it releases the hold too', async () => {
    const amountOf = (body: Record<string, unknown>) =>
      (body.fields as Array<{ name: string; required?: boolean }>).find((f) => f.name === 'amount');
    gateRefuses((r, body) => r.condition === REFUSED && amountOf(body)?.required !== true);
    await refuseOnce();
    await screen.findByTestId('cel-server-error');

    fireEvent.click(screen.getByRole('button', { name: 'Field layout' }));
    fireEvent.click((await screen.findByText('Amount', { selector: '.cursor-grab *' })).closest('.cursor-grab') as HTMLElement);
    fireEvent.click(await screen.findByLabelText(t('designer.field.required', 'en')));
    await pressStudioSave();
    await waitFor(() => expect(server.sent).toHaveLength(2), AUTOSAVE);
    expect(amountOf(server.sent[1]!)?.required).toBe(true);
    await waitFor(() => expect(screen.queryByTestId('studio-held')).toBeNull(), AUTOSAVE);
  });

  describe('a publish rule that spells the path by the rule\'s name', () => {
    const byName = (name: string) => `objects.showcase_task.validations.${name}.condition`;

    it('shows at the rule and holds the next Save too', async () => {
      gateRefuses((r) => r.condition === REFUSED, byName);
      await refuseOnce();
      expect(await screen.findByTestId('cel-server-error')).toHaveTextContent(REFUSAL);
      expect(screen.queryByText('Valid CEL')).toBeNull();
      expect(screen.getByTestId('studio-refusal-message')).toHaveTextContent('Amount cap');
      await pressStudioSave();
      expect(server.sent).toHaveLength(1);
    });

    it('switching the rule off, which the server lets through, releases the hold', async () => {
      gateRefuses((r) => r.condition === REFUSED && r.active !== false, byName);
      await refuseOnce();
      await screen.findByTestId('cel-server-error');
      fireEvent.click(screen.getByLabelText(t('engine.studio.rules.enabled', 'en')));
      await waitFor(() => expect(screen.queryByTestId('cel-server-error')).toBeNull());
      await pressStudioSave();
      await waitFor(() => expect(server.sent).toHaveLength(2), AUTOSAVE);
      expect((server.sent[1]!.validations as Array<{ active?: boolean }>)[1]!.active).toBe(false);
    });
  });

  it('Cancel drops the refusal with the edit: the same text typed again is asked again', async () => {
    await refuseOnce();
    await screen.findByTestId('cel-server-error');
    await pressStudioCancel();
    await waitFor(() => expect(screen.queryByTestId('studio-save')).toBeNull(), AUTOSAVE);
    await waitFor(() => expect(screen.queryByTestId('studio-refusal')).toBeNull(), AUTOSAVE);
    fireEvent.click(await screen.findByText('Amount cap'));
    fireEvent.change(await rawGuard(), { target: { value: REFUSED } });
    await pressStudioSave();
    expect(server.sent).toHaveLength(2);
  });
});

/**
 * objectstack#44267 — a pending draft's read spells some rules by NAME
 * (`validations.NAME.condition`, the finding on a compared option label), and
 * the condition editor asks by position. The findings here are the publish
 * rule's own (`@objectstack/lint`), served at the path it writes.
 */
describe('a pending draft whose refusal spells the rule by its name (objectstack#44267)', () => {
  const LABEL = "record.status == 'Open'";
  const VALUE = "record.status == 'open'";
  const body = (rules: Array<Record<string, unknown>>) => ({
    ...objectWith(ACCEPTED),
    fields: [
      { name: 'status', label: 'Status', type: 'select', options: [{ label: 'Open', value: 'open' }, { label: 'Closed', value: 'closed' }] },
      { name: 'amount', label: 'Amount', type: 'number' },
    ],
    validations: rules,
  });
  const beside = { ...rule('record.amount != null'), name: 'beside', label: 'Beside' };
  const script = (condition: unknown) => ({ ...rule(''), condition });
  const conditional = (when: string, then: string) => ({
    type: 'conditional', name: 'amount_cap', label: 'Amount cap', message: 'Too much', severity: 'error', active: true, when,
    then: { type: 'script', name: 'inner', message: 'No', severity: 'error', condition: then },
  });
  const found = (draft: Record<string, unknown>) =>
    validateValidationRuleOptionLabels({ objects: [draft] }).map((f) => ({
      path: f.path.replace(/^objects\.showcase_task\./, ''), message: f.message, code: f.rule,
    }));

  let verdict: (draft: Record<string, unknown>) => Array<{ path: string; message: string; code: string }>;
  let served: ((...args: never[]) => unknown) | undefined;
  beforeEach(() => {
    verdict = found;
    served = vi.mocked(mockClient.getDraft as () => unknown).getMockImplementation();
    vi.mocked(mockClient.getDraft as () => Promise<unknown>).mockImplementation(async () =>
      server.draft && {
        type: 'object', name: 'showcase_task',
        item: { ...server.draft, _draft: true, _diagnostics: { valid: false, errors: verdict(server.draft) } },
      });
  });
  afterEach(() => {
    vi.mocked(mockClient.getDraft as () => unknown).mockImplementation(served as () => unknown);
  });

  /**
   * The condition editor's refusals: a row's own label notice marked as one, or
   * the served sentence. Together, so a finding drawn both ways counts twice.
   */
  const refusals = () => [
    ...screen.queryAllByTestId('condition-option-literal-refused'),
    ...screen.queryAllByTestId('condition-option-literal-warning'),
    ...screen.queryAllByTestId('cel-server-error'),
  ];
  const refusedRow = () => screen.findByTestId('condition-option-literal-refused');

  /** The draft opened on the Validations tab, at the refused rule; the refusal's one finding. */
  async function open(refused: Record<string, unknown>, path: string) {
    const draft = body([beside, refused]);
    const [finding, ...more] = found(draft);
    expect(more).toEqual([]);
    expect(finding!.path).toBe(path);
    mount(draft);
    await openRule();
    return finding!;
  }

  it('shows at that rule\'s condition once, and at no other rule', async () => {
    const { message } = await open(script(LABEL), 'validations.amount_cap.condition');
    // The row says it, as a refusal, with the fix beside it.
    const fix = tFormat('engine.inspector.condition.optionUseValue', 'en', { value: 'open' });
    await waitFor(() => expect(screen.getByTestId('condition-option-literal-refused')).toHaveTextContent(fix));
    expect(refusals()).toHaveLength(1);
    // The raw editor has no row to say it: the served sentence does, once.
    await rawGuard();
    expect(refusals().map((e) => e.textContent)).toEqual([message]);

    fireEvent.click(screen.getByText('Beside'));
    await waitFor(() => expect(refusals()).toEqual([]));
  });

  it('the row\'s fix ends it, and the Save goes out', async () => {
    await open(script(LABEL), 'validations.amount_cap.condition');
    fireEvent.click(within(await refusedRow()).getByRole('button'));
    await waitFor(() => expect(refusals()).toEqual([]));
    await pressStudioSave();
    await waitFor(() => expect(server.sent).toHaveLength(1), AUTOSAVE);
    expect((server.sent[0]!.validations as Array<{ condition?: string }>)[1]!.condition).toBe(VALUE);
  });

  it('a condition stored as its envelope reads as its source', async () => {
    await open(script({ dialect: 'cel', source: LABEL }), 'validations.amount_cap.condition');
    expect(await refusedRow()).toBeInTheDocument();
  });

  it('the index spelling shows the same', async () => {
    verdict = (draft) => found(draft).map((f) => ({ ...f, path: 'validations.1.condition' }));
    await open(script(LABEL), 'validations.amount_cap.condition');
    expect(await refusedRow()).toBeInTheDocument();
    expect(refusals()).toHaveLength(1);
  });

  it('a name two rules bear places nothing', async () => {
    const draft = body([script(LABEL), { ...script(LABEL), label: 'Its twin' }]);
    mount(draft);
    await openRule();
    // Only the row's own advice, as on a draft nothing refuses.
    await waitFor(() => expect(screen.getAllByTestId('condition-option-literal-warning')).toHaveLength(1));
    expect(refusals()).toHaveLength(1);
  });

  it('editing the condition ends it, the refused text put back shows it again and holds the Save', async () => {
    await open(script(LABEL), 'validations.amount_cap.condition');
    const box = await rawGuard();
    await screen.findByTestId('cel-server-error');
    fireEvent.change(box, { target: { value: VALUE } });
    await waitFor(() => expect(screen.queryByTestId('cel-server-error')).toBeNull());
    fireEvent.change(box, { target: { value: LABEL } });
    expect(await screen.findByTestId('cel-server-error')).toBeInTheDocument();
    await waitFor(() => expect(screen.getByTestId('studio-held-message')).toHaveTextContent('Amount cap'), AUTOSAVE);
    await pressStudioSave();
    expect(server.sent).toHaveLength(0);
  });

  it('switching the rule off, which the server lets through, releases the Save', async () => {
    await open(script(LABEL), 'validations.amount_cap.condition');
    await refusedRow();
    fireEvent.click(screen.getByLabelText(t('engine.studio.rules.enabled', 'en')));
    await waitFor(() => expect(screen.queryByTestId('condition-option-literal-refused')).toBeNull());
    await pressStudioSave();
    await waitFor(() => expect(server.sent).toHaveLength(1), AUTOSAVE);
  });

  it('a conditional rule\'s "when" shows at its condition', async () => {
    await open(conditional(LABEL, 'record.amount != null'), 'validations.amount_cap.when');
    expect(await refusedRow()).toBeInTheDocument();
    expect(refusals()).toHaveLength(1);
    expect(screen.queryByTestId('rule-server-error')).toBeNull();
  });

  it('a condition in its branch shows at the branch', async () => {
    const { message } = await open(conditional('record.amount != null', LABEL), 'validations.amount_cap.then.inner.condition');
    await waitFor(() => expect(screen.getByTestId('rule-server-error')).toHaveTextContent(message));
    expect(screen.queryByTestId('cel-server-error')).toBeNull();
  });
});
