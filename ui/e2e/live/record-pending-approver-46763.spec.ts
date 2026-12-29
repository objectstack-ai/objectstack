import { test, expect, type Page } from '@playwright/test';
import { memberRequestContext, signInMember } from './member';
import { writesRecordsOf } from './data-writes';

/**
 * objectstack#46763 — the record page of a member only a pending approval step
 * lets read the record, against the real server: it draws the record, a line
 * that says why, and the decision, and none of the controls the server refuses.
 *
 * The showcase has no such record, so the spec publishes its own package, as a
 * builder does: a private object with an action, files and comments, a detail
 * of it, the member's permission set, and a flow whose one step waits on the
 * member. Its records:
 *  1. one the member reads by the step alone. The premise is taken from the
 *     server (the read answers, the update is refused); then the page; then the
 *     decision, after which the page says the access has ended;
 *  2. CONTROL, one that waits on the member too and is shared with them: every
 *     control a share gives is there, so an absence above is not a selector that
 *     finds nothing. Delete is its owner's, so a third record, the member's own
 *     and waiting on them too, is the control for that one.
 */
const API = process.env.LIVE_API_URL || 'http://localhost:3000';

test.use({ viewport: { width: 1440, height: 900 } });

const button = (page: Page, name: RegExp) => page.getByRole('button', { name });
const DECISION = [/^(Approve|批准|通过)$/, /^(Reject|驳回|拒绝)$/];

/** What of the record's own controls the page offers now. */
async function offered(page: Page): Promise<string[]> {
  const names: string[] = [];
  const note = async (name: string, locator: ReturnType<Page['locator']>) => {
    if ((await locator.count()) > 0) names.push(name);
  };
  await expect(page.getByText('Oslo', { exact: true })).toBeVisible();
  await note('edit in place', button(page, /^(Click to edit|点击编辑)$/));
  await button(page, /^(More actions|更多操作)$/).first().click();
  const menu = page.getByRole('menu');
  await expect(menu.getByRole('menuitem', { name: /^(Share|分享)/ })).toBeVisible();
  const entry = (name: RegExp) => menu.getByRole('menuitem', { name });
  await note('action', entry(/^Pay out/));
  await note('edit', entry(/^(Edit|编辑)/));
  await note('duplicate', entry(/^(Duplicate|复制)/));
  await note('delete', entry(/^(Delete|删除)/));
  await page.keyboard.press('Escape');
  await expect(menu).toHaveCount(0);
  // The first related list is the tab the page opens on.
  await expect(page.getByRole('tabpanel', { name: /^Lines/ })).toBeVisible();
  await note('new line', button(page, /^(New|新建)$/));
  await note('import lines', button(page, /^(Import|导入)$/));
  await page.getByRole('tab', { name: /^(Attachments|附件)/ }).click();
  await expect(page.getByTestId('record-attachments-panel')).toBeVisible();
  await note('upload', page.getByTestId('record-attachments-panel').locator('input[type="file"]'));
  await expect(page.getByText(/^(No comments yet|还没有评论|暂无评论)/).first()).toBeVisible();
  await note('comment', page.getByPlaceholder(/^(Write a comment|写评论)/));
  return names;
}

test('a member only the approval step lets in gets the decision and no control the server refuses; one with a right of their own gets them all', async ({
  browser,
  request,
}) => {
  // One published package and three page loads, one of them cold.
  test.setTimeout(180_000);
  const ns = `e2epa${Date.now() % 1_000_000}`;
  const pkg = `com.e2e.${ns}`;
  const [CASE, LINE, SET, APP] = [`${ns}_case`, `${ns}_line`, `${ns}_member`, `${ns}_app`];
  const EVERY = { allowRead: true, allowCreate: true, allowEdit: true, allowDelete: true };
  const text = (label: string) => ({ type: 'text', label });
  const drafts: [string, string, Record<string, unknown>][] = [
    ['object', CASE, {
      label: 'Case', pluralLabel: 'Cases', sharingModel: 'private', enable: { files: true, feeds: true },
      fields: { name: text('Name'), city: text('City') },
      actions: [{ name: `${ns}_pay`, label: 'Pay out', type: 'api', target: '/api/v1/health', locations: ['record_page'] }],
    }],
    ['object', LINE, {
      label: 'Line', pluralLabel: 'Lines', sharingModel: 'controlled_by_parent',
      fields: { name: text('Name'), case_id: { type: 'master_detail', label: 'Case', reference: CASE, required: true } },
    }],
    ['permission', SET, { label: 'Member', objects: Object.fromEntries([CASE, LINE, 'sys_comment', 'sys_attachment', 'sys_file'].map((name) => [name, EVERY])) }],
    ['app', APP, { label: 'Pending approver', navigation: [{ id: 'nav_cases', type: 'object', objectName: CASE, label: 'Cases' }] }],
    ['flow', `${ns}_review`, {
      label: 'Review', type: 'autolaunched', status: 'active',
      nodes: [
        { id: 'start', type: 'start', label: 'On Create', config: { objectName: CASE, triggerType: 'record-after-create' } },
        // `signInMember` makes the member of a set at this address.
        { id: 'review', type: 'approval', label: 'Review', config: { approvers: [{ type: 'user', value: `live-e2e.${SET}@objectos.ai` }], behavior: 'first_response', lockRecord: false } },
        { id: 'approved', type: 'end', label: 'Approved' },
        { id: 'rejected', type: 'end', label: 'Rejected' },
      ],
      edges: [
        { id: 'e1', source: 'start', target: 'review' },
        { id: 'e2', source: 'review', target: 'approved', label: 'approve' },
        { id: 'e3', source: 'review', target: 'rejected', label: 'reject' },
      ],
    }],
  ];
  const post = async (path: string, data?: unknown) => {
    const res = await request.post(`${API}/api/v1${path}`, { data });
    expect(res.ok(), `POST ${path}: ${await res.text()}`).toBe(true);
    return res.json();
  };
  await post('/packages', { manifest: { id: pkg, name: `E2E pending approver ${ns}`, version: '0.1.0', type: 'app', namespace: ns } });
  for (const [type, name, body] of drafts) {
    const res = await request.put(`${API}/api/v1/meta/${type}/${name}?mode=draft&package=${pkg}`, { data: { name, ...body } });
    expect(res.ok(), `${type} ${name}: ${await res.text()}`).toBe(true);
  }
  await post(`/packages/${pkg}/publish-drafts`);
  const member = await signInMember(request, SET);
  const memberId = (await (await request.get(`${API}/api/v1/data/sys_user?filter=${encodeURIComponent(JSON.stringify({ email: member.email }))}`)).json()).records[0].id;
  const record = async (name: string) => {
    const { id } = await post(`/data/${CASE}`, { name, city: 'Oslo' });
    await post(`/data/${LINE}`, { name: 'First line', case_id: id });
    return String(id);
  };
  const stepOnly = await record('Step only');
  const shared = await record('Shared too');
  await post(`/data/${CASE}/${shared}/shares`, { recipientType: 'user', recipientId: memberId, accessLevel: 'edit' });

  let own = '';

  await test.step('premise: the server lets the member read the first record and refuses its update', async () => {
    const api = await memberRequestContext(member);
    try {
      const created = await api.post(`${API}/api/v1/data/${CASE}`, { data: { name: 'Their own', city: 'Oslo' } });
      expect(created.ok(), await created.text()).toBe(true);
      own = (await created.json()).id;
      expect((await api.get(`${API}/api/v1/data/${CASE}/${stepOnly}`)).status()).toBe(200);
      expect((await api.patch(`${API}/api/v1/data/${CASE}/${stepOnly}`, { data: { city: 'Bergen' } })).status()).toBe(403);
    } finally {
      await api.dispose();
    }
  });

  const context = await browser.newContext({
    storageState: member.storageState, baseURL: test.info().project.use.baseURL, viewport: { width: 1440, height: 900 },
  });
  try {
    const page = await context.newPage();
    const open = async (id: string) => {
      await page.goto(`/apps/${APP}/${CASE}/record/${id}?comments=1`);
      for (const name of DECISION) await expect(button(page, name)).toBeVisible({ timeout: 60_000 });
    };
    const line = page.getByTestId('record-read-basis-note');

    await test.step('a right of their own: nothing is hidden', async () => {
      const shareGives = ['edit in place', 'action', 'edit', 'duplicate', 'new line', 'import lines', 'upload', 'comment'];
      await open(shared);
      expect(await offered(page)).toEqual(shareGives);
      await expect(line).toHaveCount(0);
      await open(own);
      expect((await offered(page)).sort()).toEqual([...shareGives, 'delete'].sort());
      await expect(line).toHaveCount(0);
    });

    await test.step('the step alone: the decision, the line that says why, and none of the others', async () => {
      const writes: string[] = [];
      const writesCase = writesRecordsOf(CASE);
      page.on('request', (r) => { if (writesCase(r)) writes.push(`${r.method()} ${r.url()}`); });
      await open(stepOnly);
      await expect(line).toBeVisible();
      expect(await offered(page)).toEqual([]);
      expect(writes, 'the page sent no write of the record').toEqual([]);
    });

    await test.step('once decided, the page says the access has ended', async () => {
      await button(page, DECISION[0]).click();
      await page.getByRole('dialog').getByRole('button', { name: /^(Confirm|确认|确定)$/ }).click();
      await expect(page.getByTestId('record-access-ended')).toBeVisible();
    });
  } finally {
    await context.close();
    await request.delete(`${API}/api/v1/packages/${pkg}`);
  }
});
