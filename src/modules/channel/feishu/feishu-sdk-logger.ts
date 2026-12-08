import type { Logger as FeishuSdkLogger } from '@larksuiteoapi/node-sdk';
import { Logger as NestLogger } from '@nestjs/common';

type LoggerSink = Pick<NestLogger, 'error' | 'warn' | 'log' | 'debug' | 'verbose'>;

/**
 * The Feishu SDK's default logger can print the full Axios error object,
 * including request bodies such as app_secret and message content.
 * Never forward SDK log arguments; keep only a fixed, safe diagnostic line.
 */
export class SafeFeishuSdkLogger implements FeishuSdkLogger {
  private readonly sink: LoggerSink;

  constructor(sink: LoggerSink = new NestLogger('FeishuSDK')) {
    this.sink = sink;
  }

  error(...args: unknown[]): void {
    void args;
    this.sink.error('Feishu SDK error (details redacted)');
  }

  warn(...args: unknown[]): void {
    void args;
    this.sink.warn('Feishu SDK warning (details redacted)');
  }

  info(...args: unknown[]): void {
    void args;
    this.sink.log('Feishu SDK info (details redacted)');
  }

  debug(...args: unknown[]): void {
    void args;
    this.sink.debug('Feishu SDK debug (details redacted)');
  }

  trace(...args: unknown[]): void {
    void args;
    this.sink.verbose('Feishu SDK trace (details redacted)');
  }
}
