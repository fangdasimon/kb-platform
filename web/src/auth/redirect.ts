/** Only same-origin, non-login paths are accepted as post-login targets. */
export function sanitizeRedirect(value: unknown, origin: string): string {
  if (typeof value !== 'string' || !value.startsWith('/') || value.includes('\\')) {
    return '/';
  }
  try {
    const url = new URL(value, origin);
    if (url.origin !== origin || url.pathname.replace(/\/+$/, '') === '/login') {
      return '/';
    }
    return `${url.pathname}${url.search}${url.hash}`;
  } catch {
    return '/';
  }
}
