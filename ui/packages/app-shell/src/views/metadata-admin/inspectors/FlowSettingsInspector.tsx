// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * FlowSettingsInspector — the flow's own settings, shown in Studio's
 * Configuration panel while no node or connection is selected
 * (objectstack#45022). `FlowInspector` edits the selected one.
 *
 * Patches:           draft.runAs = 'user' | 'system'
 *
 * One setting today: Run as, whose rights the flow's steps run with. The text
 * under the control says what the chosen value means, because the choice shows
 * nowhere on the canvas and a builder who tests as an administrator never
 * meets the difference.
 *
 * The control adds no door: it patches the same draft the Source tab edits,
 * the same Save sends it, and the server judges both alike.
 */

import * as React from 'react';
import type { FlowParsed } from '@objectstack/spec/automation';
import { t, type SupportedLocale } from '../i18n.js';
import { useServerErrorsAt } from '../draftVerdict.js';
import { InspectorReadOnlyReason, InspectorSelectField } from './_shared.js';

type FlowRunAs = FlowParsed['runAs'];

/** What an absent `runAs` runs as: the schema's own default. */
const DEFAULT_RUN_AS: FlowRunAs = 'user';

/** Every value the schema accepts, with its name and what it means for the flow. */
const RUN_AS_TEXT: Record<FlowRunAs, { name: string; help: string }> = {
  user: { name: 'engine.inspector.flow.runAs.user', help: 'engine.inspector.flow.runAs.userHelp' },
  system: { name: 'engine.inspector.flow.runAs.system', help: 'engine.inspector.flow.runAs.systemHelp' },
};

export interface FlowSettingsInspectorProps {
  draft: Record<string, unknown>;
  onPatch: (patch: Record<string, unknown>) => void;
  /** The flow's name for a reader: names the read-only group. */
  label: string;
  readOnly?: boolean;
  /** Why the setting is disabled; read with {@link readOnly}. */
  readOnlyReason?: string;
  locale?: SupportedLocale | string;
}

export function FlowSettingsInspector({ draft, onPatch, label, readOnly, readOnlyReason, locale }: FlowSettingsInspectorProps) {
  const value = typeof draft.runAs === 'string' && draft.runAs ? draft.runAs : DEFAULT_RUN_AS;
  const text = value === 'user' || value === 'system' ? RUN_AS_TEXT[value] : undefined;
  const errors = useServerErrorsAt('runAs');
  return (
    // The read-only group fills the height of its parent. This box has only the
    // setting's own height, so what the panel shows below it stays in view.
    <div>
      <InspectorReadOnlyReason readOnly={readOnly} reason={readOnlyReason} label={label} testId="flow-settings-readonly">
        <div className="space-y-1.5" data-testid="flow-run-as">
          <InspectorSelectField
            label={t('engine.flowPreview.pill.runAs', locale)}
            value={value}
            options={Object.entries(RUN_AS_TEXT).map(([option, { name }]) => ({ value: option, label: t(name, locale) }))}
            onCommit={(next) => onPatch({ runAs: next })}
            disabled={readOnly}
          />
          {text && (
            <p className="text-xs leading-relaxed text-muted-foreground" data-testid="flow-run-as-help">
              {t(text.help, locale)}
            </p>
          )}
          {errors.map((e) => (
            <p key={e.message} role="alert" className="text-xs text-destructive">
              {e.message}
            </p>
          ))}
        </div>
      </InspectorReadOnlyReason>
    </div>
  );
}
