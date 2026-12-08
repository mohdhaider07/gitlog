import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  CheckCircle2,
  FolderGit2,
  Github,
  Globe,
  KeyRound,
  Loader2,
  Lock,
  LogOut,
  Search,
  X,
} from 'lucide-react';
import type { OriginBranchGraphData } from '../types/branchGraph';
import { formatIsoShort } from '../utils/formatters';

export interface AuthUserInfo {
  login: string;
  name: string | null;
  avatarUrl: string | null;
  authType: 'oauth' | 'pat';
}

interface AuthStatusResponse {
  connected: boolean;
  oauthConfigured: boolean;
  callbackUrl: string;
  user: AuthUserInfo | null;
}

interface GithubRepoSummary {
  id: number;
  fullName: string;
  owner: string;
  ownerType?: string;
  isCollaboratorOrOrg?: boolean;
  name: string;
  private: boolean;
  defaultBranch: string;
  pushedAt: string;
  description: string | null;
  htmlUrl: string;
}

interface GithubConnectPanelProps {
  mode: 'inline' | 'modal';
  currentRepo?: string | null;
  authUser: AuthUserInfo | null;
  onAuthChange: (user: AuthUserInfo | null) => void;
  onLoadGraphData: (data: OriginBranchGraphData) => void;
  onClose?: () => void;
  onBusyChange?: (busy: boolean) => void;
}

export function GithubConnectPanel({
  mode,
  currentRepo,
  authUser,
  onAuthChange,
  onLoadGraphData,
  onClose,
  onBusyChange,
}: GithubConnectPanelProps) {
  const [oauthConfigured, setOauthConfigured] = useState(true);
  const [callbackUrl, setCallbackUrl] = useState('');
  const [repos, setRepos] = useState<GithubRepoSummary[]>([]);
  const [isGithubAppToken, setIsGithubAppToken] = useState(false);
  const [repoScope, setRepoScope] = useState<'all' | 'owned' | 'collab'>('all');
  const [reposLoading, setReposLoading] = useState(false);
  const [repoSearch, setRepoSearch] = useState('');
  const [repoInput, setRepoInput] = useState('');
  const [maxBranches, setMaxBranches] = useState<number>(60);

  const [showPatForm, setShowPatForm] = useState(false);
  const [patInput, setPatInput] = useState('');
  const [authBusy, setAuthBusy] = useState(false);

  const [analyzing, setAnalyzing] = useState(false);
  const [progressPct, setProgressPct] = useState(0);
  const [progressDetail, setProgressDetail] = useState('');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    onBusyChange?.(analyzing);
  }, [analyzing, onBusyChange]);

  const fetchAuthAndRepos = useCallback(async () => {
    try {
      const res = await fetch('/api/auth/status');
      if (!res.ok) return;
      const status = (await res.json()) as AuthStatusResponse;
      setOauthConfigured(status.oauthConfigured);
      setCallbackUrl(status.callbackUrl);
      onAuthChange(status.user);

      if (status.connected) {
        setReposLoading(true);
        const repoRes = await fetch('/api/github/repos');
        if (repoRes.ok) {
          const body = (await repoRes.json()) as {
            isGithubAppToken?: boolean;
            repos: GithubRepoSummary[];
          };
          setIsGithubAppToken(Boolean(body.isGithubAppToken));
          setRepos(body.repos ?? []);
        }
        setReposLoading(false);
      } else {
        setIsGithubAppToken(false);
        setRepos([]);
      }
    } catch {
      setReposLoading(false);
    }
  }, [onAuthChange]);

  useEffect(() => {
    setErrorMsg(null);
    void fetchAuthAndRepos();
  }, [fetchAuthAndRepos]);

  useEffect(() => {
    const handleMessage = (event: MessageEvent) => {
      const origin = event.origin;
      const isAllowedOrigin =
        origin === window.location.origin ||
        origin.endsWith('.run.app') ||
        origin.endsWith('.vercel.app') ||
        origin.includes('localhost');
      if (!isAllowedOrigin) return;

      if (event.data?.type === 'OAUTH_AUTH_SUCCESS') {
        setAuthBusy(false);
        setErrorMsg(null);
        void fetchAuthAndRepos();
      } else if (event.data?.type === 'OAUTH_AUTH_ERROR') {
        setAuthBusy(false);
        setErrorMsg(
          typeof event.data.error === 'string'
            ? event.data.error
            : 'GitHub OAuth authorization failed.'
        );
      }
    };
    window.addEventListener('message', handleMessage);
    return () => window.removeEventListener('message', handleMessage);
  }, [fetchAuthAndRepos]);

  const handleConnectOAuth = async () => {
    setErrorMsg(null);
    setAuthBusy(true);
    try {
      const res = await fetch('/api/auth/github/url');
      const json = (await res.json()) as { url?: string; error?: string };
      if (!res.ok || !json.url) {
        setAuthBusy(false);
        setErrorMsg(json.error || 'Could not start GitHub OAuth flow.');
        if (res.status === 503) setShowPatForm(true);
        return;
      }
      const popup = window.open(
        json.url,
        'github_oauth_popup',
        'width=640,height=720,scrollbars=yes,resizable=yes'
      );
      if (!popup) {
        setAuthBusy(false);
        setErrorMsg('Popup was blocked by your browser. Please allow popups for this site.');
      }
    } catch (err) {
      setAuthBusy(false);
      setErrorMsg(err instanceof Error ? err.message : 'Failed to connect GitHub.');
    }
  };

  const handleConnectPat = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!patInput.trim()) return;
    setErrorMsg(null);
    setAuthBusy(true);
    try {
      const res = await fetch('/api/auth/pat', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Requested-With': 'XMLHttpRequest',
        },
        body: JSON.stringify({ token: patInput.trim() }),
      });
      const json = (await res.json()) as { user?: AuthUserInfo; error?: string };
      if (!res.ok || !json.user) {
        setErrorMsg(json.error || 'Token verification failed.');
      } else {
        setPatInput('');
        setShowPatForm(false);
        onAuthChange(json.user);
        void fetchAuthAndRepos();
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to save GitHub token.');
    } finally {
      setAuthBusy(false);
    }
  };

  const handleLogout = async () => {
    setAuthBusy(true);
    setErrorMsg(null);
    try {
      await fetch('/api/auth/logout', {
        method: 'POST',
        headers: { 'X-Requested-With': 'XMLHttpRequest' },
      });
      setRepos([]);
      onAuthChange(null);
      onClose?.();
    } finally {
      setAuthBusy(false);
    }
  };

  const handleAnalyze = async (targetRepo: string) => {
    const clean = targetRepo.trim();
    if (!clean) {
      setErrorMsg('Enter a repository as owner/repo or https://github.com/owner/repo.');
      return;
    }

    setErrorMsg(null);
    setAnalyzing(true);
    setProgressPct(5);
    setProgressDetail(`Starting analysis for ${clean}...`);

    try {
      const res = await fetch('/api/repo/analyze', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Requested-With': 'XMLHttpRequest',
        },
        body: JSON.stringify({
          repo: clean,
          maxBranches,
        }),
      });

      if (!res.ok) {
        const errJson = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(errJson.error || `Request failed (${res.status})`);
      }

      if (!res.body) {
        throw new Error('Streaming response unavailable.');
      }

      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';
      let finalData: OriginBranchGraphData | null = null;

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split('\n');
        buffer = lines.pop() ?? '';

        for (const line of lines) {
          const trimmed = line.trim();
          if (!trimmed) continue;
          const msg = JSON.parse(trimmed) as
            | { type: 'progress'; detail: string; progress: number }
            | { type: 'result'; data: OriginBranchGraphData }
            | { type: 'error'; message: string };

          if (msg.type === 'progress') {
            setProgressPct(msg.progress);
            setProgressDetail(msg.detail);
          } else if (msg.type === 'result') {
            finalData = msg.data;
          } else if (msg.type === 'error') {
            throw new Error(msg.message);
          }
        }
      }

      if (buffer.trim()) {
        const msg = JSON.parse(buffer.trim()) as
          | { type: 'result'; data: OriginBranchGraphData }
          | { type: 'error'; message: string };
        if (msg.type === 'result') finalData = msg.data;
        if (msg.type === 'error') throw new Error(msg.message);
      }

      if (!finalData) {
        throw new Error('Analysis finished without returning graph data.');
      }

      onLoadGraphData(finalData);
      onClose?.();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to analyze repository.');
    } finally {
      setAnalyzing(false);
    }
  };

  const ownedCount = useMemo(
    () => repos.filter((r) => !r.isCollaboratorOrOrg).length,
    [repos]
  );
  const collabCount = useMemo(
    () => repos.filter((r) => Boolean(r.isCollaboratorOrOrg)).length,
    [repos]
  );

  const filteredRepos = useMemo(() => {
    const q = repoSearch.trim().toLowerCase();
    return repos.filter((r) => {
      if (repoScope === 'owned' && r.isCollaboratorOrOrg) return false;
      if (repoScope === 'collab' && !r.isCollaboratorOrOrg) return false;
      if (!q) return true;
      return (
        r.fullName.toLowerCase().includes(q) ||
        (r.description?.toLowerCase().includes(q) ?? false)
      );
    });
  }, [repos, repoScope, repoSearch]);

  if (!authUser) {
    return (
      <div className="space-y-5">
        <div className="rounded-xl border border-slate-200 bg-white p-6 text-center space-y-4">
          <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-xl bg-slate-900 text-white shadow-xs">
            <Github className="h-6 w-6" />
          </div>
          <div className="space-y-1.5">
            <h2 className="text-lg font-semibold text-slate-950">
              Connect your GitHub account
            </h2>
            <p className="mx-auto max-w-md text-sm text-slate-600">
              Sign in with GitHub to list your repositories and dynamically draw live origin branches, PR merges, and checkout divergence.
            </p>
          </div>

          <div className="flex flex-wrap items-center justify-center gap-2.5 pt-1">
            {oauthConfigured && (
              <button
                type="button"
                disabled={authBusy}
                onClick={handleConnectOAuth}
                className="inline-flex items-center gap-2 rounded-lg bg-slate-900 px-5 py-2.5 text-sm font-medium text-white transition-colors hover:bg-slate-800 disabled:opacity-50"
              >
                {authBusy ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <Github className="h-4 w-4" />
                )}
                <span>Connect GitHub</span>
              </button>
            )}
            <button
              type="button"
              disabled={authBusy}
              onClick={() => setShowPatForm((v) => !v)}
              className="inline-flex items-center gap-2 rounded-lg border border-slate-200 bg-white px-4 py-2.5 text-sm font-medium text-slate-700 transition-colors hover:bg-slate-50"
            >
              <KeyRound className="h-4 w-4" />
              <span>Use Token (PAT)</span>
            </button>
          </div>

          {!oauthConfigured && callbackUrl && (
            <p className="mx-auto max-w-lg rounded-md border border-amber-200 bg-amber-50/70 px-3 py-2 text-[11px] text-amber-900">
              Server OAuth credentials (<span className="font-mono">GITHUB_CLIENT_ID</span> /{' '}
              <span className="font-mono">GITHUB_CLIENT_SECRET</span>) are not set. Set callback URL to{' '}
              <span className="font-mono break-all">{callbackUrl}</span>, or connect with a Personal Access Token.
            </p>
          )}

          {showPatForm && (
            <form
              onSubmit={handleConnectPat}
              className="mx-auto flex max-w-lg flex-wrap items-center gap-2 pt-2 text-left"
            >
              <input
                type="password"
                value={patInput}
                onChange={(e) => setPatInput(e.target.value)}
                placeholder="Paste read-only GitHub PAT (ghp_... or github_pat_...)"
                aria-label="GitHub Personal Access Token"
                className="h-9 min-w-[240px] flex-1 rounded-lg border border-slate-200 bg-white px-3 font-mono text-xs text-slate-900 placeholder:text-slate-400 focus-visible:outline-2 focus-visible:outline-blue-600"
              />
              <button
                type="submit"
                disabled={authBusy || !patInput.trim()}
                className="h-9 rounded-lg bg-blue-600 px-4 text-xs font-medium text-white hover:bg-blue-700 disabled:opacity-50"
              >
                {authBusy ? 'Verifying...' : 'Save Token'}
              </button>
            </form>
          )}

          {errorMsg && (
            <div className="mx-auto max-w-lg rounded-lg border border-red-200 bg-red-50 px-3.5 py-2.5 text-left text-xs text-red-800">
              {errorMsg}
            </div>
          )}
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-5">
      {/* Connected Account Strip */}
      <section className="rounded-lg border border-slate-200 bg-slate-50/70 p-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            {authUser.avatarUrl ? (
              <img
                src={authUser.avatarUrl}
                alt={authUser.login}
                className="h-8 w-8 rounded-full border border-slate-200 object-cover"
              />
            ) : (
              <div className="flex h-8 w-8 items-center justify-center rounded-full bg-slate-200 text-slate-700">
                <Github className="h-4 w-4" />
              </div>
            )}
            <div>
              <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-900">
                <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600" />
                <span>Connected as @{authUser.login}</span>
              </div>
              <p className="text-[11px] text-slate-500">
                Authenticated via {authUser.authType === 'oauth' ? 'GitHub OAuth' : 'Personal Access Token'} · Private &amp; public repos unlocked
              </p>
            </div>
          </div>
          <button
            type="button"
            disabled={authBusy || analyzing}
            onClick={handleLogout}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100 disabled:opacity-50"
          >
            <LogOut className="h-3.5 w-3.5" />
            <span>Disconnect</span>
          </button>
        </div>
      </section>

      {/* Repository Input */}
      <section className="space-y-2.5">
        <div className="flex items-center justify-between gap-2">
          <label
            htmlFor={`repo-input-${mode}`}
            className="text-xs font-semibold text-slate-800"
          >
            Repository URL or <span className="font-mono">owner/repo</span>
          </label>
          <label className="flex items-center gap-1.5 text-[11px] text-slate-600">
            <span>Max branches:</span>
            <select
              value={maxBranches}
              disabled={analyzing}
              onChange={(e) => setMaxBranches(Number(e.target.value))}
              className="h-7 rounded-md border border-slate-200 bg-white px-2 font-mono text-[11px] text-slate-800"
            >
              <option value={40}>40 (fastest)</option>
              <option value={60}>60 (recommended)</option>
              <option value={100}>100</option>
              <option value={150}>150 (large repo)</option>
            </select>
          </label>
        </div>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            void handleAnalyze(repoInput);
          }}
          className="flex flex-wrap items-center gap-2"
        >
          <input
            id={`repo-input-${mode}`}
            type="text"
            value={repoInput}
            disabled={analyzing}
            onChange={(e) => setRepoInput(e.target.value)}
            placeholder="e.g. Goldhorse-Capital/gsl-ewealthhub-next or https://github.com/owner/repo"
            className="h-9 min-w-[240px] flex-1 rounded-lg border border-slate-200 bg-white px-3 font-mono text-xs text-slate-900 placeholder:text-slate-400 focus-visible:outline-2 focus-visible:outline-blue-600"
          />
          <button
            type="submit"
            disabled={analyzing || !repoInput.trim()}
            className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-blue-600 px-4 text-xs font-medium text-white transition-colors hover:bg-blue-700 disabled:opacity-50"
          >
            {analyzing ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <FolderGit2 className="h-3.5 w-3.5" />
            )}
            <span>{analyzing ? 'Analyzing...' : 'Draw Branch Graph'}</span>
          </button>
        </form>
      </section>

      {/* Live Progress */}
      {analyzing && (
        <div className="rounded-lg border border-blue-200 bg-blue-50/70 p-3.5 space-y-2">
          <div className="flex items-center justify-between text-xs font-medium text-blue-900">
            <span className="truncate">{progressDetail || 'Fetching repository...'}</span>
            <span className="font-mono tabular-nums">{progressPct}%</span>
          </div>
          <div className="h-1.5 w-full overflow-hidden rounded-full bg-blue-100">
            <div
              className="h-full rounded-full bg-blue-600 transition-all duration-300"
              style={{ width: `${Math.max(4, Math.min(100, progressPct))}%` }}
            />
          </div>
        </div>
      )}

      {/* Error Banner */}
      {errorMsg && (
        <div className="rounded-lg border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs text-red-800">
          {errorMsg}
        </div>
      )}

      {/* Connected User Repo List */}
      <section className="space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-1 rounded-lg bg-slate-100 p-0.5 text-[11px]">
            {(
              [
                { id: 'all', label: `All (${repos.length})` },
                { id: 'owned', label: `Owned (${ownedCount})` },
                { id: 'collab', label: `Collaborator / Org (${collabCount})` },
              ] as const
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setRepoScope(tab.id)}
                className={`rounded-md px-2.5 py-1 font-medium transition-colors ${
                  repoScope === tab.id
                    ? 'bg-white text-slate-950 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>

          <div className="relative">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
            <input
              type="text"
              value={repoSearch}
              onChange={(e) => setRepoSearch(e.target.value)}
              placeholder="Filter repos..."
              aria-label="Filter your GitHub repositories"
              className="h-7 w-48 rounded-md border border-slate-200 bg-white pl-8 pr-2.5 text-xs text-slate-900 placeholder:text-slate-400 focus-visible:outline-2 focus-visible:outline-blue-600"
            />
          </div>
        </div>

        <div
          className={`${
            mode === 'inline' ? 'max-h-72' : 'max-h-56'
          } divide-y divide-slate-100 overflow-y-auto rounded-lg border border-slate-200 bg-white`}
        >
          {reposLoading ? (
            <div className="flex items-center justify-center gap-2 py-8 text-xs text-slate-500">
              <Loader2 className="h-4 w-4 animate-spin" />
              <span>Loading your repositories...</span>
            </div>
          ) : filteredRepos.length === 0 ? (
            <div className="px-4 py-6 text-center text-xs text-slate-500">
              No matching repositories found.
            </div>
          ) : (
            filteredRepos.map((r) => {
              const isActive = currentRepo === r.fullName;
              return (
                <button
                  key={r.id}
                  type="button"
                  disabled={analyzing}
                  onClick={() => {
                    setRepoInput(r.fullName);
                    void handleAnalyze(r.fullName);
                  }}
                  className={`flex w-full items-center justify-between gap-3 px-3.5 py-2.5 text-left transition-colors hover:bg-slate-50 disabled:opacity-50 ${
                    isActive ? 'bg-blue-50/50' : ''
                  }`}
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      {r.private ? (
                        <Lock className="h-3 w-3 shrink-0 text-amber-600" />
                      ) : (
                        <Globe className="h-3 w-3 shrink-0 text-slate-400" />
                      )}
                      <span className="truncate font-mono text-xs font-semibold text-slate-900">
                        {r.fullName}
                      </span>
                      <span className="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[10px] text-slate-600">
                        {r.defaultBranch}
                      </span>
                      {r.isCollaboratorOrOrg && (
                        <span className="rounded bg-blue-50 px-1.5 py-0.5 text-[10px] font-medium text-blue-700">
                          {r.ownerType === 'Organization' ? 'Org' : 'Collaborator'}
                        </span>
                      )}
                    </div>
                    {r.description && (
                      <p className="mt-0.5 truncate text-[11px] text-slate-500">
                        {r.description}
                      </p>
                    )}
                  </div>
                  <span className="shrink-0 font-mono text-[11px] text-slate-400 tabular-nums">
                    {formatIsoShort(r.pushedAt)}
                  </span>
                </button>
              );
            })
          )}
        </div>

        {(isGithubAppToken || collabCount === 0) && !reposLoading && (
          <p className="rounded-md border border-slate-200 bg-slate-50 px-3 py-2 text-[11px] leading-relaxed text-slate-600">
            <strong className="font-semibold text-slate-800">Missing a collaborator or org repo?</strong>{' '}
            {isGithubAppToken
              ? 'You signed in with a GitHub App token—GitHub only lists collaborator/org repos where that GitHub App is installed (or use a GitHub OAuth App / Classic PAT with repo scope to list all collaborator repos).'
              : 'For organization repos, approve the app under GitHub Settings → Applications → Authorized OAuth Apps, or enter owner/repo directly above.'}
          </p>
        )}
      </section>
    </div>
  );
}

interface ConnectRepoModalProps {
  isOpen: boolean;
  onClose: () => void;
  currentRepo: string | null;
  authUser: AuthUserInfo | null;
  onAuthChange: (user: AuthUserInfo | null) => void;
  onLoadGraphData: (data: OriginBranchGraphData) => void;
}

export function ConnectRepoModal({
  isOpen,
  onClose,
  currentRepo,
  authUser,
  onAuthChange,
  onLoadGraphData,
}: ConnectRepoModalProps) {
  const [analyzing, setAnalyzing] = useState(false);

  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !analyzing) {
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen, analyzing, onClose]);

  if (!isOpen) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/45 p-4 backdrop-blur-[1px]"
      onClick={(e) => {
        if (e.target === e.currentTarget && !analyzing) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="connect-github-title"
        className="flex max-h-[88vh] w-full max-w-2xl flex-col overflow-hidden rounded-xl border border-slate-200 bg-white shadow-2xl"
      >
        <div className="flex items-start justify-between gap-4 border-b border-slate-200 px-6 py-4">
          <div className="flex items-center gap-3">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-slate-900 text-white">
              <Github className="h-5 w-5" />
            </div>
            <div>
              <h2 id="connect-github-title" className="text-base font-semibold text-slate-950">
                Switch GitHub Repository
              </h2>
              <p className="text-xs text-slate-500">
                Fetch live branches, merged PRs, and commit divergence via GitHub GraphQL + REST.
              </p>
            </div>
          </div>
          <button
            type="button"
            disabled={analyzing}
            onClick={onClose}
            aria-label="Close repository dialog"
            className="rounded-md p-1.5 text-slate-400 transition-colors hover:bg-slate-100 hover:text-slate-700 disabled:opacity-40"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto px-6 py-5">
          <GithubConnectPanel
            mode="modal"
            currentRepo={currentRepo}
            authUser={authUser}
            onAuthChange={onAuthChange}
            onLoadGraphData={onLoadGraphData}
            onClose={onClose}
            onBusyChange={setAnalyzing}
          />
        </div>

        {currentRepo && (
          <div className="flex items-center justify-between border-t border-slate-200 bg-slate-50 px-6 py-3">
            <span className="font-mono text-[11px] text-slate-500">
              Active: <strong className="text-slate-800">{currentRepo}</strong>
            </span>
          </div>
        )}
      </div>
    </div>
  );
}
