// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { MetaItemSavesUndo } from '@objectstack/metadata-protocol';

/**
 * [#44074] A pair install asks the save door's judge about every item, and
 * saves through saves it can take back. Both read the real protocol, which a
 * suite whose protocol is a set of fake doors does not have: in one, every
 * item is accepted, and a save is the fake door's own. Mock
 * `@objectstack/metadata-protocol` with these over the original.
 */
export const standInPairDoors = {
    judgeMetaItemSave: async () => ({ accepted: true as const }),
    undoableMetaItemSaves: (protocol: { saveMetaItem(request: unknown): Promise<unknown> }) => ({
        save: protocol.saveMetaItem.bind(protocol),
        keptItems: async () => [],
        addedByOthers: async () => [],
        afterPackageDeleted: async () => [],
        undo: async (): Promise<MetaItemSavesUndo> => ({ restored: [], removed: [], notUndone: [], leftBehind: [] }),
    }),
};
