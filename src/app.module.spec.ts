import 'reflect-metadata';

import { Injectable } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { describe, expect, it } from 'vitest';

import { AppModule } from './app.module';

@Injectable()
class PingService {
  ping(): string {
    return 'pong';
  }
}

@Injectable()
class PingConsumer {
  constructor(readonly ping: PingService) {}
}

describe('toolchain', () => {
  it('compiles the root application module', async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();

    expect(moduleRef.get(AppModule)).toBeInstanceOf(AppModule);

    await moduleRef.close();
  });

  it('emits decorator metadata for constructor injection', async () => {
    const moduleRef = await Test.createTestingModule({
      providers: [PingService, PingConsumer],
    }).compile();

    expect(moduleRef.get(PingConsumer).ping.ping()).toBe('pong');

    await moduleRef.close();
  });
});
