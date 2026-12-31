import { SignJWT, createLocalJWKSet, exportJWK, generateKeyPair } from 'jose';
import { beforeAll, describe, expect, it } from 'vitest';
import { DomainError } from './errors';
import { allowedRedirect, googleVerifier, lichessVerifier } from './identity';

const CLIENT = 'test-client.apps.googleusercontent.com';

describe('Google ID token check', () => {
  let keys: ReturnType<typeof createLocalJWKSet>;
  let sign: (claims: Record<string, unknown>, opts?: { iss?: string; aud?: string; exp?: string | number; key?: CryptoKey }) => Promise<string>;
  let other: CryptoKey;

  beforeAll(async () => {
    const google = await generateKeyPair('RS256');
    other = (await generateKeyPair('RS256')).privateKey;
    const jwk = { ...(await exportJWK(google.publicKey)), kid: 'k1', alg: 'RS256' };
    keys = createLocalJWKSet({ keys: [jwk] });
    sign = (claims, o = {}) =>
      new SignJWT(claims)
        .setProtectedHeader({ alg: 'RS256', kid: 'k1' })
        .setIssuer(o.iss ?? 'https://accounts.google.com')
        .setAudience(o.aud ?? CLIENT)
        .setIssuedAt()
        .setExpirationTime(o.exp ?? '10m')
        .sign(o.key ?? google.privateKey);
  });

  it('returns the account id of a valid token, from either issuer spelling', async () => {
    const verify = googleVerifier(CLIENT, keys);
    expect(await verify(await sign({ sub: '1234567890' }))).toBe('1234567890');
    expect(await verify(await sign({ sub: '42' }, { iss: 'accounts.google.com' }))).toBe('42');
  });

  it('rejects a token for another app, another issuer, expired, forged, or with no sub', async () => {
    const verify = googleVerifier(CLIENT, keys);
    const bad = [
      await sign({ sub: '1' }, { aud: 'someone-else.apps.googleusercontent.com' }),
      await sign({ sub: '1' }, { iss: 'https://evil.example.com' }),
      await sign({ sub: '1' }, { exp: Math.floor(Date.now() / 1000) - 3600 }),
      await sign({ sub: '1' }, { key: other }),
      await sign({}),
      'not-a-jwt-at-all-but-long-enough',
    ];
    for (const t of bad) {
      await expect(verify(t)).rejects.toBeInstanceOf(DomainError);
      await expect(verify(t)).rejects.toMatchObject({ code: 'forbidden' });
    }
  });
});

describe('Lichess sign-in', () => {
  const origins = ['https://brainrot-chess.vercel.app'];
  const req = { code: 'abc', codeVerifier: 'v'.repeat(43), redirectUri: 'https://brainrot-chess.vercel.app/' };

  /** A fake lichess.org that records every call. */
  function fakeLichess(opts: { token?: number; account?: number; id?: unknown } = {}) {
    const calls: { method: string; url: string; body?: string; auth?: string }[] = [];
    const fetch = (async (url: string, init: RequestInit = {}) => {
      const headers = (init.headers ?? {}) as Record<string, string>;
      calls.push({ method: init.method ?? 'GET', url, body: init.body?.toString(), auth: headers.authorization });
      const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status });
      if (url.endsWith('/api/token') && init.method === 'POST') return json(opts.token ?? 200, { access_token: 'tok', token_type: 'Bearer' });
      if (url.endsWith('/api/account')) return json(opts.account ?? 200, { id: 'id' in opts ? opts.id : 'magnus_fan', username: 'Magnus_Fan' });
      if (url.endsWith('/api/token') && init.method === 'DELETE') return new Response(null, { status: 204 });
      return json(404, {});
    }) as unknown as typeof globalThis.fetch;
    return { fetch, calls };
  }

  it('swaps the code, reads the id, and revokes the token', async () => {
    const lichess = fakeLichess();
    expect(await lichessVerifier(origins, lichess.fetch)(req)).toBe('magnus_fan');
    expect(lichess.calls.map((c) => `${c.method} ${new URL(c.url).pathname}`)).toEqual([
      'POST /api/token', 'GET /api/account', 'DELETE /api/token',
    ]);
    const body = new URLSearchParams(lichess.calls[0].body);
    expect(Object.fromEntries(body)).toMatchObject({
      grant_type: 'authorization_code', code: 'abc', code_verifier: req.codeVerifier, redirect_uri: req.redirectUri, client_id: 'brainrot-chess',
    });
    expect(lichess.calls[1].auth).toBe('Bearer tok');
    expect(lichess.calls[2].auth).toBe('Bearer tok');
  });

  it('fails cleanly when Lichess refuses the code, and still revokes a token it got', async () => {
    const refused = fakeLichess({ token: 400 });
    await expect(lichessVerifier(origins, refused.fetch)(req)).rejects.toMatchObject({ code: 'forbidden' });
    expect(refused.calls).toHaveLength(1);

    const noAccount = fakeLichess({ account: 401 });
    await expect(lichessVerifier(origins, noAccount.fetch)(req)).rejects.toMatchObject({ code: 'forbidden' });
    expect(noAccount.calls.at(-1)?.method).toBe('DELETE');

    const weirdId = fakeLichess({ id: '../../etc' });
    await expect(lichessVerifier(origins, weirdId.fetch)(req)).rejects.toMatchObject({ code: 'forbidden' });
    expect(weirdId.calls.at(-1)?.method).toBe('DELETE');
  });

  it('only returns players to our own site or local development', async () => {
    expect(allowedRedirect('https://brainrot-chess.vercel.app/', origins)).toBe(true);
    expect(allowedRedirect('http://localhost:5173/', origins)).toBe(true);
    expect(allowedRedirect('https://evil.example.com/', origins)).toBe(false);
    expect(allowedRedirect('http://brainrot-chess.vercel.app/', origins)).toBe(false);
    expect(allowedRedirect('https://brainrot-chess.vercel.app.evil.com/', origins)).toBe(false);
    expect(allowedRedirect('not a url', origins)).toBe(false);
    const lichess = fakeLichess();
    await expect(lichessVerifier(origins, lichess.fetch)({ ...req, redirectUri: 'https://evil.example.com/' }))
      .rejects.toMatchObject({ code: 'bad_request' });
    expect(lichess.calls).toHaveLength(0);
  });
});
