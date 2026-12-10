import { randomUUID } from 'node:crypto';

import { BadRequestException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';

import { KbAdminError } from './kb-admin.errors';
import { PermissionPreviewController } from './permission-preview.controller';
import type { PermissionPreviewService } from './permission-preview.service';

const DOCUMENT_ID = randomUUID();

function createController() {
  const preview = vi.fn().mockResolvedValue({ allowed: true });
  return {
    controller: new PermissionPreviewController({
      preview,
    } as unknown as PermissionPreviewService),
    preview,
  };
}

describe('PermissionPreviewController', () => {
  it('uses the first value when query params are repeated', async () => {
    const { controller, preview } = createController();

    await controller.getPreview(['union-1', 'union-2'], [DOCUMENT_ID, randomUUID()], {
      access: {},
    } as never);

    expect(preview).toHaveBeenCalledWith({}, 'union-1', DOCUMENT_ID);
  });

  it('rejects malformed ids', async () => {
    const { controller } = createController();

    await expect(
      controller.getPreview('', DOCUMENT_ID, { access: {} } as never),
    ).rejects.toBeInstanceOf(BadRequestException);
    await expect(
      controller.getPreview('union-1', 'not-a-uuid', { access: {} } as never),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('maps forbidden and not-found errors', async () => {
    const { controller, preview } = createController();
    preview.mockRejectedValueOnce(new KbAdminError('FORBIDDEN', 'nope'));
    await expect(
      controller.getPreview('union-1', DOCUMENT_ID, { access: {} } as never),
    ).rejects.toBeInstanceOf(ForbiddenException);

    preview.mockRejectedValueOnce(new KbAdminError('DOCUMENT_NOT_FOUND', 'missing'));
    await expect(
      controller.getPreview('union-1', DOCUMENT_ID, { access: {} } as never),
    ).rejects.toBeInstanceOf(NotFoundException);
  });
});
