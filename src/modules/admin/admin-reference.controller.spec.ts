import { BadRequestException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';

import { AdminReferenceController } from './admin-reference.controller';
import type { AdminReferenceService } from './admin-reference.service';
import { KbAdminError } from './kb-admin.errors';

const KB_ID = '00000000-0000-4000-8000-00000000e231';

function createController() {
  const departments = vi.fn().mockResolvedValue([]);
  const aclGroups = vi.fn().mockResolvedValue([]);
  const documents = vi.fn().mockResolvedValue({ data: [], nextCursor: null });
  return {
    controller: new AdminReferenceController({
      departments,
      aclGroups,
      documents,
    } as unknown as AdminReferenceService),
    departments,
    aclGroups,
    documents,
  };
}

describe('AdminReferenceController', () => {
  const access = { employeeId: 'actor' };
  const request = { access } as never;

  it('rejects invalid query parameters', async () => {
    const { controller, documents } = createController();

    await expect(
      controller.aclGroups('invalid', undefined, undefined, request),
    ).rejects.toBeInstanceOf(BadRequestException);
    await expect(
      controller.aclGroups(undefined, 'x'.repeat(81), undefined, request),
    ).rejects.toBeInstanceOf(BadRequestException);
    await expect(controller.aclGroups(undefined, undefined, '0', request)).rejects.toBeInstanceOf(
      BadRequestException,
    );
    await expect(
      controller.documents('not-uuid', undefined, undefined, undefined, undefined, request),
    ).rejects.toBeInstanceOf(BadRequestException);
    await expect(
      controller.documents(KB_ID, 'unknown', undefined, undefined, undefined, request),
    ).rejects.toBeInstanceOf(BadRequestException);
    await expect(
      controller.documents(KB_ID, undefined, '3', undefined, undefined, request),
    ).rejects.toBeInstanceOf(BadRequestException);
    await expect(
      controller.documents(KB_ID, undefined, undefined, 'not-uuid', undefined, request),
    ).rejects.toBeInstanceOf(BadRequestException);
    await expect(
      controller.documents(KB_ID, undefined, undefined, undefined, '101', request),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(documents).not.toHaveBeenCalled();
  });

  it('maps domain errors to HTTP statuses', async () => {
    const { controller, departments, documents } = createController();

    departments.mockRejectedValueOnce(new KbAdminError('FORBIDDEN', 'nope'));
    await expect(controller.departments(request)).rejects.toBeInstanceOf(ForbiddenException);

    documents.mockRejectedValueOnce(new KbAdminError('KB_NOT_FOUND', 'missing'));
    await expect(
      controller.documents(KB_ID, undefined, undefined, undefined, undefined, request),
    ).rejects.toBeInstanceOf(NotFoundException);
  });

  it('passes parsed limits and filters to the service', async () => {
    const { controller, aclGroups, documents } = createController();

    await controller.aclGroups('group', ' HR ', '10', request);
    expect(aclGroups).toHaveBeenCalledWith(access, {
      type: 'group',
      query: 'HR',
      limit: 10,
    });

    await controller.documents(KB_ID, 'failed', '2', KB_ID, '5', request);
    expect(documents).toHaveBeenCalledWith(access, KB_ID, {
      status: 'failed',
      classification: 2,
      cursor: KB_ID,
      limit: 5,
    });
  });
});
