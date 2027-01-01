// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * A declared rename in the save door's destructive-change question: a removal
 * the driver will carry is no finding, one it will not carry says why, and an
 * undeclared one says how to declare it. The plan is the driver's, so a double
 * answers it here; the real column rename behind the real door is
 * `packages/qa/dogfood/test/meta-object-declared-rename.dogfood.test.ts`.
 */
import { describe, expect, it, vi } from 'vitest';
import { declaredRenamesOf } from './protocol-destructive-renames.js';
import { detectDestructiveObjectChanges } from './protocol-write-face.js';

type Fields = Record<string, Record<string, unknown>>;
const REMOVED = "Field 'old' removed — existing data in this column will become inaccessible.";

const engineOf = (plan: unknown, limit: string | null = null) => {
    const planDeclaredRenames = vi.fn(async () => {
        if (plan instanceof Error) throw plan;
        return plan;
    });
    return { planDeclaredRenames, engine: { getDriverForObject: () => ({ declaredRenameLimit: () => limit, planDeclaredRenames }) } };
};
const carry = { carries: [{ table: 'req', from: 'old', to: 'new' }], refusals: [] };

async function findings(engine: unknown, before: Fields, after: Fields) {
    const prev = { name: 'req', fields: before };
    const next = { name: 'req', fields: after };
    const renames = await declaredRenamesOf(engine as never, 'req', prev, next);
    return renames.explain(detectDestructiveObjectChanges(renames.prev, next)).map(({ code, field, message }) => ({ code, field, message }));
}

describe('declaredRenamesOf', () => {
    const before: Fields = { name: { type: 'text' }, old: { type: 'text' } };
    const renamed = (over: Record<string, unknown> = {}): Fields => ({ name: { type: 'text' }, new: { type: 'text', renamedFrom: ['old'], ...over } });

    it('takes a removal the driver carries as no loss, and asks it with the fields as saved', async () => {
        const { engine, planDeclaredRenames } = engineOf(carry);
        expect(await findings(engine, before, renamed())).toEqual([]);
        expect(planDeclaredRenames).toHaveBeenCalledWith('req', { fields: renamed() });
    });

    it('still finds what the carried values meet: another type, and required with no default', async () => {
        const { engine } = engineOf(carry);
        expect(await findings(engine, before, renamed({ type: 'number', required: true }))).toEqual([
            expect.objectContaining({ code: 'field_type_change', field: 'new' }),
            expect.objectContaining({ code: 'field_required_no_default', field: 'new' }),
        ]);
    });

    it('keeps another removal of the same save', async () => {
        const { engine } = engineOf(carry);
        expect(await findings(engine, { ...before, other: { type: 'text' } }, renamed())).toEqual([
            { code: 'field_removed', field: 'other', message: "Field 'other' removed — existing data in this column will become inaccessible." },
        ]);
    });

    it('keeps a removal the driver refuses to carry, and gives its reason', async () => {
        const { engine } = engineOf({ carries: [], refusals: [{ field: 'new', from: ['old'], message: 'both columns exist.' }] });
        expect(await findings(engine, before, renamed())).toEqual([
            { code: 'field_removed', field: 'old', message: `${REMOVED} Its declared rename cannot be carried out: both columns exist.` },
        ]);
    });

    it('says how to declare a rename when a new stored field stands beside a removed one', async () => {
        const { engine, planDeclaredRenames } = engineOf(carry);
        expect(await findings(engine, before, { name: { type: 'text' }, new: { type: 'text' } })).toEqual([
            { code: 'field_removed', field: 'old', message: `${REMOVED} If 'new' is its new name, declare \`renamedFrom: ['old']\` on that field, and the values move with it.` },
        ]);
        expect(planDeclaredRenames).not.toHaveBeenCalled();
        const [several] = await findings(engine, before, { name: { type: 'text' }, a: { type: 'text' }, b: { type: 'text' }, total: { type: 'formula' } });
        expect(several?.message).toContain("If one of 'a', 'b' is its new name");
    });

    it.each([
        ['has no driver', {}],
        ['has a driver that plans no renames', { getDriverForObject: () => ({}) }],
        ['has a driver that renames no column', engineOf(carry, 'renames nothing').engine],
    ])('leaves the removal as it was where the engine %s', async (_name, engine) => {
        expect(await findings(engine, before, renamed())).toEqual([{ code: 'field_removed', field: 'old', message: REMOVED }]);
    });

    it('leaves the removal as it was, with a warning, when the plan fails', async () => {
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
        expect(await findings(engineOf(new Error('no table')).engine, before, renamed())).toEqual([{ code: 'field_removed', field: 'old', message: REMOVED }]);
        expect(warn).toHaveBeenCalledWith(expect.stringContaining('no table'));
        warn.mockRestore();
    });

    it('follows a renamed currency code field from the amount that points at it', async () => {
        const amount = (currencyField: string) => ({ type: 'currency', currencyConfig: { currencyMode: 'record', currencyField } });
        const { engine } = engineOf(carry);
        expect(await findings(engine, { ...before, amount: amount('old') }, { ...renamed(), amount: amount('new') })).toEqual([]);
        expect(await findings(engine, { ...before, amount: amount('name') }, { ...renamed(), amount: amount('new') }))
            .toEqual([expect.objectContaining({ field: 'amount' })]);
    });
});
