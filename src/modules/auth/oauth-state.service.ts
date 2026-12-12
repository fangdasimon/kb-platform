import { randomBytes } from 'node:crypto';

import { Inject, Injectable } from '@nestjs/common';

import { AppConfigService } from '../../config/app-config.service';
import { OAUTH_STATE_STORE, type OAuthStateStore } from './oauth-state.store';

@Injectable()
export class OAuthStateService {
  constructor(
    @Inject(OAUTH_STATE_STORE) private readonly store: OAuthStateStore,
    private readonly config: AppConfigService,
  ) {}

  async issue(): Promise<string> {
    const state = randomBytes(32).toString('hex');
    await this.store.save(state, this.config.feishuOAuthStateTtlSeconds);
    return state;
  }

  consume(state: string): Promise<boolean> {
    return this.store.consume(state);
  }
}
