import { type DynamicModule, Injectable, Module } from '@nestjs/common';
import { APP_FILTER } from '@nestjs/core';

import { AppConfigModule } from '../../config/app-config.module';
import { AppConfigService } from '../../config/app-config.service';
import { AllExceptionsFilter } from './all-exceptions.filter';
import type { ErrorReportContext, ErrorReporter } from './error-reporter';
import { NestPinoLogger } from './nest-pino.logger';
import { createPinoLogger, type RequestLogger } from './pino-logger';
import { captureException, flushSentry, initSentry } from './sentry';

export const APP_LOGGER = Symbol('APP_LOGGER');
export const NEST_LOGGER = Symbol('NEST_LOGGER');
export const ERROR_REPORTER = Symbol('ERROR_REPORTER');

@Injectable()
class SentryErrorReporter implements ErrorReporter {
  constructor(config: AppConfigService) {
    initSentry({
      dsn: config.sentryDsn,
      environment: config.sentryEnvironment ?? config.nodeEnv,
      release: config.appRelease,
    });
  }

  capture(error: unknown, context?: ErrorReportContext): void {
    captureException(error, context);
  }

  async flush(): Promise<void> {
    await flushSentry();
  }
}

/** Structured logging, request context and error reporting for one process. */
@Module({})
export class LoggingModule {
  static forRoot(service: 'api' | 'worker'): DynamicModule {
    return {
      module: LoggingModule,
      imports: [AppConfigModule],
      providers: [
        {
          provide: APP_LOGGER,
          inject: [AppConfigService],
          useFactory: (config: AppConfigService): RequestLogger =>
            createPinoLogger({
              service: `kb-${service}`,
              environment: config.nodeEnv,
              level: config.logLevel,
              release: config.appRelease,
            }),
        },
        {
          provide: NEST_LOGGER,
          inject: [APP_LOGGER],
          useFactory: (logger: RequestLogger): NestPinoLogger => new NestPinoLogger(logger),
        },
        {
          provide: ERROR_REPORTER,
          inject: [AppConfigService],
          useFactory: (config: AppConfigService): ErrorReporter => new SentryErrorReporter(config),
        },
        {
          provide: APP_FILTER,
          useFactory: (logger: RequestLogger, reporter: ErrorReporter): AllExceptionsFilter =>
            new AllExceptionsFilter(logger, reporter),
          inject: [APP_LOGGER, ERROR_REPORTER],
        },
      ],
      exports: [APP_LOGGER, NEST_LOGGER, ERROR_REPORTER],
    };
  }
}
