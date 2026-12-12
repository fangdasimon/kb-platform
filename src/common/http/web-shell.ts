import { existsSync } from 'node:fs';
import { join } from 'node:path';

import type { NestExpressApplication } from '@nestjs/platform-express';
import type { NextFunction, Request, Response } from 'express';

export const WEB_UI_PREFIX = '/ui';

const STATIC_ASSET_PATTERN = /\.(?:js|mjs|css|map|png|jpe?g|gif|svg|ico|webp|woff2?|ttf|eot)$/i;

/**
 * Serves the built admin SPA on /ui without touching the API routes. The
 * middleware is skipped when the build is absent (API-only deployments,
 * development), so the backend keeps working without a frontend build.
 */
export function configureWebShell(
  app: NestExpressApplication,
  webDistDir = join(process.cwd(), 'web', 'dist'),
): boolean {
  const indexFile = join(webDistDir, 'index.html');
  if (!existsSync(indexFile)) {
    return false;
  }

  app.useStaticAssets(webDistDir, { prefix: `${WEB_UI_PREFIX}/` });
  app.use(WEB_UI_PREFIX, (request: Request, response: Response, next: NextFunction) => {
    const method = request.method.toUpperCase();
    if (method !== 'GET' && method !== 'HEAD') {
      next();
      return;
    }
    if (request.path.startsWith('/assets/') || STATIC_ASSET_PATTERN.test(request.path)) {
      next();
      return;
    }
    response.sendFile(indexFile);
  });
  app.use((request: Request, response: Response, next: NextFunction) => {
    if (request.path === '/') {
      response.redirect(`${WEB_UI_PREFIX}/`);
      return;
    }
    next();
  });
  return true;
}
