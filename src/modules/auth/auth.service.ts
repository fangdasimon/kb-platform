import { Injectable } from '@nestjs/common';

import { AclService } from '../acl/acl.service';
import type { UserAccess } from '../acl/acl.types';

/**
 * Resolves the transport identity (Feishu union id or the local x-union-id
 * development header) into an active employee plus its ACL scope. Unknown or
 * left employees are rejected; there is no anonymous path.
 */
@Injectable()
export class AuthService {
  constructor(private readonly acl: AclService) {}

  async resolve(unionId: string | undefined): Promise<UserAccess | null> {
    const normalized = unionId?.trim();
    if (!normalized) {
      return null;
    }

    const access = await this.acl.getUserAccessByUnionId(normalized);
    return access && access.status === 'active' ? access : null;
  }
}
