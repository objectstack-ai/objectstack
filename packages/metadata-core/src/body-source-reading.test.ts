// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#48423] `bodyHoldsRecords`: what the engine asks of a `before*` hook. The
 * masking and the receivers under it are pinned by the capability rule's tests
 * in `@objectstack/lint`, which judge with them.
 */

import { describe, expect, it } from 'vitest';
import { bodyHoldsRecords } from './body-source-reading.js';

describe('bodyHoldsRecords', () => {
  it.each([
    ['findOne', "await ctx.api.object('sale_order').findOne({ where: { id }, lockRows: true });"],
    ['find', "await ctx.api.object('sale_order').find({ lockRows: true, where: {} });"],
    ['an alias of ctx.api', "const { api } = ctx;\nawait api.object('sale_order').find({ lockRows: true });"],
    ['a local for the context', "var c = ctx;\nawait c.api.object('sale_order').find({ lockRows: true });"],
    ['a handle', "const orders = ctx.api.object('sale_order');\nawait orders.findOne({ lockRows: true });"],
    ['a shorthand', "const lockRows = true;\nawait ctx.api.object('sale_order').find({ where: {}, lockRows });"],
    ['options built elsewhere', "const q = { where: {}, lockRows: true };\nawait ctx.api.object('sale_order').find(q);"],
    ['an object that is no literal', 'await ctx.api.object(name).find({ lockRows: true });'],
  ])('finds %s', (_, source) => {
    expect(bodyHoldsRecords(source)).toBe(true);
  });

  it.each([
    ['a read that holds nothing', "await ctx.api.object('sale_order').find({ where: {} });"],
    ['lockRows: false', "await ctx.api.object('sale_order').find({ lockRows: false });"],
    ['a comment', "// lockRows: true\nawait ctx.api.object('sale_order').find({});"],
    ['a string', "ctx.log.info('lockRows: true');\nawait ctx.api.object('sale_order').find({});"],
    ['a field of that name', "await ctx.api.object('sale_order').find({ where: { open: ctx.input.lockRows } });"],
    ['no read', "await ctx.api.object('sale_order').update({ lockRows: true });"],
    ['an empty body', ''],
  ])('finds none in %s', (_, source) => {
    expect(bodyHoldsRecords(source)).toBe(false);
  });
});
