export interface PathBearingRequest {
  originalUrl?: string;
  url?: string;
}

/** Path only (no query string), capped for log/metric field sanity. */
export function pathWithoutQuery(request: PathBearingRequest): string {
  const raw = request.originalUrl ?? request.url ?? '/';
  return (raw.split('?')[0] ?? '/').slice(0, 300);
}
