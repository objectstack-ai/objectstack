import React from 'react';
import { Input, Button, EmptyValue, cn } from '@object-ui/components';
import { QrCode, Copy } from 'lucide-react';
import { useObjectTranslation } from '@object-ui/i18n';
import { FieldWidgetComponentProps } from './types.js';
import { toDomProps } from './toDomProps.js';

/** What the encoder throws for a value longer than its largest code holds. */
const TOO_LONG_MESSAGE = 'The amount of data is too big to be stored in a QR Code';

/** One value's outcome: its code as a data URI, or why there is none. */
type Drawing = { value: string } & ({ src: string } | { problem: 'tooLong' | 'failed' });

/** Draws `value` as a QR code. Never rejects: a code that cannot be drawn is an outcome too. */
async function drawQRCode(value: string): Promise<Drawing> {
  try {
    // The encoder loads when a code is first shown, not with the form.
    const { toString } = await import('qrcode');
    const svg = await toString(value, { type: 'svg', margin: 1 });
    return { value, src: `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}` };
  } catch (error) {
    const tooLong = error instanceof Error && error.message === TOO_LONG_MESSAGE;
    return { value, problem: tooLong ? 'tooLong' : 'failed' };
  }
}

/** The code for `value`, drawn in the browser, or a sentence saying why there is none. */
function QRCodePicture({ value }: { value: string }) {
  const { t } = useObjectTranslation();
  const [drawing, setDrawing] = React.useState<Drawing | null>(null);

  React.useEffect(() => {
    let cancelled = false;
    void drawQRCode(value).then((next) => {
      if (!cancelled) setDrawing(next);
    });
    return () => {
      cancelled = true;
    };
  }, [value]);

  // Only the outcome of the value on screen counts; the previous value's is never shown.
  const current = drawing?.value === value ? drawing : null;
  const problem = current && 'problem' in current ? current.problem : null;

  return (
    // A QR code needs a light field to scan, in either theme.
    <div className={cn('flex justify-center rounded border p-4', !problem && 'bg-white')}>
      {current && 'src' in current && (
        <img src={current.src} alt={t('fields.qrCode.alt', { defaultValue: 'QR code' })} className="w-48 h-48" />
      )}
      {!current && <div className="w-48 h-48" aria-hidden="true" />}
      {/* Mounted before it fills, so a screen reader announces the sentence. */}
      <p role="status" className={problem ? 'text-sm text-muted-foreground' : 'sr-only'}>
        {problem === 'tooLong' &&
          t('fields.qrCode.tooLong', { defaultValue: 'This value is too long for a QR code.' })}
        {problem === 'failed' &&
          t('fields.qrCode.failed', {
            defaultValue: 'The QR code could not be drawn. Hide it and show it again to retry.',
          })}
      </p>
    </div>
  );
}

/**
 * QR Code field widget: a text value with a button that shows its QR code.
 */
export function QRCodeField({ value, onChange, field, readonly, error, ...props }: FieldWidgetComponentProps<string>) {
  const { t } = useObjectTranslation();
  const [showQR, setShowQR] = React.useState(false);
  const config = field;
  const toggleLabel = showQR
    ? t('fields.qrCode.hide', { defaultValue: 'Hide QR code' })
    : t('fields.qrCode.show', { defaultValue: 'Show QR code' });

  const copyToClipboard = () => {
    if (value) {
      navigator.clipboard.writeText(value);
    }
  };

  if (readonly) {
    return (
      <div className="space-y-3">
        <div className="flex items-center gap-3">
          <span className="text-sm flex-1 truncate">{value || <EmptyValue />}</span>
          {value && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => setShowQR(!showQR)}
            >
              <QrCode className="w-4 h-4 me-2" />
              {toggleLabel}
            </Button>
          )}
        </div>
        {showQR && value && <QRCodePicture value={value} />}
      </div>
    );
  }

  return (
    <div className="space-y-3">
      <div className="flex items-center gap-2">
        <Input
          // DOM pass-through onto the real focusable control (objectui#3318).
          {...toDomProps(props)}
          type="text"
          value={value || ''}
          onChange={(e) => onChange(e.target.value)}
          placeholder={
            config?.placeholder || t('fields.qrCode.placeholder', { defaultValue: 'Enter text for QR code' })
          }
          disabled={readonly || props.disabled}
          className={props.className}
          // AFTER the spread so this widget's own computation wins: `error`
          // is the published validation slot (#3222), `!!undefined` →
          // explicit "false".
          aria-invalid={!!error}
        />
        {value && (
          <>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={copyToClipboard}
              aria-label={t('fields.qrCode.copy')}
            >
              <Copy className="w-4 h-4" />
            </Button>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => setShowQR(!showQR)}
              aria-label={toggleLabel}
            >
              <QrCode className="w-4 h-4" />
            </Button>
          </>
        )}
      </div>

      {showQR && value && <QRCodePicture value={value} />}

      {value && (
        <p className="text-xs text-muted-foreground">
          {t('fields.qrCode.length', {
            count: value.length,
            defaultValue: 'QR code contains: {{count}} characters',
          })}
        </p>
      )}
    </div>
  );
}
