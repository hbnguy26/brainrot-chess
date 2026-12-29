import { describe, expect, it } from 'vitest';
import { createApp } from './app';
import { originMatcher, parseOrigins } from './cors';
import type { DailyService } from './daily-service';

const allow = originMatcher(parseOrigins(' https://crazygames.com, https://*.crazygames.com ,'));

describe('CORS allowlist', () => {
  it('accepts the exact origin and its subdomains', () => {
    expect(allow('https://crazygames.com')).toBe('https://crazygames.com');
    expect(allow('https://games.crazygames.com')).toBe('https://games.crazygames.com');
    expect(allow('https://a.b.crazygames.com')).toBe('https://a.b.crazygames.com');
  });

  it('rejects look-alikes, other schemes and ports', () => {
    for (const o of [
      'https://evilcrazygames.com',
      'https://crazygames.com.evil.com',
      'http://games.crazygames.com',
      'https://games.crazygames.com:8443',
      'https://.crazygames.com',
      'https://brainrot-chess.vercel.app',
    ]) expect(allow(o)).toBeNull();
  });

  it('sends the header only to allowed origins', async () => {
    const app = createApp({} as DailyService, { corsOrigins: ['https://*.crazygames.com'] });
    const ok = await app.request('/api/health', { headers: { origin: 'https://games.crazygames.com' } });
    expect(ok.headers.get('access-control-allow-origin')).toBe('https://games.crazygames.com');
    const no = await app.request('/api/health', { headers: { origin: 'https://evil.example' } });
    expect(no.headers.get('access-control-allow-origin')).toBeNull();
  });
});
