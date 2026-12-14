// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#40519 (ADR-0109 M2) — the AI tool form's `binding` and
 * `parameters` rows draw real inputs, and every value they write is one
 * `ToolSchema` accepts: a whole binding or none, never a placeholder target.
 */

// The widget registry's module graph reaches two dynamic imports (`celAuthoring.ts`);
// their first load is paid at collection, never inside a clocked case (`check:test-source-alias`).
import '@objectstack/formula';
import '@objectstack/lint';
import '@testing-library/jest-dom/vitest';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, cleanup, waitFor, fireEvent } from '@testing-library/react';
import { TokenStorage } from '@object-ui/auth';
import { isPairOf } from '@objectstack/metadata-core';
import { validateAiToolRecords } from '@objectstack/lint';
import { ToolSchema } from '@objectstack/spec/ai';
import { toolForm } from '@objectstack/spec/ai';
import { WIDGETS, WIDGET_LABELLING } from './widgets';
import {
  actionTargetsOf,
  bindingFor,
  bindingWithInput,
  declaredParameterNames,
  flowTargetsOf,
  inputSourceKindOf,
  inputValueForKind,
  parametersWithAdded,
  parametersWithPatched,
  parametersWithRemoved,
  parametersWithRequired,
  bindingReachOf,
  loadBindingTargets,
} from './ToolBindingFields';

const ToolBinding = WIDGETS['tool-binding'];
const ToolParameters = WIDGETS['tool-parameters'];

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
}

/** The `?package=` a catalog request names, or `null` for an unscoped one. */
function packageParam(url: string): string | null {
  return new URL(url, 'http://localhost').searchParams.get('package');
}

/** Serves the package's action and flow lists; anything else is a 404. */
function stubCatalog(actions: unknown[], flows: unknown[]) {
  const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url.includes('/meta/action')) return json(200, { items: actions });
    if (url.includes('/meta/flow')) return json(200, { items: flows });
    return json(404, { error: { code: 'NOT_FOUND' } });
  });
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  TokenStorage.clear();
});

const PARAMS = { type: 'object', properties: { case_id: { type: 'string', description: 'The case' } }, required: ['case_id'] };

describe('the tool form names the two widgets', () => {
  it('binding and parameters are widget rows, not empty composites', () => {
    const rows = toolForm.sections!.flatMap((s) => s.fields as Array<{ field: string; type?: string; widget?: string }>);
    expect(rows.find((r) => r.field === 'binding')).toMatchObject({ widget: 'tool-binding' });
    expect(rows.find((r) => r.field === 'parameters')).toMatchObject({ widget: 'tool-parameters' });
    expect(rows.find((r) => r.field === 'binding')?.type).toBeUndefined();
    expect(rows.find((r) => r.field === 'parameters')?.type).toBeUndefined();
    expect(WIDGET_LABELLING['tool-binding']).toBe('group');
    expect(WIDGET_LABELLING['tool-parameters']).toBe('group');
  });
});

describe('binding values', () => {
  it('reads action and flow targets off the registry lists', () => {
    const actions = actionTargetsOf([
      { name: 'escalate', objectName: 'support_case', label: 'Escalate', params: [{ name: 'reason' }, { field: 'priority' }] },
      { name: 'sync_all', _packageId: 'app' },
      { label: 'nameless' },
    ]);
    expect(actions).toEqual([
      { type: 'action', name: 'sync_all', inputs: [] },
      { type: 'action', name: 'escalate', objectName: 'support_case', label: 'Escalate', inputs: ['reason', 'priority'] },
    ]);
    const flows = flowTargetsOf([{ name: 'notify_owner', variables: [{ name: 'recordId', isInput: true }, { name: 'tmp' }] }]);
    expect(flows).toEqual([{ type: 'flow', name: 'notify_owner', inputs: ['recordId'] }]);
  });

  it('a picked target writes a whole binding that ToolSchema accepts, in each form', () => {
    const base = { name: 'escalate_case', label: 'Escalate case', description: 'Escalates a case', parameters: PARAMS };
    const objectAction = bindingFor({ type: 'action', objectName: 'support_case', name: 'escalate' }, undefined);
    const topLevel = bindingFor({ type: 'action', name: 'sync_all' }, undefined);
    const flow = bindingFor({ type: 'flow', name: 'notify_owner' }, { recordId: { param: 'case_id' } });
    expect(objectAction).toEqual({ type: 'action', objectName: 'support_case', name: 'escalate' });
    expect(topLevel).toEqual({ type: 'action', name: 'sync_all' });
    expect(flow).toEqual({ type: 'flow', name: 'notify_owner', input: { recordId: { param: 'case_id' } } });
    // A flow binding also declares `effect` (objectstack#40564); an action
    // binding carries none.
    for (const binding of [objectAction, topLevel, flow]) {
      const effect = binding?.type === 'flow' ? { effect: 'read' } : {};
      expect(ToolSchema.safeParse({ ...base, ...effect, binding }).success).toBe(true);
    }
  });

  it('each input source kind writes a value ToolSchema accepts', () => {
    const declared = declaredParameterNames(PARAMS);
    expect(declared).toEqual(['case_id']);
    const input: Record<string, unknown> = {};
    for (const kind of ['param', 'current_user', 'text', 'number', 'boolean', 'null'] as const) {
      const v = inputValueForKind(kind, declared, undefined);
      expect(inputSourceKindOf(v)).toBe(kind);
      input[`in_${kind}`] = v;
    }
    const binding = bindingWithInput({ type: 'flow', name: 'notify_owner' }, input);
    const parsed = ToolSchema.safeParse({ name: 'n_tool', label: 'L', description: 'D', parameters: PARAMS, effect: 'read', binding });
    expect(parsed.success).toBe(true);
    // An emptied map removes the key rather than writing `{}`.
    expect(bindingWithInput(binding, {})).toEqual({ type: 'flow', name: 'notify_owner' });
  });

  it('a param source with nothing declared stays empty, which the save refuses', () => {
    const v = inputValueForKind('param', [], undefined);
    expect(v).toEqual({ param: '' });
    const parsed = ToolSchema.safeParse({
      name: 'n_tool', label: 'L', description: 'D', parameters: { type: 'object', properties: {} },
      effect: 'read', binding: { type: 'flow', name: 'f', input: { x: v } },
    });
    expect(parsed.success).toBe(false);
  });
});

describe('tool-binding widget', () => {
  it('writes nothing until a target is picked, and offers the package catalog', async () => {
    stubCatalog([{ name: 'escalate', objectName: 'support_case' }], [{ name: 'notify_owner' }]);
    const onChange = vi.fn();
    render(<ToolBinding schema={{ type: 'object' }} value={undefined} onChange={onChange} ariaLabelledBy="lbl" formData={{ parameters: PARAMS }} />);
    const group = screen.getByTestId('tool-binding');
    expect(group).toHaveAttribute('role', 'group');
    expect(group).toHaveAttribute('aria-labelledby', 'lbl');
    await waitFor(() => expect(screen.getByTestId('tool-binding-target')).not.toBeDisabled());
    expect(screen.queryByTestId('tool-binding-input')).toBeNull();
    expect(onChange).not.toHaveBeenCalled();
  });

  it('a stored binding draws its input rows, and editing one writes the map back', async () => {
    stubCatalog([], [{ name: 'notify_owner', variables: [{ name: 'note', isInput: true }] }]);
    const onChange = vi.fn();
    render(
      <ToolBinding
        schema={{ type: 'object' }}
        value={{ type: 'flow', name: 'notify_owner', input: { note: 'hello', recordId: { param: 'case_id' } } }}
        onChange={onChange}
        formData={{ parameters: PARAMS }}
      />,
    );
    await waitFor(() => expect(screen.getByTestId('tool-binding-target')).not.toBeDisabled());
    fireEvent.change(screen.getByTestId('tool-binding-input-text-note'), { target: { value: 'bye' } });
    expect(onChange).toHaveBeenLastCalledWith({ type: 'flow', name: 'notify_owner', input: { note: 'bye', recordId: { param: 'case_id' } } });
    fireEvent.click(screen.getByTestId('tool-binding-input-remove-note'));
    expect(onChange).toHaveBeenLastCalledWith({ type: 'flow', name: 'notify_owner', input: { recordId: { param: 'case_id' } } });
    // A new input named like a declared parameter starts mapped to it.
    fireEvent.change(screen.getByTestId('tool-binding-input-new-key'), { target: { value: 'case_id' } });
    fireEvent.click(screen.getByTestId('tool-binding-input-add'));
    expect(onChange).toHaveBeenLastCalledWith({
      type: 'flow', name: 'notify_owner', input: { note: 'hello', recordId: { param: 'case_id' }, case_id: { param: 'case_id' } },
    });
  });

  it('a failed catalog read shows the failure block, not an empty package', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('NetworkError')));
    render(<ToolBinding schema={{ type: 'object' }} value={undefined} onChange={() => {}} />);
    expect(await screen.findByTestId('tool-binding-load-failed')).toBeInTheDocument();
    expect(screen.queryByTestId('tool-binding-empty')).toBeNull();
  });

  it('a record in an app\'s .custom pair is offered the base app\'s targets too (ADR-0109 A9)', async () => {
    window.history.replaceState(null, '', '/studio/x/metadata/tool/new?package=com.example.app.custom');
    try {
      const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.includes('/api/v1/packages')) {
          return json(200, { success: true, data: { packages: [
            { manifest: { id: 'com.example.app', type: 'app' } },
            { manifest: { id: 'com.example.app.custom', dependencies: { 'com.example.app': '*' } } },
          ] } });
        }
        const pkg = packageParam(url);
        if (url.includes('/meta/action')) return json(200, { items: pkg === 'com.example.app' ? [{ name: 'escalate', objectName: 'support_case' }] : [] });
        if (url.includes('/meta/flow')) return json(200, { items: pkg === 'com.example.app.custom' ? [{ name: 'my_flow' }] : [] });
        return json(404, {});
      });
      vi.stubGlobal('fetch', fetchMock);
      render(<ToolBinding schema={{ type: 'object' }} value={{ type: 'action', objectName: 'support_case', name: 'escalate' }} onChange={() => {}} />);
      await waitFor(() => expect(screen.getByTestId('tool-binding-target')).not.toBeDisabled());
      expect(screen.getByTestId('tool-binding-target')).toHaveTextContent('support_case.escalate');
      expect(screen.getByTestId('tool-binding-target')).toHaveTextContent('com.example.app');
      const actionScopes = fetchMock.mock.calls.map((c) => String(c[0])).filter((u) => u.includes('/meta/action')).map(packageParam);
      expect(actionScopes.sort()).toEqual(['com.example.app', 'com.example.app.custom']);
    } finally {
      window.history.replaceState(null, '', '/');
    }
  });

  it('a package with no actions says so', async () => {
    stubCatalog([], []);
    render(<ToolBinding schema={{ type: 'object' }} value={undefined} onChange={() => {}} />);
    expect(await screen.findByTestId('tool-binding-empty')).toBeInTheDocument();
  });
});

describe('tool-parameters widget', () => {
  it('helpers keep the object schema and the keys it draws no control for', () => {
    const added = parametersWithAdded(undefined, 'query');
    expect(added).toEqual({ type: 'object', properties: { query: { type: 'string' } } });
    const withEnum = { type: 'object', properties: { tone: { type: 'string', enum: ['a', 'b'] } } };
    expect(parametersWithPatched(withEnum, 'tone', { description: 'How' })).toEqual({
      type: 'object', properties: { tone: { type: 'string', enum: ['a', 'b'], description: 'How' } },
    });
    expect(parametersWithPatched(withEnum, 'tone', { description: '' }).properties).toEqual({ tone: { type: 'string', enum: ['a', 'b'] } });
    const req = parametersWithRequired(withEnum, 'tone', true);
    expect(req.required).toEqual(['tone']);
    expect(parametersWithRequired(req, 'tone', false)).not.toHaveProperty('required');
    expect(parametersWithRemoved(req, 'tone')).toEqual({ type: 'object', properties: {} });
  });

  it('adds, describes and removes a parameter through the rows', () => {
    const onChange = vi.fn();
    const { rerender } = render(<ToolParameters schema={{ type: 'object' }} value={undefined} onChange={onChange} ariaLabelledBy="p" />);
    expect(screen.getByTestId('tool-parameters')).toHaveAttribute('aria-labelledby', 'p');
    fireEvent.click(screen.getByTestId('tool-parameters-take-none'));
    expect(onChange).toHaveBeenLastCalledWith({ type: 'object', properties: {} });
    fireEvent.change(screen.getByTestId('tool-parameters-new-name'), { target: { value: 'query' } });
    fireEvent.click(screen.getByTestId('tool-parameters-add'));
    const next = onChange.mock.lastCall![0];
    expect(next).toEqual({ type: 'object', properties: { query: { type: 'string' } } });
    rerender(<ToolParameters schema={{ type: 'object' }} value={next} onChange={onChange} />);
    fireEvent.change(screen.getByTestId('tool-parameter-description-query'), { target: { value: 'Search text' } });
    expect(onChange).toHaveBeenLastCalledWith({ type: 'object', properties: { query: { type: 'string', description: 'Search text' } } });
    fireEvent.click(screen.getByTestId('tool-parameter-remove-query'));
    expect(onChange).toHaveBeenLastCalledWith({ type: 'object', properties: {} });
  });
});

/*
 * objectstack#40586 — the picker offers exactly the reach the binding gate
 * decides (ADR-0109 A9, G-g): the record's own package and, for a record in an
 * app's pair, every package `isPairOf` relates it to, the app's member packages
 * included, and never a platform package.
 */
describe('binding picker reach is the binding gate\'s reach', () => {
  const APP = 'com.acme.crm';
  const MEMBER = 'com.acme.crm.billing';
  const PAIR = 'com.acme.crm.custom';
  const LIB = 'com.acme.lib';
  const OTHER = 'com.other.app';
  const PLATFORM = 'com.objectstack.platform';
  /** A pair of a platform package: the relation holds, and G-g still keeps the platform package out. */
  const PLATFORM_PAIR = 'com.objectstack.platform.custom';
  const MANIFESTS: Record<string, Record<string, unknown>> = {
    [APP]: { id: APP, type: 'app', namespace: 'crm', dependencies: { [LIB]: '^1.0.0', [PLATFORM]: '*' } },
    [MEMBER]: { id: MEMBER, type: 'module', namespace: 'crm', dependencies: { [APP]: '^1.0.0' } },
    [PAIR]: { id: PAIR, namespace: 'crm_custom', dependencies: { [APP]: '*' } },
    [LIB]: { id: LIB, type: 'module' },
    [OTHER]: { id: OTHER, type: 'app' },
    [PLATFORM]: { id: PLATFORM, type: 'app', scope: 'system' },
    [PLATFORM_PAIR]: { id: PLATFORM_PAIR, namespace: 'platform_custom', dependencies: { [PLATFORM]: '*' } },
  };
  const IDS = Object.keys(MANIFESTS);
  const LISTED = new Map(IDS.map((id) => [id, { manifest: MANIFESTS[id] }]));
  const flowOf = (id: string) => `flow_${id.replace(/\./g, '_')}`;

  /** The packages whose flow the publish rule accepts a binding of from a record of `recordPackage`. */
  function gateReach(recordPackage: string): string[] {
    const door = {
      packageId: recordPackage,
      packages: IDS.map((id) => ({ id, manifest: MANIFESTS[id], actions: [], flows: [{ name: flowOf(id) }], objects: [] })),
    };
    return IDS.filter((id) => {
      const findings = validateAiToolRecords({ tools: [{ name: 'probe', binding: { type: 'flow', name: flowOf(id) } }] }, door);
      return !findings.some((f) => f.severity === 'error');
    });
  }

  it('offers, for every package, exactly the packages the gate accepts a binding to', () => {
    for (const recordPackage of IDS) {
      expect({ recordPackage, reach: [...bindingReachOf(recordPackage, LISTED, { isPairOf })].sort() })
        .toEqual({ recordPackage, reach: gateReach(recordPackage).sort() });
    }
  });

  it('a pair record reaches the app and its member package, and no dependency, other app or platform package', () => {
    expect(bindingReachOf(PAIR, LISTED, { isPairOf })).toEqual([PAIR, APP, MEMBER]);
    expect(bindingReachOf(APP, LISTED, { isPairOf })).toEqual([APP]);
    expect(bindingReachOf(PLATFORM, LISTED, { isPairOf })).toEqual([]);
    expect(isPairOf(PLATFORM_PAIR, PLATFORM, (id) => MANIFESTS[id])).toBe(true);
    expect(bindingReachOf(PLATFORM_PAIR, LISTED, { isPairOf })).toEqual([PLATFORM_PAIR]);
    expect(bindingReachOf('com.not.listed', LISTED, { isPairOf })).toEqual([]);
  });

  it('lists the catalog of every package in reach, marking whose each target is', async () => {
    const scopes: (string | undefined)[] = [];
    const client = {
      list: vi.fn(async (type: string, options: { packageId?: string } = {}) => {
        scopes.push(options.packageId);
        return type === 'flow' && options.packageId ? [{ name: flowOf(options.packageId) }] : [];
      }),
    };
    const { flows } = await loadBindingTargets(client as never, PAIR, {
      fetchManifests: async () => LISTED,
      loadRelation: async () => ({ isPairOf }),
    });
    expect([...new Set(scopes)].sort()).toEqual([APP, MEMBER, PAIR].sort());
    expect(flows.map((f) => [f.name, f.fromPackage])).toEqual(
      expect.arrayContaining([[flowOf(PAIR), undefined], [flowOf(APP), APP], [flowOf(MEMBER), MEMBER]]),
    );
    expect(flows).toHaveLength(3);
  });

  it('a stored binding to a member package\'s flow reopens without the "not in this package" flag', async () => {
    window.history.replaceState(null, '', `/studio/x/metadata/tool/edit?package=${PAIR}`);
    try {
      const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.includes('/api/v1/packages')) {
          return json(200, { success: true, data: { packages: IDS.map((id) => ({ manifest: MANIFESTS[id] })) } });
        }
        const pkg = packageParam(url);
        if (url.includes('/meta/flow')) return json(200, { items: pkg ? [{ name: flowOf(pkg) }] : [] });
        if (url.includes('/meta/action')) return json(200, { items: [] });
        return json(404, {});
      });
      vi.stubGlobal('fetch', fetchMock);
      render(<ToolBinding schema={{ type: 'object' }} value={{ type: 'flow', name: flowOf(MEMBER) }} onChange={() => {}} />);
      await waitFor(() => expect(screen.getByTestId('tool-binding-target')).not.toBeDisabled());
      const target = screen.getByTestId('tool-binding-target');
      expect(target).toHaveTextContent(flowOf(MEMBER));
      expect(target).toHaveTextContent(MEMBER);
      expect(target).not.toHaveTextContent('not declared in this package');
      const scoped = new Set(fetchMock.mock.calls.map((c) => String(c[0])).filter((u) => u.includes('/meta/')).map(packageParam));
      expect([...scoped].sort()).toEqual([APP, MEMBER, PAIR].sort());
    } finally {
      window.history.replaceState(null, '', '/');
    }
  });
});
