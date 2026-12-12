interface HeaderResponse {
  setHeader: (name: string, value: string) => void;
}

type NextFunction = (error?: unknown) => void;

const CONTENT_SECURITY_POLICY = [
  "default-src 'self'",
  "script-src 'self'",
  // TDesign and Vue set inline style attributes; scripts stay external-only.
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data:",
  "font-src 'self' data:",
  "connect-src 'self'",
  "object-src 'none'",
  "frame-ancestors 'none'",
  "base-uri 'self'",
  "form-action 'self'",
].join('; ');

export const SECURITY_HEADERS: Readonly<Record<string, string>> = {
  'Content-Security-Policy': CONTENT_SECURITY_POLICY,
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'no-referrer',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
};

/**
 * Applies browser hardening headers to API and SPA responses. HSTS is left to
 * the TLS terminator (web-entry), which knows whether the host is localhost.
 */
export function createSecurityHeadersMiddleware(): (
  request: unknown,
  response: HeaderResponse,
  next: NextFunction,
) => void {
  return (_request, response, next) => {
    for (const [name, value] of Object.entries(SECURITY_HEADERS)) {
      response.setHeader(name, value);
    }
    next();
  };
}
