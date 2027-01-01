// Copyright (c) 2027 ObjectStack. Licensed under the Apache-2.0 license.

import { describe, expect, it } from 'vitest';
import { composeStacks, defineStack } from '@objectstack/spec';
import { withBoundActionsOnObjects } from './artifact-bound-actions.js';

const act = (name: string, objectName?: string, order?: number) => ({ name, ...(objectName ? { objectName } : {}), ...(order === undefined ? {} : { order }) });

describe('[#47976] withBoundActionsOnObjects', () => {
    it('puts the missing actions on the object they name, by `order`, as copies, and changes nothing it is given', () => {
        const actions = [act('c', 'x', 3), act('a', 'x', 1), act('b', 'x', 1), act('headless'), act('far', 'elsewhere')];
        const artifact = { objects: [{ name: 'x', label: 'X' }, { name: 'y' }], actions };
        const before = structuredClone(artifact);
        const out = withBoundActionsOnObjects(artifact) as any;
        expect(out).toEqual({ objects: [{ name: 'x', label: 'X', actions: [actions[1], actions[2], actions[0]] }, { name: 'y' }], actions });
        expect(out.objects[0].actions[0]).not.toBe(actions[1]);
        expect(artifact).toEqual(before);
    });

    it("keeps the object's own list in its order, and adds only the names it lacks", () => {
        const out = withBoundActionsOnObjects({
            objects: [{ name: 'x', actions: [act('own', undefined, 9), { ...act('a', 'x'), label: 'as written' }] }],
            actions: [act('a', 'x'), act('b', 'x')],
        }) as any;
        expect(out.objects[0].actions).toEqual([act('own', undefined, 9), { ...act('a', 'x'), label: 'as written' }, act('b', 'x')]);
    });

    it('returns an artifact whose objects list every bound action as it is', () => {
        const artifact = { objects: [{ name: 'x', actions: [act('b', 'x'), act('a', 'x')] }], actions: [act('a', 'x'), act('b', 'x')] };
        expect(withBoundActionsOnObjects(artifact)).toBe(artifact);
        const none = { objects: [{ name: 'x' }] };
        expect(withBoundActionsOnObjects(none)).toBe(none);
    });

    it('reads each package body of a composed artifact by its own actions', () => {
        const pkg = (ns: string) => defineStack({
            manifest: { id: `com.example.${ns}`, namespace: ns, name: ns, version: '1.0.0', type: 'app' },
            objects: [{ name: `${ns}_x`, label: 'X', fields: { name: { type: 'text', label: 'Name' } } }],
            actions: [{ name: `${ns}_go`, label: 'Go', type: 'script', objectName: `${ns}_x`, body: { language: 'js', source: 'return 1;' } }],
        } as never, { strict: false });
        const full = composeStacks([pkg('aa'), pkg('bb')], { manifest: 'preserve' }) as any;
        expect(full.packages.map((entry: any) => entry.manifest.objects[0].actions.map((a: any) => a.name))).toEqual([['aa_go'], ['bb_go']]);
        expect(withBoundActionsOnObjects(full)).toBe(full);
        const once = structuredClone(full);
        for (const entry of once.packages) delete entry.manifest.objects[0].actions;
        expect(withBoundActionsOnObjects(once)).toEqual(full);
    });
});
