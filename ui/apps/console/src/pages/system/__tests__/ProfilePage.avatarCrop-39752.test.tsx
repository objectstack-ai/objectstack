// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#39752 (ruling C) — a picked profile photo is never uploaded as
 * it is. It opens the crop dialog with a square box and a 256 px output cap as
 * JPEG; only the cropped picture is uploaded and saved as the avatar, and a
 * cancelled crop uploads nothing.
 *
 * The dialog is a double that records the props it is handed and exposes its
 * two exits (confirm with a blob, cancel): what it draws is the dialog's own
 * test (`ImageCropperDialog.squareAvatar-39752.test.tsx` in `@object-ui/fields`).
 */

import { describe, expect, it, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import React from 'react';

const { upload, updateUser, cropperProps } = vi.hoisted(() => ({
  upload: vi.fn(async (_file: File) => ({ url: '/api/v1/storage/files/f_avatar' })),
  updateUser: vi.fn(async (_patch: Record<string, unknown>) => {}),
  cropperProps: [] as Array<Record<string, unknown>>,
}));

vi.mock('@object-ui/fields', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useUpload: () => ({ upload }),
  ImageCropperDialog: (props: Record<string, unknown>) => {
    cropperProps.push(props);
    return (
      <div data-testid="cropper-double">
        <button
          type="button"
          onClick={() =>
            (props.onConfirm as (b: Blob, n: string) => void)(new Blob(['jpeg'], { type: 'image/jpeg' }), 'avatar.jpg')
          }
        >
          confirm-crop
        </button>
        <button type="button" onClick={() => (props.onOpenChange as (o: boolean) => void)(false)}>
          cancel-crop
        </button>
      </div>
    );
  },
}));

vi.mock('@object-ui/auth', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useAuth: () => ({
    user: { id: 'usr_1', name: 'Ada', email: 'ada@example.com', image: null },
    updateUser,
    isLoading: false,
    changePassword: vi.fn(),
    setInitialPassword: vi.fn(),
    hasLocalPassword: vi.fn(async () => true),
  }),
  useWorkspaceAdminStatus: () => ({ isAdmin: false, isResolved: true }),
}));

vi.mock('@object-ui/i18n', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useObjectTranslation: () => ({
    t: (key: string, options?: Record<string, unknown>) => String(options?.defaultValue ?? key),
    offerableLanguages: ['en'],
  }),
}));

vi.mock('@object-ui/react', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useAdapter: () => ({ findOne: async () => ({ id: 'usr_1' }), update: async () => ({}) }),
}));

vi.mock('@object-ui/permissions', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  usePermissions: () => ({ isLoaded: true, checkField: () => true }),
}));

const { ProfilePage } = await import('../ProfilePage');

function pickPhoto() {
  const input = screen.getByTestId('profile-avatar-file') as HTMLInputElement;
  const photo = new File([new Uint8Array(4_000_000)], 'IMG_0001.HEIC.jpg', { type: 'image/jpeg' });
  fireEvent.change(input, { target: { files: [photo] } });
}

describe('ProfilePage — the avatar is cropped to a small square before upload (objectstack#39752)', () => {
  beforeEach(() => {
    upload.mockClear();
    updateUser.mockClear();
    cropperProps.length = 0;
    URL.createObjectURL = vi.fn(() => 'blob:picked-photo');
    URL.revokeObjectURL = vi.fn();
  });

  it('picking a photo opens a square, 256 px, JPEG crop and uploads nothing yet', () => {
    render(<ProfilePage />);
    expect(screen.queryByTestId('cropper-double')).toBeNull();
    pickPhoto();
    expect(screen.getByTestId('cropper-double')).toBeTruthy();
    const props = cropperProps[cropperProps.length - 1];
    expect(props).toMatchObject({
      src: 'blob:picked-photo',
      aspectRatio: 1,
      maxOutputSize: 256,
      outputType: 'image/jpeg',
    });
    expect(upload).not.toHaveBeenCalled();
  });

  it('confirming uploads the cropped picture, not the photo, and saves it as the avatar', async () => {
    render(<ProfilePage />);
    pickPhoto();
    fireEvent.click(screen.getByText('confirm-crop'));
    await waitFor(() => expect(updateUser).toHaveBeenCalledWith({ image: '/api/v1/storage/files/f_avatar' }));
    expect(upload).toHaveBeenCalledTimes(1);
    const sent = upload.mock.calls[0][0];
    expect(sent.name).toBe('avatar.jpg');
    expect(sent.type).toBe('image/jpeg');
    expect(sent.size).toBe(4);
    expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:picked-photo');
    expect(screen.queryByTestId('cropper-double')).toBeNull();
  });

  it('cancelling the crop uploads nothing and changes no avatar', () => {
    render(<ProfilePage />);
    pickPhoto();
    fireEvent.click(screen.getByText('cancel-crop'));
    expect(screen.queryByTestId('cropper-double')).toBeNull();
    expect(upload).not.toHaveBeenCalled();
    expect(updateUser).not.toHaveBeenCalled();
    expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:picked-photo');
  });
});
