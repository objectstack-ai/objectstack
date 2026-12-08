/**
 * <BrandingLogoUpload> — the "Upload image" control under Branding's logo row
 * (the maintainer's ruling D on objectstack#39547).
 *
 * The control uploads a logo through the console's upload provider, the
 * presigned storage flow every file widget uses, and writes the stored file's
 * path, `/api/v1/storage/files/ID`, into the logo row's draft. Save writes it
 * to `branding.logo_url`, and the anonymous logo door
 * (`GET /api/v1/branding/logo`) serves it on the sign-in page. Typing an
 * address in the row still works: the control only fills the same draft.
 *
 * ## What it refuses before uploading
 *
 * A PNG, JPG, WebP or SVG of at most 1 MB, judged by the file name's
 * extension AND by its content, the two agreeing. These are the rules the
 * storage service's standalone-image reader applies (`imageTypeOfName`,
 * `sniffImageType` and `STANDALONE_IMAGE_MAX_BYTES` in
 * `@objectstack/service-storage`), mirrored here so a file the door would never
 * serve is refused at the pick instead of after an upload and a save. The
 * server stays the authority: the save is judged again by the logo's write
 * predicate, and its refusal shows in the row's error slot like any other
 * refused save.
 *
 * ## Who sees it
 *
 * Holders of `setup.write`, the capability the ruling names and the branding
 * manifest writes with. Without it the row renders as it always did and no
 * control is drawn. An env-locked row or a page that is saving disables it.
 */

import { useRef, useState, type ReactNode } from 'react';
import { Loader2, Upload } from 'lucide-react';
import { Button } from '@object-ui/components';
import { fileUrlFromId, useUpload } from '@object-ui/fields';
import { useObjectTranslation } from '@object-ui/i18n';
import { usePermissions } from '@object-ui/permissions';

/** The settings namespace and key the control sits under. */
export const BRANDING_NAMESPACE = 'branding';
export const BRANDING_LOGO_KEY = 'logo_url';

/** The capability the ruling names for the control. */
export const BRANDING_LOGO_CAPABILITY = 'setup.write';

/** The largest logo the door serves: 1 MB. */
export const BRANDING_LOGO_MAX_BYTES = 1024 * 1024;

/** True for the one row the control is drawn under. */
export function isBrandingLogoRow(namespace: string, key: string | undefined): boolean {
  return namespace === BRANDING_NAMESPACE && key === BRANDING_LOGO_KEY;
}

type LogoImageType = 'image/png' | 'image/jpeg' | 'image/webp' | 'image/svg+xml';

const LOGO_EXTENSIONS: ReadonlyMap<string, LogoImageType> = new Map([
  ['png', 'image/png'],
  ['jpg', 'image/jpeg'],
  ['jpeg', 'image/jpeg'],
  ['webp', 'image/webp'],
  ['svg', 'image/svg+xml'],
]);

/** What the file picker offers: the extensions above and their types. */
const ACCEPT = '.png,.jpg,.jpeg,.webp,.svg,image/png,image/jpeg,image/webp,image/svg+xml';

/** The image type a file name's extension promises, or `null`. */
export function logoTypeOfName(name: string): LogoImageType | null {
  const dot = name.lastIndexOf('.');
  if (dot < 0) return null;
  return LOGO_EXTENSIONS.get(name.slice(dot + 1).toLowerCase()) ?? null;
}

/**
 * The SVG document prologue: an optional byte-order mark, then any of an XML
 * declaration, comments and a doctype, then the `svg` root element.
 */
const SVG_ROOT =
  /^﻿?\s*(?:<\?xml[^>]*>\s*)?(?:<!--[\s\S]*?-->\s*)*(?:<!DOCTYPE[^>]*>\s*)?(?:<!--[\s\S]*?-->\s*)*<svg[\s>/]/i;

/** How many leading bytes the content judgement reads. */
const SNIFF_BYTES = 4096;

const startsWith = (bytes: Uint8Array, prefix: readonly number[], at = 0): boolean =>
  bytes.length >= at + prefix.length && prefix.every((b, i) => bytes[at + i] === b);

/** The image type `bytes` is, judged by content alone, or `null`. */
export function sniffLogoType(bytes: Uint8Array): LogoImageType | null {
  if (startsWith(bytes, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return 'image/png';
  if (startsWith(bytes, [0xff, 0xd8, 0xff])) return 'image/jpeg';
  if (startsWith(bytes, [0x52, 0x49, 0x46, 0x46]) && startsWith(bytes, [0x57, 0x45, 0x42, 0x50], 8)) {
    return 'image/webp';
  }
  const head = new TextDecoder('utf-8', { fatal: false }).decode(bytes.subarray(0, SNIFF_BYTES));
  return SVG_ROOT.test(head) ? 'image/svg+xml' : null;
}

/** The first bytes of a picked file. */
async function headBytes(file: Blob): Promise<Uint8Array> {
  const slice = file.slice(0, SNIFF_BYTES);
  if (typeof slice.arrayBuffer === 'function') return new Uint8Array(await slice.arrayBuffer());
  // A Blob without `arrayBuffer` (an older engine): read it through FileReader.
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(new Uint8Array(reader.result as ArrayBuffer));
    reader.onerror = () => reject(reader.error);
    reader.readAsArrayBuffer(slice);
  });
}

/** Why a picked file is refused before upload. */
export type LogoPickRefusal = 'type' | 'size' | 'content';

/**
 * The pick's verdict: `null` when the file may be uploaded, else why not. The
 * name is judged first, then the size, then the content, so the cheapest
 * check that refuses answers.
 */
export async function judgeLogoPick(file: File): Promise<LogoPickRefusal | null> {
  const declared = logoTypeOfName(file.name);
  if (declared === null) return 'type';
  if (file.size > BRANDING_LOGO_MAX_BYTES) return 'size';
  return sniffLogoType(await headBytes(file)) === declared ? null : 'content';
}

const REFUSAL_KEYS: Readonly<Record<LogoPickRefusal, string>> = {
  type: 'console.settingsView.logoRefusedType',
  size: 'console.settingsView.logoRefusedSize',
  content: 'console.settingsView.logoRefusedContent',
};

export interface BrandingLogoUploadProps {
  /** The logo row itself, drawn first and unchanged. */
  children: ReactNode;
  /** The row's live value: the uploaded note shows only while it is the upload's path. */
  value: unknown;
  /** Writes `value` into the row's draft, as typing in the row does. */
  onUploaded: (value: string) => void;
  /** An env-locked row or a page that is saving. */
  disabled?: boolean;
}

export function BrandingLogoUpload({ children, value, onUploaded, disabled }: BrandingLogoUploadProps) {
  const { t } = useObjectTranslation();
  const { hasCapabilities } = usePermissions();
  const { upload } = useUpload();
  const inputRef = useRef<HTMLInputElement>(null);
  const [uploading, setUploading] = useState(false);
  const [refusal, setRefusal] = useState<string | null>(null);
  const [uploaded, setUploaded] = useState<string | null>(null);

  if (!hasCapabilities([BRANDING_LOGO_CAPABILITY])) return <>{children}</>;

  const onPick = async (file: File) => {
    setRefusal(null);
    setUploaded(null);
    const refused = await judgeLogoPick(file);
    if (refused) {
      setRefusal(t(REFUSAL_KEYS[refused]));
      return;
    }
    setUploading(true);
    try {
      const result = await upload(file);
      const fileId = result.meta?.fileId;
      if (typeof fileId !== 'string' || fileId.length === 0) {
        // The fallback adapter mints a tab-local address and no stored file:
        // nothing the door could serve, so nothing is written.
        setRefusal(t('console.settingsView.logoUploadIncomplete'));
        return;
      }
      const path = fileUrlFromId(fileId);
      onUploaded(path);
      setUploaded(path);
    } catch (err) {
      setRefusal(
        t('console.settingsView.logoUploadFailed', {
          error: err instanceof Error && err.message ? err.message : String(err),
        }),
      );
    } finally {
      setUploading(false);
    }
  };

  const showUploaded = uploaded !== null && value === uploaded && refusal === null;

  return (
    <div data-testid="branding-logo-row">
      {children}
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 pb-3">
        <input
          ref={inputRef}
          type="file"
          accept={ACCEPT}
          className="hidden"
          data-testid="branding-logo-file"
          onChange={(e) => {
            const file = e.target.files?.[0];
            if (inputRef.current) inputRef.current.value = '';
            if (file) void onPick(file);
          }}
        />
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={disabled || uploading}
          onClick={() => inputRef.current?.click()}
          data-testid="branding-logo-upload"
        >
          {uploading ? (
            <Loader2 className="h-4 w-4 mr-1 animate-spin" aria-hidden="true" />
          ) : (
            <Upload className="h-4 w-4 mr-1" aria-hidden="true" />
          )}
          {uploading ? t('console.settingsView.logoUploading') : t('console.settingsView.logoUpload')}
        </Button>
        <span className="text-xs text-muted-foreground">{t('console.settingsView.logoUploadHint')}</span>
        {refusal ? (
          <p role="alert" className="basis-full text-xs text-destructive" data-testid="branding-logo-refusal">
            {refusal}
          </p>
        ) : null}
        {showUploaded ? (
          <p role="status" className="basis-full text-xs text-muted-foreground" data-testid="branding-logo-uploaded">
            {t('console.settingsView.logoUploaded')}
          </p>
        ) : null}
      </div>
    </div>
  );
}
