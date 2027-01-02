// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// [ADR-0090 D10] A flow run an OAuth-delegated agent starts at a launch door
// runs as that delegation: the delegator's grants and the agent's scope
// ceiling both bound every data operation inside a `runAs: 'user'` run, as
// they bound the agent's own request.
//
// Against a booted stack with REAL OAuth access tokens (DCR → authorize with
// the MCP resource → consent → token) for a plain member, through both doors
// an agent starts a flow by:
//
//   - MCP `run_action` on an AI-exposed `type: 'flow'` action;
//   - MCP `run_action` on an AI-exposed `type: 'api'` action whose target is
//     the flow trigger route, served with the per-forward credential.
//
// Directions decided before running:
//   - CONTROL first: the member's own request is refused on the vault (no
//     grant) and on a ledger update (read only), and admitted on a note;
//   - the agent's run is refused where the member is (vault create, vault
//     read, ledger update), at both doors, and nothing is written;
//   - a read-only agent's run is refused a note create the member may make
//     (flow action door); at the api action door the forward's scope gate
//     refuses it before any run starts;
//   - POSITIVE: a write agent's run creates a note and edits the member's own
//     note, at both doors.
//
// A delegated agent resumes only a run that carries its own delegation, at
// MCP `resume_run` (a screen flow that asks, then writes):
//   - a run the member started herself: the agent's resume is refused
//     `PERMISSION_DENIED` / 403, the run stays paused, and she resumes it;
//   - a run the write agent started: another agent client's resume is
//     refused the same way; the same agent's resume is admitted, and the
//     resumed segment is still bounded (a vault create refused, a note create
//     admitted).

import { createHash, randomBytes } from 'node:crypto';
import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import { bootStack, type VerifyStack } from '@objectstack/verify';
import { MCPServerPlugin } from '@objectstack/mcp';
import { ApprovalsServicePlugin } from '@objectstack/plugin-approvals';
import { RecordChangeTriggerPlugin } from '@objectstack/trigger-record-change';
import { defineStack } from '@objectstack/spec';
import { ObjectSchema, Field } from '@objectstack/spec/data';
import { PermissionSetSchema, type PermissionSet } from '@objectstack/spec/security';
import { SecurityPlugin, securityDefaultPermissionSets } from '@objectstack/plugin-security';
import { AuditPlugin } from '@objectstack/plugin-audit';

const SYS = { isSystem: true } as const;
const rowsOf = (r: any): any[] => (Array.isArray(r) ? r : Array.isArray(r?.records) ? r.records : []);
const REDIRECT_URI = 'http://127.0.0.1:33419/callback';
const MEMBER = { email: 'dlgf-member@verify.test', password: 'Member-Pass-123' };
const WRITE_SCOPE = 'openid profile email offline_access data:read data:write actions:execute';
const READ_SCOPE = 'openid profile email offline_access data:read actions:execute';
const ai = (description: string) => ({ exposed: true, description });

/** start → one data node → end, run as the starting user. */
const flow = (name: string, node: Record<string, unknown>) => ({
  name, label: name, type: 'autolaunched', status: 'active', runAs: 'user',
  nodes: [{ id: 'start', type: 'start', label: 'Start' }, node, { id: 'end', type: 'end', label: 'End' }],
  edges: [{ id: 'e1', source: 'start', target: node.id }, { id: 'e2', source: node.id, target: 'end' }],
});
/** start → a screen → one data node → end: the run pauses on the screen, and its resumed segment writes. */
const askThen = (name: string, node: Record<string, unknown>) => ({
  name, label: name, type: 'screen', status: 'active', runAs: 'user',
  nodes: [
    { id: 'start', type: 'start', label: 'Start' },
    { id: 'ask', type: 'screen', label: 'Ask', config: { title: 'Ask', fields: [{ name: 'comment', label: 'Comment', type: 'text' }] } },
    node,
    { id: 'end', type: 'end', label: 'End' },
  ],
  edges: [
    { id: 'e1', source: 'start', target: 'ask' }, { id: 'e2', source: 'ask', target: node.id }, { id: 'e3', source: node.id, target: 'end' },
  ],
});
const SCREEN_FLOWS = [
  askThen('dlgf_ask_make_vault', { id: 'mk', type: 'create_record', label: 'mk', config: { objectName: 'dlgf_vault', fields: { title: 'after screen' } } }),
  askThen('dlgf_ask_make_note', { id: 'mk', type: 'create_record', label: 'mk', config: { objectName: 'dlgf_note', fields: { title: 'after screen' } } }),
];
const FLOWS = [
  flow('dlgf_make_vault', { id: 'mk', type: 'create_record', label: 'mk', config: { objectName: 'dlgf_vault', fields: { title: 'by flow' } } }),
  flow('dlgf_edit_ledger', { id: 'up', type: 'update_record', label: 'up', config: { objectName: 'dlgf_ledger', filter: { title: 'ledger' }, fields: { title: 'changed' } } }),
  flow('dlgf_make_note', { id: 'mk', type: 'create_record', label: 'mk', config: { objectName: 'dlgf_note', fields: { title: 'by flow' } } }),
  flow('dlgf_read_vault', { id: 'rd', type: 'get_record', label: 'rd', config: { objectName: 'dlgf_vault', filter: { title: 'any' }, outputVariable: 'found' } }),
  flow('dlgf_edit_own_note', { id: 'up', type: 'update_record', label: 'up', config: { objectName: 'dlgf_note', filter: { id: 'dlgf_own_note' }, fields: { status: 'edited' } } }),
];

const flowAction = (target: string) => ({
  name: `run_${target}`, label: target, type: 'flow', target, locations: ['record_page'],
  ai: ai(`Run the ${target} flow for this note.`),
});
const triggerAction = (target: string) => ({
  name: `fwd_${target}`, label: target, type: 'api', method: 'POST', target: `/api/v1/automation/${target}/trigger`,
  locations: ['record_page'], ai: ai(`Start the ${target} flow through its trigger route.`),
});

const text = () => Field.text({ label: 'Title' });
const note = ObjectSchema.create({
  name: 'dlgf_note', label: 'Note', sharingModel: 'public_read_write', fields: { title: text(), status: Field.text({ label: 'Status' }) },
  actions: [...FLOWS.flatMap((f) => [flowAction(f.name), triggerAction(f.name)]), ...SCREEN_FLOWS.map((f) => flowAction(f.name))],
} as never);
const vault = ObjectSchema.create({ name: 'dlgf_vault', label: 'Vault', sharingModel: 'public_read_write', fields: { title: text() } } as never);
const ledger = ObjectSchema.create({ name: 'dlgf_ledger', label: 'Ledger', sharingModel: 'public_read_write', fields: { title: text() } } as never);

const stackConfig = defineStack({
  manifest: {
    id: 'com.dogfood.delegated-agent-flow-run', namespace: 'dlgf', version: '0.0.0', type: 'app',
    name: 'Delegated agent flow run', description: 'A member, three objects, flows an agent starts on the member\'s behalf.',
  },
  requires: ['automation'],
  objects: [note, vault, ledger],
  flows: [...FLOWS, ...SCREEN_FLOWS],
} as never);

/** Every member: notes in full, the ledger read-only, the vault not at all. */
const baselineSet: PermissionSet = PermissionSetSchema.parse({
  name: 'dlgf_baseline', label: 'Delegated agent flow run baseline',
  objects: {
    dlgf_note: { allowRead: true, allowCreate: true, allowEdit: true },
    dlgf_ledger: { allowRead: true },
  },
});

/** The OAuth client each token {@link mintMcpAgentToken} minted was issued to. */
const CLIENT_OF_TOKEN = new Map<string, string>();

/**
 * A real OAuth access token for `who`, with the MCP resource: DCR, sign-in,
 * authorize with PKCE, consent, token. Each call registers its own client,
 * recorded in {@link CLIENT_OF_TOKEN}.
 */
async function mintMcpAgentToken(stack: VerifyStack, who: { email: string; password: string }, scope: string): Promise<string> {
  const authSvc: any = await stack.kernel.getServiceAsync('auth');
  const resource = authSvc.getMcpResourceUrl();
  const reg = await stack.api('/auth/oauth2/register', {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ client_name: 'dlgf probe', redirect_uris: [REDIRECT_URI], grant_types: ['authorization_code', 'refresh_token'], response_types: ['code'], token_endpoint_auth_method: 'none', application_type: 'native', scope }),
  });
  const regBody: any = await reg.json();
  expect(reg.status, JSON.stringify(regBody)).toBe(201);
  const signin = await stack.api('/auth/sign-in/email', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(who) });
  const cookie = ((signin.headers as any).getSetCookie() as string[]).map((c) => c.split(';')[0]).join('; ');
  const verifier = randomBytes(32).toString('base64url');
  const challenge = createHash('sha256').update(verifier).digest('base64url');
  const qs = new URLSearchParams({ client_id: regBody.client_id, redirect_uri: REDIRECT_URI, response_type: 'code', scope, state: 'st', code_challenge: challenge, code_challenge_method: 'S256', resource });
  const az = await stack.api(`/auth/oauth2/authorize?${qs}`, { headers: { cookie }, redirect: 'manual' });
  const loc = az.headers.get('location') ?? '';
  let code = new URL(loc, 'http://localhost:3000').searchParams.get('code');
  if (!code) {
    const consent = await stack.api('/auth/oauth2/consent', { method: 'POST', headers: { 'content-type': 'application/json', cookie, origin: 'http://localhost:3000' }, body: JSON.stringify({ accept: true, oauth_query: loc.slice(loc.indexOf('?')) }) });
    const cb: any = await consent.json().catch(() => null);
    code = new URL(cb?.redirect_uri ?? cb?.url).searchParams.get('code');
  }
  const tok = await stack.api('/auth/oauth2/token', {
    method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'authorization_code', code: code!, redirect_uri: REDIRECT_URI, client_id: regBody.client_id, code_verifier: verifier, resource }).toString(),
  });
  const tj: any = await tok.json();
  expect(tok.status, JSON.stringify(tj)).toBe(200);
  CLIENT_OF_TOKEN.set(tj.access_token, regBody.client_id);
  return tj.access_token;
}

/** One MCP `tools/call` over the live transport as the bearer `token`; the tool's JSON answer parsed. */
async function callMcpTool(stack: VerifyStack, token: string, name: string, args: Record<string, unknown>) {
  const res = await stack.api('/mcp', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream', Authorization: `Bearer ${token}` },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }),
  });
  const parsed: any = JSON.parse(await res.text());
  const content = parsed?.result?.content?.[0]?.text;
  let body: any;
  try { body = content ? JSON.parse(content) : parsed; } catch { body = { text: content }; }
  return { isError: parsed?.result?.isError === true, body, raw: JSON.stringify(parsed) };
}

describe('[ADR-0090 D10] a flow run a delegated agent starts is bounded by its ceiling and its delegator, at both doors', () => {
  let stack: VerifyStack;
  let ql: any;
  let memberSession: string;
  let writeAgent: string;
  let readAgent: string;
  let noteId: string;
  let priorOidc: string | undefined;

  const count = async (object: string) => rowsOf(await ql.find(object, { context: SYS })).length;
  const ledgerTitle = async () => rowsOf(await ql.find('dlgf_ledger', { context: SYS }))[0]?.title;
  const callTool = (token: string, name: string, args: Record<string, unknown>) => callMcpTool(stack, token, name, args);
  const runAction = (token: string, actionName: string) =>
    callTool(token, 'run_action', { actionName, objectName: 'dlgf_note', recordId: noteId });
  const resumeRun = (token: string, runId: string) => callTool(token, 'resume_run', { runId, values: { comment: 'go on' } });
  const runStatus = async (runId: string) => {
    const automation: any = await stack.kernel.getServiceAsync('automation');
    return (await automation.getRun(runId))?.status;
  };

  /** A run the security plugin refused inside: the run fails, and its inner refusal is the permission refusal. */
  const RUN_REFUSED = { code: 'FLOW_FAILED', status: 400, details: { innerRefusal: { code: 'PERMISSION_DENIED' } } };

  const mintAgentToken = (scope: string) => mintMcpAgentToken(stack, MEMBER, scope);

  beforeAll(async () => {
    priorOidc = process.env.OS_OIDC_PROVIDER_ENABLED;
    process.env.OS_OIDC_PROVIDER_ENABLED = 'true';
    stack = await bootStack(stackConfig as unknown as Parameters<typeof bootStack>[0], {
      security: new SecurityPlugin({
        defaultPermissionSets: [...securityDefaultPermissionSets, baselineSet],
        fallbackPermissionSet: baselineSet.name,
      }),
      extraPlugins: [new MCPServerPlugin()],
    });
    ql = await stack.kernel.getServiceAsync('objectql');
    await stack.signIn();
    memberSession = await stack.signUp(MEMBER.email, MEMBER.password);
    const created = await stack.apiAs(memberSession, 'POST', '/data/dlgf_note', { title: 'anchor' });
    const cj: any = await created.json();
    noteId = String(cj?.data?.id ?? cj?.id ?? cj?.record?.id);
    const org = rowsOf(await ql.find('sys_organization', { context: SYS }))[0]?.id;
    await ql.insert('dlgf_ledger', { title: 'ledger' }, { context: { ...SYS, tenantId: org } });
    const anchor = rowsOf(await ql.find('dlgf_note', { where: { id: noteId }, context: SYS }))[0];
    await ql.insert('dlgf_note', { id: 'dlgf_own_note', title: 'own', owner_id: anchor?.owner_id }, { context: { ...SYS, tenantId: org } });
    writeAgent = await mintAgentToken(WRITE_SCOPE);
    readAgent = await mintAgentToken(READ_SCOPE);
  }, 300_000);

  afterAll(async () => {
    await stack?.stop?.();
    if (priorOidc === undefined) delete process.env.OS_OIDC_PROVIDER_ENABLED; else process.env.OS_OIDC_PROVIDER_ENABLED = priorOidc;
  });

  it('CONTROL: the member\'s own request is refused on the vault and a ledger update, and admitted on a note', async () => {
    expect(noteId).toMatch(/\S/);
    expect(noteId).not.toBe('undefined');
    expect(await ledgerTitle()).toBe('ledger');
    expect((await stack.apiAs(memberSession, 'POST', '/data/dlgf_vault', { title: 'direct' })).status).toBe(403);
    expect(await count('dlgf_vault')).toBe(0);
    const ledgerId = rowsOf(await ql.find('dlgf_ledger', { context: SYS }))[0].id;
    expect((await stack.apiAs(memberSession, 'PATCH', `/data/dlgf_ledger/${ledgerId}`, { title: 'direct' })).status).toBe(403);
    expect(await ledgerTitle()).toBe('ledger');
  });

  for (const [door, prefix] of [['the flow action door', 'run_'], ['the api action door forwarding to the trigger route', 'fwd_']] as const) {
    describe(door, () => {
      it('a write agent\'s run is refused a create on an object the member holds no grant on, and writes nothing', async () => {
        const r = await runAction(writeAgent, `${prefix}dlgf_make_vault`);
        expect(r.isError, r.raw).toBe(true);
        expect(r.body.error, r.raw).toMatchObject(RUN_REFUSED);
        expect(await count('dlgf_vault')).toBe(0);
      });

      it('a write agent\'s run is refused an update of an object the member may only read', async () => {
        const r = await runAction(writeAgent, `${prefix}dlgf_edit_ledger`);
        expect(r.isError, r.raw).toBe(true);
        expect(r.body.error, r.raw).toMatchObject(RUN_REFUSED);
        expect(await ledgerTitle()).toBe('ledger');
      });

      if (prefix === 'run_') {
        it('a read-only agent\'s run is refused a note create the member may make', async () => {
          const before = await count('dlgf_note');
          const r = await runAction(readAgent, `${prefix}dlgf_make_note`);
          expect(r.isError, r.raw).toBe(true);
          expect(r.body.error, r.raw).toMatchObject(RUN_REFUSED);
          expect(await count('dlgf_note')).toBe(before);
        });
      } else {
        it('a read-only agent\'s forward to the trigger route is refused by the scope gate before any run, and writes nothing', async () => {
          const before = await count('dlgf_note');
          const r = await runAction(readAgent, `${prefix}dlgf_make_note`);
          expect(r.isError, r.raw).toBe(true);
          expect(r.body.error, r.raw).toMatchObject({ code: 'PERMISSION_DENIED', status: 403 });
          expect(await count('dlgf_note')).toBe(before);
        });
      }

      it('a write agent\'s run is refused a read of an object the member holds no grant on', async () => {
        const r = await runAction(writeAgent, `${prefix}dlgf_read_vault`);
        expect(r.isError, r.raw).toBe(true);
        expect(r.body.error, r.raw).toMatchObject(RUN_REFUSED);
      });

      it('POSITIVE: a write agent\'s run edits the member\'s own note', async () => {
        await ql.update('dlgf_note', { id: 'dlgf_own_note', status: null }, { context: SYS });
        const r = await runAction(writeAgent, `${prefix}dlgf_edit_own_note`);
        expect(r.isError, r.raw).toBe(false);
        const own = rowsOf(await ql.find('dlgf_note', { where: { id: 'dlgf_own_note' }, context: SYS }))[0];
        expect(own?.status).toBe('edited');
        expect(own?.owner_id, 'the row is the member\'s own').toBe(rowsOf(await ql.find('dlgf_note', { where: { id: noteId }, context: SYS }))[0]?.owner_id);
        expect(own?.owner_id).toMatch(/\S/);
      });

      it('POSITIVE: a write agent\'s run creates a note the member may create', async () => {
        const before = await count('dlgf_note');
        const r = await runAction(writeAgent, `${prefix}dlgf_make_note`);
        expect(r.isError, r.raw).toBe(false);
        expect(await count('dlgf_note')).toBe(before + 1);
      });
    });
  }

  describe('a delegated agent resumes only a run that carries its own delegation (MCP resume_run)', () => {
    it('a run the member started herself: the agent is refused PERMISSION_DENIED / 403, the run stays paused, and she resumes it', async () => {
      const started = await stack.apiAs(memberSession, 'POST', `/actions/dlgf_note/run_dlgf_ask_make_note/${noteId}`, {});
      const sj: any = await started.json();
      const runId = String(sj?.data?.runId);
      expect(await runStatus(runId), JSON.stringify(sj)).toBe('paused');
      const before = await count('dlgf_note');

      const r = await resumeRun(writeAgent, runId);
      expect(r.isError, r.raw).toBe(true);
      expect(r.body.error, r.raw).toMatchObject({ code: 'PERMISSION_DENIED', status: 403 });
      expect(await runStatus(runId)).toBe('paused');
      expect(await count('dlgf_note')).toBe(before);

      // CONTROL: the member continues her own run.
      const own = await stack.apiAs(memberSession, 'POST', `/automation/dlgf_ask_make_note/runs/${runId}/resume`, { inputs: { comment: 'mine' } });
      expect(own.status, await own.clone().text()).toBe(200);
      expect(await count('dlgf_note')).toBe(before + 1);
    });

    it('a run the write agent started: another agent client is refused, the same agent resumes it, and the resumed segment is still bounded', async () => {
      const notes = await count('dlgf_note');
      const startNote = await runAction(writeAgent, 'run_dlgf_ask_make_note');
      expect(startNote.isError, startNote.raw).toBe(false);
      const noteRun = String(startNote.body?.result?.runId);
      expect(await runStatus(noteRun), startNote.raw).toBe('paused');

      const other = await resumeRun(readAgent, noteRun);
      expect(other.isError, other.raw).toBe(true);
      expect(other.body.error, other.raw).toMatchObject({ code: 'PERMISSION_DENIED', status: 403 });
      expect(await runStatus(noteRun)).toBe('paused');

      const same = await resumeRun(writeAgent, noteRun);
      expect(same.isError, same.raw).toBe(false);
      expect(await count('dlgf_note')).toBe(notes + 1);

      // Bounded after the resume: the member holds no grant on the vault.
      const startVault = await runAction(writeAgent, 'run_dlgf_ask_make_vault');
      const vaultRun = String(startVault.body?.result?.runId);
      expect(await runStatus(vaultRun), startVault.raw).toBe('paused');
      const resumed = await resumeRun(writeAgent, vaultRun);
      expect(resumed.isError, resumed.raw).toBe(true);
      expect(resumed.body.error, resumed.raw).toMatchObject(RUN_REFUSED);
      expect(await count('dlgf_vault')).toBe(0);
    });
  });
});

// ── A decision a delegated agent makes ────────────────────────────────────────
//
// [ADR-0090 D10] A decision a delegated agent makes moves the run to a segment
// bounded as that delegation: the nodes after it run on the agent's ceiling
// AND the delegator's grants, as the agent's own request does. A decision the
// person makes herself keeps her own grants.
//
// The approver's agent decides through an AI-exposed `type: 'api'` action an
// app author declared on the asking record, forwarded to the approvals route
// with the per-forward credential. Each asking object's flow waits on the
// approver, then creates one row of its target as the decider (`runAs:
// 'user'`):
//   - `dlgd_secret`: an object behind a capability the approver holds; the
//     write agent's ceiling carries no capability, so it does not reach it;
//   - `dlgd_vault`: an object the approver holds no grant on;
//   - `dlgd_note`: an object both the ceiling and the approver reach.

const DS_SUBMITTER = { email: 'dlgd-submitter@verify.test', password: 'Submitter-Pass-123' };
const DS_APPROVER = { email: 'dlgd-approver@verify.test', password: 'Approver-Pass-123' };
const DS_TARGETS = ['secret', 'vault', 'note'] as const;
type DsTarget = (typeof DS_TARGETS)[number];

const dsAsk = (target: DsTarget) => ObjectSchema.create({
  name: `dlgd_ask_${target}`, label: `Ask ${target}`, sharingModel: 'public_read_write',
  fields: { title: text(), approval_request: Field.text({ label: 'Approval request' }) },
  actions: [{
    name: 'approve_through_agent', label: 'Approve', type: 'api', method: 'POST',
    target: '/api/v1/approvals/requests/{approval_request}/approve', locations: ['record_page'],
    ai: ai('Approve the pending approval request this record names, for the signed-in approver.'),
  }],
} as never);
const dsDecided = (target: DsTarget) => ({
  name: `dlgd_decide_${target}`, label: `Decide ${target}`, type: 'autolaunched', status: 'active', runAs: 'user',
  nodes: [
    { id: 'start', type: 'start', label: 'On create', config: { objectName: `dlgd_ask_${target}`, triggerType: 'record-after-create' } },
    { id: 'decide', type: 'approval', label: 'Decide', config: { approvers: [{ type: 'user', value: DS_APPROVER.email }], behavior: 'first_response', lockRecord: false } },
    { id: 'mk', type: 'create_record', label: 'mk', config: { objectName: `dlgd_${target}`, fields: { title: 'after the decision' } } },
    { id: 'done', type: 'end', label: 'Done' },
    { id: 'rejected', type: 'end', label: 'Rejected' },
  ],
  edges: [
    { id: 'e1', source: 'start', target: 'decide' },
    { id: 'e2', source: 'decide', target: 'mk', label: 'approve' },
    { id: 'e3', source: 'mk', target: 'done' },
    { id: 'e4', source: 'decide', target: 'rejected', label: 'reject' },
  ],
});
const dsStackConfig = defineStack({
  manifest: {
    id: 'com.dogfood.delegated-agent-decision-segment', namespace: 'dlgd', version: '0.0.0', type: 'app',
    name: 'Delegated agent decision segment', description: 'An approval whose decision an approver\'s agent makes, then a write as the decider.',
  },
  requires: ['automation', 'triggers'],
  objects: [
    ...DS_TARGETS.map(dsAsk),
    ObjectSchema.create({ name: 'dlgd_secret', label: 'Secret', sharingModel: 'public_read_write', requiredPermissions: ['dlgd_open_secret'], fields: { title: text() } } as never),
    ObjectSchema.create({ name: 'dlgd_vault', label: 'Vault', sharingModel: 'public_read_write', fields: { title: text() } } as never),
    ObjectSchema.create({ name: 'dlgd_note', label: 'Note', sharingModel: 'public_read_write', fields: { title: text() } } as never),
  ],
  flows: DS_TARGETS.map(dsDecided),
} as never);
/** Every member: the asking objects and notes in full, the secret with its capability, the vault not at all. */
const dsBaselineSet: PermissionSet = PermissionSetSchema.parse({
  name: 'dlgd_baseline', label: 'Delegated agent decision segment baseline',
  objects: {
    ...Object.fromEntries(DS_TARGETS.map((t) => [`dlgd_ask_${t}`, { allowRead: true, allowCreate: true, allowEdit: true }])),
    dlgd_note: { allowRead: true, allowCreate: true, allowEdit: true },
    dlgd_secret: { allowRead: true, allowCreate: true, allowEdit: true },
  },
  systemPermissions: ['dlgd_open_secret'],
});

describe('[ADR-0090 D10] a decision a delegated agent makes moves the run to a segment bounded as that delegation', () => {
  let stack: VerifyStack;
  let ql: any;
  let submitterSession: string;
  let approverSession: string;
  let writeAgent: string;

  const count = async (object: string) => rowsOf(await ql.find(object, { context: SYS })).length;
  /** The submitter asks; the flow opens the approval; the asking record is stamped with the request it opened. */
  const ask = async (target: DsTarget): Promise<{ recordId: string; requestId: string }> => {
    const res = await stack.apiAs(submitterSession, 'POST', `/data/dlgd_ask_${target}`, { title: `ask ${target}` });
    const body: any = await res.json();
    expect(res.status, JSON.stringify(body)).toBe(201);
    const recordId = String(body?.id ?? body?.data?.id ?? body?.record?.id);
    const request = rowsOf(await ql.find('sys_approval_request', { where: { object_name: `dlgd_ask_${target}`, record_id: recordId }, context: SYS }))[0];
    expect(request?.status, 'the flow opened the approval').toBe('pending');
    await ql.update(`dlgd_ask_${target}`, { id: recordId, approval_request: String(request.id) }, { context: SYS });
    return { recordId, requestId: String(request.id) };
  };
  const requestStatus = async (requestId: string) =>
    rowsOf(await ql.find('sys_approval_request', { where: { id: requestId }, context: SYS }))[0]?.status;
  /** The decision is recorded, and the segment after it is refused: the approvals door's stranded-decision envelope. */
  const SEGMENT_REFUSED = { code: 'RESUME_FAILED', status: 500 };
  const agentApproves = (token: string, target: DsTarget, recordId: string) =>
    callMcpTool(stack, token, 'run_action', { actionName: 'approve_through_agent', objectName: `dlgd_ask_${target}`, recordId });

  beforeAll(async () => {
    priorDsOidc = process.env.OS_OIDC_PROVIDER_ENABLED;
    process.env.OS_OIDC_PROVIDER_ENABLED = 'true';
    stack = await bootStack(dsStackConfig as unknown as Parameters<typeof bootStack>[0], {
      automation: true,
      security: new SecurityPlugin({
        defaultPermissionSets: [...securityDefaultPermissionSets, dsBaselineSet],
        fallbackPermissionSet: dsBaselineSet.name,
      }),
      extraPlugins: [new RecordChangeTriggerPlugin(), new ApprovalsServicePlugin(), new MCPServerPlugin()],
    } as never);
    ql = await stack.kernel.getServiceAsync('objectql');
    await stack.signIn();
    submitterSession = await stack.signUp(DS_SUBMITTER.email, DS_SUBMITTER.password);
    approverSession = await stack.signUp(DS_APPROVER.email, DS_APPROVER.password);
    writeAgent = await mintMcpAgentToken(stack, DS_APPROVER, WRITE_SCOPE);
  }, 300_000);

  afterAll(async () => {
    await stack?.stop?.();
    if (priorDsOidc === undefined) delete process.env.OS_OIDC_PROVIDER_ENABLED; else process.env.OS_OIDC_PROVIDER_ENABLED = priorDsOidc;
  });

  it('CONTROL: the approver herself creates a secret and is refused a vault; her write agent is refused the secret and creates a note', async () => {
    expect((await stack.apiAs(approverSession, 'POST', '/data/dlgd_secret', { title: 'direct' })).status).toBe(201);
    expect((await stack.apiAs(approverSession, 'POST', '/data/dlgd_vault', { title: 'direct' })).status).toBe(403);
    expect(await count('dlgd_vault')).toBe(0);
    const secrets = await count('dlgd_secret');
    const direct = await callMcpTool(stack, writeAgent, 'create_record', { objectName: 'dlgd_secret', data: { title: 'by agent' } });
    expect(direct.isError, direct.raw).toBe(true);
    expect(await count('dlgd_secret')).toBe(secrets);
    const notes = await count('dlgd_note');
    const note = await callMcpTool(stack, writeAgent, 'create_record', { objectName: 'dlgd_note', data: { title: 'by agent' } });
    expect(note.isError, note.raw).toBe(false);
    expect(await count('dlgd_note')).toBe(notes + 1);
  });

  it('the agent\'s decision is recorded, and the segment after it is refused a write beyond the agent\'s ceiling', async () => {
    const { recordId, requestId } = await ask('secret');
    const before = await count('dlgd_secret');
    const r = await agentApproves(writeAgent, 'secret', recordId);
    expect(r.isError, r.raw).toBe(true);
    expect(r.body.error, r.raw).toMatchObject(SEGMENT_REFUSED);
    expect(await requestStatus(requestId), r.raw).toBe('approved');
    expect(await count('dlgd_secret'), r.raw).toBe(before);
  });

  it('the segment after the agent\'s decision is refused a write beyond the delegator\'s grants', async () => {
    const { recordId, requestId } = await ask('vault');
    const r = await agentApproves(writeAgent, 'vault', recordId);
    expect(r.isError, r.raw).toBe(true);
    expect(r.body.error, r.raw).toMatchObject(SEGMENT_REFUSED);
    expect(await requestStatus(requestId), r.raw).toBe('approved');
    expect(await count('dlgd_vault'), r.raw).toBe(0);
  });

  it('POSITIVE: the segment after the agent\'s decision writes within the ceiling and the delegator\'s grants', async () => {
    const { recordId, requestId } = await ask('note');
    const before = await count('dlgd_note');
    const r = await agentApproves(writeAgent, 'note', recordId);
    expect(r.isError, r.raw).toBe(false);
    expect(await requestStatus(requestId), r.raw).toBe('approved');
    expect(await count('dlgd_note'), r.raw).toBe(before + 1);
  });

  it('a decision the approver makes herself keeps her own grants: the segment creates the secret', async () => {
    const { requestId } = await ask('secret');
    const before = await count('dlgd_secret');
    const res = await stack.apiAs(approverSession, 'POST', `/approvals/requests/${requestId}/approve`, {});
    expect(res.status, await res.clone().text()).toBe(200);
    expect(await requestStatus(requestId)).toBe('approved');
    expect(await count('dlgd_secret')).toBe(before + 1);
  });
});
let priorDsOidc: string | undefined;

// ── A continuation a delegated agent asks for ─────────────────────────────────
//
// [ADR-0090 D10] A continuation a delegated agent asks for runs as that
// delegation, or is refused: a submitter's agent that recalls or resubmits
// moves the run to a segment bounded as its delegation (the agent's ceiling
// AND the person's grants), and an approver's agent is refused a send-back,
// whose segment would run as somebody other than the person it acts for. A
// continuation the person asks for herself is unchanged.
//
// Each agent reaches its door through an AI-exposed `type: 'api'` action an
// app author declared on the asking record, forwarded to the approvals route
// with the per-forward credential. Each asking object's flow waits on the
// approver; the step the continuation runs creates one row of its target as
// the run's user (`runAs: 'user'`):
//   - `dlgc_secret`: an object behind a capability every member holds; the
//     write agent's ceiling carries no capability, so it does not reach it;
//   - `dlgc_note`: an object both the ceiling and the person reach.

const DC_SUBMITTER = { email: 'dlgc-submitter@verify.test', password: 'Submitter-Pass-123' };
const DC_APPROVER = { email: 'dlgc-approver@verify.test', password: 'Approver-Pass-123' };
const DC_DOORS = ['recall', 'resubmit', 'revise'] as const;
const DC_TARGETS = ['secret', 'note'] as const;
type DcDoor = (typeof DC_DOORS)[number];
type DcTarget = (typeof DC_TARGETS)[number];
const dcAskName = (door: DcDoor, target: DcTarget) => `dlgc_ask_${door}_${target}`;

const dcAsk = (door: DcDoor, target: DcTarget) => ObjectSchema.create({
  name: dcAskName(door, target), label: `Ask ${door} ${target}`, sharingModel: 'public_read_write',
  fields: { title: text(), approval_request: Field.text({ label: 'Approval request' }) },
  actions: [{
    name: `${door}_through_agent`, label: door, type: 'api', method: 'POST',
    target: `/api/v1/approvals/requests/{approval_request}/${door}`, locations: ['record_page'],
    ai: ai(`Ask the approval request this record names to ${door}, for the signed-in user.`),
  }],
} as never);
const dcMake = (target: DcTarget) => ({ id: 'mk', type: 'create_record', label: 'mk', config: { objectName: `dlgc_${target}`, fields: { title: 'after the continuation' } } });
const dcStart = (door: DcDoor, target: DcTarget) => ({ id: 'start', type: 'start', label: 'On create', config: { objectName: dcAskName(door, target), triggerType: 'record-after-create' } });
const dcDecide = (maxRevisions?: number) => ({
  id: 'decide', type: 'approval', label: 'Decide',
  config: { approvers: [{ type: 'user', value: DC_APPROVER.email }], behavior: 'first_response', lockRecord: false, ...(maxRevisions === undefined ? {} : { maxRevisions }) },
});
/**
 * recall: a pending request's recall resumes the reject edge, which writes.
 * resubmit: the resubmit edge out of the revise window writes, then re-enters the approval.
 * revise: past the revision budget a send-back rejects and resumes the reject edge, which writes.
 */
const dcFlow = (door: DcDoor, target: DcTarget) => {
  const name = `dlgc_flow_${door}_${target}`;
  const base = { name, label: name, type: 'autolaunched', status: 'active', runAs: 'user' };
  const ends = [{ id: 'done', type: 'end', label: 'Done' }, { id: 'rejected', type: 'end', label: 'Rejected' }];
  if (door === 'resubmit') {
    return {
      ...base,
      nodes: [dcStart(door, target), dcDecide(3), { id: 'rework', type: 'approval_revise', label: 'Rework' }, dcMake(target), ...ends],
      edges: [
        { id: 'e1', source: 'start', target: 'decide' },
        { id: 'e2', source: 'decide', target: 'done', label: 'approve' },
        { id: 'e3', source: 'decide', target: 'rejected', label: 'reject' },
        { id: 'e4', source: 'decide', target: 'rework', label: 'revise' },
        { id: 'e5', source: 'rework', target: 'mk', label: 'resubmit' },
        { id: 'e6', source: 'mk', target: 'decide', type: 'back' },
      ],
    };
  }
  const reviseLoop = door === 'revise';
  return {
    ...base,
    nodes: [
      dcStart(door, target), dcDecide(reviseLoop ? 0 : undefined), dcMake(target), ...ends,
      ...(reviseLoop ? [{ id: 'rework', type: 'approval_revise', label: 'Rework' }] : []),
    ],
    edges: [
      { id: 'e1', source: 'start', target: 'decide' },
      { id: 'e2', source: 'decide', target: 'done', label: 'approve' },
      { id: 'e3', source: 'decide', target: 'mk', label: 'reject' },
      { id: 'e4', source: 'mk', target: 'rejected' },
      ...(reviseLoop ? [
        { id: 'e5', source: 'decide', target: 'rework', label: 'revise' },
        { id: 'e6', source: 'rework', target: 'decide', label: 'resubmit', type: 'back' },
      ] : []),
    ],
  };
};
const DC_PAIRS = DC_DOORS.flatMap((door) => DC_TARGETS.map((target) => [door, target] as const));
const dcStackConfig = defineStack({
  manifest: {
    id: 'com.dogfood.delegated-agent-continuation', namespace: 'dlgc', version: '0.0.0', type: 'app',
    name: 'Delegated agent continuation', description: 'Approvals whose recall, resubmit or send-back an agent asks for, then a write.',
  },
  requires: ['automation', 'triggers'],
  objects: [
    ...DC_PAIRS.map(([door, target]) => dcAsk(door, target)),
    ObjectSchema.create({ name: 'dlgc_secret', label: 'Secret', sharingModel: 'public_read_write', requiredPermissions: ['dlgc_open_secret'], fields: { title: text() } } as never),
    ObjectSchema.create({ name: 'dlgc_note', label: 'Note', sharingModel: 'public_read_write', fields: { title: text() } } as never),
  ],
  flows: DC_PAIRS.map(([door, target]) => dcFlow(door, target)),
} as never);
/** Every member: the asking objects and notes in full, the secret with its capability. */
const dcBaselineSet: PermissionSet = PermissionSetSchema.parse({
  name: 'dlgc_baseline', label: 'Delegated agent continuation baseline',
  objects: {
    ...Object.fromEntries(DC_PAIRS.map(([door, target]) => [dcAskName(door, target), { allowRead: true, allowCreate: true, allowEdit: true }])),
    dlgc_note: { allowRead: true, allowCreate: true, allowEdit: true },
    dlgc_secret: { allowRead: true, allowCreate: true, allowEdit: true },
  },
  systemPermissions: ['dlgc_open_secret'],
});
let priorDcOidc: string | undefined;

describe('[ADR-0090 D10] a continuation a delegated agent asks for runs as that delegation, or is refused', () => {
  let stack: VerifyStack;
  let ql: any;
  let submitterSession: string;
  let approverSession: string;
  let submitterAgent: string;
  let approverAgent: string;

  const count = async (object: string) => rowsOf(await ql.find(object, { context: SYS })).length;
  const requestRow = async (requestId: string) =>
    rowsOf(await ql.find('sys_approval_request', { where: { id: requestId }, context: SYS }))[0];
  /** Point the asking record at `requestId`, the request its door action names. */
  const pointAt = (door: DcDoor, target: DcTarget, recordId: string, requestId: string) =>
    ql.update(dcAskName(door, target), { id: recordId, approval_request: requestId }, { context: SYS });
  /** The submitter asks; the flow opens the approval; the asking record names it. */
  const ask = async (door: DcDoor, target: DcTarget): Promise<{ recordId: string; requestId: string }> => {
    const res = await stack.apiAs(submitterSession, 'POST', `/data/${dcAskName(door, target)}`, { title: `ask ${door} ${target}` });
    const body: any = await res.json();
    expect(res.status, JSON.stringify(body)).toBe(201);
    const recordId = String(body?.id ?? body?.data?.id ?? body?.record?.id);
    const request = rowsOf(await ql.find('sys_approval_request', { where: { object_name: dcAskName(door, target), record_id: recordId }, context: SYS }))[0];
    expect(request?.status, 'the flow opened the approval').toBe('pending');
    await pointAt(door, target, recordId, String(request.id));
    return { recordId, requestId: String(request.id) };
  };
  /** As `ask`, then the approver herself sends the request back: it is `returned`, the run waits in its revise window. */
  const askReturned = async (target: DcTarget) => {
    const asked = await ask('resubmit', target);
    const sent = await stack.apiAs(approverSession, 'POST', `/approvals/requests/${asked.requestId}/revise`, {});
    expect(sent.status, await sent.clone().text()).toBe(200);
    expect((await requestRow(asked.requestId))?.status).toBe('returned');
    return asked;
  };
  const viaAgent = (token: string, door: DcDoor, target: DcTarget, recordId: string) =>
    callMcpTool(stack, token, 'run_action', { actionName: `${door}_through_agent`, objectName: dcAskName(door, target), recordId });

  beforeAll(async () => {
    priorDcOidc = process.env.OS_OIDC_PROVIDER_ENABLED;
    process.env.OS_OIDC_PROVIDER_ENABLED = 'true';
    stack = await bootStack(dcStackConfig as unknown as Parameters<typeof bootStack>[0], {
      automation: true,
      security: new SecurityPlugin({
        defaultPermissionSets: [...securityDefaultPermissionSets, dcBaselineSet],
        fallbackPermissionSet: dcBaselineSet.name,
      }),
      extraPlugins: [new RecordChangeTriggerPlugin(), new ApprovalsServicePlugin(), new MCPServerPlugin()],
    } as never);
    ql = await stack.kernel.getServiceAsync('objectql');
    await stack.signIn();
    submitterSession = await stack.signUp(DC_SUBMITTER.email, DC_SUBMITTER.password);
    approverSession = await stack.signUp(DC_APPROVER.email, DC_APPROVER.password);
    submitterAgent = await mintMcpAgentToken(stack, DC_SUBMITTER, WRITE_SCOPE);
    approverAgent = await mintMcpAgentToken(stack, DC_APPROVER, WRITE_SCOPE);
  }, 300_000);

  afterAll(async () => {
    await stack?.stop?.();
    if (priorDcOidc === undefined) delete process.env.OS_OIDC_PROVIDER_ENABLED; else process.env.OS_OIDC_PROVIDER_ENABLED = priorDcOidc;
  });

  it('CONTROL: the submitter herself creates a secret; her write agent is refused the secret and creates a note', async () => {
    expect((await stack.apiAs(submitterSession, 'POST', '/data/dlgc_secret', { title: 'direct' })).status).toBe(201);
    const secrets = await count('dlgc_secret');
    const direct = await callMcpTool(stack, submitterAgent, 'create_record', { objectName: 'dlgc_secret', data: { title: 'by agent' } });
    expect(direct.isError, direct.raw).toBe(true);
    expect(await count('dlgc_secret')).toBe(secrets);
    const notes = await count('dlgc_note');
    const note = await callMcpTool(stack, submitterAgent, 'create_record', { objectName: 'dlgc_note', data: { title: 'by agent' } });
    expect(note.isError, note.raw).toBe(false);
    expect(await count('dlgc_note')).toBe(notes + 1);
  });

  describe('recall', () => {
    it('the agent\'s recall is recorded, and the segment after it is refused a write beyond the agent\'s ceiling', async () => {
      const { recordId, requestId } = await ask('recall', 'secret');
      const before = await count('dlgc_secret');
      const r = await viaAgent(submitterAgent, 'recall', 'secret', recordId);
      expect((await requestRow(requestId))?.status, r.raw).toBe('recalled');
      expect(await count('dlgc_secret'), r.raw).toBe(before);
    });

    it('POSITIVE: the segment after the agent\'s recall writes within the ceiling and the person\'s grants', async () => {
      const { recordId, requestId } = await ask('recall', 'note');
      const before = await count('dlgc_note');
      const r = await viaAgent(submitterAgent, 'recall', 'note', recordId);
      expect(r.isError, r.raw).toBe(false);
      expect((await requestRow(requestId))?.status, r.raw).toBe('recalled');
      expect(await count('dlgc_note'), r.raw).toBe(before + 1);
    });

    it('CONTROL: a recall the submitter asks for herself keeps her own grants: the segment creates the secret', async () => {
      const { requestId } = await ask('recall', 'secret');
      const before = await count('dlgc_secret');
      const res = await stack.apiAs(submitterSession, 'POST', `/approvals/requests/${requestId}/recall`, {});
      expect(res.status, await res.clone().text()).toBe(200);
      expect((await requestRow(requestId))?.status).toBe('recalled');
      expect(await count('dlgc_secret')).toBe(before + 1);
    });
  });

  describe('resubmit', () => {
    it('the segment after the agent\'s resubmit is refused a write beyond the agent\'s ceiling', async () => {
      const { recordId } = await askReturned('secret');
      const before = await count('dlgc_secret');
      const r = await viaAgent(submitterAgent, 'resubmit', 'secret', recordId);
      expect(r.isError, r.raw).toBe(true);
      expect(await count('dlgc_secret'), r.raw).toBe(before);
    });

    it('POSITIVE: the segment after the agent\'s resubmit writes within the ceiling and the person\'s grants', async () => {
      const { recordId } = await askReturned('note');
      const before = await count('dlgc_note');
      const r = await viaAgent(submitterAgent, 'resubmit', 'note', recordId);
      expect(r.isError, r.raw).toBe(false);
      expect(await count('dlgc_note'), r.raw).toBe(before + 1);
    });

    it('CONTROL: a resubmit the submitter asks for herself keeps her own grants: the segment creates the secret', async () => {
      const { requestId } = await askReturned('secret');
      const before = await count('dlgc_secret');
      const res = await stack.apiAs(submitterSession, 'POST', `/approvals/requests/${requestId}/resubmit`, {});
      expect(res.status, await res.clone().text()).toBe(200);
      expect(await count('dlgc_secret')).toBe(before + 1);
    });
  });

  describe('send-back', () => {
    it('the approver\'s agent is refused a send-back PERMISSION_DENIED / 403: nothing is recorded and nothing is written', async () => {
      const { recordId, requestId } = await ask('revise', 'secret');
      const before = await count('dlgc_secret');
      const r = await viaAgent(approverAgent, 'revise', 'secret', recordId);
      expect(r.isError, r.raw).toBe(true);
      expect(r.body.error, r.raw).toMatchObject({ code: 'PERMISSION_DENIED', status: 403 });
      expect((await requestRow(requestId))?.status, r.raw).toBe('pending');
      expect(await count('dlgc_secret'), r.raw).toBe(before);
    });

    it('the approver\'s agent is refused a send-back within the ceiling too: the refusal is the door\'s, not the write\'s', async () => {
      const { recordId, requestId } = await ask('revise', 'note');
      const before = await count('dlgc_note');
      const r = await viaAgent(approverAgent, 'revise', 'note', recordId);
      expect(r.isError, r.raw).toBe(true);
      expect(r.body.error, r.raw).toMatchObject({ code: 'PERMISSION_DENIED', status: 403 });
      expect((await requestRow(requestId))?.status, r.raw).toBe('pending');
      expect(await count('dlgc_note'), r.raw).toBe(before);
    });

    it('CONTROL: a send-back the approver makes herself is unchanged: the rejection\'s segment creates the secret', async () => {
      const { requestId } = await ask('revise', 'secret');
      const before = await count('dlgc_secret');
      const res = await stack.apiAs(approverSession, 'POST', `/approvals/requests/${requestId}/revise`, {});
      expect(res.status, await res.clone().text()).toBe(200);
      expect((await requestRow(requestId))?.status).toBe('rejected');
      expect(await count('dlgc_secret')).toBe(before + 1);
    });
  });
});

// ── The audit record of a write a delegated agent's run makes ─────────────────
//
// [ADR-0090 D10 rule 4] A write an OAuth-connected agent makes through its own
// doors records its client as `performed_by` beside the person as
// `on_behalf_of` (`mcp-oauth-api-action-forward.dogfood.test.ts`). A write a
// flow run that agent started makes records the same pair: the run carries
// the agent's client into every data operation as the agent's own request
// carries it (`ExecutionContext.performedBy`), at both launch doors and
// through a pause the same agent resumes.
//
// Directions decided before running:
//   - the agent's run creates a note: its audit row names the member as
//     `user_id` and `on_behalf_of`, and the agent's client as `performed_by`,
//     at the flow action door and at the api action door forwarding to the
//     trigger route;
//   - a screen flow the agent starts and resumes: the resumed segment's write
//     names the same pair;
//   - a screen flow the agent starts and the member resumes herself: the
//     resumed segment runs on the context the run stored, so its write still
//     names the agent's client beside her;
//   - CONTROL: the member starting the same flows herself records her as
//     `user_id` and no performer at all;
//   - CONTROL: an AI service account (ADR-0151) starting the same flow with
//     its own key records the account as `user_id` and no performer: it acts
//     for nobody, so its run carries no client.

const DA_FLOWS = [flow('dlga_make_note', { id: 'mk', type: 'create_record', label: 'mk', config: { objectName: 'dlga_note', fields: { title: 'by flow' } } })];
const DA_SCREEN_FLOWS = [askThen('dlga_ask_make_note', { id: 'mk', type: 'create_record', label: 'mk', config: { objectName: 'dlga_note', fields: { title: 'after screen' } } })];
const daStackConfig = defineStack({
  manifest: {
    id: 'com.dogfood.delegated-agent-run-audit', namespace: 'dlga', version: '0.0.0', type: 'app',
    name: 'Delegated agent run audit', description: 'A member, one object, flows an agent starts on the member\'s behalf, and the audit trail.',
  },
  requires: ['automation'],
  objects: [ObjectSchema.create({
    name: 'dlga_note', label: 'Note', sharingModel: 'public_read_write', fields: { title: text() },
    actions: [...DA_FLOWS.flatMap((f) => [flowAction(f.name), triggerAction(f.name)]), ...DA_SCREEN_FLOWS.map((f) => flowAction(f.name))],
  } as never)],
  flows: [...DA_FLOWS, ...DA_SCREEN_FLOWS],
} as never);
const daBaselineSet: PermissionSet = PermissionSetSchema.parse({
  name: 'dlga_baseline', label: 'Delegated agent run audit baseline',
  objects: { dlga_note: { allowRead: true, allowCreate: true, allowEdit: true } },
});
const DA_MEMBER = { email: 'dlga-member@verify.test', password: 'Member-Pass-123' };
let priorDaOidc: string | undefined;

describe('[ADR-0090 D10 rule 4] the audit row of a write a delegated agent\'s flow run makes names the agent beside the person', () => {
  let stack: VerifyStack;
  let ql: any;
  let memberSession: string;
  let memberId: string;
  let writeAgent: string;
  let clientId: string;
  let anchorId: string;
  let accountId: string;
  let accountKey: string;
  let accountAnchorId: string;

  const noteIds = async () => new Set(rowsOf(await ql.find('dlga_note', { context: SYS })).map((r: any) => String(r.id)));
  /** Run `start`, and answer the one note it created. */
  const created = async (start: () => Promise<{ raw: string }>): Promise<string> => {
    const before = await noteIds();
    const r = await start();
    const fresh = [...(await noteIds())].filter((id) => !before.has(id));
    expect(fresh, r.raw).toHaveLength(1);
    return fresh[0];
  };
  /** Who the create row of `recordId` names: the row's user, and the performer keys of its metadata. */
  const attribution = async (recordId: string) => {
    let row: any;
    await vi.waitFor(async () => {
      row = rowsOf(await ql.find('sys_audit_log', { where: { object_name: 'dlga_note', record_id: recordId, action: 'create' }, context: SYS }))[0];
      expect(row, `the create audit row of dlga_note/${recordId}`).toBeDefined();
    }, { timeout: 10_000 });
    const meta = row.metadata ? JSON.parse(String(row.metadata)) : {};
    return { user_id: row.user_id, performed_by: meta.performed_by, on_behalf_of: meta.on_behalf_of };
  };
  const agentAction = (actionName: string) =>
    callMcpTool(stack, writeAgent, 'run_action', { actionName, objectName: 'dlga_note', recordId: anchorId });
  const memberAction = async (actionName: string) => {
    const res = await stack.apiAs(memberSession, 'POST', `/actions/dlga_note/${actionName}/${anchorId}`, {});
    const raw = await res.text();
    expect(res.status, raw).toBe(200);
    return { raw, body: JSON.parse(raw) };
  };

  beforeAll(async () => {
    priorDaOidc = process.env.OS_OIDC_PROVIDER_ENABLED;
    process.env.OS_OIDC_PROVIDER_ENABLED = 'true';
    stack = await bootStack(daStackConfig as unknown as Parameters<typeof bootStack>[0], {
      security: new SecurityPlugin({
        defaultPermissionSets: [...securityDefaultPermissionSets, daBaselineSet],
        fallbackPermissionSet: daBaselineSet.name,
      }),
      extraPlugins: [new MCPServerPlugin(), new AuditPlugin()],
    });
    ql = await stack.kernel.getServiceAsync('objectql');
    const admin = await stack.signIn();
    memberSession = await stack.signUp(DA_MEMBER.email, DA_MEMBER.password);
    memberId = String(rowsOf(await ql.find('sys_user', { where: { email: DA_MEMBER.email }, limit: 1, context: SYS }))[0]?.id);
    const res = await stack.apiAs(memberSession, 'POST', '/data/dlga_note', { title: 'anchor' });
    const body: any = await res.json();
    anchorId = String(body?.data?.id ?? body?.id ?? body?.record?.id);
    writeAgent = await mintMcpAgentToken(stack, DA_MEMBER, WRITE_SCOPE);
    clientId = String(CLIENT_OF_TOKEN.get(writeAgent));
    // An AI service account acting for itself (ADR-0151): registered by the
    // administrator, its key minted for it.
    const adminId = String(((await (await stack.apiAs(admin, 'GET', '/auth/get-session')).json()) as any)?.user?.id ?? '');
    const registered = await stack.apiAs(admin, 'POST', '/auth/service-account/register', { name: 'Note bot', ownerId: adminId });
    const registeredBody: any = await registered.json();
    expect(registered.status, JSON.stringify(registeredBody)).toBe(201);
    accountId = String(registeredBody.data.userId);
    const minted = await stack.apiAs(admin, 'POST', '/auth/service-account/create-key', { userId: accountId, name: 'note bot key' });
    const mintedBody: any = await minted.json();
    expect(minted.status, JSON.stringify(mintedBody)).toBe(201);
    accountKey = String(mintedBody.data.key);
    // On the note grants every member holds, and an anchor note of its own
    // to start the flow action on.
    await ql.insert('sys_user_permission_set', { user_id: accountId, permission_set: daBaselineSet.name }, { context: SYS });
    const own = await stack.api('/data/dlga_note', {
      method: 'POST', headers: { 'x-api-key': accountKey, 'content-type': 'application/json' }, body: JSON.stringify({ title: 'account anchor' }),
    });
    const ownBody: any = await own.json();
    expect(own.status, JSON.stringify(ownBody)).toBe(201);
    accountAnchorId = String(ownBody?.data?.id ?? ownBody?.id ?? ownBody?.record?.id);
  }, 300_000);

  afterAll(async () => {
    await stack?.stop?.();
    if (priorDaOidc === undefined) delete process.env.OS_OIDC_PROVIDER_ENABLED; else process.env.OS_OIDC_PROVIDER_ENABLED = priorDaOidc;
  });

  it('the fixture: a member, her anchor note, and an agent client of her own', () => {
    expect(memberId).toMatch(/\S/);
    expect(memberId).not.toBe('undefined');
    expect(anchorId).not.toBe('undefined');
    expect(clientId).toMatch(/\S/);
    expect(clientId).not.toBe('undefined');
  });

  it('the shape: the agent\'s own direct create names the member and the agent\'s client', async () => {
    const recordId = await created(async () => {
      const r = await callMcpTool(stack, writeAgent, 'create_record', { objectName: 'dlga_note', data: { title: 'by agent' } });
      expect(r.isError, r.raw).toBe(false);
      return r;
    });
    expect(await attribution(recordId)).toEqual({ user_id: memberId, performed_by: clientId, on_behalf_of: memberId });
  });

  for (const [door, actionName] of [['the flow action door', 'run_dlga_make_note'], ['the api action door forwarding to the trigger route', 'fwd_dlga_make_note']] as const) {
    it(`${door}: the agent's run's write names the member and the agent's client`, async () => {
      const recordId = await created(async () => {
        const r = await agentAction(actionName);
        expect(r.isError, r.raw).toBe(false);
        return r;
      });
      expect(await attribution(recordId)).toEqual({ user_id: memberId, performed_by: clientId, on_behalf_of: memberId });
    });
  }

  it('a screen flow the agent starts and resumes: the resumed segment\'s write names the member and the agent\'s client', async () => {
    const recordId = await created(async () => {
      const started = await agentAction('run_dlga_ask_make_note');
      expect(started.isError, started.raw).toBe(false);
      const runId = String(started.body?.result?.runId);
      const resumed = await callMcpTool(stack, writeAgent, 'resume_run', { runId, values: { comment: 'go on' } });
      expect(resumed.isError, resumed.raw).toBe(false);
      return resumed;
    });
    expect(await attribution(recordId)).toEqual({ user_id: memberId, performed_by: clientId, on_behalf_of: memberId });
  });

  it('a screen flow the agent starts and the member resumes herself: the resumed segment\'s write still names the agent\'s client beside her', async () => {
    const recordId = await created(async () => {
      const started = await agentAction('run_dlga_ask_make_note');
      expect(started.isError, started.raw).toBe(false);
      const runId = String(started.body?.result?.runId);
      const res = await stack.apiAs(memberSession, 'POST', `/automation/dlga_ask_make_note/runs/${runId}/resume`, { inputs: { comment: 'mine' } });
      const raw = await res.text();
      expect(res.status, raw).toBe(200);
      return { raw };
    });
    expect(await attribution(recordId)).toEqual({ user_id: memberId, performed_by: clientId, on_behalf_of: memberId });
  });

  it('CONTROL: an AI service account starting the same flow with its own key is recorded as the account, with no performer', async () => {
    expect(accountId).toMatch(/\S/);
    expect(accountId).not.toBe('undefined');
    expect(accountAnchorId).not.toBe('undefined');
    const recordId = await created(async () => {
      const res = await stack.api(`/actions/dlga_note/run_dlga_make_note/${accountAnchorId}`, {
        method: 'POST', headers: { 'x-api-key': accountKey, 'content-type': 'application/json' }, body: '{}',
      });
      const raw = await res.text();
      expect(res.status, raw).toBe(200);
      return { raw };
    });
    expect(await attribution(recordId)).toEqual({ user_id: accountId, performed_by: undefined, on_behalf_of: undefined });
  });

  it('CONTROL: the member starting the same flow herself is recorded as herself, with no performer', async () => {
    const recordId = await created(() => memberAction('run_dlga_make_note'));
    expect(await attribution(recordId)).toEqual({ user_id: memberId, performed_by: undefined, on_behalf_of: undefined });
  });

  it('CONTROL: the member\'s own direct create is recorded as herself, with no performer', async () => {
    const recordId = await created(async () => {
      const res = await stack.apiAs(memberSession, 'POST', '/data/dlga_note', { title: 'direct' });
      const raw = await res.text();
      expect(res.status, raw).toBe(201);
      return { raw };
    });
    expect(await attribution(recordId)).toEqual({ user_id: memberId, performed_by: undefined, on_behalf_of: undefined });
  });
});
