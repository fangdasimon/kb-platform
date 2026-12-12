import {
  BadRequestException,
  ForbiddenException,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';

import { KbAdminError } from './kb-admin.errors';

export function mapKbAdminError(error: unknown): unknown {
  if (!(error instanceof KbAdminError)) {
    return error;
  }

  const body = { error: { code: error.code, message: error.message } };
  if (error.code === 'FORBIDDEN') {
    return new ForbiddenException(body);
  }
  if (error.code === 'KB_NOT_FOUND' || error.code === 'DEPT_NOT_FOUND') {
    return new NotFoundException(body);
  }
  if (error.code === 'KB_ACL_NOT_CONFIGURED') {
    return new UnprocessableEntityException(body);
  }
  return new BadRequestException(body);
}
