import { randomUUID } from 'node:crypto';

import { BadRequestException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';

import { DocumentAclController } from './document-acl.controller';
import { DocumentAclError } from './document-acl.errors';
import type { DocumentAclService } from './document-acl.service';

const DOCUMENT_ID = randomUUID();
const GROUP_ID = randomUUID();

function createController() {
  const getAcl = vi.fn().mockResolvedValue({ documentId: DOCUMENT_ID });
  const updateAcl = vi.fn().mockResolvedValue({ documentId: DOCUMENT_ID });
  return {
    controller: new DocumentAclController({ getAcl, updateAcl } as unknown as DocumentAclService),
    getAcl,
    updateAcl,
  };
}

describe('DocumentAclController', () => {
  it('passes parsed ACL groups to the service', async () => {
    const { controller, updateAcl } = createController();

    await controller.update(DOCUMENT_ID, { aclGroupIds: [GROUP_ID] }, {
      access: { employeeId: 'actor' },
    } as never);

    expect(updateAcl).toHaveBeenCalledWith({ employeeId: 'actor' }, DOCUMENT_ID, [GROUP_ID]);
  });

  it('rejects malformed document ids and bodies', async () => {
    const { controller } = createController();
    const request = { access: {} } as never;

    await expect(controller.get('not-a-uuid', request)).rejects.toBeInstanceOf(BadRequestException);
    await expect(controller.update(DOCUMENT_ID, null, request)).rejects.toBeInstanceOf(
      BadRequestException,
    );
    await expect(
      controller.update(DOCUMENT_ID, { aclGroupIds: [1] }, request),
    ).rejects.toBeInstanceOf(BadRequestException);
    await expect(
      controller.update(DOCUMENT_ID, { aclGroupIds: 'group' }, request),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('maps forbidden and not-found errors to HTTP statuses', async () => {
    const { controller, getAcl, updateAcl } = createController();
    const request = { access: {} } as never;

    getAcl.mockRejectedValueOnce(new DocumentAclError('FORBIDDEN', 'nope'));
    await expect(controller.get(DOCUMENT_ID, request)).rejects.toBeInstanceOf(ForbiddenException);

    getAcl.mockRejectedValueOnce(new DocumentAclError('DOCUMENT_NOT_FOUND', 'missing'));
    await expect(controller.get(DOCUMENT_ID, request)).rejects.toBeInstanceOf(NotFoundException);

    updateAcl.mockRejectedValueOnce(new DocumentAclError('ACL_EMPTY', 'empty'));
    await expect(
      controller.update(DOCUMENT_ID, { aclGroupIds: [] }, request),
    ).rejects.toBeInstanceOf(BadRequestException);
  });
});
