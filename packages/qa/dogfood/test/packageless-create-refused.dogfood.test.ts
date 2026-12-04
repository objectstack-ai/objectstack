// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// [#38174, ADR-0070 D1] A package-less CREATE is refused on every door, over the
// real showcase composition.
//
// The kernel save refuses a NEW item that names no package:
// `422 WRITABLE_PACKAGE_REQUIRED`, naming the writable packages, nothing stored.
// The `POST /automation` create door is retired (a new flow is created through
// `PUT /api/v1/meta/flow/NAME?package=PKG`), and `PUT /automation/NAME` of a new
// name answers the same refusal, sending the caller to that `/meta` route. A
// flow saved through `/meta` is also refused for a `notify` node naming a
// channel the messaging service does not know (`flow-notify-channel-unregistered`).
//
// The unit pins sit beside each module (`metadata-protocol`'s
// `protocol-packageless-create`, the runtime's automation domain). What they
// cannot answer is whether, on the stack an operator runs, every door reaches
// the kernel's refusal, and whether the controls still save.
//
// ## What each case pins
//
//   (a) `PUT /meta/view/NEW` with no package → 422 WRITABLE_PACKAGE_REQUIRED
//       naming a writable package; nothing is readable or stored afterwards;
//   (b) the same with `?mode=draft`;
//   (c) `POST /automation` is not served (404); `PUT /automation/NEW` → 422
//       WRITABLE_PACKAGE_REQUIRED whose message names
//       `/api/v1/meta/flow/NEW?package=PKG`; nothing registers;
//   (d) controls: the same view create with `?package=PKG` → 200; a
//       `PUT /automation/EXISTING` of an existing flow still updates it;
//   (e) a flow saved through `/meta/flow/NAME?package=PKG` with a `notify` node
//       naming the unregistered channel `smss` is refused (422, rule
//       `flow-notify-channel-unregistered`, the message naming the channel); the
//       control naming `email` saves.
//
// The file is ISOLATED: it writes `/meta` and creates a package.

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { type VerifyStack } from '@objectstack/verify';
import { bootShowcase } from './showcase-boot.js';
import { ensurePair } from './customization-pair.js';
// The showcase declares `connectors:` bound to these providers, and the
// automation service refuses to start without their factories (ADR-0097) —
// the same composition `packaged-flow-write-door-parity.dogfood.test.ts` boots.
import { ConnectorRestPlugin } from '@objectstack/connector-rest';
import { ConnectorOpenApiPlugin } from '@objectstack/connector-openapi';
import { ConnectorMcpPlugin } from '@objectstack/connector-mcp';
import { fileURLToPath } from 'node:url';

/** Package-relative connector refs resolve against the cwd — see the sibling boots. */
const SHOWCASE_DIR = fileURLToPath(new URL('../../../../examples/app-showcase/', import.meta.url));

const SHOWCASE = 'com.example.showcase';
const OBJECT = 'showcase_task';
const SYSTEM_CTX = { isSystem: true, positions: [], permissions: [] };

const NEW_VIEW = `${OBJECT}.qa_pkgless_new_38174`;
const NEW_DRAFT_VIEW = `${OBJECT}.qa_pkgless_draft_38174`;
const PACKAGED_VIEW = `${OBJECT}.qa_pkgless_packaged_38174`;
const NEW_FLOW = 'qa_pkgless_new_flow_38174';
const EXISTING_FLOW = 'qa_pkgless_existing_flow_38174';
const SMSS_FLOW = 'qa_pkgless_smss_flow_38174';
const EMAIL_FLOW = 'qa_pkgless_email_flow_38174';

const view = (name: string, label: string) => ({
  name, object: OBJECT, viewKind: 'list', label, config: { type: 'grid', columns: [{ field: 'title' }] },
});
const flow = (name: string, label = `QA ${name}`) => ({
  name,
  label,
  type: 'autolaunched',
  nodes: [
    { id: 'start', type: 'start', label: 'Start', config: {} },
    { id: 'end', type: 'end', label: 'End' },
  ],
  edges: [{ id: 'e1', source: 'start', target: 'end' }],
});
/** A flow run by hand whose one step is a `notify` node naming `channels`. */
const notifyFlow = (name: string, channels: string[]) => ({
  name,
  label: `Notify ${name}`,
  type: 'autolaunched',
  nodes: [
    { id: 'start', type: 'start', label: 'Start', config: {} },
    { id: 'tell', type: 'notify', label: 'Tell', config: { recipients: 'role:admin', title: 'Hello', channels } },
    { id: 'end', type: 'end', label: 'End' },
  ],
  edges: [
    { id: 'e1', source: 'start', target: 'tell' },
    { id: 'e2', source: 'tell', target: 'end' },
  ],
});

type Json = Record<string, any>;

describe('[#38174, ADR-0070 D1] a package-less create is refused on every door (showcase)', () => {
  let stack: VerifyStack;
  let token: string;
  let prevCwd: string;
  /** The writable package the controls create into: the showcase's `.custom` pair. */
  let pkg: string;

  const call = async (method: string, path: string, body?: unknown) => {
    const res = await stack.apiAs(token, method, path, body);
    const text = await res.text();
    let json: Json = {};
    try { json = JSON.parse(text) as Json; } catch { json = { raw: text }; }
    /** The REST `/meta` envelope is `{ error: <sentence>, code }`; the dispatcher's `{ error: { code, message } }`. */
    const code = (json.code ?? json.error?.code) as unknown;
    const message = String(typeof json.error === 'string' ? json.error : json.error?.message ?? '');
    return { status: res.status, json, code, message, text };
  };
  const storedRows = async (type: string, name: string) => {
    const ql = (await stack.kernel.getServiceAsync('objectql')) as unknown as {
      find(object: string, options?: unknown): Promise<Json[]>;
    };
    return ql.find('sys_metadata', { where: { type, name }, context: SYSTEM_CTX });
  };

  beforeAll(async () => {
    prevCwd = process.cwd();
    process.chdir(SHOWCASE_DIR);
    stack = await bootShowcase({
      automation: true,
      extraPlugins: [
        new ConnectorRestPlugin(),
        new ConnectorOpenApiPlugin(),
        new ConnectorMcpPlugin({ declarativeStdio: ['node'] }),
      ],
    });
    token = await stack.signIn();
    pkg = await ensurePair(stack, token, SHOWCASE);
  }, 180_000);

  afterAll(async () => {
    await stack?.stop();
    if (prevCwd) process.chdir(prevCwd);
  });

  it('(a) PUT /meta/view/NEW with no package → 422 WRITABLE_PACKAGE_REQUIRED naming a writable package; nothing is readable or stored', async () => {
    const put = await call('PUT', `/meta/view/${NEW_VIEW}`, view(NEW_VIEW, 'Package-less'));
    expect(put.status, put.text).toBe(422);
    expect(put.code).toBe('WRITABLE_PACKAGE_REQUIRED');
    expect(put.message).toContain(`Cannot create view/${NEW_VIEW} with no package`);
    expect(put.message).toMatch(/Writable packages here: .*\S/);
    expect(put.message).toContain(pkg);
    expect(put.message).toContain('Nothing was saved.');

    expect((await call('GET', `/meta/view/${NEW_VIEW}`)).status).toBe(404);
    expect(await storedRows('view', NEW_VIEW)).toEqual([]);
  });

  it('(b) the same create with ?mode=draft is refused alike, and no draft is stored', async () => {
    const put = await call('PUT', `/meta/view/${NEW_DRAFT_VIEW}?mode=draft`, view(NEW_DRAFT_VIEW, 'Package-less draft'));
    expect(put.status, put.text).toBe(422);
    expect(put.code).toBe('WRITABLE_PACKAGE_REQUIRED');
    expect(put.message).toContain(`Cannot create view/${NEW_DRAFT_VIEW} with no package`);
    expect(put.message).toContain(pkg);

    expect((await call('GET', `/meta/view/${NEW_DRAFT_VIEW}`)).status).toBe(404);
    expect(await storedRows('view', NEW_DRAFT_VIEW)).toEqual([]);
  });

  it('(c) POST /automation is not served, and PUT /automation/NEW → 422 naming the /meta route; nothing registers', async () => {
    const post = await call('POST', '/automation', flow(NEW_FLOW));
    expect(post.status, post.text).toBe(404);

    const put = await call('PUT', `/automation/${NEW_FLOW}`, flow(NEW_FLOW));
    expect(put.status, put.text).toBe(422);
    expect(put.code).toBe('WRITABLE_PACKAGE_REQUIRED');
    expect(put.message).toContain(`/api/v1/meta/flow/${NEW_FLOW}?package=PKG`);

    expect((await call('GET', `/automation/${NEW_FLOW}`)).status).toBe(404);
    expect((await call('GET', `/meta/flow/${NEW_FLOW}`)).status).toBe(404);
    expect(await storedRows('flow', NEW_FLOW)).toEqual([]);
  });

  it('(d) control: the same view create naming a writable package saves', async () => {
    const put = await call('PUT', `/meta/view/${PACKAGED_VIEW}?package=${pkg}`, view(PACKAGED_VIEW, 'In a package'));
    expect(put.status, put.text).toBe(200);
    const read = await call('GET', `/meta/view/${PACKAGED_VIEW}`);
    expect(read.status, read.text).toBe(200);
    expect((read.json.item ?? read.json.data?.item ?? read.json.data)?.label).toBe('In a package');
  });

  it('(d) control: PUT /automation/EXISTING of an existing flow still updates it', async () => {
    const created = await call('PUT', `/meta/flow/${EXISTING_FLOW}?package=${pkg}`, flow(EXISTING_FLOW, 'Before'));
    expect(created.status, created.text).toBe(200);
    expect((await call('GET', `/automation/${EXISTING_FLOW}`)).json.data?.label).toBe('Before');

    const updated = await call('PUT', `/automation/${EXISTING_FLOW}`, flow(EXISTING_FLOW, 'After'));
    expect(updated.status, updated.text).toBe(200);
    expect((await call('GET', `/automation/${EXISTING_FLOW}`)).json.data?.label).toBe('After');
  });

  it('(e) a /meta flow naming the unregistered notify channel `smss` is refused 422 flow-notify-channel-unregistered; nothing registers', async () => {
    const put = await call('PUT', `/meta/flow/${SMSS_FLOW}?package=${pkg}`, notifyFlow(SMSS_FLOW, ['smss']));
    expect(put.status, put.text).toBe(422);
    const issues = (put.json.issues ?? []) as Array<{ rule?: string; message?: string }>;
    expect(issues.map((i) => i.rule), put.text).toEqual(['flow-notify-channel-unregistered']);
    expect(issues[0]?.message).toContain("names channel 'smss'");

    expect((await call('GET', `/automation/${SMSS_FLOW}`)).status).toBe(404);
    expect(await storedRows('flow', SMSS_FLOW)).toEqual([]);
  });

  it('(e) control: the same flow naming the registered channel `email` saves and registers', async () => {
    const put = await call('PUT', `/meta/flow/${EMAIL_FLOW}?package=${pkg}`, notifyFlow(EMAIL_FLOW, ['email']));
    expect(put.status, put.text).toBe(200);
    expect((await call('GET', `/automation/${EMAIL_FLOW}`)).status).toBe(200);
  });
});
