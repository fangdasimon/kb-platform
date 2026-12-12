export interface CookieOptions {
  maxAgeSeconds: number;
  secure: boolean;
  path?: string;
}

/** Parses one cookie from a Cookie header without pulling in a dependency. */
export function readCookie(header: string | string[] | undefined, name: string): string | null {
  if (!header) {
    return null;
  }
  const raw = Array.isArray(header) ? header.join(';') : header;
  for (const part of raw.split(';')) {
    const separator = part.indexOf('=');
    if (separator === -1) {
      continue;
    }
    if (part.slice(0, separator).trim() !== name) {
      continue;
    }
    try {
      return decodeURIComponent(part.slice(separator + 1).trim());
    } catch {
      return null;
    }
  }
  return null;
}

export function serializeCookie(name: string, value: string, options: CookieOptions): string {
  const path = options.path ?? '/';
  const parts = [
    `${name}=${encodeURIComponent(value)}`,
    `Path=${path}`,
    `Max-Age=${options.maxAgeSeconds}`,
    'HttpOnly',
    'SameSite=Lax',
  ];
  if (options.secure) {
    parts.push('Secure');
  }
  return parts.join('; ');
}

export function serializeClearedCookie(
  name: string,
  options: Omit<CookieOptions, 'maxAgeSeconds'>,
): string {
  return serializeCookie(name, '', { ...options, maxAgeSeconds: 0 });
}
