// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * FlowSettingsInspector — the flow's own settings, shown in Studio's
 * Configuration panel while no node or connection is selected
 * (objectstack#45022). `FlowInspector` edits the selected one.
 *
 * Patches:           draft.runAs = 'user' | 'system'
 *                    draft.errorHandling.strategy, from the notice below
 *
 * One setting today: Run as, whose rights the flow's steps run with. The text
 * under the control says what the chosen value means, because the choice shows
 * nowhere on the canvas and a builder who tests as an administrator never
 * meets the difference.
 *
 * Above it, on a flow saved with the former `errorHandling.strategy: 'continue'`,
 * a notice: that word never took effect, so the flow has been stopping at a
 * failed step. It keeps stopping until its owner picks one of the two answers
 * here; nothing else, a save of another change included, switches it over.
 *
 * The control adds no door: it patches the same draft the Source tab edits,
 * the same Save sends it, and the server judges both alike.
 */

import * as React from 'react';
import { Button } from '@object-ui/components';
import type { FlowParsed } from '@objectstack/spec/automation';
import { t, type SupportedLocale } from '../i18n.js';
import { useServerErrorsAt } from '../draftVerdict.js';
import { InspectorReadOnlyReason, InspectorSelectField } from './_shared.js';

type FlowRunAs = FlowParsed['runAs'];
type FlowErrorStrategy = NonNullable<FlowParsed['errorHandling']>['strategy'];

/** What an absent `runAs` runs as: the schema's own default. */
const DEFAULT_RUN_AS: FlowRunAs = 'user';

/** Every value the schema accepts, with its name and what it means for the flow. */
const RUN_AS_TEXT: Record<FlowRunAs, { name: string; help: string }> = {
  user: { name: 'engine.inspector.flow.runAs.user', help: 'engine.inspector.flow.runAs.userHelp' },
  system: { name: 'engine.inspector.flow.runAs.system', help: 'engine.inspector.flow.runAs.systemHelp' },
};

/** The strategy word that parsed and never took effect; the spec refuses it in new metadata. */
export const FORMER_CONTINUE_STRATEGY = 'continue';

/** The two answers to a stored {@link FORMER_CONTINUE_STRATEGY}. */
const FORMER_CONTINUE_CHOICES: ReadonlyArray<{ strategy: FlowErrorStrategy; label: string }> = [
  { strategy: 'continue_on_error', label: 'engine.inspector.flow.formerContinue.goOn' },
  { strategy: 'fail', label: 'engine.inspector.flow.formerContinue.stop' },
];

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
  const errorHandling = draft.errorHandling as { strategy?: unknown } | undefined;
  return (
    // The read-only group fills the height of its parent. This box has only the
    // setting's own height, so what the panel shows below it stays in view.
    <div>
      <InspectorReadOnlyReason readOnly={readOnly} reason={readOnlyReason} label={label} testId="flow-settings-readonly">
        {errorHandling?.strategy === FORMER_CONTINUE_STRATEGY && (
          <div
            role="note"
            data-testid="flow-former-continue"
            className="mb-3 space-y-2 rounded border border-amber-500/40 bg-amber-500/10 px-2 py-1.5"
          >
            <p className="text-xs leading-relaxed text-amber-700 dark:text-amber-300">
              {t('engine.inspector.flow.formerContinue.notice', locale)}
            </p>
            <div className="flex flex-wrap gap-1.5">
              {FORMER_CONTINUE_CHOICES.map(({ strategy, label: choice }) => (
                <Button
                  key={strategy}
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={readOnly}
                  onClick={() => onPatch({ errorHandling: { ...errorHandling, strategy } })}
                >
                  {t(choice, locale)}
                </Button>
              ))}
            </div>
          </div>
        )}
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
