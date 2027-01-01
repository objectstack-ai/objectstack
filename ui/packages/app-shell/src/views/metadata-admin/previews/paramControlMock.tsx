// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * paramControlMock — the Action preview's drawing of the input-dialog controls
 * beyond the handful `ActionPreview` draws itself (objectstack#46171).
 *
 * The designer offers every input type the dialog can collect, so the preview
 * owes each of them the control the dialog draws, not a text box. The caller
 * resolves the WIDGET through the dialog's own adapter (`paramToField`) and
 * asks here by that key; a key this module does not know answers `undefined`.
 *
 * Each drawing of more than one element carries `data-param-mock`, its kind,
 * on its root. Nothing here takes focus or writes: the preview is a picture.
 */

import * as React from 'react';
import { Bold, Clock, Eye, Italic, List, PenLine, Star, Upload } from 'lucide-react';
import type { ActionParam } from '@object-ui/types';

/** A stored default as text: an object or a list as the JSON the dialog's box shows. */
function defaultText(value: unknown): string {
  if (value == null) return '';
  return typeof value === 'object' ? JSON.stringify(value, null, 2) : String(value);
}

export interface ParamControlMockProps {
  /** The widget key the dialog resolves the input to. */
  widget: string;
  param: ActionParam;
  /** The class of the preview's one-line controls. */
  cls: string;
  placeholder: string;
  /** The text an option's label shows. */
  optionLabel: (label: unknown) => string;
  /** Shown under a choice control that has no choices yet. */
  noChoices: React.ReactNode;
}

export function paramControlMock({
  widget, param, cls, placeholder, optionLabel, noChoices,
}: ParamControlMockProps): React.ReactElement | undefined {
  const value = defaultText(param.defaultValue);
  const options = Array.isArray(param.options) ? param.options : [];
  const chosen = new Set((Array.isArray(param.defaultValue) ? param.defaultValue : [param.defaultValue]).map(String));
  const input = (type: string, extra = '') => (
    <input type={type} className={`${cls} ${extra}`} placeholder={placeholder} value={value} readOnly />
  );
  const withIcon = (kind: string, control: React.ReactElement, Icon: typeof Clock) => (
    <div className="relative" data-param-mock={kind}>
      {control}
      <Icon className="absolute end-1.5 top-1/2 h-3 w-3 -translate-y-1/2 text-muted-foreground" aria-hidden />
    </div>
  );
  // Unfilled: a filled track would show a value the input does not have.
  const track = <div className="h-1.5 w-full rounded-full bg-muted"><div className="h-full w-1.5 rounded-full bg-primary" /></div>;

  switch (widget) {
    case 'email':
      return input('email');
    case 'phone':
      return input('tel');
    case 'url':
    case 'qrcode':
    case 'tags':
      return input('text');
    case 'currency':
      return input('number');
    case 'password':
      return withIcon('password', input('password', 'pe-6'), Eye);
    case 'time':
      return withIcon('time-picker', input('text', 'pe-6'), Clock);
    case 'percent':
      return <div className="space-y-1.5" data-param-mock="percent">{input('number')}{track}</div>;
    case 'slider':
      return <div className="py-2" data-param-mock="slider">{track}</div>;
    case 'rating':
      return (
        <div className="flex gap-0.5" data-param-mock="rating">
          {[1, 2, 3, 4, 5].map((n) => (
            <Star key={n} className={`h-3.5 w-3.5 text-muted-foreground ${Number(param.defaultValue) >= n ? 'fill-current' : ''}`} aria-hidden />
          ))}
        </div>
      );
    case 'color':
      return (
        <div className="flex items-center gap-1.5" data-param-mock="color">
          <span className="h-6 w-6 shrink-0 rounded border bg-muted" style={value ? { backgroundColor: value } : undefined} aria-hidden />
          {input('text')}
        </div>
      );
    case 'code':
    case 'object':
      return <textarea className={`${cls} min-h-[48px] font-mono`} placeholder={placeholder} value={value} readOnly />;
    case 'markdown':
    case 'richtext':
      return (
        <div className="overflow-hidden rounded border" data-param-mock="rich-text">
          <div className="flex gap-1.5 border-b bg-muted/30 px-2 py-1 text-muted-foreground">
            <Bold className="h-3 w-3" aria-hidden />
            <Italic className="h-3 w-3" aria-hidden />
            <List className="h-3 w-3" aria-hidden />
          </div>
          <div className="min-h-[40px] whitespace-pre-wrap bg-background px-2 py-1 text-xs text-muted-foreground">{value || placeholder}</div>
        </div>
      );
    case 'file':
    case 'image':
    case 'avatar':
      return (
        <div className="flex items-center justify-center rounded border border-dashed bg-background py-2 text-muted-foreground" data-param-mock="upload">
          <Upload className="h-3.5 w-3.5" aria-hidden />
        </div>
      );
    case 'signature':
      return (
        <div className="flex h-12 items-center justify-center rounded border border-dashed bg-background text-muted-foreground" data-param-mock="signature">
          <PenLine className="h-3.5 w-3.5" aria-hidden />
        </div>
      );
    // The dialog draws one box per part: latitude and longitude, or the five
    // lines of an address.
    case 'location':
    case 'address':
      return (
        <div className="grid grid-cols-2 gap-1" data-param-mock={widget}>
          {Array.from({ length: widget === 'location' ? 2 : 5 }, (_, i) => (
            <span key={i} className={`h-6 rounded border bg-background ${widget === 'address' && i === 0 ? 'col-span-2' : ''}`} aria-hidden />
          ))}
        </div>
      );
    case 'multiselect':
    case 'radio':
    case 'checkboxes':
      return (
        <div data-param-mock={widget}>
          <div className={widget === 'multiselect' ? 'flex flex-wrap gap-1' : 'space-y-1'}>
            {options.map((o, i) => {
              const on = chosen.has(String(o.value));
              return widget === 'multiselect' ? (
                <span key={i} className={`rounded-full border px-2 py-0.5 text-xs ${on ? 'bg-primary text-primary-foreground' : 'bg-background'}`}>{optionLabel(o.label)}</span>
              ) : (
                <label key={i} className="flex items-center gap-1.5 text-xs">
                  <input type={widget === 'radio' ? 'radio' : 'checkbox'} disabled checked={on} readOnly className="pointer-events-none" />
                  {optionLabel(o.label)}
                </label>
              );
            })}
          </div>
          {options.length === 0 && noChoices}
        </div>
      );
    default:
      return undefined;
  }
}
