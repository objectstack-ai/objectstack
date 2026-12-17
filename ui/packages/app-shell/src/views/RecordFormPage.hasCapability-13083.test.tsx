/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 *
 * Since objectstack#35249 the surface's field list reads the static `hidden`
 * only, and the form judges `visibleWhen` under the scope the provider around
 * it publishes. So each arm reads the field list (the field is listed) and the
 * form's verdict over that published scope (`formVerdict`): the binding this
 * card added now has to hold in the provider's scope, the one place left that
 * evaluates the gate.
 */

/**
 * objectui#13083 — an object field whose `visibleWhen` names
 * `current_user.hasCapability(NAME)` is answered on the record form page.
 *
 * objectui#13006 bound the viewer's `systemPermissions` into the
 * `ExpressionProvider` scope, so page nodes answer `hasCapability`. This page
 * builds its field-list evaluator by hand (it sits ABOVE the provider it
 * mounts), and that hand-built evaluator passed `permissions` but not
 * `systemPermissions`. The engine then refused every `hasCapability` call on a
 * field, and the field gate fails OPEN on a fault: the field rendered for a
 * holder AND a non-holder, with a diagnostic.
 *
 * Everything on the path is real except the leaves the sibling suite
 * (`RecordFormPage.predicateScope.test.tsx`) also stubs: `MePermissionsProvider`
 * holds a real payload, `useExpressionSystemPermissions()` reads it, and the
 * page's own evaluator filters `objectDef.fields` into the `schema.fields`
 * handed to `ObjectForm`, which is what these tests read.
 *
 * Reverse verification (direction predicted before running): drop the
 * `systemPermissions` hand-off in `RecordFormPage`, and the NON-HOLDER arm goes
 * red (the field is shown by the fail-open fault), and the HOLDER arm goes red
 * through its silence assertion (shown, but reported). The NOT-LOADED control
 * stays green either way: it is the fault this binding must not mask.
 */

import '@testing-library/jest-dom/vitest';
import * as React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, cleanup, waitFor } from '@testing-library/react';
import { MemoryRouter, Routes, Route } from 'react-router-dom';
import { I18nProvider } from '@object-ui/i18n';
import { MePermissionsProvider, type MePermissionsAuthenticatedResponse } from '@object-ui/permissions';
// The reporter's dedupe `Set` is module state: reset it so every arm's
// "nothing reported" is a reading, not a leftover from an earlier arm.
import { __resetVisibilityPredicateWarnings } from '../../../react/src/utils/visibilityDiagnostic';
// Not on the `@object-ui/react` barrel: the SAME module instance the provider publishes through.
import { usePredicateScope } from '../../../react/src/hooks/useExpression';
import { resolveFieldRuleState } from '@object-ui/core';
import { RecordFormPage } from './RecordFormPage';
import { loadEvalPermissionsAdapter } from '../providers/evalPermissionsLoader';
// The loader's `import()` target, paid at collection (check:test-source-alias).
import '@objectstack/formula/eval-permissions';

// The `can` / `hasCapability` binding waits for the lazily loaded permissions
// adapter (objectstack#40029). Loaded here, in the import phase, so every render
// below binds as soon as its permissions answer is in, as the console does once
// the load it starts at mount has landed. The window before it lands is pinned
// in `providers/evalPermissionsLoader.test.tsx`.
await loadEvalPermissionsAdapter();


const h = React.createElement;

const { formSchemas, authState, publishedScopes } = vi.hoisted(() => ({
  formSchemas: [] as Array<{ fields: string[] }>,
  publishedScopes: [] as Record<string, unknown>[],
  authState: { user: null as Record<string, unknown> | null },
}));

vi.mock('sonner', () => ({
  toast: Object.assign(vi.fn(), {
    success: vi.fn(), error: vi.fn(), info: vi.fn(),
    warning: vi.fn(), loading: vi.fn(), dismiss: vi.fn(),
  }),
}));

vi.mock('@object-ui/auth', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useAuth: () => ({
    get user() { return authState.user; },
    getAuthConfig: async () => ({ features: {} }),
    activeOrganization: null,
  }),
}));

vi.mock('@object-ui/plugin-form', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  ObjectForm: ({ schema }: { schema: { fields: string[] } }) => {
    formSchemas.push(schema);
    publishedScopes.push(usePredicateScope());
    return h('div', { 'data-testid': 'object-form' });
  },
}));

const metadataState = { objects: [] as unknown[], loading: false };
vi.mock('../providers/MetadataProvider', () => ({ useMetadata: () => metadataState }));
vi.mock('../providers/AdapterProvider', () => ({ useAdapter: () => null }));

const cel = (source: string) => ({ dialect: 'cel', source });
const PREDICATE = "current_user.hasCapability('manage_org_users')";

const ORG = {
  name: 'org_member',
  label: 'Members',
  fields: {
    name: { type: 'text' },
    roster_note: { type: 'text', visibleWhen: cel(PREDICATE) },
  },
};

const USER = { id: 'u1', name: 'Ada', email: 'ada@example.com', role: 'user', positions: ['everyone'] };

function payload(systemPermissions: string[]): MePermissionsAuthenticatedResponse {
  return {
    authenticated: true,
    userId: 'u1',
    tenantId: 'org_1',
    positions: [],
    hasAnyQueue: false,
    objectsUsingQueues: [],
    permissionSets: ['member'],
    systemPermissions,
    objects: { org_member: { allowRead: true, allowCreate: true, allowEdit: true, allowDelete: false } },
    fields: {},
  };
}

function page() {
  return h(I18nProvider, {
    config: { defaultLanguage: 'en', detectBrowserLanguage: false },
    children: h(
      MemoryRouter,
      { initialEntries: ['/apps/crm/org_member/new'] },
      h(Routes, null, h(Route, {
        path: '/apps/:appName/:objectName/new',
        element: h(RecordFormPage, { mode: 'create' }),
      })),
    ),
  });
}

const withPermissions = (caps: string[]) =>
  h(MePermissionsProvider, { initialPermissions: payload(caps), children: page() });

const lastFields = (): string[] => formSchemas[formSchemas.length - 1].fields;
const lastScope = (): Record<string, unknown> => publishedScopes[publishedScopes.length - 1];

/**
 * The verdict the FORM reaches on `roster_note` under the scope the provider
 * around it publishes. Since objectstack#35249 the field list reads the static
 * `hidden` only and the form judges `visibleWhen`, through
 * `resolveFieldRuleState`, with that scope — so this is the call that decides
 * whether the gate bites. `faulted` is read apart from `visible`: a fault fails
 * OPEN, so `visible: true` alone cannot tell a granted gate from a broken one.
 */
const formVerdict = (): { visible: boolean; faulted: boolean } => {
  const st = resolveFieldRuleState({ visibleWhen: cel(PREDICATE) }, {}, {}, undefined, lastScope());
  return { visible: st.visible, faulted: st.faults.visibleWhen !== undefined };
};


let warnings: string[];
beforeEach(() => {
  warnings = [];
  __resetVisibilityPredicateWarnings();
  vi.spyOn(console, 'warn').mockImplementation((...a: unknown[]) => void warnings.push(a.join(' ')));
  metadataState.objects = [ORG];
  authState.user = USER;
  formSchemas.length = 0;
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('record form page: a field gated on current_user.hasCapability (objectui#13083)', () => {
  it('HOLDER: shown, with nothing reported', async () => {
    render(withPermissions(['setup.access', 'manage_org_users']));
    await waitFor(() => expect(formSchemas.length).toBeGreaterThan(0));
    expect(lastFields()).toContain('name');
    expect(lastFields()).toContain('roster_note');
    expect(formVerdict()).toEqual({ visible: true, faulted: false });
    expect(warnings.filter((w) => w.includes('hasCapability'))).toEqual([]);
  });

  it('NON-HOLDER: hidden, with nothing reported — a verdict, not a fault', async () => {
    render(withPermissions(['setup.access']));
    await waitFor(() => expect(formSchemas.length).toBeGreaterThan(0));
    // Listed (the list reads `hidden` only); the form hides it — a verdict.
    expect(lastFields()).toEqual(expect.arrayContaining(['name', 'roster_note']));
    expect(formVerdict()).toEqual({ visible: false, faulted: false });
    expect(warnings.filter((w) => w.includes('hasCapability'))).toEqual([]);
  });

  it('CONTROL — NOT LOADED: the predicate still FAULTS loudly, never a silent answer', async () => {
    render(page());
    await waitFor(() => expect(formSchemas.length).toBeGreaterThan(0));
    // The field gate is fail-open on a fault (the shipped field policy), so the
    // field is shown — and the fault is reported naming the predicate. A
    // silent `false` would have hidden it with nothing said.
    expect(lastFields()).toContain('roster_note');
    expect(formVerdict()).toEqual({ visible: true, faulted: true });
    expect(warnings.some((w) => w.includes(PREDICATE))).toBe(true);
  });
});
