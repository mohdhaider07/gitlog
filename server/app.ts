import { randomBytes } from 'node:crypto';
import express, { type Express, type Request, type Response } from 'express';
import {
  analyzeGithubRepository,
  parseRepoInput,
} from './githubGraphBuilder.ts';
import {
  buildCookieHeader,
  decryptSessionPayload,
  encryptSessionPayload,
  parseCookies,
  signOAuthState,
  verifyOAuthState,
} from './sessionCrypto.ts';

const SESSION_COOKIE_NAME = 'gh_graph_session';
const OAUTH_STATE_COOKIE = 'gh_oauth_state';
const SESSION_MAX_AGE_SEC = 7 * 24 * 60 * 60;

function getAppBaseUrl(req: Request): string {
  const configured = process.env.APP_URL?.trim();
  if (configured && configured !== 'MY_APP_URL') {
    try {
      const parsed = new URL(configured);
      if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
        return configured.replace(/\/+$/, '');
      }
    } catch {
      // fall through to forwarded host
    }
  }
  const prodHost = process.env.VERCEL_PROJECT_PRODUCTION_URL?.trim();
  const vercelUrl = process.env.VERCEL_URL?.trim();
  const proto = req.get('x-forwarded-proto')?.split(',')[0]?.trim() || req.protocol || 'http';
  const host = req.get('x-forwarded-host')?.split(',')[0]?.trim() || req.get('host');
  if (host) {
    return `${proto}://${host}`;
  }
  if (prodHost) {
    return `https://${prodHost.replace(/^https?:\/\//, '').replace(/\/+$/, '')}`;
  }
  if (vercelUrl) {
    return `https://${vercelUrl.replace(/^https?:\/\//, '').replace(/\/+$/, '')}`;
  }
  return 'http://localhost:3000';
}

function verifySameOriginMutation(req: Request): boolean {
  if (req.get('x-requested-with') === 'XMLHttpRequest') {
    return true;
  }
  const origin = req.get('origin');
  if (!origin) return false;
  try {
    const originHost = new URL(origin).host;
    const expectedHosts = new Set<string>();
    const host = req.get('host');
    const fwdHost = req.get('x-forwarded-host')?.split(',')[0]?.trim();
    if (host) expectedHosts.add(host);
    if (fwdHost) expectedHosts.add(fwdHost);
    const appUrl = process.env.APP_URL?.trim();
    if (appUrl && appUrl !== 'MY_APP_URL') {
      try {
        expectedHosts.add(new URL(appUrl).host);
      } catch {
        // ignore invalid APP_URL
      }
    }
    return expectedHosts.has(originHost);
  } catch {
    return false;
  }
}

function getSessionFromReq(req: Request) {
  const cookies = parseCookies(req.headers.cookie);
  return decryptSessionPayload(cookies[SESSION_COOKIE_NAME]);
}

async function fetchGithubUser(token: string): Promise<{
  login: string;
  name: string | null;
  avatar_url: string | null;
}> {
  const res = await fetch('https://api.github.com/user', {
    headers: {
      Accept: 'application/vnd.github+json',
      Authorization: `Bearer ${token}`,
      'User-Agent': 'gsl-origin-branch-visualizer/1.0',
      'X-GitHub-Api-Version': '2022-11-28',
    },
  });
  if (!res.ok) {
    throw new Error(`GitHub authentication failed (${res.status}).`);
  }
  return (await res.json()) as {
    login: string;
    name: string | null;
    avatar_url: string | null;
  };
}

export function createApiApp(): Express {
  const app = express();
  app.set('trust proxy', 1);
  app.use(express.json({ limit: '1mb' }));

  // 1. Auth Status (never returns tokens or secrets)
  app.get('/api/auth/status', (req: Request, res: Response) => {
    const session = getSessionFromReq(req);
    const oauthConfigured = Boolean(
      process.env.GITHUB_CLIENT_ID?.trim() && process.env.GITHUB_CLIENT_SECRET?.trim()
    );
    const callbackUrl = `${getAppBaseUrl(req)}/auth/callback`;

    res.json({
      connected: Boolean(session),
      oauthConfigured,
      callbackUrl,
      user: session
        ? {
            login: session.login,
            name: session.name,
            avatarUrl: session.avatarUrl,
            authType: session.authType,
          }
        : null,
    });
  });

  // 2. OAuth Authorization URL (popup opens GitHub directly)
  app.get('/api/auth/github/url', (req: Request, res: Response) => {
    const clientId = process.env.GITHUB_CLIENT_ID?.trim();
    const clientSecret = process.env.GITHUB_CLIENT_SECRET?.trim();
    if (!clientId || !clientSecret) {
      res.status(503).json({
        error:
          'GitHub OAuth is not configured on this server (missing GITHUB_CLIENT_ID / GITHUB_CLIENT_SECRET). Use a Personal Access Token or analyze a public repo.',
      });
      return;
    }

    const redirectUri = `${getAppBaseUrl(req)}/auth/callback`;
    const nonce = randomBytes(16).toString('hex');
    const stateToken = signOAuthState({
      nonce,
      redirectUri,
      exp: Date.now() + 10 * 60 * 1000,
    });

    res.setHeader(
      'Set-Cookie',
      buildCookieHeader(OAUTH_STATE_COOKIE, nonce, { maxAgeSec: 600 })
    );

    const params = new URLSearchParams({
      client_id: clientId,
      redirect_uri: redirectUri,
      scope: 'repo read:user',
      state: stateToken,
    });

    res.json({
      url: `https://github.com/login/oauth/authorize?${params.toString()}`,
      redirectUri,
    });
  });

  // 3. OAuth Callback (handles /auth/callback and /auth/callback/)
  const handleOAuthCallback = async (req: Request, res: Response) => {
    const code = typeof req.query.code === 'string' ? req.query.code : '';
    const state = typeof req.query.state === 'string' ? req.query.state : '';
    const oauthError = typeof req.query.error === 'string' ? req.query.error : '';

    const sendPopupResult = (ok: boolean, message: string) => {
      const payload = JSON.stringify(
        ok
          ? { type: 'OAUTH_AUTH_SUCCESS' }
          : { type: 'OAUTH_AUTH_ERROR', error: message }
      )
        .replace(/</g, '\\u003c')
        .replace(/>/g, '\\u003e');
      res.status(ok ? 200 : 400).setHeader('Content-Type', 'text/html; charset=utf-8');
      res.send(`<!doctype html>
<html>
  <body style="font-family: system-ui, sans-serif; padding: 24px; color: #0f172a;">
    <p id="status"></p>
    <script>
      (function () {
        var msg = ${payload};
        document.getElementById('status').textContent = msg.type === 'OAUTH_AUTH_SUCCESS'
          ? 'GitHub connected. Closing window...'
          : (msg.error || 'GitHub authentication failed.');
        if (window.opener) {
          window.opener.postMessage(msg, '*');
          if (msg.type === 'OAUTH_AUTH_SUCCESS') {
            window.close();
          }
        } else if (msg.type === 'OAUTH_AUTH_SUCCESS') {
          window.location.href = '/';
        }
      })();
    </script>
  </body>
</html>`);
    };

    if (oauthError) {
      sendPopupResult(false, `GitHub denied authorization (${oauthError}).`);
      return;
    }

    const verifiedState = verifyOAuthState(state);
    const cookies = parseCookies(req.headers.cookie);
    const cookieNonce = cookies[OAUTH_STATE_COOKIE];

    if (!code || !verifiedState || (cookieNonce && cookieNonce !== verifiedState.nonce)) {
      sendPopupResult(false, 'Invalid or expired OAuth state. Please try connecting again.');
      return;
    }

    const clientId = process.env.GITHUB_CLIENT_ID?.trim();
    const clientSecret = process.env.GITHUB_CLIENT_SECRET?.trim();
    if (!clientId || !clientSecret) {
      sendPopupResult(false, 'Server GitHub OAuth credentials are not configured.');
      return;
    }

    try {
      const tokenRes = await fetch('https://github.com/login/oauth/access_token', {
        method: 'POST',
        headers: {
          Accept: 'application/json',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          client_id: clientId,
          client_secret: clientSecret,
          code,
          redirect_uri: verifiedState.redirectUri,
        }),
      });

      if (!tokenRes.ok) {
        sendPopupResult(false, `Failed to exchange GitHub code (${tokenRes.status}).`);
        return;
      }

      const tokenJson = (await tokenRes.json()) as {
        access_token?: string;
        error?: string;
        error_description?: string;
      };
      if (!tokenJson.access_token) {
        sendPopupResult(
          false,
          tokenJson.error_description || tokenJson.error || 'Missing access token from GitHub.'
        );
        return;
      }

      const ghUser = await fetchGithubUser(tokenJson.access_token);
      const encryptedSession = encryptSessionPayload({
        accessToken: tokenJson.access_token,
        login: ghUser.login,
        name: ghUser.name,
        avatarUrl: ghUser.avatar_url,
        authType: 'oauth',
        exp: Date.now() + SESSION_MAX_AGE_SEC * 1000,
      });

      res.setHeader('Set-Cookie', [
        buildCookieHeader(SESSION_COOKIE_NAME, encryptedSession, {
          maxAgeSec: SESSION_MAX_AGE_SEC,
        }),
        buildCookieHeader(OAUTH_STATE_COOKIE, '', { maxAgeSec: 0 }),
      ]);
      sendPopupResult(true, 'Connected');
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'GitHub OAuth error';
      sendPopupResult(false, msg);
    }
  };

  app.get(['/auth/callback', '/auth/callback/'], handleOAuthCallback);

  // 4. Optional PAT Sign-In (encrypted HttpOnly cookie, zero browser token storage)
  app.post('/api/auth/pat', async (req: Request, res: Response) => {
    if (!verifySameOriginMutation(req)) {
      res.status(403).json({ error: 'Forbidden cross-origin request.' });
      return;
    }

    const token = typeof req.body?.token === 'string' ? req.body.token.trim() : '';
    if (!token || token.length < 10 || token.length > 300 || /\s/.test(token)) {
      res.status(400).json({ error: 'Please provide a valid GitHub Personal Access Token.' });
      return;
    }

    try {
      const ghUser = await fetchGithubUser(token);
      const encryptedSession = encryptSessionPayload({
        accessToken: token,
        login: ghUser.login,
        name: ghUser.name,
        avatarUrl: ghUser.avatar_url,
        authType: 'pat',
        exp: Date.now() + SESSION_MAX_AGE_SEC * 1000,
      });

      res.setHeader(
        'Set-Cookie',
        buildCookieHeader(SESSION_COOKIE_NAME, encryptedSession, {
          maxAgeSec: SESSION_MAX_AGE_SEC,
        })
      );
      res.json({
        connected: true,
        user: {
          login: ghUser.login,
          name: ghUser.name,
          avatarUrl: ghUser.avatar_url,
          authType: 'pat',
        },
      });
    } catch (err) {
      res.status(401).json({
        error: err instanceof Error ? err.message : 'Invalid GitHub token.',
      });
    }
  });

  // 5. Logout
  app.post('/api/auth/logout', (req: Request, res: Response) => {
    if (!verifySameOriginMutation(req)) {
      res.status(403).json({ error: 'Forbidden cross-origin request.' });
      return;
    }
    res.setHeader(
      'Set-Cookie',
      buildCookieHeader(SESSION_COOKIE_NAME, '', { maxAgeSec: 0 })
    );
    res.json({ connected: false });
  });

  // 6. List User Repositories (owned, collaborator, organization, & GitHub App installations)
  app.get('/api/github/repos', async (req: Request, res: Response) => {
    const session = getSessionFromReq(req);
    if (!session) {
      res.status(401).json({ error: 'Not authenticated with GitHub.' });
      return;
    }

    interface GhRepoRaw {
      id: number;
      full_name: string;
      owner: { login: string; type?: string };
      name: string;
      private: boolean;
      default_branch: string;
      pushed_at: string | null;
      updated_at: string;
      description: string | null;
      html_url: string;
    }

    const ghHeaders = {
      Accept: 'application/vnd.github+json',
      Authorization: `Bearer ${session.accessToken}`,
      'User-Agent': 'gsl-origin-branch-visualizer/1.0',
      'X-GitHub-Api-Version': '2022-11-28',
    };

    try {
      const repoById = new Map<number, GhRepoRaw>();
      const MAX_PAGES = 5;

      for (let page = 1; page <= MAX_PAGES; page++) {
        const ghRes = await fetch(
          `https://api.github.com/user/repos?visibility=all&affiliation=owner,collaborator,organization_member&sort=pushed&direction=desc&per_page=100&page=${page}`,
          { headers: ghHeaders }
        );

        if (!ghRes.ok) {
          if (page === 1) {
            res.status(ghRes.status).json({ error: `Failed to fetch repositories (${ghRes.status}).` });
            return;
          }
          break;
        }

        const pageRepos = (await ghRes.json()) as GhRepoRaw[];
        for (const r of pageRepos) {
          repoById.set(r.id, r);
        }
        if (pageRepos.length < 100) break;
      }

      // If authenticated with a GitHub App user token (ghu_*), also fetch repos from accessible installations
      const isGithubAppToken = session.accessToken.startsWith('ghu_');
      if (isGithubAppToken) {
        try {
          const instRes = await fetch('https://api.github.com/user/installations?per_page=100', {
            headers: ghHeaders,
          });
          if (instRes.ok) {
            const instBody = (await instRes.json()) as {
              installations?: Array<{ id: number }>;
            };
            for (const inst of (instBody.installations ?? []).slice(0, 15)) {
              const instReposRes = await fetch(
                `https://api.github.com/user/installations/${inst.id}/repositories?per_page=100`,
                { headers: ghHeaders }
              );
              if (!instReposRes.ok) continue;
              const instReposBody = (await instReposRes.json()) as {
                repositories?: GhRepoRaw[];
              };
              for (const r of instReposBody.repositories ?? []) {
                repoById.set(r.id, r);
              }
            }
          }
        } catch {
          // ignore optional installation lookup failures
        }
      }

      const selfLoginLower = session.login.toLowerCase();
      const repos = Array.from(repoById.values())
        .map((r) => ({
          id: r.id,
          fullName: r.full_name,
          owner: r.owner.login,
          ownerType: r.owner.type ?? 'User',
          isCollaboratorOrOrg: r.owner.login.toLowerCase() !== selfLoginLower,
          name: r.name,
          private: r.private,
          defaultBranch: r.default_branch,
          pushedAt: r.pushed_at ?? r.updated_at,
          description: r.description,
          htmlUrl: r.html_url,
        }))
        .sort((a, b) => b.pushedAt.localeCompare(a.pushedAt));

      res.json({
        isGithubAppToken,
        repos,
      });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Unable to fetch GitHub repositories.',
      });
    }
  });

  // 7. Analyze GitHub Repository -> Stream NDJSON progress + OriginBranchGraphData
  app.post('/api/repo/analyze', async (req: Request, res: Response) => {
    if (!verifySameOriginMutation(req)) {
      res.status(403).json({ error: 'Forbidden cross-origin request.' });
      return;
    }

    const repoInput = typeof req.body?.repo === 'string' ? req.body.repo : '';
    const parsed = parseRepoInput(repoInput);
    if (!parsed) {
      res.status(400).json({
        error: 'Enter a valid GitHub repository as "owner/repo" or "https://github.com/owner/repo".',
      });
      return;
    }

    const rawMaxBranches = Number(req.body?.maxBranches);
    const maxBranches = Number.isFinite(rawMaxBranches)
      ? Math.max(10, Math.min(200, Math.round(rawMaxBranches)))
      : 60;

    const session = getSessionFromReq(req);

    res.status(200);
    res.setHeader('Content-Type', 'application/x-ndjson; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('X-Accel-Buffering', 'no');

    const writeLine = (obj: unknown) => {
      if (!res.writableEnded) {
        res.write(`${JSON.stringify(obj)}\n`);
      }
    };

    try {
      const data = await analyzeGithubRepository({
        owner: parsed.owner,
        repo: parsed.repo,
        token: session?.accessToken,
        maxBranches,
        onProgress: (ev) => {
          writeLine({ type: 'progress', ...ev });
        },
      });
      writeLine({ type: 'result', data });
      res.end();
    } catch (err) {
      writeLine({
        type: 'error',
        message: err instanceof Error ? err.message : 'Failed to analyze repository.',
      });
      res.end();
    }
  });

  return app;
}
