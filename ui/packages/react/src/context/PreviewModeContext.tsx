/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

import React from 'react';
import { HeldActions } from './HeldActions.js';
import { PreviewModeContext, usePreviewMode } from './previewModeFlag.js';

/**
 * PreviewModeContext — signals that the subtree is rendered inside a design /
 * metadata preview surface (the Studio canvas, a view/page preview pane) rather
 * than a live runtime route.
 *
 * Overlay form components (DrawerForm, ModalForm) consume this to render their
 * body inline instead of mounting a portalled modal Sheet/Dialog. A modal in a
 * preview escapes the canvas and locks the whole editor — Radix sets body
 * `pointer-events:none` and traps focus while open — which reads as a frozen UI.
 *
 * No action runs below it either (objectstack#46307): the subtree gets a runner
 * that refuses every action with one sentence (`HeldActions`), so a block draws
 * its buttons as on the page and needs no check of its own.
 *
 * Defaults to `false`, so live runtime usage (record pages, action modals,
 * the field/object designers) is completely unaffected.
 */
export const PreviewModeProvider = ({
  value = true,
  children,
}: {
  value?: boolean;
  children: React.ReactNode;
}) => (
  <PreviewModeContext.Provider value={value}>
    {value ? <HeldActions>{children}</HeldActions> : children}
  </PreviewModeContext.Provider>
);

export { PreviewModeContext, usePreviewMode };
