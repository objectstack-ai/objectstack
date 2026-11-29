import { describe, it, expect, vi } from 'vitest';
import { RestServer } from './rest-server';
describe('probe: user-work transfer sink with a userMessage row refusal', () => {
  it('reports the row failure', async () => {
    const rows = [{ id: 't1', owner_id: 'u_gone' }];
    const users = [{ id: 'u_gone', banned: true }, { id: 'u_next', banned: false }];
    const engine: any = {
      getConfigs: () => ({ ticket: { name: 'ticket', fields: { owner_id: { type: 'lookup', reference: 'sys_user' } } } }),
      count: vi.fn(async () => 1),
      find: vi.fn(async (o: string, q: any) => (o === 'sys_user' ? users : rows).filter((r: any) => Object.entries(q.where).every(([k, v]) => r[k] === v))),
      update: vi.fn(async () => { throw Object.assign(new Error('no'), { status: 409, code: 'RESOURCE_CONFLICT', userMessage: 'Phrase.' }); }),
    };
    const noop = vi.fn();
    const rest = new RestServer({ get: noop, post: noop, put: noop, delete: noop, patch: noop, use: noop, listen: noop, close: noop } as any,
      { getDiscovery: vi.fn().mockResolvedValue({ version: 'v0', routes: { data: '', metadata: '' } }), getMetaTypes: vi.fn().mockResolvedValue([]), getMetaItems: vi.fn().mockResolvedValue([]) } as any,
      { api: { requireAuth: false } } as any, undefined, undefined, undefined, undefined, async () => engine);
    vi.spyOn(rest as any, 'resolveExecCtx').mockResolvedValue({ userId: 'u_admin', tenantId: 'org_1' });
    rest.registerRoutes();
    const post = rest.getRoutes().find((r) => r.method === 'POST' && r.path === '/api/v1/security/users/:id/assigned-work/transfer')!;
    const res: any = { statusCode: 200 };
    res.status = (c: number) => { res.statusCode = c; return res; };
    res.json = (b: any) => { res.body = b; return res; };
    res.header = () => res;
    await post.handler({ method: 'POST', params: { id: 'u_gone' }, headers: {}, query: {}, body: { toUserId: 'u_next' } } as any, res);
    console.log('PROBE', res.statusCode, JSON.stringify(res.body));
    expect(res.statusCode).toBe(200);
  });
});
