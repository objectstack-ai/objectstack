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
import { ImageField } from './ImageField';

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

    await screen.findByText(/"notes\.txt" is not an accepted file type \(image\/\*\)/);
    expect(upload).not.toHaveBeenCalled();
    expect(onChange).not.toHaveBeenCalled();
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
