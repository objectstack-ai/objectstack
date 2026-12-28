// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { describe, it, expect } from 'vitest';
import { FlowSchema } from '@objectstack/spec/automation';
import { SELF_TRIGGERED_FLOW_TYPES, isElevatedSelfTriggered } from './self-triggered-flow.js';

describe('the flows no person may start by name (#42846)', () => {
    it('sorts every flow type of the spec: three run on their own trigger, two are entries', () => {
        const types = FlowSchema.shape.type.options;
        expect(types.filter((t) => SELF_TRIGGERED_FLOW_TYPES.has(t)).sort()).toEqual(['autolaunched', 'record_change', 'schedule']);
        expect(types.filter((t) => !SELF_TRIGGERED_FLOW_TYPES.has(t)).sort()).toEqual(['api', 'screen']);
    });

    it('is elevated AND self-triggered, never one of the two alone', () => {
        for (const type of FlowSchema.shape.type.options) {
            expect(isElevatedSelfTriggered({ type, runAs: 'system' })).toBe(SELF_TRIGGERED_FLOW_TYPES.has(type));
            expect(isElevatedSelfTriggered({ type, runAs: 'user' })).toBe(false);
            expect(isElevatedSelfTriggered({ type })).toBe(false);
        }
        expect(isElevatedSelfTriggered({ runAs: 'system' })).toBe(false);
    });
});
