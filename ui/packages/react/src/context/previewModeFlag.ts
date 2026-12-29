/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

import { createContext, useContext } from 'react';

/**
 * The flag behind `PreviewModeProvider`, in a file of its own because both
 * sides read it: the provider mounts a held action runner through
 * `ActionContext`, and `ActionContext` asks whether it is in a preview.
 * What the flag means is stated in `PreviewModeContext`.
 */
export const PreviewModeContext = createContext<boolean>(false);

/** True when rendering inside a design / preview surface. Safe outside a provider. */
export const usePreviewMode = (): boolean => useContext(PreviewModeContext);
