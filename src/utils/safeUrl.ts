/** Browsers read "\" as "/" and strip tabs/newlines, so "/\evil.com" would leave the site. */
const UNSAFE_CHARS = /[\\\u0000-\u001f]/;

/** Root-relative path on this site ("/documents/x.pdf"), or undefined. */
export function safeLocalPath(url?: string | null): string | undefined {
  return url && /^\/(?!\/)/.test(url) && !UNSAFE_CHARS.test(url) ? url : undefined;
}

/** Absolute https:// address, or undefined. */
export function safeExternalUrl(url?: string | null): string | undefined {
  return url && /^https:\/\//i.test(url) && !UNSAFE_CHARS.test(url) ? url : undefined;
}

export function safeHref(url?: string | null): string | undefined {
  return safeLocalPath(url) ?? safeExternalUrl(url);
}
