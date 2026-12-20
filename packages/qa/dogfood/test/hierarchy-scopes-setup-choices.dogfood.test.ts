// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// ADR-0168 R12 — what Setup's adjust page offers in a record-scope select and
// what the adjustment door accepts are one answer. On the REAL showcase, read
// through the console's own data source.
//
// ── The business case ────────────────────────────────────────────────────────
//
// The page reads `capabilities.hierarchyScopes` from the document the console's
// `ObjectStackAdapter.getDiscovery()` holds (app-shell's
// `useHierarchyScopesEnforced`, fail-closed: only the descriptor
// `{ enabled: true }` counts) and, when it says enforced, offers the three
// hierarchy depths (本人及下属 / 本部门 / 本部门及下级) beside own and org.
// If the page offered a depth the door then refused, an administrator would
// pick a choice the save rejects; if it withheld one the door takes, a
// deployment that enforces hierarchy could never be adjusted to use it.
//
// So, per half: the adapter's document carries the descriptor the page reads,
// and every hierarchy depth is refused (resolver absent: the page withholds
// them) or saved (stand-in resolver mounted: the page offers them), then the
// set is restored to the app's own. The door's own save / save again /
// restore-one / restore-all cycle is `hierarchy-scopes-adjustment-door`.
//
// The adapter keeps one discovery read per base URL for the page's lifetime,
// so each half connects at its own origin: the second must not reuse the
// first's answer.

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import showcaseStack from '@objectstack/example-showcase';
import { type VerifyStack } from '@objectstack/verify';
import { ObjectStackAdapter } from '@object-ui/data-objectstack';
import { bootShowcase } from './showcase-boot.js';

const SET = 'showcase_manager';
const DOOR = `/security/permission-sets/${SET}/adjustment`;
const HIERARCHY_DEPTHS = ['own_and_reports', 'unit', 'unit_and_below'] as const;

let stack: VerifyStack;
let admin: string;

/** `showcase_manager` as the showcase ships it: the whole set the door expects back. */
function managerAsShipped(): { objects: Record<string, Record<string, unknown>> } {
  const set = ((showcaseStack as any).permissions as any[] | undefined)?.find((p) => p?.name === SET);
  if (!set?.objects?.showcase_inquiry) throw new Error(`the showcase no longer ships '${SET}' with an inquiry grant — re-point this pin`);
  return { objects: JSON.parse(JSON.stringify(set.objects)) };
}

function withInquiryReadScope(depth: string) {
  const edited = managerAsShipped();
  edited.objects.showcase_inquiry!.readScope = depth;
  return edited;
}

/** The discovery document the console's data source holds, connected at `origin`. */
async function consoleDiscovery(origin: string): Promise<any> {
  const fetch = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url, origin);
    if (url.origin !== origin) throw new Error(`request left the stack: ${url.href}`);
    const headers = new Headers(init?.headers);
    headers.set('Authorization', `Bearer ${admin}`);
    return stack.raw(`${url.pathname}${url.search}`, { ...init, headers });
  };
  const adapter = new ObjectStackAdapter({ baseUrl: origin, token: admin, fetch, autoReconnect: false });
  return adapter.getDiscovery();
}

async function put(body: unknown, query = ''): Promise<{ status: number; body: any }> {
  const res = await stack.apiAs(admin, 'PUT', `${DOOR}${query}`, body);
  const text = await res.text();
  let parsed: any;
  try { parsed = JSON.parse(text); } catch { parsed = text; }
  return { status: res.status, body: parsed };
}

beforeAll(async () => {
  stack = await bootShowcase();
  admin = await stack.signIn();
}, 300_000);

afterAll(async () => {
  await stack?.stop?.();
});

describe('[ADR-0168 R12] no hierarchy resolver: the page withholds the depths the door refuses', () => {
  it('the console adapter\'s document reads `hierarchyScopes: { enabled: false }`', async () => {
    const discovery = await consoleDiscovery('http://setup-choices-off.test');
    expect(discovery?.capabilities?.hierarchyScopes).toEqual(expect.objectContaining({ enabled: false }));
  });

  it('every hierarchy depth is refused at the door, dry run and save alike', async () => {
    for (const depth of HIERARCHY_DEPTHS) {
      for (const query of ['?dryRun=true', '']) {
        const res = await put({ permissionSet: withInquiryReadScope(depth), confirmWidening: true }, query);
        expect(res.status, `${depth}${query}: ${JSON.stringify(res.body)}`).toBe(400);
        expect(res.body?.error?.code).toBe('VALIDATION_ERROR');
        expect(res.body?.error?.details).toMatchObject({ reason: 'hierarchy_scope_unenforced' });
      }
    }
  });
});

describe('[ADR-0168 R12] a stand-in hierarchy resolver: the page offers the depths the door saves', () => {
  beforeAll(() => {
    // Presence is all the predicate asks; enforcement is the enterprise resolver's, proven by `showcase-scope-depth`.
    (stack.kernel as any).registerService('hierarchy-scope-resolver', { resolve: async () => ({ ownerIds: [] }) });
  });

  it('the console adapter\'s document reads `hierarchyScopes: { enabled: true }`', async () => {
    const discovery = await consoleDiscovery('http://setup-choices-on.test');
    expect(discovery?.capabilities?.hierarchyScopes).toEqual(expect.objectContaining({ enabled: true }));
  });

  it('every hierarchy depth saves, one after another, and the set restores to the app\'s own', async () => {
    for (const depth of HIERARCHY_DEPTHS) {
      const res = await put({ permissionSet: withInquiryReadScope(depth), confirmWidening: true });
      expect(res.status, `${depth}: ${JSON.stringify(res.body)}`).toBe(200);
      expect(res.body?.data, depth).toMatchObject({ outcome: 'saved' });
    }
    const restored = await put({ permissionSet: managerAsShipped(), confirmWidening: true });
    expect(restored.status, JSON.stringify(restored.body)).toBe(200);
    expect(restored.body?.data).toMatchObject({ outcome: 'deleted' });
  });
});
