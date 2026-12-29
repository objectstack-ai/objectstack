// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The names a remote column gets here, as the Console's sync wizard has to
 * repeat them (objectstack#46593). A table's key is saved as `id`, and the
 * wizard gives it its own name back on the synced object. It cannot load this
 * package, so it has a copy of the rule, and its `syncWizardModel.test.ts` pins
 * the same pairs. Change both rules and both lists together.
 */
import { describe, expect, it } from 'vitest';
import { remoteColumnNames, toFieldName } from '../remote-names.js';

describe('the field name of one remote column', () => {
  it.each([
    ['order_no', 'order_no'], ['OrderNo', 'order_no'], ['ORDER_NO', 'order_no'], ['customerID', 'customer_id'], ['ERPCode', 'erp_code'],
    ['Order No', 'order_no'], ['order-no', 'order_no'], ['1st_no', '_1st_no'], ['2024 No', '_2024_no'], ['_key', '_key'], ['_Key', 'key'],
    ['order__no', 'order__no'], ['Order__No', 'order_no'], ['no_', 'no_'], [`k${'_long'.repeat(16)}`, `k${'_long'.repeat(16)}`],
    [`K${'Long'.repeat(20)}`, `k${'_long'.repeat(20)}`], ['Größe', 'gr_e'], ['订单编号', 'dingdan_bianhao'], ['订单No', 'dingdan_no'],
    ['1号订单', 'n_1_hao_dingdan'], ['ＫＥＹ', 'key'], ['订单编号'.repeat(12), Array(4).fill('dingdan_bianhao').join('_')],
  ])('%s is %s', async (remote, name) => {
    expect((await remoteColumnNames([remote])).get(remote)?.name ?? toFieldName(remote)).toBe(name);
  });
});
