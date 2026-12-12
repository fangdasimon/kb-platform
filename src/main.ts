import 'reflect-metadata';

import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';

import { AppModule } from './app.module';
import { createRateLimitMiddleware } from './common/http/rate-limit.middleware';
import { RATE_LIMITER } from './common/http/rate-limit.module';
import type { RateLimiter } from './common/http/rate-limiter';
import { createSecurityHeadersMiddleware } from './common/http/security-headers.middleware';
import { configureWebShell } from './common/http/web-shell';
import { APP_LOGGER, NEST_LOGGER } from './common/logging/logging.module';
import { NestPinoLogger } from './common/logging/nest-pino.logger';
import { createPinoLogger, type RequestLogger } from './common/logging/pino-logger';
import { createRequestIdMiddleware } from './common/logging/request-id.middleware';
import { createHttpMetricsMiddleware } from './common/metrics/http-metrics.middleware';
import { MetricsService } from './common/metrics/metrics.service';
import { AppConfigService } from './config/app-config.service';

async function bootstrap(): Promise<void> {
  const app = await NestFactory.create<NestExpressApplication>(AppModule, { bufferLogs: true });
  app.useLogger(app.get<NestPinoLogger>(NEST_LOGGER));
  app.use(createSecurityHeadersMiddleware());
  app.use(createRequestIdMiddleware({ logger: app.get<RequestLogger>(APP_LOGGER) }));
  app.use(createHttpMetricsMiddleware({ metrics: app.get<MetricsService>(MetricsService) }));
  const config = app.get(AppConfigService);
  // Only trust X-Forwarded-For from configured proxy ranges; direct clients
  // cannot spoof their audit/rate-limit address.
  app.set('trust proxy', config.trustProxy.length > 0 ? config.trustProxy : false);
  app.use(
    createRateLimitMiddleware({
      limiter: app.get<RateLimiter>(RATE_LIMITER),
      metrics: app.get<MetricsService>(MetricsService),
      enabled: config.rateLimitEnabled,
      sessionCookieName: config.sessionCookieName,
      trustIdentityHeader: config.authDevMode,
    }),
  );
  configureWebShell(app);
  app.enableShutdownHooks();

  await app.listen(config.port);
}

void bootstrap().catch((error: unknown) => {
  // The Nest logger may not exist yet; emit one structured line before exiting.
  const logger = createPinoLogger({
    service: 'kb-api',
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
    'service failed to start',
  );
  process.exitCode = 1;
});
