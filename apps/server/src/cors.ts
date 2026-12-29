// CORS allowlist. CORS_ORIGIN is a comma-separated list; an entry may use one leading wildcard
// label, e.g. "https://*.crazygames.com" matches "https://games.crazygames.com" but not
// "https://crazygames.com" or "https://evil-crazygames.com".
export function parseOrigins(value: string | undefined): string[] {
  return (value ?? '').split(',').map((s) => s.trim()).filter(Boolean);
}

export function originMatcher(allowed: readonly string[]): (origin: string) => string | null {
  const exact = new Set(allowed.filter((a) => !a.includes('*')));
  const suffixes = allowed
    .filter((a) => a.includes('://*.'))
    .map((a) => {
      const [scheme, host] = a.split('://*.');
      return { prefix: `${scheme}://`, suffix: `.${host}` };
    });
  return (origin) => {
    if (exact.has(origin)) return origin;
    for (const { prefix, suffix } of suffixes) {
      if (!origin.startsWith(prefix) || !origin.endsWith(suffix)) continue;
      const label = origin.slice(prefix.length, -suffix.length);
      // Subdomain labels only: letters, digits, hyphens and dots. No ports, paths or empty label.
      if (/^[a-z0-9-]+(\.[a-z0-9-]+)*$/i.test(label)) return origin;
    }
    return null;
  };
}
