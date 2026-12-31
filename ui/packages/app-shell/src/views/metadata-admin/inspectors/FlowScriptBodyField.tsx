// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * FlowScriptBodyField — the script a flow's `script` step carries
 * (`config.body`, objectstack#47329): its text and the capabilities it is
 * granted, drawn as a hook's script is drawn (`HookDefaultInspector`).
 *
 * A step runs its script or a registered function, never both, so an emptied
 * box takes the whole `body` off the step instead of leaving an empty script
 * beside the function. The keys this control does not draw (`timeoutMs`,
 * `memoryMb`) stay as stored.
 */

import * as React from 'react';
import { Label, Textarea } from '@object-ui/components';
import { HookBodyCapability } from '@objectstack/spec/data';
import { FLOW_SCRIPT_CAPABILITIES } from '@objectstack/spec/automation';
import { t, type SupportedLocale } from '../i18n.js';
import { useBundledScript } from '../BundledScriptNote.js';
import { ScriptCapabilitiesField } from './ScriptCapabilitiesField.js';

/** What a step's script cannot be granted: it computes, and reaches no data. */
const WITHHELD: readonly string[] = HookBodyCapability.options.filter(
  (capability) => !(FLOW_SCRIPT_CAPABILITIES as readonly string[]).includes(capability),
);

export interface FlowScriptBodyFieldProps {
  label: string;
  /** The stored `config.body`. */
  value: unknown;
  onCommit: (body: Record<string, unknown> | undefined) => void;
  placeholder?: string;
  disabled?: boolean;
  locale?: string;
}

export function FlowScriptBodyField({ label, value, onCommit, placeholder, disabled, locale }: FlowScriptBodyFieldProps) {
  const id = React.useId();
  const stored = value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : undefined;
  const bundled = useBundledScript(stored?.source, { readOnly: disabled, locale });
  const patch = (change: Record<string, unknown>) => onCommit({ language: 'js', ...stored, ...change });
  // The source is served to authors: any other reader is served the body without it.
  const servedWithoutSource = !!disabled && !!stored && !('source' in stored);

  return (
    <div className="space-y-2">
      <div className="space-y-1">
        <Label htmlFor={servedWithoutSource ? undefined : id} className="text-xs text-muted-foreground">{label}</Label>
        {servedWithoutSource ? (
          <div data-testid="flow-script-without-source" className="text-xs font-mono text-muted-foreground">
            {t('engine.inspector.flowNode.script.withoutSource', locale)}
          </div>
        ) : (
          <Textarea
            id={id}
            data-testid="flow-script-source"
            value={typeof stored?.source === 'string' ? stored.source : ''}
            onChange={(e: React.ChangeEvent<HTMLTextAreaElement>) =>
              (e.target.value === '' ? onCommit(undefined) : patch({ source: e.target.value }))}
            disabled={disabled}
            readOnly={bundled.locked}
            spellCheck={false}
            rows={8}
            placeholder={placeholder}
            className="text-xs font-mono"
          />
        )}
        {bundled.note}
      </div>
      {stored && (
        <ScriptCapabilitiesField
          value={stored.capabilities}
          onCommit={(capabilities) => patch({ capabilities })}
          hintKey="engine.inspector.flowNode.script.capabilitiesHint"
          locale={locale as SupportedLocale}
          disabled={disabled}
          testId="flow-script-capabilities"
          withheld={{ tokens: WITHHELD, flagKey: 'engine.inspector.flowNode.script.capabilityNotForStep' }}
        />
      )}
    </div>
  );
}
