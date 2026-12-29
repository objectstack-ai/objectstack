/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * The data-root table of `skills/objectui/guides/schema-expressions.md`, as a
 * pin: one node gate, `data.status == 'draft'`, read per SPELLING (`${…}`
 * template, bare string), per KEY (`visible`, `hidden`) and per SCOPE (what
 * the host published under `data`), in the production and the development
 * build.
 *
 * The two spellings are two engines, and they answer a root that is PRESENT
 * but holds no `status` differently:
 *
 *  - the `${…}` template reads the member as `undefined` and compares it: a
 *    clean `false`. `visible` hides the node, `hidden` shows it, and nothing
 *    reports a fault;
 *  - the bare string is CEL, where the same read faults. The node is not
 *    rendered under either key, and the shared reporter says why: WITHHELD on
 *    `visible`, "REMOVED the node" on `hidden`.
 *
 * With no `data` root at all both spellings fault, and both keys take the
 * fault face. The `lit` scope is the control: an implementation that drew
 * nothing, or everything, cannot pass it together with the rows above.
 *
 * `SchemaRenderer.nodeVisibilityFailClosed-13299.test.tsx` pins the fault face
 * on an unbound root and `SchemaRenderer.dataRootUnbound-9308.test.tsx` the
 * missing `data` root, both through a bare string. The template spelling, and
 * a bare string over a present root, are pinned here.
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { render, screen, cleanup } from '@testing-library/react';
import React from 'react';
import { ComponentRegistry } from '@object-ui/core';
import { SchemaRenderer } from '../SchemaRenderer';
import { PredicateScopeProvider } from '../hooks/useExpression';
import {
  UNRESOLVABLE_VISIBILITY_PREFIX,
  __resetVisibilityPredicateWarnings,
} from '../utils/visibilityDiagnostic';

const NAME = 'probe-41370';
const TYPE = 'element:probe-41370';

const Probe = (props: { content?: unknown }) => (
  <div data-testid="probe-41370" data-content={props.content === undefined ? 'absent' : String(props.content)} />
);

/** The predicate of the guide's table, in its two spellings. */
const SOURCE = "data.status == 'draft'";
const TEMPLATE = `\${${SOURCE}}`;

/** Shaped like a `DataSource` adapter: methods, and no `status` member. */
const ADAPTER = {
  find: async () => ({ data: [] }),
  findOne: async () => null,
  create: async () => ({}),
  update: async () => ({}),
  delete: async () => true,
};

type Scope = Record<string, unknown>;

/** A root that is PRESENT and answers no `status`: the table's first two rows. */
const PRESENT_WITHOUT_STATUS: readonly (readonly [string, Scope])[] = [
  ['`data` is an adapter-shaped object', { data: ADAPTER }],
  ['`data` is present and `undefined`', { data: undefined }],
];
/** The table's third row: nothing published under `data`. */
const NO_DATA_ROOT: Scope = {};
/** Control: a `data` the predicate holds on. */
const LIT: Scope = { data: { status: 'draft' } };

/** The consequence the shared reporter names for each key's fault. */
const FAULT_CONSEQUENCE = {
  visible: 'WITHHELD',
  hidden: 'REMOVED the node',
} as const;
type GateKey = keyof typeof FAULT_CONSEQUENCE;
const KEYS = Object.keys(FAULT_CONSEQUENCE) as GateKey[];

type WarnSpy = { mock: { calls: unknown[][] } };
const spyWarn = () => vi.spyOn(console, 'warn').mockImplementation(() => {});
/** A text key that keeps its source also logs at `error` in development. */
const muteError = () => vi.spyOn(console, 'error').mockImplementation(() => {});
const faultReports = (warn: WarnSpy): string[] =>
  warn.mock.calls.map((c) => String(c[0])).filter((m) => m.includes(UNRESOLVABLE_VISIBILITY_PREFIX));

const shown = () => screen.queryAllByTestId('probe-41370').length;
const contentOf = () => screen.getByTestId('probe-41370').getAttribute('data-content');

type Mount = (scope: Scope, node: Record<string, unknown>) => void;

function tree(
  R: typeof SchemaRenderer,
  Provider: typeof PredicateScopeProvider,
  scope: Scope,
  node: Record<string, unknown>,
) {
  return (
    <Provider scope={scope}>
      <R schema={{ type: TYPE, ...node } as never} />
    </Provider>
  );
}

/** The development module graph this file imports statically. */
async function inDevelopment(fn: (mount: Mount) => void) {
  __resetVisibilityPredicateWarnings();
  ComponentRegistry.register(NAME, Probe as never, { namespace: 'element', skipFallback: true } as never);
  try {
    fn((scope, node) => {
      render(tree(SchemaRenderer, PredicateScopeProvider, scope, node));
    });
  } finally {
    cleanup();
    ComponentRegistry.unregister?.(NAME, 'element');
  }
}

/**
 * A PRODUCTION module graph: `__DEV__` is read at module load, so the env is
 * stubbed before a fresh import — a deliberate re-import, which is why it is
 * not at module scope.
 */
async function inProduction(fn: (mount: Mount) => void) {
  vi.resetModules();
  vi.stubEnv('NODE_ENV', 'production');
  try {
    const [core, prod, expr, diag] = await Promise.all([
      import('@object-ui/core'),
      import('../SchemaRenderer'),
      import('../hooks/useExpression'),
      import('../utils/visibilityDiagnostic'),
    ]);
    diag.__resetVisibilityPredicateWarnings();
    core.ComponentRegistry.register(NAME, Probe as never, { namespace: 'element', skipFallback: true } as never);
    fn((scope, node) => {
      render(tree(prod.SchemaRenderer, expr.PredicateScopeProvider, scope, node));
    });
    core.ComponentRegistry.unregister?.(NAME, 'element');
  } finally {
    cleanup();
    vi.unstubAllEnvs();
    vi.resetModules();
  }
}

const BUILDS = [
  ['production', inProduction],
  ['development', inDevelopment],
] as const;

beforeEach(() => {
  vi.restoreAllMocks();
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

/** The fault face: not rendered, and ONE report naming the key's consequence. */
function expectFaultFace(warn: WarnSpy, key: GateKey, authored: string) {
  expect(shown()).toBe(0);
  const lines = faultReports(warn);
  expect(lines).toHaveLength(1);
  expect(lines[0]).toContain(`${key}: `);
  expect(lines[0]).toContain(authored);
  expect(lines[0]).toContain(FAULT_CONSEQUENCE[key]);
}

describe('the `${…}` template over a present `data` with no `status` is a clean `false`', () => {
  for (const [build, run] of BUILDS) {
    for (const [row, scope] of PRESENT_WITHOUT_STATUS) {
      it(`${build}: ${row} — \`visible\` hides the node, with no fault report`, async () => {
        await run((mount) => {
          const warn = spyWarn();
          mount(scope, { visible: TEMPLATE });
          expect(shown()).toBe(0);
          expect(faultReports(warn)).toHaveLength(0);
        });
      });

      it(`${build}: ${row} — \`hidden\` SHOWS the node, with no fault report`, async () => {
        await run((mount) => {
          const warn = spyWarn();
          mount(scope, { hidden: TEMPLATE });
          expect(shown()).toBe(1);
          expect(faultReports(warn)).toHaveLength(0);
        });
      });

      it(`${build}: ${row} — a text key prints \`false\``, async () => {
        await run((mount) => {
          spyWarn();
          mount(scope, { props: { content: TEMPLATE } });
          expect(contentOf()).toBe('false');
        });
      });
    }
  }
});

describe('the same source as a bare string faults over that `data`: not rendered under either key', () => {
  for (const [build, run] of BUILDS) {
    for (const [row, scope] of PRESENT_WITHOUT_STATUS) {
      it.each(KEYS)(`${build}: ${row} — \`%s\` takes the fault face`, async (key) => {
        await run((mount) => {
          const warn = spyWarn();
          mount(scope, { [key]: SOURCE });
          expectFaultFace(warn, key, SOURCE);
        });
      });
    }
  }
});

describe('no `data` root at all: both spellings fault, and both keys take the fault face', () => {
  const SPELLINGS = [
    ['template', TEMPLATE],
    ['bare string', SOURCE],
  ] as const;
  for (const [build, run] of BUILDS) {
    for (const [spelling, authored] of SPELLINGS) {
      it.each(KEYS)(`${build}: ${spelling} — \`%s\` takes the fault face`, async (key) => {
        await run((mount) => {
          const warn = spyWarn();
          mount(NO_DATA_ROOT, { [key]: authored });
          expectFaultFace(warn, key, authored);
        });
      });
    }

    it(`${build}: a text key prints the template's own source characters`, async () => {
      await run((mount) => {
        spyWarn();
        muteError();
        mount(NO_DATA_ROOT, { props: { content: TEMPLATE } });
        expect(contentOf()).toBe(TEMPLATE);
      });
    });
  }
});

describe('CONTROL: a `data` that holds the row decides, in both spellings', () => {
  it.each(BUILDS)('%s: `visible` shows, `hidden` hides, a text key prints `true` — and nothing faults', async (_build, run) => {
    await run((mount) => {
      const warn = spyWarn();
      for (const authored of [TEMPLATE, SOURCE]) {
        mount(LIT, { visible: authored });
        expect(shown()).toBe(1);
        cleanup();
        mount(LIT, { hidden: authored });
        expect(shown()).toBe(0);
        cleanup();
      }
      mount(LIT, { props: { content: TEMPLATE } });
      expect(contentOf()).toBe('true');
      expect(faultReports(warn)).toHaveLength(0);
    });
  });
});
