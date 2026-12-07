// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * A write `strictReadonlyWrites` refused (`ERR_READONLY_FIELD_REJECTED`,
 * `@objectstack/objectql`'s `ReadonlyFieldRejectedError`) is classified by its
 * code: `403 FIELD_NOT_ACCESSIBLE`, the answer the two doors that pass the
 * flag already give it (the record-file door and the change-owner verb), and
 * never the unknown-object text heuristic's `404 OBJECT_NOT_FOUND`.
 *
 * Before the arm, the engine's message (`Update on 'OBJECT' was REFUSED: … are
 * read-only … NOTHING was written …`) quotes the object and says `not`, so the
 * heuristic told the caller the object was not registered.
 *
 * Controls: a genuine unknown object keeps its 404, and the same refusal text
 * thrown WITHOUT the code is not answered as the refusal (the arm reads the
 * code, never the text), and a sandboxed body throwing the code keeps the
 * unwrap door's answer.
 */

import { describe, it, expect } from 'vitest';
import { mapDataError } from './data-error-classification.js';

/** The engine's refusal as it reaches a door: code, object, fields, and its own developer sentence. */
function strictRefusal(object: string, fields: string[], withCode = true): any {
    const err: any = new Error(
        `Update on '${object}' was REFUSED: ${fields.length} caller-supplied field(s) (${fields.join(', ')}) `
        + 'are read-only and would have been stripped, and this write passed options.strictReadonlyWrites '
        + '— so NOTHING was written, including the fields that would have survived.',
    );
    err.name = 'ReadonlyFieldRejectedError';
    if (withCode) err.code = 'ERR_READONLY_FIELD_REJECTED';
    err.object = object;
    err.fields = fields;
    err.drops = [{ object, fields, reason: 'readonly' }];
    return err;
}

describe('a strict readonly refusal is classified by its code', () => {
    it('answers 403 FIELD_NOT_ACCESSIBLE, not 404 OBJECT_NOT_FOUND', () => {
        const wire = mapDataError(strictRefusal('account', ['status']), 'account');
        expect({ status: wire.status, code: wire.body.code, object: wire.body.object })
            .toEqual({ status: 403, code: 'FIELD_NOT_ACCESSIBLE', object: 'account' });
    });

    it('answers the same with no route object, the object read off the refusal', () => {
        const wire = mapDataError(strictRefusal('account', ['status', 'owner_id']), undefined);
        expect({ status: wire.status, code: wire.body.code, object: wire.body.object })
            .toEqual({ status: 403, code: 'FIELD_NOT_ACCESSIBLE', object: 'account' });
    });

    it('control: a genuine unknown object keeps its 404', () => {
        const err: any = new Error("Unknown object 'nope'");
        const wire = mapDataError(err, 'nope');
        expect({ status: wire.status, code: wire.body.code }).toEqual({ status: 404, code: 'OBJECT_NOT_FOUND' });
    });

    it('control: the same text without the code is not read as the refusal', () => {
        const wire = mapDataError(strictRefusal('account', ['status'], false), 'account');
        expect(wire.body.code).not.toBe('FIELD_NOT_ACCESSIBLE');
    });

    it('control: a sandboxed body throwing the code keeps the unwrap door, not this arm', () => {
        const err: any = new Error("hook 'guard' threw: Error: status is locked");
        err.name = 'SandboxError';
        err.innerMessage = 'status is locked';
        err.code = 'ERR_READONLY_FIELD_REJECTED';
        err.status = 422;
        err.object = 'account';
        err.fields = ['status'];
        const wire = mapDataError(err, 'account');
        expect(wire.body.code).not.toBe('FIELD_NOT_ACCESSIBLE');
        expect(wire.body.error).not.toContain('read-only, so nothing was written');
    });
});
