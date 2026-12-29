/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * useNavTargetIcon — the console's answer to "which icon does the object this
 * navigation entry opens declare?", for `object` entries that name no `icon`,
 * as a {@link NavTargetIconResolver}.
 *
 * It reads the object by name from the metadata cache the shell already holds
 * (`readObjectsByName`, the same read `useNavTargetLabel({ byName: true })`
 * makes for the entry's text), so the sidebar loads no extra list for it. An
 * object with no `icon`, or one not loaded yet, answers `undefined` and the
 * row keeps the renderer's generic icon.
 *
 * That read is live (the provider's object scopes are refs), and the sidebar's
 * memoised rows compare the previous resolver with the new one by what each
 * answers when the comparison runs. So, like `useNavTargetLabel`
 * (objectstack#38835), each resolver keeps the first answer it gives for an
 * object and gives it again: the previous resolver answers what its render
 * drew, and a landing, which makes a new resolver, is a change the row sees.
 * A changed object icon shows once the metadata changes. The same holds for
 * {@link useNavTargetColor}.
 */

import { useMemo } from 'react';
import type { NavIconTarget, NavTargetColorResolver, NavTargetIconResolver } from '@object-ui/layout';
import { useMetadata } from '../providers/MetadataProvider.js';
import { readObjectsByName } from './useObjectPresence.js';
import { answeringOnce } from './useNavTargetLabel.js';

/** One key per object a resolver is asked about. */
const objectKey = (target: NavIconTarget): string => `${target.kind}/${target.objectName}`;

export function useNavTargetIcon(): NavTargetIconResolver {
  const metadata = useMetadata();
  return useMemo<NavTargetIconResolver>(
    () => answeringOnce(objectKey, (target: NavIconTarget) => {
      if (target.kind !== 'object') return undefined;
      const def = readObjectsByName(metadata, [target.objectName]).find(
        (item): item is { name: string; icon?: unknown } =>
          !!item && typeof item === 'object' && (item as { name?: unknown }).name === target.objectName,
      );
      return typeof def?.icon === 'string' && def.icon.trim() !== '' ? def.icon : undefined;
    }),
    [metadata],
  );
}

/**
 * useNavTargetColor — the same read for the object's palette `color`
 * (objectstack#35985), as a {@link NavTargetColorResolver}: the colour of the
 * tile an `object` entry is drawn on. An object with no `color`, or one not
 * loaded yet, answers `undefined` and the tile is the neutral gray. Each
 * resolver keeps its first answer per object, as {@link useNavTargetIcon} does.
 */
export function useNavTargetColor(): NavTargetColorResolver {
  const metadata = useMetadata();
  return useMemo<NavTargetColorResolver>(
    () => answeringOnce(objectKey, (target: NavIconTarget) => {
      if (target.kind !== 'object') return undefined;
      const def = readObjectsByName(metadata, [target.objectName]).find(
        (item): item is { name: string; color?: unknown } =>
          !!item && typeof item === 'object' && (item as { name?: unknown }).name === target.objectName,
      );
      return typeof def?.color === 'string' && def.color !== '' ? def.color : undefined;
    }),
    [metadata],
  );
}
