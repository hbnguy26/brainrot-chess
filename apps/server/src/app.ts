// HTTP adapter: validates input with the shared contracts and maps domain errors to status codes.
import {
  API_VERSION, type AuthConfigDTO, DailyMoveRequest, type ErrorDTO, FeedbackRequest, GameReportRequest, GoogleSignInRequest,
  LichessSignInRequest, PlayerQuery, ResetDailyRequest, SetNameRequest, StartDailyRequest, dayString,
} from '@brainrot/contracts';
import { zValidator } from '@hono/zod-validator';
import { type Context, Hono } from 'hono';
import { cors } from 'hono/cors';
import { HTTPException } from 'hono/http-exception';
import type { ContentfulStatusCode } from 'hono/utils/http-status';
import { z } from 'zod';
import { originMatcher } from './cors';
import type { AccountsService } from './accounts';
import type { DailyService } from './daily-service';
import { DomainError, HTTP_STATUS } from './errors';
import type { FeedbackService } from './feedback';
import type { PlayedGamesService } from './played-games';

const badRequest = (result: { success: boolean; error?: unknown }, c: Context) => {
  if (result.success) return;
  const message = result.error instanceof z.ZodError ? z.prettifyError(result.error) : 'Invalid request';
  return c.json<ErrorDTO>({ error: 'bad_request', message }, 400);
};

export function createApp(daily: DailyService, opts: {
  corsOrigins?: readonly string[]; feedback?: FeedbackService; playedGames?: PlayedGamesService;
  accounts?: AccountsService; auth?: AuthConfigDTO;
} = {}) {
  const app = new Hono();
  if (opts.corsOrigins?.length) app.use('/api/*', cors({ origin: originMatcher(opts.corsOrigins) }));

  app.onError((err, c) => {
    if (err instanceof DomainError) {
      return c.json<ErrorDTO>({ error: err.code, message: err.message }, HTTP_STATUS[err.code] as ContentfulStatusCode);
    }
    // Hono's own client errors, e.g. a malformed JSON body: still the client's fault, not a 500.
    if (err instanceof HTTPException && err.status < 500) {
      return c.json<ErrorDTO>({ error: 'bad_request', message: err.message }, err.status as ContentfulStatusCode);
    }
    console.error(err);
    return c.json<ErrorDTO>({ error: 'internal', message: 'Something broke on our side.' }, 500);
  });

  app.get('/api/health', (c) => c.json({ ok: true, apiVersion: API_VERSION }));

  app.get('/api/daily', async (c) => c.json(await daily.todayChallenge()));

  app.post('/api/daily/start', zValidator('json', StartDailyRequest, badRequest), async (c) =>
    c.json(await daily.start(c.req.valid('json').playerId)),
  );

  app.post('/api/daily/reset', zValidator('json', ResetDailyRequest, badRequest), async (c) =>
    c.json(await daily.reset(c.req.valid('json'))),
  );

  app.post(
    '/api/daily/games/:gameId/moves',
    zValidator('param', z.object({ gameId: z.uuid() }), badRequest),
    zValidator('json', DailyMoveRequest, badRequest),
    async (c) => c.json(await daily.move(c.req.valid('param').gameId, c.req.valid('json'))),
  );

  app.get('/api/daily/me', zValidator('query', PlayerQuery, badRequest), async (c) =>
    c.json(await daily.me(c.req.valid('query').playerId)),
  );

  app.get('/api/daily/:day/leaderboard', zValidator('param', z.object({ day: dayString }), badRequest), async (c) =>
    c.json(await daily.leaderboard(c.req.valid('param').day)),
  );

  app.get('/api/ratings', zValidator('query', PlayerQuery.partial(), badRequest), async (c) =>
    c.json(await daily.ratings(c.req.valid('query').playerId)),
  );

  const accounts = opts.accounts;
  if (accounts) {
    // Which sign-in buttons to show. The Google client id is public by design (it is in every login page).
    app.get('/api/auth/config', (c) => c.json<AuthConfigDTO>(opts.auth ?? { googleClientId: null, lichess: false }));
    app.get('/api/players/me', zValidator('query', PlayerQuery, badRequest), async (c) =>
      c.json(await accounts.account(c.req.valid('query').playerId)),
    );
    app.post('/api/players/name', zValidator('json', SetNameRequest, badRequest), async (c) => {
      const { playerId, name } = c.req.valid('json');
      return c.json(await accounts.setName(playerId, name));
    });
    app.post('/api/auth/google', zValidator('json', GoogleSignInRequest, badRequest), async (c) => {
      const { playerId, credential } = c.req.valid('json');
      return c.json(await accounts.signInGoogle(playerId, credential));
    });
    app.post('/api/auth/lichess', zValidator('json', LichessSignInRequest, badRequest), async (c) => {
      const { playerId, ...code } = c.req.valid('json');
      return c.json(await accounts.signInLichess(playerId, code));
    });
  }

  const feedback = opts.feedback;
  if (feedback) {
    app.post('/api/feedback', zValidator('json', FeedbackRequest, badRequest), async (c) => {
      await feedback.submit(c.req.valid('json').message);
      return c.json({ ok: true });
    });
  }

  const playedGames = opts.playedGames;
  if (playedGames) {
    app.post('/api/games/report', zValidator('json', GameReportRequest, badRequest), async (c) =>
      c.json({ ok: true, ...(await playedGames.report(c.req.valid('json'))) }),
    );
  }

  return app;
}
