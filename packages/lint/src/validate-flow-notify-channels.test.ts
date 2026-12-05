// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#38174, ruling 6810493176 letter B] One predicate judges a `notify` node's
 * channels on both flow write doors: `/automation` (runtime) and the metadata
 * door's runtime publish gate (this rule). The rule judges only against a
 * roster its caller hands in once the boot has settled; with none it judges
 * nothing.
 *
 * Ablation: making `unregisteredNotifyChannels` return `[]` turns the refused
 * cases RED and leaves the controls GREEN.
 */

import { describe, it, expect } from 'vitest';
import {
    FLOW_NOTIFY_CHANNEL_UNREGISTERED,
    notifyChannelEntries,
    unregisteredNotifyChannels,
    validateFlowNotifyChannels,
} from './validate-flow-notify-channels.js';

const KNOWN = ['email', 'inbox', 'push', 'sms'];

const flow = (channels: unknown, extraNodes: unknown[] = []) => ({
    name: 'notify_probe',
    label: 'Notify probe',
    type: 'autolaunched',
    nodes: [
        { id: 'start', type: 'start', label: 'Start' },
        { id: 'tell', type: 'notify', label: 'Tell', config: { channels } },
        ...extraNodes,
        { id: 'end', type: 'end', label: 'End' },
    ],
    edges: [],
});

describe('notifyChannelEntries reads channels the way the executor does', () => {
    it('a string, a list, trimmed, blanks and nulls dropped; absent names none', () => {
        expect(notifyChannelEntries(' email ')).toEqual([{ channel: 'email', at: [] }]);
        expect(notifyChannelEntries(['sms', ' ', null, ' push'])).toEqual([
            { channel: 'sms', at: [0] },
            { channel: 'push', at: [3] },
        ]);
        expect(notifyChannelEntries(undefined)).toEqual([]);
        expect(notifyChannelEntries('')).toEqual([]);
    });
});

describe('unregisteredNotifyChannels', () => {
    it('names an unknown channel with its node, field path and nearest known name', () => {
        const [hit, ...rest] = unregisteredNotifyChannels(flow(['email', 'smss']), KNOWN);
        expect(rest).toEqual([]);
        expect(hit).toMatchObject({ nodeId: 'tell', channel: 'smss', field: 'nodes.1.config.channels.1', near: 'sms' });
        expect(hit.line).toContain("names channel 'smss'");
        expect(hit.line).toContain("did you mean 'sms'?");
    });

    it('CONTROL — every channel known: nothing', () => {
        expect(unregisteredNotifyChannels(flow(['email', 'sms']), KNOWN)).toEqual([]);
        expect(unregisteredNotifyChannels(flow(undefined), KNOWN)).toEqual([]);
    });

    it('judges non-notify nodes not at all', () => {
        const f = { ...flow('email'), nodes: [{ id: 'x', type: 'assignment', config: { channels: ['nope'] } }] };
        expect(unregisteredNotifyChannels(f, KNOWN)).toEqual([]);
    });
});

describe('validateFlowNotifyChannels (the metadata door\'s runtime gate rule)', () => {
    it('flags an unknown channel against a settled roster', () => {
        const findings = validateFlowNotifyChannels({ flows: [flow('smss')] }, new Set(KNOWN));
        expect(findings).toHaveLength(1);
        expect(findings[0]).toMatchObject({
            severity: 'error',
            rule: FLOW_NOTIFY_CHANNEL_UNREGISTERED,
            where: "flow 'notify_probe' · node 'tell'",
            path: 'flows[0].nodes.1.config.channels',
        });
        expect(findings[0].hint).toContain('email, inbox, push, sms');
    });

    it('an empty roster refuses every named channel, with the install hint', () => {
        const findings = validateFlowNotifyChannels({ flows: [flow('email')] }, new Set());
        expect(findings).toHaveLength(1);
        expect(findings[0].hint).toContain('registers no channel');
    });

    it('CONTROL — no roster (the boot has not settled, or a CLI stack): judges nothing', () => {
        expect(validateFlowNotifyChannels({ flows: [flow('smss')] }, undefined)).toEqual([]);
    });

    it('CONTROL — a known channel: nothing', () => {
        expect(validateFlowNotifyChannels({ flows: [flow(['email', 'push'])] }, new Set(KNOWN))).toEqual([]);
    });
});
