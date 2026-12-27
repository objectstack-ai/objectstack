/**
 * ImageField — a pick its `accept` list does not admit is refused BEFORE any
 * upload starts, exactly as FileField refuses it.
 *
 * The defect this pins: `accept` reached the native `<input accept>` and
 * nothing else, so a file chosen past the OS picker's filter ("All files")
 * ran the whole `presigned → PUT → complete` chain, drew a broken thumbnail,
 * and was refused only by the save. The size guard already ran at selection;
 * the type guard did not.
 *
 * As in `ImageField.maxSize.test.tsx`, the assertion that matters is **zero
 * upload attempts**: the spy sits on the `UploadProvider` adapter — the layer
 * that performs the presigned request — so a call there IS the network attempt.
 */
import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { UploadProvider } from './UploadProvider';
import type { UploadAdapter } from '@object-ui/types';
import { builtInLocales } from '@object-ui/i18n/locales';
import { ImageField } from './ImageField';
import { acceptError } from './file-accept-guard';
import type { TranslateFn } from './file-size-guard';

const LOGO_ACCEPT = ['image/png', 'image/jpeg', 'image/webp'];

function pick(name: string, type: string): File {
  return new File(['x'], name, { type });
}

function renderField(field: Record<string, unknown>) {
  const upload = vi.fn(async (f: File | Blob) => ({
    url: 'https://cdn.example/uploaded.png',
    name: (f as File).name ?? 'uploaded.png',
    size: f.size,
    mimeType: f.type || 'image/png',
    meta: { fileId: 'file_uploaded' },
  }));
  const adapter: UploadAdapter = { name: 'spy', upload };
  const onChange = vi.fn();
  render(
    <UploadProvider adapter={adapter}>
      <ImageField field={field as any} value={undefined} onChange={onChange} />
    </UploadProvider>,
  );
  return { upload, onChange, input: document.querySelector('input[type="file"]') as HTMLInputElement };
}

describe('ImageField — client-side accept guard', () => {
  it('refuses a .txt the accept list does not admit, with no upload attempt', async () => {
    const { upload, onChange, input } = renderField({ name: 'p_logo', accept: LOGO_ACCEPT });

    fireEvent.change(input, { target: { files: [pick('notes.txt', 'text/plain')] } });

    await screen.findByText(/"notes\.txt" is not an accepted file type/);
    expect(upload).not.toHaveBeenCalled();
    expect(onChange).not.toHaveBeenCalled();
  });

  it('refuses an SVG that is an image but not on the accept list', async () => {
    const { upload, onChange, input } = renderField({ name: 'p_logo', accept: LOGO_ACCEPT });

    fireEvent.change(input, { target: { files: [pick('logo.svg', 'image/svg+xml')] } });

    await screen.findByText(/"logo\.svg" is not an accepted file type/);
    expect(upload).not.toHaveBeenCalled();
    expect(onChange).not.toHaveBeenCalled();
  });

  it('still uploads an accepted PNG', async () => {
    const { upload, onChange, input } = renderField({ name: 'p_logo', accept: LOGO_ACCEPT });

    fireEvent.change(input, { target: { files: [pick('logo.png', 'image/png')] } });

    await waitFor(() => expect(onChange).toHaveBeenCalled());
    expect(upload).toHaveBeenCalledTimes(1);
    expect(screen.queryByText(/is not an accepted file type/)).toBeNull();
  });

  it('judges against the image default when the field declares no accept', async () => {
    const { upload, onChange, input } = renderField({ name: 'p_cover' });

    fireEvent.change(input, { target: { files: [pick('notes.txt', 'text/plain')] } });

    await screen.findByText(/"notes\.txt" is not an accepted file type \(images\)/);
    expect(upload).not.toHaveBeenCalled();
    expect(onChange).not.toHaveBeenCalled();
  });

  it('announces every refusal of one pick in a single alert', () => {
    const { input } = renderField({ name: 'p_gallery', multiple: true, accept: LOGO_ACCEPT, maxSize: 1 });

    fireEvent.change(input, {
      target: { files: [pick('notes.txt', 'text/plain'), new File(['xx'], 'big.png', { type: 'image/png' })] },
    });

    const alert = screen.getByRole('alert');
    expect(alert.textContent).toContain('notes.txt');
    expect(alert.textContent).toContain('big.png');
  });

  it('refuses only the unaccepted picks of a multi-select and uploads the rest', async () => {
    const { upload, onChange, input } = renderField({ name: 'p_gallery', multiple: true, accept: LOGO_ACCEPT });

    fireEvent.change(input, {
      target: { files: [pick('ok.webp', 'image/webp'), pick('notes.txt', 'text/plain')] },
    });

    await waitFor(() => expect(onChange).toHaveBeenCalled());
    expect(upload).toHaveBeenCalledTimes(1);
    expect((upload.mock.calls[0][0] as File).name).toBe('ok.webp');
    expect(screen.getByText(/"notes\.txt" is not an accepted file type/)).toBeTruthy();
  });
});

/**
 * The refusal names the accepted kinds for a person (objectstack#43453): the
 * any-picture wildcard as the language's own word, a `.ext` suffix and a
 * pattern no word covers as declared. Every shipped pack is read as it ships.
 */
describe('acceptError — the accepted kinds are named in words', () => {
  type FileStrings = Record<string, string | undefined>;
  const packs = Object.entries(builtInLocales).map(
    ([language, pack]) => [language, (pack as unknown as { fields: { file: FileStrings } }).fields.file] as const,
  );
  const fill = (text: string, values: Record<string, unknown>) =>
    text.replace(/\{\{(\w+)\}\}/g, (_hole, name: string) => String(values[name]));
  /** `t` over one pack. A key the pack lacks stays visible as the key, so the English default cannot cover for it. */
  const tOf = (file: FileStrings): TranslateFn =>
    ((key: string, values: Record<string, unknown> = {}) =>
      fill(file[key.replace('fields.file.', '')] ?? key, values)) as unknown as TranslateFn;

  it('reads more than one pack', () => {
    expect(packs.length).toBeGreaterThan(1);
  });

  it.each(packs)('%s: a picture list reads as a word, other entries as declared', (_language, file) => {
    const refusal = (accept: string) => acceptError(tOf(file), { name: 'notes.txt', type: 'text/plain' }, accept);
    const sentence = (accept: string) => fill(file.typeNotAccepted ?? '', { name: 'notes.txt', accept });

    expect(file.acceptImages).toMatch(/^\p{L}+$/u);
    expect(refusal('image/*')).toBe(sentence(file.acceptImages ?? ''));
    expect(refusal('application/pdf,image/*,.ofd')).toBe(sentence(`application/pdf, ${file.acceptImages}, .ofd`));
    expect(refusal('.pdf,.png')).toBe(sentence('.pdf, .png'));
    expect(refusal('model/*')).toBe(sentence('model/*'));
  });
});
