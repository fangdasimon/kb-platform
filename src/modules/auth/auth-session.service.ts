import { randomBytes } from 'node:crypto';

import { Inject, Injectable } from '@nestjs/common';

import { serializeClearedCookie, serializeCookie } from '../../common/http/cookie';
import { AppConfigService } from '../../config/app-config.service';
import type { UserAccess } from '../acl/acl.types';
import {
  AUTH_SESSION_STORE,
  type AuthSessionStore,
  type StoredSession,
} from './auth-session.store';

export interface AuthSessionHandle {
  id: string;
  csrfToken: string;
}

@Injectable()
export class AuthSessionService {
  constructor(
    @Inject(AUTH_SESSION_STORE) private readonly store: AuthSessionStore,
    private readonly config: AppConfigService,
  ) {}

  async create(access: UserAccess): Promise<AuthSessionHandle> {
    // A fresh random id on every login prevents session fixation.
    const id = randomBytes(32).toString('hex');
    const csrfToken = randomBytes(32).toString('hex');
    const session: StoredSession = {
      employeeId: access.employeeId,
      unionId: access.unionId,
      csrfToken,
    };
    await this.store.save(id, session, this.config.sessionTtlSeconds);
    return { id, csrfToken };
  }

  find(sessionId: string): Promise<StoredSession | null> {
    return this.store.find(sessionId, this.config.sessionTtlSeconds);
  }

  destroy(sessionId: string): Promise<void> {
    return this.store.delete(sessionId);
  }

  cookie(sessionId: string): string {
    return serializeCookie(this.config.sessionCookieName, sessionId, {
      maxAgeSeconds: this.config.sessionTtlSeconds,
      secure: this.config.sessionCookieSecure,
    });
  }

  clearedCookie(): string {
    return serializeClearedCookie(this.config.sessionCookieName, {
      secure: this.config.sessionCookieSecure,
    });
  }
}
