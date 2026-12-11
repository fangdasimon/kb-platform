import 'reflect-metadata';

import { NestFactory } from '@nestjs/core';

import { NEST_LOGGER } from './common/logging/logging.module';
import type { NestPinoLogger } from './common/logging/nest-pino.logger';
import { createPinoLogger } from './common/logging/pino-logger';
import { WorkerModule } from './worker.module';

async function bootstrap(): Promise<void> {
  const app = await NestFactory.createApplicationContext(WorkerModule, { logger: false });
  const logger = app.get<NestPinoLogger>(NEST_LOGGER);
  app.useLogger(logger);
  app.enableShutdownHooks();
  logger.log('ingest worker started', 'Worker');
}

void bootstrap().catch((error: unknown) => {
  const logger = createPinoLogger({
    service: 'kb-worker',
    environment: process.env.NODE_ENV ?? 'development',
    level: process.env.LOG_LEVEL ?? 'info',
  });
  logger.fatal(
    {
      event: 'bootstrap_failed',
      err: {
        type: error instanceof Error ? error.name : 'Error',
        message: error instanceof Error ? error.message : String(error),
        stack: error instanceof Error ? error.stack : undefined,
      },
    },
    'worker failed to start',
  );
  process.exitCode = 1;
});
