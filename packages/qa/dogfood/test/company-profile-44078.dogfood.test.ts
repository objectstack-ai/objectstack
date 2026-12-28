// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// [#44078] The company profile on `sys_business_unit` (legal name, tax number,
// address, bank and account, logo), over HTTP on a real showcase boot.
//
// Two halves:
//
//  - WHO READS AND WHO EDITS IT, the bank account in particular. Ruled:
//    「公司内部人都能看,只有管理员能改」. Every internal member reads the whole
//    value, unmasked, and is refused an edit; an organization administrator
//    edits it; an external member reads no unit at all.
//  - ITS FIRST READER (ADR-0049): the showcase invoice print page. The invoice
//    names its seller (`seller_company`) and reads that company's profile
//    through the lookup, so the page prints the company the document names.
//    Two sellers, so a page that printed one fixed company would fail. The
//    member who prints the invoice gets the bank account too: the read is as
//    the caller, and a masked account would print as nothing.
//
// The page's blocks are read from the page declaration, so a field the page
// stops printing fails here and not only on paper.

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { VerifyStack } from '@objectstack/verify';
import showcaseStack from '@objectstack/example-showcase';
import { bootShowcase } from './showcase-boot.js';

const SYS = { isSystem: true } as const;
const UNIT = 'sys_business_unit';
const INVOICE = 'showcase_invoice';
const DOMAIN = 'company-profile-44078.verify.test';

type Row = Record<string, any>;

const HQ = {
  legal_name: 'Harbour Holdings Limited',
  tax_id: 'TAX-HQ-0001',
  registered_address: '1 Harbour Road\nShanghai',
  bank_name: 'First Example Bank',
  bank_account: '6222021234567890123',
};
const SOUTH = {
  legal_name: '华南示例有限公司',
  tax_id: 'TAX-SOUTH-0002',
  registered_address: '深圳市示例路 2 号',
  bank_name: '示例银行深圳分行',
  bank_account: '6222029876543210987',
};
/** What the invoice reads for a seller, by the invoice's own field names. */
const sellerOf = (profile: typeof HQ) => ({
  seller_legal_name: profile.legal_name,
  seller_tax_id: profile.tax_id,
  seller_address: profile.registered_address,
  seller_bank_name: profile.bank_name,
  seller_bank_account: profile.bank_account,
});

describe('[#44078] the company profile over HTTP', () => {
  let stack: VerifyStack;
  let ql: any;
  /** The rows belong to the fixture's organization, not to the one the boot seeds. */
  let SYS_ORG: { isSystem: true; tenantId: string };
  const token: Record<string, string> = {};
  const id: Record<string, string> = {};

  const recordOf = async (who: string, object: string, recordId: string): Promise<{ status: number; row?: Row; code?: string }> => {
    const res = await stack.apiAs(token[who], 'GET', `/data/${object}/${recordId}`);
    const body = (await res.json()) as any;
    return { status: res.status, row: body?.record ?? body?.data?.record ?? body?.data, code: body?.error?.code ?? body?.code };
  };
  const patchAccount = async (who: string, account: string) => {
    const res = await stack.apiAs(token[who], 'PATCH', `/data/${UNIT}/${id.south}`, { bank_account: account });
    const body = (await res.json()) as any;
    return { status: res.status, code: body?.error?.code ?? body?.code };
  };
  const storedAccount = async () => (await ql.findOne(UNIT, { where: { id: id.south }, context: SYS }))?.bank_account;

  beforeAll(async () => {
    stack = await bootShowcase({ companies: 'any-number' });
    ql = await stack.kernel.getServiceAsync<any>('objectql');
    const org = await ql.insert('sys_organization', { name: 'Profile Fixture', slug: 'profile-44078' }, { context: SYS });
    const organization_id = String(org.id);
    SYS_ORG = { ...SYS, tenantId: organization_id };

    for (const [who, role] of [['admin', 'admin'], ['member', 'member'], ['external', 'external']] as const) {
      const email = `${who}@${DOMAIN}`;
      token[who] = await stack.signUp(email, 'Profile!Pass123', `Profile ${who}`);
      const user = await ql.findOne('sys_user', { where: { email }, context: SYS });
      id[who] = String(user.id);
      const membership = await ql.findOne('sys_member', { where: { user_id: id[who] }, context: SYS });
      if (membership) await ql.update('sys_member', { id: membership.id, organization_id, role }, { context: SYS });
      else await ql.insert('sys_member', { user_id: id[who], organization_id, role }, { context: SYS });
      const sessions = await ql.find('sys_session', { where: { user_id: id[who] }, context: SYS });
      for (const s of sessions) await ql.update('sys_session', { id: s.id, active_organization_id: organization_id }, { context: SYS });
    }

    const unit = async (data: Row) => String((await ql.insert(UNIT, { active: true, organization_id, ...data }, { context: SYS_ORG })).id);
    id.hq = await unit({ name: 'Harbour', code: 'P-HQ', kind: 'company', ...HQ });
    id.south = await unit({ name: 'Harbour South', code: 'P-SOUTH', kind: 'company', parent_business_unit_id: id.hq, ...SOUTH });
    id.bare = await unit({ name: 'Harbour West', code: 'P-WEST', kind: 'company', parent_business_unit_id: id.hq });

    const account = String((await ql.insert('showcase_account', { name: 'Profile Buyer', status: 'active' }, { context: SYS_ORG })).id);
    const invoice = async (name: string, seller_company?: string, owner: 'member' | 'external' = 'member') =>
      String((await ql.insert(INVOICE, { name, account, status: 'draft', owner: `${owner}@${DOMAIN}`, created_by: id[owner], ...(seller_company ? { seller_company } : {}) }, { context: SYS_ORG })).id);
    id.invHq = await invoice('P-INV-HQ', id.hq);
    id.invSouth = await invoice('P-INV-SOUTH', id.south);
    id.invBare = await invoice('P-INV-WEST', id.bare);
    id.invNone = await invoice('P-INV-NONE');
    id.invExternal = await invoice('P-INV-EXTERNAL', id.south, 'external');
  }, 180_000);

  afterAll(async () => {
    await stack?.stop();
  });

  describe('who reads and who edits the bank account', () => {
    it('an internal member reads the whole profile, the account unmasked', async () => {
      const read = await recordOf('member', UNIT, id.south);
      expect(read.status).toBe(200);
      expect(read.row).toMatchObject(SOUTH);
    });

    it('an internal member is refused an edit: 403 PERMISSION_DENIED, nothing changed', async () => {
      expect(await patchAccount('member', '1')).toEqual({ status: 403, code: 'PERMISSION_DENIED' });
      expect(await storedAccount()).toBe(SOUTH.bank_account);
    });

    it('an external member reads no company: 403 PERMISSION_DENIED', async () => {
      const read = await recordOf('external', UNIT, id.south);
      expect({ status: read.status, code: read.code }).toEqual({ status: 403, code: 'PERMISSION_DENIED' });
      expect(await patchAccount('external', '1')).toEqual({ status: 403, code: 'PERMISSION_DENIED' });
      expect(await storedAccount()).toBe(SOUTH.bank_account);
    });

    it('an organization administrator edits it', async () => {
      expect((await patchAccount('admin', '6222020000000000001')).status).toBe(200);
      expect(await storedAccount()).toBe('6222020000000000001');
      expect((await patchAccount('admin', SOUTH.bank_account)).status).toBe(200);
      expect(await storedAccount()).toBe(SOUTH.bank_account);
    });
  });

  describe('the invoice print page reads the profile of the company the invoice names', () => {
    // Reading invoices is the showcase's own grant. Granted here and not above,
    // so the bank account cases judge a member who holds the baseline only.
    beforeAll(async () => {
      for (const who of ['member', 'external']) {
        await ql.insert('sys_user_permission_set', { user_id: id[who], permission_set: 'showcase_contributor' }, { context: SYS_ORG });
      }
    });

    it('the member who opens the invoice reads the named company, and another invoice reads another', async () => {
      const south = await recordOf('member', INVOICE, id.invSouth);
      expect(south.status).toBe(200);
      expect(south.row).toMatchObject(sellerOf(SOUTH));
      expect((await recordOf('member', INVOICE, id.invHq)).row).toMatchObject(sellerOf(HQ));
    });

    it('a company with no legal name prints its unit name, and its blanks stay blank', async () => {
      const { row } = await recordOf('member', INVOICE, id.invBare);
      expect(row?.seller_legal_name).toBe('Harbour West');
      for (const blank of ['seller_tax_id', 'seller_address', 'seller_bank_name', 'seller_bank_account']) expect(row?.[blank] ?? null, blank).toBeNull();
    });

    it('an invoice that names no company reads no seller', async () => {
      const { status, row } = await recordOf('member', INVOICE, id.invNone);
      expect(status).toBe(200);
      for (const field of Object.keys(sellerOf(HQ))) expect(row?.[field] ?? null, field).toBeNull();
    });

    it('an external member who may read the invoice reads no seller on it', async () => {
      const { status, row } = await recordOf('external', INVOICE, id.invExternal);
      expect(status).toBe(200);
      expect(row?.name).toBe('P-INV-EXTERNAL');
      for (const field of Object.keys(sellerOf(SOUTH))) expect(row?.[field] ?? null, field).toBeNull();
    });

    it('the page prints every one of those fields, and no company name written into it', () => {
      const page = ((showcaseStack as any).pages as Row[]).find((p) => p.name === 'showcase_invoice_document')!;
      const blocks = page.regions.flatMap((r: any) => r.components) as Row[];
      const printed = blocks
        .filter((b) => b.type === 'record:details')
        .flatMap((b) => b.properties.sections)
        .flatMap((s: Row) => s.fields);
      expect(printed).toEqual(expect.arrayContaining(Object.keys(sellerOf(HQ))));
      const header = page.regions.find((r: any) => r.name === 'header').components as Row[];
      expect(header.find((b) => b.type === 'element:text')?.properties.content).toBe('${record.seller_legal_name}');
      expect(header.find((b) => b.type === 'element:image')?.properties.src).toContain('record.seller_company.logo');
      expect(JSON.stringify(page)).not.toMatch(/Ltd|有限公司/);
    });
  });
});
