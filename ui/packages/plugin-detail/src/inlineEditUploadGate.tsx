/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * The upload gate of an inline-edit session (objectstack#44729).
 *
 * A file field's value becomes its file id only when the upload settles, so a
 * save before that writes the record without the file. The inputs and the save
 * of a session are siblings under its `InlineEditProvider`, so the host of the
 * session mounts this inside that provider, around both: the upload widgets
 * report in, and every save of the session reads the one gate and refuses
 * while it is `uploading`.
 *
 * A host that opens a session mounts it. Without it the uploads report
 * nowhere and nothing holds the save.
 */

import * as React from 'react';
import { UploadGateProvider, useUploadGate, type UploadGate } from '@object-ui/fields';

const InlineEditUploadGateContext = React.createContext<UploadGate | null>(null);

export function InlineEditUploadGateProvider({ children }: { children: React.ReactNode }): React.ReactElement {
  const gate = useUploadGate();
  return (
    <InlineEditUploadGateContext.Provider value={gate}>
      <UploadGateProvider gate={gate}>{children}</UploadGateProvider>
    </InlineEditUploadGateContext.Provider>
  );
}

/** The gate of the session around the caller, or `null` where its host mounts none. */
export function useInlineEditUploadGate(): UploadGate | null {
  return React.useContext(InlineEditUploadGateContext);
}
