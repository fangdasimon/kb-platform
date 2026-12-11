import { createServer, type Server } from 'node:http';

import {
  Injectable,
  type OnApplicationBootstrap,
  type OnApplicationShutdown,
} from '@nestjs/common';

import { MetricsService } from './metrics.service';

export const DEFAULT_METRICS_PORT = 9464;

/**
 * The worker has no HTTP app, so it exposes its registry on a dedicated port
 * for Prometheus. Only /metrics is served.
 */
@Injectable()
export class WorkerMetricsServer implements OnApplicationBootstrap, OnApplicationShutdown {
  private server?: Server;

  constructor(
    private readonly metrics: MetricsService,
    private readonly port: number = DEFAULT_METRICS_PORT,
  ) {}

  async onApplicationBootstrap(): Promise<void> {
    await this.start(this.port);
  }

  async onApplicationShutdown(): Promise<void> {
    await this.stop();
  }

  async start(port = this.port): Promise<number> {
    const server = createServer((request, response) => {
      const path = (request.url ?? '/').split('?')[0];
      if (path !== '/metrics') {
        response.statusCode = 404;
        response.end('not found');
        return;
      }

      void this.metrics
        .render()
        .then((text) => {
          response.statusCode = 200;
          response.setHeader('content-type', this.metrics.contentType);
          response.end(text);
        })
        .catch(() => {
          response.statusCode = 500;
          response.end('metrics unavailable');
        });
    });

    await new Promise<void>((resolve, reject) => {
      server.once('error', reject);
      server.listen(port, '0.0.0.0', () => {
        resolve();
      });
    });

    this.server = server;
    const address = server.address();
    return typeof address === 'object' && address !== null ? address.port : port;
  }

  async stop(): Promise<void> {
    const server = this.server;
    this.server = undefined;
    if (!server) {
      return;
    }
    await new Promise<void>((resolve, reject) => {
      server.close((error) => {
        if (error) {
          reject(error);
        } else {
          resolve();
        }
      });
    });
  }
}
