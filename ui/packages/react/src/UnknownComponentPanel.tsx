/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 *
 * What a node of a type nothing registers draws (objectstack#43572). It has two
 * readers, and they are told different things:
 *
 *  - The person who BUILDS the page gets the details: the type, the spelling
 *    that would have resolved, a failed plugin load and the node's JSON. That
 *    is every design and preview surface ({@link usePreviewMode}) and any
 *    development build.
 *  - The person who USES the page gets one sentence: this part can't be shown.
 *    No type, no JSON, no alert. Nothing they can do follows from those, and a
 *    block another person mistyped is not an error of theirs.
 *
 * It mounts only on the miss, so only it subscribes to the language (the reason
 * `ElementApiDataSourcePanel` gives). Each inline `defaultValue` is the `en`
 * pack's value (`pnpm check:i18n-keys`).
 */

import * as React from 'react';
import { ERROR_CODES } from '@object-ui/core';
import { useObjectTranslation } from '@object-ui/i18n';
import { usePreviewMode } from './context/PreviewModeContext.js';

/**
 * Declared for THIS module only: the package carries no node typings. Spelled
 * as the literal `process.env.NODE_ENV` because that is the token a bundler
 * replaces with the build's own value.
 */
declare const process: { env: { NODE_ENV?: string } };

/** Is this a development build? With no `process` and no bundler to ask, no: a browser user is the safer reading. */
function isDevelopmentBuild(): boolean {
  try {
    return process.env.NODE_ENV !== 'production';
  } catch {
    return false;
  }
}

export interface UnknownComponentPanelProps {
  /** The node, its expressions evaluated. */
  schema: { type?: unknown };
  /** The registered spelling that differs by case alone, when there is one. */
  caseSuggestion?: string;
  /** Why the plugin that registers the type did not load. */
  loadError?: Error | null;
}

export function UnknownComponentPanel(props: UnknownComponentPanelProps): React.ReactElement {
  const designing = usePreviewMode();
  return designing || isDevelopmentBuild() ? <BuilderView {...props} /> : <UserView />;
}

function UserView(): React.ReactElement {
  const { t } = useObjectTranslation();
  return (
    <p
      role="note"
      data-testid="component-unavailable"
      className="my-2 rounded-md border bg-muted/40 px-4 py-3 text-sm text-muted-foreground"
    >
      {t('element.component.unavailable', { defaultValue: 'This part of the page can’t be shown.' })}
    </p>
  );
}

/** Stands where a bold name goes, so each language places it in its own sentence. */
const NAME_SLOT = ['\uE000', '\uE001'] as const;

function BuilderView({ schema, caseSuggestion, loadError }: UnknownComponentPanelProps): React.ReactElement {
  const { t } = useObjectTranslation();
  const names = [schema.type as React.ReactNode, caseSuggestion];
  const sentence =
    caseSuggestion === undefined
      ? t('element.component.unknownType', { defaultValue: 'Unknown component type: {{type}}', type: NAME_SLOT[0] })
      : t('element.component.unknownTypeSuggestion', {
          defaultValue: "Unknown component type: {{type}} — did you mean '{{suggestion}}'?",
          type: NAME_SLOT[0],
          suggestion: NAME_SLOT[1],
        });
  return (
    <div
      className="my-2 rounded border border-destructive/40 bg-danger-subtle p-4 text-danger-subtle-foreground"
      role="alert"
    >
      <p className="font-medium">
        {sentence.split(/([\uE000\uE001])/u).map((part, i) => {
          const at = (NAME_SLOT as readonly string[]).indexOf(part);
          return at === -1 ? part : <strong key={i}>{names[at]}</strong>;
        })}
      </p>
      {loadError && (
        <p className="text-xs mt-1">
          {t('element.component.pluginLoadFailed', {
            defaultValue: 'Failed to load plugin: {{message}}',
            message: loadError.message,
          })}
        </p>
      )}
      {/* About registering a component in code, so for the developer alone. */}
      {isDevelopmentBuild() && (
        <p className="text-xs mt-1">💡 {ERROR_CODES['OBJUI-001'].suggestion} (OBJUI-001)</p>
      )}
      <pre dir="ltr" className="text-xs mt-2 overflow-auto">{JSON.stringify(schema, null, 2)}</pre>
    </div>
  );
}
