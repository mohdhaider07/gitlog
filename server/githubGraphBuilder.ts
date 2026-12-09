import { createHash } from 'node:crypto';
import type {
  BranchRecord,
  CheckedOutEdge,
  CheckedOutInfo,
  CommitSummary,
  ImpliedContainedEntry,
  IntegrationPathEntry,
  MergeEdge,
  MergeEventRecord,
  MergedIntoEntry,
  OriginBranchGraphData,
  PrInfo,
  ReceivedMergeEntry,
  TimelineEventRecord,
  VisualHint,
} from '../src/types/branchGraph.ts';

const GITHUB_OWNER_RE = /^[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,37}[a-zA-Z0-9])?$/;
const GITHUB_REPO_RE = /^[a-zA-Z0-9._-]{1,100}$/;

const VISUAL_LEGEND = {
  checkout: {
    colorKey: 'checkout',
    label: 'Checked out / branched from',
    suggestedColor: '#3B82F6',
    suggestedStroke: 'solid',
  },
  pr_merge: {
    colorKey: 'pr_merge',
    label: 'Merged via Pull Request (squash)',
    suggestedColor: '#10B981',
    suggestedStroke: 'solid',
  },
  local_branch_merge: {
    colorKey: 'local_branch_merge',
    label: 'Local/direct merge between origin branches (no PR)',
    suggestedColor: '#EC4899',
    suggestedStroke: 'dashed',
  },
  integration_path: {
    colorKey: 'integration_path',
    label: 'Multi-hop path (local merge then later PR)',
    suggestedColor: '#F59E0B',
    suggestedStroke: 'dotted',
  },
};

const FIELDS_GUIDE: Record<string, string> = {
  'branches[].parent': 'Origin branch where this branch was originally checked out / forked from.',
  'branches[].checkedOut': 'Original divergence timestamp, fork commit, and unique commit count on --first-parent.',
  'branches[].mergedInto': 'Outgoing: this branch merged into another origin branch (direct_merge or pull_request_*).',
  'branches[].receivedMerges': 'Incoming: another origin branch/PR landed into this branch.',
  'branches[].integrationPath': 'Chronologically valid multi-hop path (A -> viaBranch -> thenIntoBranch with thenAt >= viaAt).',
  'branches[].summary': 'Quick parent + PR counts + integrationPath counts.',
  timeline: 'Chronological checked_out + merged events in UTC order.',
  'diagram.checkedOutEdges': 'parent -> child checkout edges.',
  'diagram.mergeEdges': 'source -> target merge/PR edges.',
  '*.visual': 'Color/stroke hints matching meta.visualLegend.',
};

const VISUAL_HINTS: Record<'checkout' | 'pr_merge' | 'local_branch_merge' | 'integration_path', VisualHint> = {
  checkout: {
    colorKey: 'checkout',
    label: 'Checked out / branched from',
    suggestedColor: '#3B82F6',
    suggestedStroke: 'solid',
    isLocalBranchMerge: false,
    isPullRequest: false,
  },
  pr_merge: {
    colorKey: 'pr_merge',
    label: 'Merged via Pull Request',
    suggestedColor: '#10B981',
    suggestedStroke: 'solid',
    isLocalBranchMerge: false,
    isPullRequest: true,
  },
  local_branch_merge: {
    colorKey: 'local_branch_merge',
    label: 'Local/direct merge between origin branches (no PR)',
    suggestedColor: '#EC4899',
    suggestedStroke: 'dashed',
    isLocalBranchMerge: true,
    isPullRequest: false,
  },
  integration_path: {
    colorKey: 'integration_path',
    label: 'Multi-hop path (local merge then later PR)',
    suggestedColor: '#F59E0B',
    suggestedStroke: 'dotted',
    isLocalBranchMerge: false,
    isPullRequest: false,
    isIntegrationPath: true,
  },
};

export interface ProgressEvent {
  step: string;
  detail: string;
  progress: number;
}

export interface AnalyzeRepoOptions {
  owner: string;
  repo: string;
  token?: string;
  maxBranches?: number;
  onProgress?: (ev: ProgressEvent) => void;
}

interface RawCommitNode {
  oid: string;
  committedDate: string;
  messageHeadline: string;
  authorName: string;
  authorEmail: string;
  parents: string[];
  parentTotalCount: number;
}

interface RawBranchSeed {
  name: string;
  tip: RawCommitNode;
}

interface RawPrNode {
  number: number;
  url: string;
  title: string;
  mergedAt: string;
  headRefName: string;
  headRefOid: string | null;
  baseRefName: string;
  mergeCommit: RawCommitNode | null;
}

interface CacheEntry {
  expiresAt: number;
  data: OriginBranchGraphData;
}

const CACHE_TTL_MS = 10 * 60 * 1000;
const MAX_CACHE_ENTRIES = 16;
const graphCache = new Map<string, CacheEntry>();

export function parseRepoInput(input: string): { owner: string; repo: string } | null {
  const trimmed = input.trim().replace(/\.git$/i, '').replace(/\/+$/, '');
  const ghUrlMatch = trimmed.match(/^https?:\/\/github\.com\/([^/]+)\/([^/]+)(?:\/.*)?$/i);
  const candidateOwner = ghUrlMatch ? ghUrlMatch[1] : trimmed.split('/')[0];
  const candidateRepo = ghUrlMatch ? ghUrlMatch[2] : trimmed.split('/')[1];

  if (!candidateOwner || !candidateRepo || (!ghUrlMatch && trimmed.split('/').length !== 2)) {
    return null;
  }
  if (!GITHUB_OWNER_RE.test(candidateOwner) || !GITHUB_REPO_RE.test(candidateRepo)) {
    return null;
  }
  if (candidateRepo === '.' || candidateRepo === '..') {
    return null;
  }
  return { owner: candidateOwner, repo: candidateRepo };
}

function toCommitSummary(c: RawCommitNode): CommitSummary {
  const ts = Math.floor(new Date(c.committedDate).getTime() / 1000);
  return {
    hash: c.oid,
    short: c.oid.slice(0, 8),
    date: c.committedDate,
    subject: c.messageHeadline || '(no subject)',
    authorName: c.authorName || 'Unknown',
    authorEmail: c.authorEmail || undefined,
    timestamp: Number.isFinite(ts) ? ts : undefined,
  };
}

function isTrunkName(name: string, defaultBranch: string): boolean {
  if (name === defaultBranch) return true;
  if (/^(main|master|dev|develop|development|staging|production|prod|uat)$/i.test(name)) {
    return true;
  }
  if (/^(pre-release|release|hotfix\/release)/i.test(name)) {
    return true;
  }
  return false;
}

function trunkPriority(name: string, defaultBranch: string): number {
  if (name === defaultBranch || name === 'main' || name === 'master') return 0;
  if (name === 'dev' || name === 'develop') return 1;
  if (/^pre-release/i.test(name)) return 2;
  if (/^release/i.test(name)) return 3;
  if (/^(staging|uat|prod|production)$/i.test(name)) return 4;
  return 10;
}

class GitHubApiError extends Error {
  status: number;
  rateLimited: boolean;

  constructor(message: string, status: number, rateLimited = false) {
    super(message);
    this.status = status;
    this.rateLimited = rateLimited;
  }
}

async function githubFetchJson<T>(
  url: string,
  options: {
    method?: 'GET' | 'POST';
    token?: string;
    body?: unknown;
  }
): Promise<T> {
  const headers: Record<string, string> = {
    Accept: 'application/vnd.github+json',
    'User-Agent': 'gsl-origin-branch-visualizer/1.0',
    'X-GitHub-Api-Version': '2022-11-28',
  };
  if (options.token) {
    headers.Authorization = `Bearer ${options.token}`;
  }
  if (options.body !== undefined) {
    headers['Content-Type'] = 'application/json';
  }

  const res = await fetch(url, {
    method: options.method ?? 'GET',
    headers,
    body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
  });

  if (!res.ok) {
    const remaining = res.headers.get('x-ratelimit-remaining');
    const resetAt = res.headers.get('x-ratelimit-reset');
    const text = await res.text().catch(() => '');
    const isRateLimit = res.status === 403 && remaining === '0';
    if (isRateLimit) {
      const resetHint = resetAt
        ? ` Resets at ${new Date(Number(resetAt) * 1000).toLocaleTimeString()}.`
        : '';
      throw new GitHubApiError(
        `GitHub API rate limit exceeded.${resetHint} Connect GitHub or try again later.`,
        res.status,
        true
      );
    }
    let detail = text.slice(0, 200);
    try {
      const parsed = JSON.parse(text) as { message?: string };
      if (parsed.message) detail = parsed.message;
    } catch {
      // keep raw snippet
    }
    throw new GitHubApiError(`GitHub API error (${res.status}): ${detail}`, res.status);
  }

  return (await res.json()) as T;
}

async function githubGraphql<T>(
  query: string,
  variables: Record<string, unknown>,
  token: string
): Promise<T> {
  const payload = await githubFetchJson<{
    data?: T;
    errors?: Array<{ message: string; type?: string }>;
  }>('https://api.github.com/graphql', {
    method: 'POST',
    token,
    body: { query, variables },
  });

  if (payload.errors && payload.errors.length > 0 && !payload.data) {
    throw new GitHubApiError(payload.errors.map((e) => e.message).join('; '), 502);
  }
  if (!payload.data) {
    throw new GitHubApiError('Empty response from GitHub GraphQL API', 502);
  }
  return payload.data;
}

interface GqlCommitShape {
  oid: string;
  committedDate: string;
  messageHeadline: string;
  author?: { name?: string | null; email?: string | null } | null;
  parents?: { totalCount?: number; nodes?: Array<{ oid: string }> | null } | null;
}

function mapGqlCommit(node: GqlCommitShape): RawCommitNode {
  return {
    oid: node.oid,
    committedDate: node.committedDate,
    messageHeadline: node.messageHeadline ?? '',
    authorName: node.author?.name ?? 'Unknown',
    authorEmail: node.author?.email ?? '',
    parents: (node.parents?.nodes ?? []).map((p) => p.oid),
    parentTotalCount: node.parents?.totalCount ?? (node.parents?.nodes?.length ?? 0),
  };
}

interface RestCommitShape {
  sha: string;
  commit: {
    message: string;
    author?: { name?: string; email?: string; date?: string } | null;
    committer?: { name?: string; email?: string; date?: string } | null;
  };
  parents?: Array<{ sha: string }>;
}

function mapRestCommit(node: RestCommitShape): RawCommitNode {
  const fullMessage = node.commit?.message ?? '';
  const headline = fullMessage.split('\n')[0] ?? '';
  const date =
    node.commit?.committer?.date ??
    node.commit?.author?.date ??
    new Date().toISOString();
  return {
    oid: node.sha,
    committedDate: date,
    messageHeadline: headline,
    authorName: node.commit?.author?.name ?? node.commit?.committer?.name ?? 'Unknown',
    authorEmail: node.commit?.author?.email ?? node.commit?.committer?.email ?? '',
    parents: (node.parents ?? []).map((p) => p.sha),
    parentTotalCount: node.parents?.length ?? 0,
  };
}

const REPO_AND_REFS_GQL = `
  query RepoAndRefs($owner: String!, $repo: String!, $cursor: String) {
    repository(owner: $owner, name: $repo) {
      nameWithOwner
      url
      isPrivate
      defaultBranchRef {
        name
      }
      refs(refPrefix: "refs/heads/", first: 100, after: $cursor) {
        totalCount
        pageInfo {
          hasNextPage
          endCursor
        }
        nodes {
          name
          target {
            ... on Commit {
              oid
              committedDate
              messageHeadline
              author { name email }
              parents(first: 2) {
                totalCount
                nodes { oid }
              }
            }
          }
        }
      }
    }
  }
`;

const MERGED_PRS_GQL = `
  query MergedPrs($owner: String!, $repo: String!, $cursor: String) {
    repository(owner: $owner, name: $repo) {
      pullRequests(
        states: MERGED
        first: 100
        after: $cursor
        orderBy: { field: UPDATED_AT, direction: DESC }
      ) {
        totalCount
        pageInfo {
          hasNextPage
          endCursor
        }
        nodes {
          number
          url
          title
          mergedAt
          headRefName
          headRefOid
          baseRefName
          mergeCommit {
            oid
            committedDate
            messageHeadline
            author { name email }
            parents(first: 2) {
              totalCount
              nodes { oid }
            }
          }
        }
      }
    }
  }
`;

const SINGLE_BRANCH_HISTORY_GQL = `
  query SingleBranchHistory($owner: String!, $repo: String!, $qualifiedName: String!, $after: String) {
    repository(owner: $owner, name: $repo) {
      ref(qualifiedName: $qualifiedName) {
        target {
          ... on Commit {
            history(first: 100, after: $after) {
              pageInfo {
                hasNextPage
                endCursor
              }
              nodes {
                oid
                committedDate
                messageHeadline
                author { name email }
                parents(first: 2) {
                  totalCount
                  nodes { oid }
                }
              }
            }
          }
        }
      }
    }
  }
`;

async function fetchBranchFirstPageBatch(
  owner: string,
  repo: string,
  branchNames: string[],
  token: string
): Promise<Map<string, { nodes: RawCommitNode[]; hasNextPage: boolean; endCursor: string | null }>> {
  const result = new Map<
    string,
    { nodes: RawCommitNode[]; hasNextPage: boolean; endCursor: string | null }
  >();

  const runBatch = async (names: string[]): Promise<void> => {
    if (names.length === 0) return;
    const aliases = names
      .map(
        (name, idx) => `
          b${idx}: ref(qualifiedName: ${JSON.stringify(`refs/heads/${name}`)}) {
            target {
              ... on Commit {
                history(first: 100) {
                  pageInfo { hasNextPage endCursor }
                  nodes {
                    oid
                    committedDate
                    messageHeadline
                    author { name email }
                    parents(first: 2) {
                      totalCount
                      nodes { oid }
                    }
                  }
                }
              }
            }
          }
        `
      )
      .join('\n');

    const query = `
      query BatchHistory($owner: String!, $repo: String!) {
        repository(owner: $owner, name: $repo) {
          ${aliases}
        }
      }
    `;

    try {
      const data = await githubGraphql<{
        repository: Record<
          string,
          {
            target?: {
              history?: {
                pageInfo?: { hasNextPage: boolean; endCursor: string | null };
                nodes?: GqlCommitShape[];
              };
            };
          } | null
        > | null;
      }>(query, { owner, repo }, token);

      const repoObj = data.repository ?? {};
      names.forEach((name, idx) => {
        const history = repoObj[`b${idx}`]?.target?.history;
        result.set(name, {
          nodes: (history?.nodes ?? []).map(mapGqlCommit),
          hasNextPage: Boolean(history?.pageInfo?.hasNextPage),
          endCursor: history?.pageInfo?.endCursor ?? null,
        });
      });
    } catch (err) {
      // Adaptive split on complexity/timeout errors (never split rate-limit or auth errors)
      if (
        err instanceof GitHubApiError &&
        !err.rateLimited &&
        err.status !== 401 &&
        err.status !== 404 &&
        names.length > 1
      ) {
        const mid = Math.ceil(names.length / 2);
        await runBatch(names.slice(0, mid));
        await runBatch(names.slice(mid));
        return;
      }
      throw err;
    }
  };

  // Start with chunks of 4 branches; auto-halves down to 1 if GitHub rejects complexity
  const INITIAL_BATCH = 4;
  for (let i = 0; i < branchNames.length; i += INITIAL_BATCH) {
    await runBatch(branchNames.slice(i, i + INITIAL_BATCH));
  }

  return result;
}

export async function analyzeGithubRepository(
  options: AnalyzeRepoOptions
): Promise<OriginBranchGraphData> {
  const { owner, repo, token, onProgress } = options;
  if (!GITHUB_OWNER_RE.test(owner) || !GITHUB_REPO_RE.test(repo)) {
    throw new Error('Invalid GitHub repository owner or name.');
  }

  const maxBranches = Math.max(10, Math.min(200, options.maxBranches ?? 60));
  const emit = (step: string, detail: string, progress: number) => {
    onProgress?.({ step, detail, progress });
  };

  const tokenFingerprint = token
    ? createHash('sha256').update(token).digest('hex').slice(0, 12)
    : 'public';

  emit('init', `Connecting to ${owner}/${repo}...`, 5);

  let repoUrl = `https://github.com/${owner}/${repo}`;
  let nameWithOwner = `${owner}/${repo}`;
  let defaultBranch = 'main';
  let totalRemoteBranches = 0;
  const allSeeds: RawBranchSeed[] = [];
  const mergedPrs: RawPrNode[] = [];
  const commitMap = new Map<string, RawCommitNode>();
  const branchHistoryOrder = new Map<string, string[]>();
  const compareBases = new Map<string, { parent: string; commit: RawCommitNode; aheadBy: number }>();

  const registerCommit = (c: RawCommitNode) => {
    const existing = commitMap.get(c.oid);
    if (!existing || (existing.parents.length === 0 && c.parents.length > 0)) {
      commitMap.set(c.oid, c);
    }
  };

  if (token) {
    // Authenticated GraphQL path (fast, paginated, handles private & large repos)
    let cursor: string | null = null;
    let refPages = 0;
    const MAX_REF_PAGES = 5; // scans up to 500 branches, prioritizes trunks + most recent

    do {
      refPages++;
      emit('branches', `Fetching remote branches (page ${refPages})...`, 12);
      interface RepoAndRefsResponse {
        repository: {
          nameWithOwner: string;
          url: string;
          defaultBranchRef: { name: string } | null;
          refs: {
            totalCount: number;
            pageInfo: { hasNextPage: boolean; endCursor: string | null };
            nodes: Array<{ name: string; target: GqlCommitShape | null }>;
          };
        } | null;
      }
      const data: RepoAndRefsResponse = await githubGraphql<RepoAndRefsResponse>(
        REPO_AND_REFS_GQL,
        { owner, repo, cursor },
        token
      );

      if (!data.repository) {
        throw new Error(`Repository ${owner}/${repo} not found or inaccessible.`);
      }
      nameWithOwner = data.repository.nameWithOwner;
      repoUrl = data.repository.url;
      defaultBranch = data.repository.defaultBranchRef?.name ?? 'main';
      totalRemoteBranches = data.repository.refs.totalCount;

      for (const node of data.repository.refs.nodes) {
        if (!node.target?.oid) continue;
        const tip = mapGqlCommit(node.target);
        registerCommit(tip);
        allSeeds.push({ name: node.name, tip });
      }

      cursor = data.repository.refs.pageInfo.hasNextPage
        ? data.repository.refs.pageInfo.endCursor
        : null;
    } while (cursor && refPages < MAX_REF_PAGES);
  } else {
    // Public unauthenticated REST fallback
    emit('branches', `Fetching public repository metadata for ${owner}/${repo}...`, 12);
    const repoMeta = await githubFetchJson<{
      full_name: string;
      html_url: string;
      default_branch: string;
    }>(`https://api.github.com/repos/${owner}/${repo}`, {});
    nameWithOwner = repoMeta.full_name;
    repoUrl = repoMeta.html_url;
    defaultBranch = repoMeta.default_branch || 'main';

    const restBranches = await githubFetchJson<
      Array<{ name: string; commit: { sha: string } }>
    >(`https://api.github.com/repos/${owner}/${repo}/branches?per_page=100`, {});
    totalRemoteBranches = restBranches.length;

    // Fetch tip commit details for prioritized branches (capped for public unauth rate limits)
    const prioritizedNames = restBranches
      .map((b) => b.name)
      .sort((a, b) => {
        const pa = trunkPriority(a, defaultBranch);
        const pb = trunkPriority(b, defaultBranch);
        if (pa !== pb) return pa - pb;
        return a.localeCompare(b);
      })
      .slice(0, Math.min(maxBranches, 25));

    for (let i = 0; i < prioritizedNames.length; i++) {
      const bName = prioritizedNames[i];
      emit(
        'branches',
        `Loading public branch ${i + 1}/${prioritizedNames.length}...`,
        15 + Math.round((i / prioritizedNames.length) * 15)
      );
      const commits = await githubFetchJson<RestCommitShape[]>(
        `https://api.github.com/repos/${owner}/${repo}/commits?sha=${encodeURIComponent(bName)}&per_page=50`,
        {}
      );
      const mapped = commits.map(mapRestCommit);
      if (mapped.length === 0) continue;
      mapped.forEach(registerCommit);
      allSeeds.push({ name: bName, tip: mapped[0] });
      branchHistoryOrder.set(
        bName,
        mapped.map((c) => c.oid)
      );
    }
  }

  // Sort & select branches: trunks first, then most recently committed up to maxBranches
  const selectedSeeds = allSeeds
    .slice()
    .sort((a, b) => {
      const ta = isTrunkName(a.name, defaultBranch);
      const tb = isTrunkName(b.name, defaultBranch);
      if (ta !== tb) return ta ? -1 : 1;
      if (ta && tb) {
        const pa = trunkPriority(a.name, defaultBranch);
        const pb = trunkPriority(b.name, defaultBranch);
        if (pa !== pb) return pa - pb;
      }
      return b.tip.committedDate.localeCompare(a.tip.committedDate);
    })
    .slice(0, maxBranches);

  const selectedNamesSet = new Set(selectedSeeds.map((s) => s.name));
  const tipHashSig = createHash('sha256')
    .update(
      selectedSeeds
        .map((s) => `${s.name}:${s.tip.oid}`)
        .sort()
        .join('|')
    )
    .digest('hex')
    .slice(0, 16);

  const cacheKey = `${nameWithOwner}|${maxBranches}|${tokenFingerprint}|${tipHashSig}`;
  const cached = graphCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) {
    emit('cache', `Loaded cached graph for ${nameWithOwner}`, 100);
    return cached.data;
  }

  const oldestBranchTs = selectedSeeds.reduce((min, s) => {
    const ts = new Date(s.tip.committedDate).getTime();
    return Number.isFinite(ts) && ts < min ? ts : min;
  }, Date.now());
  const prCutoffTs = oldestBranchTs - 120 * 24 * 3600 * 1000;

  if (token) {
    // Fetch Merged Pull Requests (paginated, bounded)
    let prCursor: string | null = null;
    let prPage = 0;
    const MAX_PR_PAGES = 10; // up to 1,000 merged PRs
    let stopPrPagination = false;

    do {
      prPage++;
      emit('prs', `Fetching merged PRs (page ${prPage})...`, 28 + Math.min(18, prPage * 3));
      interface MergedPrsResponse {
        repository: {
          pullRequests: {
            totalCount: number;
            pageInfo: { hasNextPage: boolean; endCursor: string | null };
            nodes: Array<{
              number: number;
              url: string;
              title: string;
              mergedAt: string | null;
              headRefName: string;
              headRefOid: string | null;
              baseRefName: string;
              mergeCommit: GqlCommitShape | null;
            }>;
          };
        };
      }
      const prData: MergedPrsResponse = await githubGraphql<MergedPrsResponse>(
        MERGED_PRS_GQL,
        { owner, repo, cursor: prCursor },
        token
      );

      const nodes = prData.repository.pullRequests.nodes;
      let newestMergedTsOnPage: number | null = null;
      for (const pr of nodes) {
        if (!pr.mergedAt) continue;
        const mergeCommit = pr.mergeCommit ? mapGqlCommit(pr.mergeCommit) : null;
        if (mergeCommit) registerCommit(mergeCommit);
        mergedPrs.push({
          number: pr.number,
          url: pr.url,
          title: pr.title,
          mergedAt: pr.mergedAt,
          headRefName: pr.headRefName,
          headRefOid: pr.headRefOid,
          baseRefName: pr.baseRefName,
          mergeCommit,
        });
        const mergedTs = new Date(pr.mergedAt).getTime();
        if (
          Number.isFinite(mergedTs) &&
          (newestMergedTsOnPage === null || mergedTs > newestMergedTsOnPage)
        ) {
          newestMergedTsOnPage = mergedTs;
        }
      }
      if (
        newestMergedTsOnPage !== null &&
        newestMergedTsOnPage < prCutoffTs &&
        prPage >= 2
      ) {
        stopPrPagination = true;
      }

      prCursor =
        !stopPrPagination && prData.repository.pullRequests.pageInfo.hasNextPage
          ? prData.repository.pullRequests.pageInfo.endCursor
          : null;
    } while (prCursor && prPage < MAX_PR_PAGES);

    // Fetch Commit History in adaptive batches across selected branches
    const branchNamesOrdered = selectedSeeds.map((s) => s.name);
    emit(
      'commits',
      `Fetching commit history across ${branchNamesOrdered.length} branches...`,
      48
    );

    const firstPages = await fetchBranchFirstPageBatch(
      owner,
      repo,
      branchNamesOrdered,
      token
    );

    const trunkCommitOwnerSet = new Set<string>();
    const addTrunkFirstParents = (branchName: string) => {
      const seed = selectedSeeds.find((s) => s.name === branchName);
      if (!seed) return;
      const seen = new Set<string>();
      let cur: string | undefined = seed.tip.oid;
      while (cur && !seen.has(cur)) {
        seen.add(cur);
        trunkCommitOwnerSet.add(cur);
        cur = commitMap.get(cur)?.parents[0];
      }
    };

    const branchPendingPages: Array<{
      name: string;
      endCursor: string | null;
      isTrunk: boolean;
    }> = [];

    for (const name of branchNamesOrdered) {
      const page = firstPages.get(name);
      if (!page) continue;
      const oids: string[] = [];
      for (const c of page.nodes) {
        registerCommit(c);
        oids.push(c.oid);
      }
      branchHistoryOrder.set(name, oids);
      if (isTrunkName(name, defaultBranch)) {
        addTrunkFirstParents(name);
      }
      if (page.hasNextPage && page.endCursor) {
        branchPendingPages.push({
          name,
          endCursor: page.endCursor,
          isTrunk: isTrunkName(name, defaultBranch),
        });
      }
    }

    const fpReachesTrunk = (branchName: string): boolean => {
      const seed = selectedSeeds.find((s) => s.name === branchName);
      if (!seed) return false;
      const seen = new Set<string>();
      let cur: string | undefined = seed.tip.oid;
      while (cur && !seen.has(cur)) {
        if (trunkCommitOwnerSet.has(cur)) return true;
        seen.add(cur);
        cur = commitMap.get(cur)?.parents[0];
      }
      return false;
    };

    // Walk deeper pages selectively: up to 4 extra pages on trunks, 2 extra pages on non-trunks
    // if their first-parent chain has not reached a trunk first-parent commit yet
    const historyCutoffTs = oldestBranchTs - 120 * 24 * 3600 * 1000;
    for (let i = 0; i < branchPendingPages.length; i++) {
      const item = branchPendingPages[i];
      const existingOids = branchHistoryOrder.get(item.name) ?? [];
      const hitsTrunkAlready = !item.isTrunk && fpReachesTrunk(item.name);
      if (hitsTrunkAlready) continue;

      let cursorNext: string | null = item.endCursor;
      const maxExtraPages = item.isTrunk ? 4 : 2;
      for (let p = 0; p < maxExtraPages && cursorNext; p++) {
        emit(
          'commits',
          `Deepening history for ${item.name} (${i + 1}/${branchPendingPages.length})...`,
          58 + Math.round((i / Math.max(1, branchPendingPages.length)) * 18)
        );
        const extra = await githubGraphql<{
          repository: {
            ref: {
              target: {
                history: {
                  pageInfo: { hasNextPage: boolean; endCursor: string | null };
                  nodes: GqlCommitShape[];
                };
              } | null;
            } | null;
          };
        }>(
          SINGLE_BRANCH_HISTORY_GQL,
          {
            owner,
            repo,
            qualifiedName: `refs/heads/${item.name}`,
            after: cursorNext,
          },
          token
        );

        const hist = extra.repository.ref?.target?.history;
        const nodes = (hist?.nodes ?? []).map(mapGqlCommit);
        if (nodes.length === 0) break;

        let reachedCutoff = false;
        for (const c of nodes) {
          registerCommit(c);
          existingOids.push(c.oid);
          const ts = new Date(c.committedDate).getTime();
          if (item.isTrunk && Number.isFinite(ts) && ts < historyCutoffTs) {
            reachedCutoff = true;
          }
        }
        branchHistoryOrder.set(item.name, existingOids);
        if (item.isTrunk) {
          addTrunkFirstParents(item.name);
        }

        if (
          reachedCutoff ||
          (!item.isTrunk && fpReachesTrunk(item.name))
        ) {
          break;
        }
        cursorNext = hist?.pageInfo.hasNextPage ? hist.pageInfo.endCursor : null;
      }
    }
  } else {
    // Public unauthenticated closed PR list (up to 100 most recently updated)
    emit('prs', 'Fetching closed PRs (public REST)...', 38);
    const restPrs = await githubFetchJson<
      Array<{
        number: number;
        html_url: string;
        title: string;
        merged_at: string | null;
        merge_commit_sha: string | null;
        head: { ref: string; sha: string };
        base: { ref: string };
      }>
    >(
      `https://api.github.com/repos/${owner}/${repo}/pulls?state=closed&sort=updated&direction=desc&per_page=100`,
      {}
    );

    for (const pr of restPrs) {
      if (!pr.merged_at) continue;
      const knownMerge = pr.merge_commit_sha
        ? commitMap.get(pr.merge_commit_sha) ?? null
        : null;
      mergedPrs.push({
        number: pr.number,
        url: pr.html_url,
        title: pr.title,
        mergedAt: pr.merged_at,
        headRefName: pr.head.ref,
        headRefOid: pr.head.sha,
        baseRefName: pr.base.ref,
        mergeCommit: knownMerge,
      });
    }
  }

  emit('analyze', 'Computing first-parent divergence and merge graph...', 80);

  // Determine inference trunks (ordered cleanly)
  const prTargetCounts = new Map<string, number>();
  mergedPrs.forEach((pr) => {
    if (selectedNamesSet.has(pr.baseRefName)) {
      prTargetCounts.set(pr.baseRefName, (prTargetCounts.get(pr.baseRefName) ?? 0) + 1);
    }
  });

  const trunksUsedForInference = selectedSeeds
    .map((s) => s.name)
    .filter(
      (name) =>
        isTrunkName(name, defaultBranch) || (prTargetCounts.get(name) ?? 0) >= 2
    )
    .sort((a, b) => {
      const pa = trunkPriority(a, defaultBranch);
      const pb = trunkPriority(b, defaultBranch);
      if (pa !== pb) return pa - pb;
      return (prTargetCounts.get(b) ?? 0) - (prTargetCounts.get(a) ?? 0);
    })
    .slice(0, 12);

  if (trunksUsedForInference.length === 0 && selectedSeeds.length > 0) {
    trunksUsedForInference.push(selectedSeeds[0].name);
  }

  // Build first-parent chain & full reachable set for each selected branch
  const firstParentChains = new Map<string, string[]>();
  const firstParentSets = new Map<string, Set<string>>();
  const reachableSets = new Map<string, Set<string>>();
  const fpTruncated = new Set<string>();

  for (const seed of selectedSeeds) {
    const fpChain: string[] = [];
    const fpVisited = new Set<string>();
    let curOid: string | undefined = seed.tip.oid;
    let missingParent = false;
    while (curOid && !fpVisited.has(curOid)) {
      const c = commitMap.get(curOid);
      if (!c) {
        missingParent = true;
        break;
      }
      fpVisited.add(curOid);
      fpChain.push(curOid);
      curOid = c.parents[0];
    }
    if (missingParent) {
      fpTruncated.add(seed.name);
    }
    firstParentChains.set(seed.name, fpChain);
    firstParentSets.set(seed.name, fpVisited);

    const reach = new Set<string>();
    const queue = [seed.tip.oid];
    while (queue.length > 0) {
      const oid = queue.pop()!;
      if (reach.has(oid)) continue;
      reach.add(oid);
      const c = commitMap.get(oid);
      if (!c) continue;
      for (const p of c.parents) {
        if (commitMap.has(p) && !reach.has(p)) queue.push(p);
      }
    }
    for (const oid of fpChain) reach.add(oid);
    reachableSets.set(seed.name, reach);
  }

  // Initial root branch (defaultBranch or main/master); refined chronologically after FF unwind
  let rootBranchName =
    selectedSeeds.find((s) => s.name === defaultBranch)?.name ??
    selectedSeeds.find((s) => s.name === 'main' || s.name === 'master')?.name ??
    trunksUsedForInference[0];

  // Helper for bounded subgraph reachability (used for pre-absorption divergence and 2nd-parent merge attribution)
  const commitReachMemo = new Map<string, Set<string>>();
  const getCommitSubgraph = (startOid: string): Set<string> => {
    const cachedSet = commitReachMemo.get(startOid);
    if (cachedSet) return cachedSet;
    const visited = new Set<string>();
    const stack = [startOid];
    while (stack.length > 0) {
      const id = stack.pop()!;
      if (visited.has(id)) continue;
      visited.add(id);
      const node = commitMap.get(id);
      if (!node) continue;
      for (const p of node.parents) {
        if (commitMap.has(p) && !visited.has(p)) stack.push(p);
      }
    }
    commitReachMemo.set(startOid, visited);
    return visited;
  };

  // Unwind fast-forwarded trunk self-merges ("Merge branch '<trunk>'..." sitting on trunk's raw
  // first-parent chain with an active branch tip on/above it) so the fast-forwarded branch's own
  // commits remain attributed to that branch rather than swallowed into the trunk's first-parent.
  const effectiveFirstParentChains = new Map<string, string[]>(firstParentChains);
  const effectiveFirstParentSets = new Map<string, Set<string>>(firstParentSets);
  const fastForwardContainments = new Map<
    string,
    Array<{
      intoBranch: string;
      mergedAt: string;
      nextCommitShort?: string;
      nextCommit?: RawCommitNode;
      preMergeTrunkOid: string;
      isTipMatch: boolean;
    }>
  >();

  for (const trunkName of trunksUsedForInference) {
    const rawFp = firstParentChains.get(trunkName) ?? [];
    if (rawFp.length === 0) continue;
    const rawIdxByOid = new Map(rawFp.map((oid, idx) => [oid, idx]));

    // Find any other branch whose tip (or fast-forwarded segment) lies on this trunk's raw
    // first-parent chain above/at a self-named merge commit ("Merge branch '<trunkName>'")
    // that also belongs to that other branch's first-parent history.
    const ffCuts: Array<{ ffIdx: number; mcIdx: number; secondParentOid: string; branchName: string }> = [];
    for (let mcIdx = 0; mcIdx < rawFp.length; mcIdx++) {
      const mc = commitMap.get(rawFp[mcIdx]);
      if (!mc || mc.parents.length < 2 || !commitMap.has(mc.parents[1])) continue;
      const selfMatch = mc.messageHeadline.match(
        /Merge (?:remote-tracking )?branch '(?:origin\/)?([^']+)'/i
      );
      if (!selfMatch || selfMatch[1].toLowerCase() !== trunkName.toLowerCase()) continue;

      const matchingBranches: Array<{ name: string; ffIdx: number; isTipMatch: boolean }> = [];
      for (const other of selectedSeeds) {
        if (other.name === trunkName) continue;
        const otherFpSet = firstParentSets.get(other.name);
        if (!otherFpSet?.has(mc.oid)) continue;

        const tipIdx = rawIdxByOid.get(other.tip.oid);
        if (tipIdx !== undefined && tipIdx <= mcIdx) {
          matchingBranches.push({ name: other.name, ffIdx: tipIdx, isTipMatch: true });
          continue;
        }

        // Partial fast-forward: trunk absorbed commits from other up to some ancestor of other.tip,
        // then trunk resumed independently above ffIdx (ffIdx > 0). Only infer partial FF when
        // the merge commit explicitly states it merged into `other` (e.g. "Merge branch 'main' into dev")
        // so normal "git pull" commits on trunk before branching a feature are never disturbed.
        const intoMatch = mc.messageHeadline.match(/\binto\s+(?:origin\/)?([^\s'"]+)/i);
        if (intoMatch && intoMatch[1].toLowerCase() === other.name.toLowerCase()) {
          let bestIdx = mcIdx;
          for (let k = mcIdx - 1; k >= 0; k--) {
            if (otherFpSet.has(rawFp[k])) {
              bestIdx = k;
            } else {
              break;
            }
          }
          if (bestIdx > 0) {
            matchingBranches.push({ name: other.name, ffIdx: bestIdx, isTipMatch: false });
          }
        }
      }

      if (matchingBranches.length > 0) {
        matchingBranches.sort(
          (a, b) => Number(b.isTipMatch) - Number(a.isTipMatch) || a.ffIdx - b.ffIdx
        );
        const ffBranch = matchingBranches[0];
        const ffIdx = ffBranch.ffIdx;
        ffCuts.push({
          ffIdx,
          mcIdx,
          secondParentOid: mc.parents[1],
          branchName: ffBranch.name,
        });
        const nextCommitOnTrunk = ffIdx > 0 ? commitMap.get(rawFp[ffIdx - 1]) : undefined;
        const ffCommit = commitMap.get(rawFp[ffIdx]);
        const list = fastForwardContainments.get(ffBranch.name) ?? [];
        list.push({
          intoBranch: trunkName,
          mergedAt: nextCommitOnTrunk?.committedDate ?? ffCommit?.committedDate ?? mc.committedDate,
          nextCommitShort: nextCommitOnTrunk?.oid.slice(0, 8),
          nextCommit: nextCommitOnTrunk,
          preMergeTrunkOid: mc.parents[1],
          isTipMatch: ffBranch.isTipMatch,
        });
        fastForwardContainments.set(ffBranch.name, list);
      }
    }

    if (ffCuts.length > 0) {
      const firstCut = ffCuts[0];
      const rebuilt: string[] = rawFp.slice(0, firstCut.ffIdx);
      const rebuiltSet = new Set<string>(rebuilt);
      let cur: string | undefined = firstCut.secondParentOid;
      while (cur && !rebuiltSet.has(cur)) {
        const c = commitMap.get(cur);
        if (!c) break;
        rebuiltSet.add(cur);
        rebuilt.push(cur);
        if (c.parents.length >= 2 && commitMap.has(c.parents[1])) {
          const nestedSelf = c.messageHeadline.match(
            /Merge (?:remote-tracking )?branch '(?:origin\/)?([^']+)'/i
          );
          if (nestedSelf && nestedSelf[1].toLowerCase() === trunkName.toLowerCase()) {
            cur = c.parents[1];
            continue;
          }
        }
        cur = c.parents[0];
      }
      effectiveFirstParentChains.set(trunkName, rebuilt);
      effectiveFirstParentSets.set(trunkName, rebuiltSet);
    }
  }

  // For non-root branches with unresolved effective first-parent overlap in memory, perform bounded REST /compare fallback
  const unresolvedForCompare: string[] = [];
  for (const seed of selectedSeeds) {
    if (seed.name === rootBranchName) continue;
    const fpChain = effectiveFirstParentChains.get(seed.name) ?? [];
    const hasFpOverlap = selectedSeeds.some((other) => {
      if (other.name === seed.name) return false;
      const otherFp = effectiveFirstParentSets.get(other.name);
      return otherFp && fpChain.some((oid) => otherFp.has(oid));
    });
    if (!hasFpOverlap || (fpTruncated.has(seed.name) && !hasFpOverlap)) {
      unresolvedForCompare.push(seed.name);
    }
  }

  const tipAlreadyAbsorbedBranches = new Set<string>();
  const MAX_COMPARE_FALLBACKS = token ? 15 : 5;
  for (let i = 0; i < Math.min(unresolvedForCompare.length, MAX_COMPARE_FALLBACKS); i++) {
    const bName = unresolvedForCompare[i];
    const seedObj = selectedSeeds.find((s) => s.name === bName);
    const seedFpLen = effectiveFirstParentChains.get(bName)?.length ?? 0;
    const compareTarget =
      trunksUsedForInference.find((t) => t !== bName) ?? rootBranchName;
    if (!compareTarget || compareTarget === bName) continue;
    try {
      const cmp = await githubFetchJson<{
        ahead_by: number;
        merge_base_commit?: RestCommitShape;
        commits?: RestCommitShape[];
      }>(
        `https://api.github.com/repos/${owner}/${repo}/compare/${encodeURIComponent(
          compareTarget
        )}...${encodeURIComponent(bName)}`,
        { token }
      );
      if (cmp.merge_base_commit) {
        const mb = mapRestCommit(cmp.merge_base_commit);
        registerCommit(mb);
        // If ahead_by === 0 on a multi-commit branch, compare merge_base is where the branch was
        // absorbed into compareTarget — NOT where the branch was originally cut.
        const tipAlreadyAbsorbed =
          cmp.ahead_by === 0 && seedObj && (mb.oid === seedObj.tip.oid || seedFpLen > 1);
        if (tipAlreadyAbsorbed) {
          tipAlreadyAbsorbedBranches.add(bName);
        } else {
          const firstUnique =
            cmp.commits && cmp.commits.length > 0
              ? mapRestCommit(cmp.commits[0])
              : mb;
          if (cmp.commits) cmp.commits.map(mapRestCommit).forEach(registerCommit);
          compareBases.set(bName, {
            parent: compareTarget,
            commit: firstUnique,
            aheadBy: cmp.ahead_by,
          });
        }
      }
    } catch {
      // ignore individual compare failures cleanly
    }
  }

  emit('analyze', 'Attributing PR merges, direct merges, and integration paths...', 90);

  // Compute CheckedOut / Parent Inference (acyclic, chronological, trunks established first)
  const branchCheckedOutMap = new Map<string, CheckedOutInfo | null>();
  const branchDivergenceIdx = new Map<string, number>();

  const earliestCommitDateOf = (branchName: string, fallbackIso: string): string => {
    const chain = effectiveFirstParentChains.get(branchName) ?? [];
    let best = fallbackIso;
    for (const oid of chain) {
      const d = commitMap.get(oid)?.committedDate;
      if (d && d < best) best = d;
    }
    return best;
  };

  // If defaultBranch is not main/master (e.g. "dev") and main/master shares a root base with
  // defaultBranch while having commits as old as or older than defaultBranch's unique commits,
  // treat main/master as the chronological root branch so main isn't marked "Cut from dev".
  const mainOrMasterSeed = selectedSeeds.find((s) => s.name === 'main' || s.name === 'master');
  if (mainOrMasterSeed && rootBranchName && rootBranchName !== mainOrMasterSeed.name) {
    const mainChain = effectiveFirstParentChains.get(mainOrMasterSeed.name) ?? [];
    const defChain = effectiveFirstParentChains.get(rootBranchName) ?? [];
    const defSet = effectiveFirstParentSets.get(rootBranchName);
    const mainDivIdx = mainChain.findIndex((oid) => defSet?.has(oid));
    if (mainDivIdx > 0) {
      const sharedOid = mainChain[mainDivIdx];
      const defDivIdx = defChain.indexOf(sharedOid);
      const minTsInPrefix = (chain: string[], count: number): number | null => {
        let best: number | null = null;
        for (let idx = 0; idx < count; idx++) {
          const c = commitMap.get(chain[idx]);
          if (!c) continue;
          const ts = new Date(c.committedDate).getTime();
          if (Number.isFinite(ts) && (best === null || ts < best)) best = ts;
        }
        return best;
      };
      const mainOldestUniqueTs = minTsInPrefix(mainChain, mainDivIdx);
      const defOldestUniqueTs = defDivIdx > 0 ? minTsInPrefix(defChain, defDivIdx) : null;
      const defHasHistoryBeforeBase = defDivIdx >= 0 && defDivIdx < defChain.length - 1;
      if (
        mainOldestUniqueTs !== null &&
        (!defHasHistoryBeforeBase ||
          (defOldestUniqueTs !== null && mainOldestUniqueTs <= defOldestUniqueTs + 60_000))
      ) {
        rootBranchName = mainOrMasterSeed.name;
      }
    }
  }

  // Process inference trunks first (by priority), then non-trunks by earliest activity
  const parentInferenceOrder = selectedSeeds
    .filter((s) => s.name !== rootBranchName)
    .slice()
    .sort((a, b) => {
      const ta = trunksUsedForInference.includes(a.name);
      const tb = trunksUsedForInference.includes(b.name);
      if (ta !== tb) return ta ? -1 : 1;
      if (ta && tb) {
        return trunkPriority(a.name, defaultBranch) - trunkPriority(b.name, defaultBranch);
      }
      return earliestCommitDateOf(a.name, a.tip.committedDate).localeCompare(
        earliestCommitDateOf(b.name, b.tip.committedDate)
      );
    });

  branchCheckedOutMap.set(rootBranchName, null);
  branchDivergenceIdx.set(
    rootBranchName,
    effectiveFirstParentChains.get(rootBranchName)?.length ?? 0
  );

  const createsCycle = (child: string, candidateParent: string): boolean => {
    let cur: string | undefined = candidateParent;
    const seen = new Set<string>([child]);
    while (cur) {
      if (seen.has(cur)) return true;
      seen.add(cur);
      cur = branchCheckedOutMap.get(cur)?.fromBranch;
    }
    return false;
  };

  // Record earliest known merge activity timestamp per branch (from PRs, explicit branch merge
  // commit messages, and fast-forward unwinds) so checkout inference can never place "Cut"
  // after a branch already participated in merge events.
  const earliestKnownMergeTs = new Map<string, number>();
  const bumpKnownMergeTs = (branchName: string, iso: string | null | undefined) => {
    if (!iso || !selectedNamesSet.has(branchName)) return;
    const ts = new Date(iso).getTime();
    if (!Number.isFinite(ts)) return;
    const prev = earliestKnownMergeTs.get(branchName);
    if (prev === undefined || ts < prev) {
      earliestKnownMergeTs.set(branchName, ts);
    }
  };

  // Also track which branches merged INTO each branch (via PRs, FF containments, or 2nd-parent merges)
  // so a branch that merged a child topic branch cannot mistake that child for its own Cut parent.
  const branchesMergedIntoMap = new Map<string, Set<string>>();
  const markMergedInto = (targetBranch: string, sourceBranch: string) => {
    if (!targetBranch || !sourceBranch || targetBranch === sourceBranch) return;
    let set = branchesMergedIntoMap.get(targetBranch);
    if (!set) {
      set = new Set<string>();
      branchesMergedIntoMap.set(targetBranch, set);
    }
    set.add(sourceBranch);
  };

  for (const pr of mergedPrs) {
    if (
      pr.headRefName !== pr.baseRefName &&
      selectedNamesSet.has(pr.headRefName) &&
      selectedNamesSet.has(pr.baseRefName)
    ) {
      const headTipOid = selectedSeeds.find((s) => s.name === pr.headRefName)?.tip.oid;
      const headFpSet = effectiveFirstParentSets.get(pr.headRefName);
      const baseFpSet = effectiveFirstParentSets.get(pr.baseRefName);
      const absorbedIntoSelfFp = Boolean(
        pr.mergeCommit?.oid &&
          headFpSet?.has(pr.mergeCommit.oid) &&
          pr.mergeCommit.oid !== headTipOid
      );
      const headMatchesLive = Boolean(
        pr.headRefOid &&
          !absorbedIntoSelfFp &&
          (pr.headRefOid === headTipOid ||
            (headFpSet?.has(pr.headRefOid) &&
              !(baseFpSet?.has(pr.headRefOid) && !isTrunkName(pr.headRefName, defaultBranch))))
      );
      const baseMatchesLive =
        Boolean(pr.mergeCommit?.oid && reachableSets.get(pr.baseRefName)?.has(pr.mergeCommit.oid));
      if (headMatchesLive) {
        bumpKnownMergeTs(pr.headRefName, pr.mergedAt);
        markMergedInto(pr.baseRefName, pr.headRefName);
      }
      if (baseMatchesLive) {
        bumpKnownMergeTs(pr.baseRefName, pr.mergedAt);
      }
    }
  }
  for (const [src, ffList] of fastForwardContainments.entries()) {
    for (const ff of ffList) {
      bumpKnownMergeTs(src, ff.mergedAt);
      bumpKnownMergeTs(ff.intoBranch, ff.mergedAt);
      markMergedInto(ff.intoBranch, src);
    }
  }
  for (const seed of selectedSeeds) {
    const chain = effectiveFirstParentChains.get(seed.name) ?? [];
    for (const oid of chain) {
      const c = commitMap.get(oid);
      if (!c || c.parents.length < 2) continue;
      const msgMatch =
        c.messageHeadline.match(
          /Merge (?:remote-tracking )?branch '(?:origin\/)?([^']+)'/i
        ) ??
        c.messageHeadline.match(
          /Merge pull request #\d+ from [^/\s]+\/([^\s]+)/i
        );
      if (msgMatch && selectedNamesSet.has(msgMatch[1]) && msgMatch[1] !== seed.name) {
        const target = msgMatch[1];
        const targetTipOid = selectedSeeds.find((s) => s.name === target)?.tip.oid;
        const targetFpSet = effectiveFirstParentSets.get(target);
        const targetIsTrunk = isTrunkName(target, defaultBranch);
        const absorbedIntoTargetSelfFp = Boolean(
          targetFpSet?.has(c.oid) && c.oid !== targetTipOid
        );
        const targetHasSecondParentLive = Boolean(
          !absorbedIntoTargetSelfFp &&
            (c.parents[1] === targetTipOid || targetFpSet?.has(c.parents[1]))
        );
        if (trunksUsedForInference.includes(target) || targetHasSecondParentLive) {
          bumpKnownMergeTs(target, c.committedDate);
        }
        if (!targetIsTrunk || targetHasSecondParentLive) {
          markMergedInto(seed.name, target);
        }
      }
      // Also check direct 2nd-parent tip/first-parent containment
      for (const other of selectedSeeds) {
        if (other.name === seed.name) continue;
        if (
          other.tip.oid === c.parents[1] ||
          effectiveFirstParentSets.get(other.name)?.has(c.parents[1])
        ) {
          markMergedInto(seed.name, other.name);
        }
      }
    }
  }

  for (const seed of parentInferenceOrder) {
    const fpChain = effectiveFirstParentChains.get(seed.name) ?? [];
    const tipTs = new Date(seed.tip.committedDate).getTime();
    const earliestMergeTs = earliestKnownMergeTs.get(seed.name);
    const seedIsTrunk = trunksUsedForInference.includes(seed.name);
    const seedHasTrunkAncestor =
      seedIsTrunk &&
      fpChain.some((fpOid, idx) =>
        idx > 0 &&
        selectedSeeds.some(
          (o) =>
            o.name !== seed.name &&
            !createsCycle(seed.name, o.name) &&
            trunksUsedForInference.includes(o.name) &&
            (effectiveFirstParentSets.get(o.name)?.has(fpOid) ||
              reachableSets.get(o.name)?.has(fpOid))
        )
      );

    const findDivergence = (mode: 'strict_fp' | 'pre_absorption' | 'unmerged_reachable') => {
      // For pre_absorption mode, compute each parent branch's history BEFORE it merged/absorbed seed.tip
      const preAbsorptionSets = new Map<string, Set<string>>();
      if (mode === 'pre_absorption') {
        const ffForSeed = fastForwardContainments.get(seed.name) ?? [];
        for (const other of selectedSeeds) {
          if (other.name === seed.name) continue;
          if (!reachableSets.get(other.name)?.has(seed.tip.oid)) continue;

          const ffMatch = ffForSeed.find((f) => f.intoBranch === other.name);
          if (ffMatch) {
            preAbsorptionSets.set(other.name, getCommitSubgraph(ffMatch.preMergeTrunkOid));
            continue;
          }

          // Walk other's effective first-parent chain to find the merge commit that absorbed seed.tip
          const otherFpChain = effectiveFirstParentChains.get(other.name) ?? [];
          for (const mOid of otherFpChain) {
            const mc = commitMap.get(mOid);
            if (!mc || mc.parents.length < 2) continue;
            const p0Set = getCommitSubgraph(mc.parents[0]);
            const p1Set = getCommitSubgraph(mc.parents[1]);
            if (p1Set.has(seed.tip.oid) && !p0Set.has(seed.tip.oid)) {
              preAbsorptionSets.set(other.name, p0Set);
              break;
            }
          }
        }
      }

      for (let i = 0; i < fpChain.length; i++) {
        const oid = fpChain[i];
        const candidates: Array<{ name: string; score: number }> = [];

        for (const other of selectedSeeds) {
          if (other.name === seed.name) continue;
          if (createsCycle(seed.name, other.name)) continue;

          const otherIsTrunk = trunksUsedForInference.includes(other.name);
          if (seedHasTrunkAncestor && !otherIsTrunk) continue;

          const mergedIntoSeed = branchesMergedIntoMap.get(seed.name)?.has(other.name) ?? false;
          if (mergedIntoSeed) {
            const otherAlreadyAnchored =
              other.name === rootBranchName || branchCheckedOutMap.has(other.name);
            const trunkDowngrade = seedIsTrunk && !otherIsTrunk;
            if (trunkDowngrade || !otherAlreadyAnchored) {
              continue;
            }
          }

          const otherFp = effectiveFirstParentSets.get(other.name);
          const otherReach = reachableSets.get(other.name);

          let inSet = false;
          if (mode === 'strict_fp') {
            inSet = Boolean(otherFp?.has(oid));
          } else if (mode === 'pre_absorption') {
            const preSet = preAbsorptionSets.get(other.name);
            inSet = Boolean(preSet?.has(oid));
          } else {
            // Only use full reachableSets when other has NOT absorbed seed.tip (avoids i=0 self-match)
            inSet = Boolean(otherReach && !otherReach.has(seed.tip.oid) && otherReach.has(oid));
          }
          if (!inSet) continue;

          const isTrunk = trunksUsedForInference.includes(other.name);
          const otherTipTs = new Date(other.tip.committedDate).getTime();

          let score = 0;
          if (other.name === rootBranchName) score += 20;
          if (isTrunk) score += 30 + Math.max(0, 10 - trunkPriority(other.name, defaultBranch));
          if (otherFp?.has(oid)) score += 25;
          if (!isTrunk && otherTipTs <= tipTs) score += 35;
          if (other.tip.oid === oid) score += 15;
          candidates.push({ name: other.name, score });
        }

        if (candidates.length > 0) {
          candidates.sort((a, b) => b.score - a.score || a.name.localeCompare(b.name));
          return {
            divergenceIdx: i,
            bestParentName: candidates[0].name,
            baseCommit: commitMap.get(oid) ?? null,
          };
        }
      }
      return null;
    };

    // Tier 1: strict --first-parent ownership
    // Tier 2: pre-absorption subgraph (excludes the merge/FF that brought seed into parent)
    // Tier 3: unmerged reachableSets fallback (only when parent didn't absorb seed.tip)
    const computeDivergenceApproxIso = (m: {
      divergenceIdx: number;
      bestParentName: string;
      baseCommit: RawCommitNode | null;
    }) => {
      const uniqueCommits = fpChain.slice(0, m.divergenceIdx);
      const firstUniqueOid =
        uniqueCommits.length > 0 ? uniqueCommits[uniqueCommits.length - 1] : undefined;
      const firstUnique = firstUniqueOid ? commitMap.get(firstUniqueOid) ?? null : null;
      const chosenCommit = firstUnique ?? m.baseCommit ?? seed.tip;

      let approxIso = chosenCommit.committedDate;
      let approxTs = new Date(approxIso).getTime();
      for (const uOid of uniqueCommits) {
        const uCommit = commitMap.get(uOid);
        if (!uCommit) continue;
        const uTs = new Date(uCommit.committedDate).getTime();
        if (Number.isFinite(uTs) && (!Number.isFinite(approxTs) || uTs < approxTs)) {
          approxTs = uTs;
          approxIso = uCommit.committedDate;
        }
      }

      const clampedDate =
        Number.isFinite(approxTs) && approxTs <= tipTs
          ? approxIso
          : seed.tip.committedDate;
      return {
        uniqueCommits,
        firstUnique,
        clampedDate,
        clampedTs: new Date(clampedDate).getTime(),
      };
    };

    const rawMatch =
      findDivergence('strict_fp') ??
      findDivergence('pre_absorption') ??
      (compareBases.has(seed.name) ? null : findDivergence('unmerged_reachable'));

    // Reject divergence at the branch tip when history exists, or after the branch already had
    // explicit merge activity (prevents showing "Cut" in the middle of an existing branch).
    let match =
      rawMatch && !(rawMatch.divergenceIdx === 0 && fpChain.length > 1) ? rawMatch : null;
    if (match && earliestMergeTs !== undefined) {
      const preview = computeDivergenceApproxIso(match);
      if (Number.isFinite(preview.clampedTs) && preview.clampedTs > earliestMergeTs + 60_000) {
        match = null;
      }
    }

    const cmpCandidate = compareBases.get(seed.name);
    const cmpValid = Boolean(
      cmpCandidate &&
        (earliestMergeTs === undefined ||
          new Date(cmpCandidate.commit.committedDate).getTime() <= earliestMergeTs + 60_000)
    );

    if (match) {
      const { divergenceIdx, bestParentName } = match;
      branchDivergenceIdx.set(seed.name, divergenceIdx);

      const { uniqueCommits, firstUnique, clampedDate } = computeDivergenceApproxIso(match);

      branchCheckedOutMap.set(seed.name, {
        approxDate: clampedDate,
        method: firstUnique ? 'first_unique_commit_after_base' : 'shared_merge_base',
        fromBranch: bestParentName,
        firstUniqueCommit: firstUnique ? toCommitSummary(firstUnique) : null,
        uniqueCommitCount: uniqueCommits.length,
        confidence: 'medium',
        note: firstUnique
          ? `Derived from GraphQL first-parent commit history against ${bestParentName}; approxDate is oldest unique commit after fork base (${clampedDate}).`
          : `Branch tip matches ${bestParentName} merge-base (${clampedDate}) with 0 unique commits.`,
      });
    } else if (cmpCandidate && cmpValid) {
      const cmp = cmpCandidate;
      branchDivergenceIdx.set(seed.name, fpChain.length);
      const chosenTs = new Date(cmp.commit.committedDate).getTime();
      const clampedDate =
        Number.isFinite(chosenTs) && chosenTs <= tipTs
          ? cmp.commit.committedDate
          : seed.tip.committedDate;
      branchCheckedOutMap.set(seed.name, {
        approxDate: clampedDate,
        method: 'github_compare_merge_base',
        fromBranch: cmp.parent,
        firstUniqueCommit: cmp.aheadBy > 0 ? toCommitSummary(cmp.commit) : null,
        uniqueCommitCount: cmp.aheadBy,
        confidence: 'medium',
        note: `Resolved via GitHub compare ${cmp.parent}...${seed.name} (${cmp.aheadBy} commits ahead).`,
      });
    } else if (rootBranchName && seed.name !== rootBranchName) {
      branchDivergenceIdx.set(seed.name, fpChain.length);
      const oldestOid = fpChain[fpChain.length - 1];
      const oldestCommit = (oldestOid ? commitMap.get(oldestOid) : undefined) ?? seed.tip;
      const reachedIndependentRoot =
        !fpTruncated.has(seed.name) && oldestCommit.parentTotalCount === 0;
      const hadRejectedCandidate = Boolean(
        rawMatch || cmpCandidate || tipAlreadyAbsorbedBranches.has(seed.name)
      );
      const isMainOrMaster = seed.name === 'main' || seed.name === 'master';
      const isTrunkWithMergeHistory =
        isTrunkName(seed.name, defaultBranch) && earliestMergeTs !== undefined;

      if (
        reachedIndependentRoot ||
        hadRejectedCandidate ||
        isMainOrMaster ||
        isTrunkWithMergeHistory
      ) {
        // Do not fabricate a false "Cut from <root>" edge when history reached an independent
        // root, a divergence candidate was already rejected (e.g. post-merge or absorbed tip),
        // or the branch is main/master or a trunk with established merge history.
        branchCheckedOutMap.set(seed.name, null);
      } else {
        // History was truncated before reaching root; anchor to rootBranchName at earliest fetched commit
        // only if that commit does not post-date an earlier merge event on this branch.
        let earliestIso = oldestCommit.committedDate;
        let earliestTs = new Date(earliestIso).getTime();
        for (const oid of fpChain) {
          const c = commitMap.get(oid);
          if (!c) continue;
          const cTs = new Date(c.committedDate).getTime();
          if (Number.isFinite(cTs) && (!Number.isFinite(earliestTs) || cTs < earliestTs)) {
            earliestTs = cTs;
            earliestIso = c.committedDate;
          }
        }
        if (
          earliestMergeTs !== undefined &&
          Number.isFinite(earliestTs) &&
          earliestTs > earliestMergeTs + 60_000
        ) {
          branchCheckedOutMap.set(seed.name, null);
        } else {
          branchCheckedOutMap.set(seed.name, {
            approxDate: earliestIso,
            method: 'oldest_fetched_commit_fallback',
            fromBranch: rootBranchName,
            firstUniqueCommit: toCommitSummary(oldestCommit),
            uniqueCommitCount: fpChain.length,
            confidence: 'low',
            note: `First-parent history (${fpChain.length} commits) did not intersect another branch's pre-merge trunk; anchored to ${rootBranchName} at earliest fetched commit (${earliestIso}).`,
          });
        }
      }
    } else {
      branchDivergenceIdx.set(seed.name, fpChain.length);
      branchCheckedOutMap.set(seed.name, null);
    }
  }

  // Merge Events: 1) PR-backed merges between selected branches, 2) 2-parent direct/local merges
  const mergeEvents: MergeEventRecord[] = [];
  const mergeEdges: MergeEdge[] = [];
  const prMatchedCommitHashes = new Set<string>();
  const seenMergeKey = new Set<string>();
  let droppedNonOriginOrSelf = 0;

  const isCommitOwnedByLiveBranch = (branchName: string, oid: string | null | undefined): boolean => {
    if (!oid) return false;
    const fpChain = effectiveFirstParentChains.get(branchName) ?? [];
    const divIdx = branchDivergenceIdx.get(branchName) ?? fpChain.length;
    const ownFpSet = new Set(fpChain.slice(0, divIdx));
    if (ownFpSet.has(oid)) return true;
    if (!reachableSets.get(branchName)?.has(oid)) return false;
    const inheritedBaseOid = fpChain[divIdx];
    if (inheritedBaseOid && getCommitSubgraph(inheritedBaseOid).has(oid)) {
      return false;
    }
    return true;
  };

  for (const pr of mergedPrs) {
    if (pr.headRefName === pr.baseRefName) {
      droppedNonOriginOrSelf++;
      continue;
    }
    if (!selectedNamesSet.has(pr.headRefName) || !selectedNamesSet.has(pr.baseRefName)) {
      droppedNonOriginOrSelf++;
      continue;
    }

    // Reused-branch-name guard: if an older PR's head SHA does not belong to the live branch's
    // post-fork history AND the PR merged before the live branch was cut / started, do not
    // attribute that deleted branch's PR to the newer live branch sharing its name.
    const headHasOid = isCommitOwnedByLiveBranch(pr.headRefName, pr.headRefOid);
    if (pr.headRefOid && !headHasOid) {
      const mergedTs = new Date(pr.mergedAt).getTime();
      const headCut = branchCheckedOutMap.get(pr.headRefName);
      const headCutTs = headCut ? new Date(headCut.approxDate).getTime() : Number.NaN;
      const headFpChain = effectiveFirstParentChains.get(pr.headRefName) ?? [];
      let earliestHeadFpTs = Number.POSITIVE_INFINITY;
      for (const oid of headFpChain) {
        const c = commitMap.get(oid);
        if (!c) continue;
        const t = new Date(c.committedDate).getTime();
        if (Number.isFinite(t) && t < earliestHeadFpTs) earliestHeadFpTs = t;
      }
      const cutPostDatesPr = Number.isFinite(headCutTs) && mergedTs < headCutTs - 60_000;
      const historyPostDatesPr =
        !fpTruncated.has(pr.headRefName) &&
        Number.isFinite(earliestHeadFpTs) &&
        mergedTs < earliestHeadFpTs - 60_000;
      if (Number.isFinite(mergedTs) && (cutPostDatesPr || historyPostDatesPr)) {
        droppedNonOriginOrSelf++;
        continue;
      }
    }

    const mc = pr.mergeCommit;
    const hash = mc?.oid ?? pr.headRefOid ?? `pr-${pr.number}`;
    const short = hash.slice(0, 8);
    const date = pr.mergedAt;
    const dedupeKey = `${hash}|${pr.headRefName}|${pr.baseRefName}`;
    if (seenMergeKey.has(dedupeKey)) continue;
    seenMergeKey.add(dedupeKey);
    if (mc?.oid) prMatchedCommitHashes.add(mc.oid);

    const mergeType =
      mc && mc.parentTotalCount >= 2 ? 'pull_request_merge' : 'pull_request_squash';

    const ev: MergeEventRecord = {
      hash,
      short,
      date,
      authorName: mc?.authorName ?? 'GitHub PR',
      subject: mc?.messageHeadline || `${pr.title} (#${pr.number})`,
      kind: 'pull_request',
      mergeType,
      sourceBranch: pr.headRefName,
      targetBranch: pr.baseRefName,
      attributionMethod: 'github_pr_head_base_match',
      confidence: 'high',
      prNumbers: [pr.number],
      primaryPr: pr.number,
      prUrl: pr.url,
      prHeadSha: pr.headRefOid,
      prHeadBranches: [pr.headRefName],
      visual: VISUAL_HINTS.pr_merge,
    };
    mergeEvents.push(ev);

    mergeEdges.push({
      from: pr.headRefName,
      to: pr.baseRefName,
      type: 'merged_into',
      kind: 'pull_request',
      date,
      hash: short,
      subject: ev.subject,
      confidence: 'high',
      mergeType,
      attributionMethod: ev.attributionMethod,
      prNumbers: [pr.number],
      primaryPr: pr.number,
      prUrl: pr.url,
      prHeadBranches: [pr.headRefName],
      visual: VISUAL_HINTS.pr_merge,
    });
  }

  // Detect local / direct 2nd-parent merges with no matching PR (only within commits owned by each branch after divergence)
  for (const seed of selectedSeeds) {
    const fpChain = effectiveFirstParentChains.get(seed.name) ?? [];
    const divIdx = branchDivergenceIdx.get(seed.name) ?? fpChain.length;
    const ownCommits = fpChain.slice(0, divIdx);

    for (const oid of ownCommits) {
      if (prMatchedCommitHashes.has(oid)) continue;
      const c = commitMap.get(oid);
      if (!c || c.parents.length < 2) continue;

      const firstParentOid = c.parents[0];
      const secondParentOid = c.parents[1];
      const cTs = new Date(c.committedDate).getTime();
      let matchedSource: string | null = null;

      // Check merge commit subject first ("Merge branch 'x'", "Merge remote-tracking branch 'origin/x'", or "Merge pull request #N from owner/x")
      const msgMatch =
        c.messageHeadline.match(
          /Merge (?:remote-tracking )?branch '(?:origin\/)?([^']+)'/i
        ) ??
        c.messageHeadline.match(
          /Merge pull request #\d+ from [^/\s]+\/([^\s]+)/i
        );
      if (msgMatch && selectedNamesSet.has(msgMatch[1]) && msgMatch[1] !== seed.name) {
        const candName = msgMatch[1];
        const candCut = branchCheckedOutMap.get(candName);
        const candCutTs = candCut ? new Date(candCut.approxDate).getTime() : Number.NaN;
        const candHasSecondParent = isCommitOwnedByLiveBranch(candName, secondParentOid);
        const isStaleReusedNameMatch =
          !isTrunkName(candName, defaultBranch) &&
          !candHasSecondParent &&
          Number.isFinite(cTs) &&
          Number.isFinite(candCutTs) &&
          cTs < candCutTs - 60_000;
        if (!isStaleReusedNameMatch) {
          matchedSource = candName;
        }
      }

      // Otherwise match secondParentOid against another branch's tip or effective first-parent commits
      if (!matchedSource) {
        const tipOwner = selectedSeeds.find(
          (other) => other.name !== seed.name && other.tip.oid === secondParentOid
        );
        if (tipOwner) {
          matchedSource = tipOwner.name;
        } else {
          const fpOwner = selectedSeeds.find(
            (other) =>
              other.name !== seed.name &&
              effectiveFirstParentSets.get(other.name)?.has(secondParentOid)
          );
          if (fpOwner) matchedSource = fpOwner.name;
        }
      }

      // Fallback: transitive 2nd-parent landing (e.g. seed merged an intermediate deleted branch that held other's tip)
      if (!matchedSource && firstParentOid) {
        const p0Subgraph = getCommitSubgraph(firstParentOid);
        const p1Subgraph = getCommitSubgraph(secondParentOid);
        const broughtIn = selectedSeeds.filter(
          (other) =>
            other.name !== seed.name &&
            p1Subgraph.has(other.tip.oid) &&
            !p0Subgraph.has(other.tip.oid) &&
            !effectiveFirstParentSets.get(seed.name)?.has(other.tip.oid)
        );
        if (broughtIn.length > 0) {
          // Pick tip closest to secondParentOid (not contained in another candidate's tip)
          const directBroughtIn = broughtIn.filter(
            (cand) =>
              !broughtIn.some(
                (otherCand) =>
                  otherCand.name !== cand.name &&
                  getCommitSubgraph(otherCand.tip.oid).has(cand.tip.oid)
              )
          );
          const pick = (directBroughtIn[0] ?? broughtIn[0]);
          if (pick) matchedSource = pick.name;
        }
      }

      if (!matchedSource) continue;

      const dedupeKey = `${c.oid}|${matchedSource}|${seed.name}`;
      if (seenMergeKey.has(dedupeKey)) continue;
      seenMergeKey.add(dedupeKey);

      const ev: MergeEventRecord = {
        hash: c.oid,
        short: c.oid.slice(0, 8),
        date: c.committedDate,
        authorName: c.authorName,
        subject: c.messageHeadline,
        kind: 'direct_merge',
        mergeType: 'direct_merge',
        sourceBranch: matchedSource,
        targetBranch: seed.name,
        attributionMethod: 'second_parent_history_match',
        confidence: 'medium',
        prNumbers: [],
        primaryPr: null,
        prUrl: null,
        visual: VISUAL_HINTS.local_branch_merge,
      };
      mergeEvents.push(ev);

      mergeEdges.push({
        from: matchedSource,
        to: seed.name,
        type: 'merged_into',
        kind: 'direct_merge',
        date: c.committedDate,
        hash: c.oid.slice(0, 8),
        subject: c.messageHeadline,
        confidence: 'medium',
        mergeType: 'direct_merge',
        attributionMethod: 'second_parent_history_match',
        prNumbers: [],
        primaryPr: null,
        prUrl: null,
        visual: VISUAL_HINTS.local_branch_merge,
      });
    }
  }

  // Emit fast-forward merges detected during trunk unwind when no matching merge commit exists
  for (const [sourceBranch, ffList] of fastForwardContainments.entries()) {
    const sourceSeed = selectedSeeds.find((s) => s.name === sourceBranch);
    if (!sourceSeed) continue;
    for (const ff of ffList) {
      if (ff.isTipMatch) {
        const alreadyRecorded = mergeEvents.some(
          (ev) => ev.sourceBranch === sourceBranch && ev.targetBranch === ff.intoBranch
        );
        if (alreadyRecorded) continue;
      }

      const refCommit = ff.nextCommit ?? sourceSeed.tip;
      const hash = refCommit.oid;
      const short = hash.slice(0, 8);
      const dedupeKey = `${hash}|${sourceBranch}|${ff.intoBranch}`;
      if (seenMergeKey.has(dedupeKey)) continue;
      seenMergeKey.add(dedupeKey);

      const subject = ff.isTipMatch
        ? ff.nextCommit
          ? `Fast-forward merged origin/${sourceBranch} (${sourceSeed.tip.oid.slice(0, 8)}) into origin/${ff.intoBranch}; continued at ${short}`
          : `Fast-forward merged origin/${sourceBranch} (${sourceSeed.tip.oid.slice(0, 8)}) into origin/${ff.intoBranch}`
        : `Fast-forward synced origin/${sourceBranch} into origin/${ff.intoBranch}; continued at ${short}`;

      const ev: MergeEventRecord = {
        hash,
        short,
        date: ff.mergedAt,
        authorName: refCommit.authorName,
        subject,
        kind: 'direct_merge',
        mergeType: 'fast_forward_merge',
        sourceBranch,
        targetBranch: ff.intoBranch,
        attributionMethod: 'fast_forward_history_match',
        confidence: 'medium',
        prNumbers: [],
        primaryPr: null,
        prUrl: null,
        visual: VISUAL_HINTS.local_branch_merge,
      };
      mergeEvents.push(ev);

      mergeEdges.push({
        from: sourceBranch,
        to: ff.intoBranch,
        type: 'merged_into',
        kind: 'direct_merge',
        date: ff.mergedAt,
        hash: short,
        subject,
        confidence: 'medium',
        mergeType: 'fast_forward_merge',
        attributionMethod: 'fast_forward_history_match',
        prNumbers: [],
        primaryPr: null,
        prUrl: null,
        visual: VISUAL_HINTS.local_branch_merge,
      });
    }
  }

  mergeEvents.sort((a, b) => a.date.localeCompare(b.date));
  mergeEdges.sort((a, b) => a.date.localeCompare(b.date));

  // Build per-branch mergedInto / receivedMerges / integrationPath / tipContainedIn
  const outgoingByBranch = new Map<string, MergedIntoEntry[]>();
  const incomingByBranch = new Map<string, ReceivedMergeEntry[]>();
  for (const name of selectedNamesSet) {
    outgoingByBranch.set(name, []);
    incomingByBranch.set(name, []);
  }

  for (const ev of mergeEvents) {
    if (!ev.sourceBranch || !selectedNamesSet.has(ev.sourceBranch)) continue;
    const prObj: PrInfo | null =
      ev.primaryPr != null && ev.prUrl
        ? {
            numbers: ev.prNumbers,
            primary: ev.primaryPr,
            url: ev.prUrl,
            headSha: ev.prHeadSha ?? undefined,
            headBranches: ev.prHeadBranches,
          }
        : null;

    const outEntry: MergedIntoEntry = {
      mergedAt: ev.date,
      intoBranch: ev.targetBranch,
      kind: ev.kind,
      mergeType: ev.mergeType,
      attributionMethod: ev.attributionMethod,
      confidence: ev.confidence,
      commit: {
        hash: ev.hash,
        short: ev.short,
        subject: ev.subject,
        authorName: ev.authorName,
      },
      pr: prObj,
      details: ev.subject,
      visual: ev.visual,
    };
    outgoingByBranch.get(ev.sourceBranch)?.push(outEntry);

    const inEntry: ReceivedMergeEntry = {
      mergedAt: ev.date,
      fromBranch: ev.sourceBranch,
      kind: ev.kind,
      mergeType: ev.mergeType,
      attributionMethod: ev.attributionMethod,
      confidence: ev.confidence,
      commit: {
        hash: ev.hash,
        short: ev.short,
        subject: ev.subject,
        authorName: ev.authorName,
      },
      pr: prObj,
      details: ev.subject,
      visual: ev.visual,
    };
    incomingByBranch.get(ev.targetBranch)?.push(inEntry);
  }

  const branches: BranchRecord[] = selectedSeeds.map((seed) => {
    const co = branchCheckedOutMap.get(seed.name) ?? null;
    const outgoing = outgoingByBranch.get(seed.name) ?? [];
    const incoming = incomingByBranch.get(seed.name) ?? [];

    // Tip containment across inference trunks
    const tipContainedIn: Record<string, boolean | 'self'> = {};
    for (const trunk of trunksUsedForInference) {
      if (trunk === seed.name) {
        tipContainedIn[trunk] = 'self';
      } else {
        const trunkReach = reachableSets.get(trunk);
        const directReach = Boolean(trunkReach?.has(seed.tip.oid));
        const mergedLater = outgoing.some(
          (m) =>
            m.intoBranch === trunk &&
            new Date(m.mergedAt).getTime() >= new Date(seed.tip.committedDate).getTime()
        );
        tipContainedIn[trunk] = directReach || mergedLater;
      }
    }

    // 2-hop chronologically valid integrationPath (thenAt >= viaAt)
    const integrationPath: IntegrationPathEntry[] = [];
    const seenPath = new Set<string>();
    for (const hop1 of outgoing) {
      const viaAtTs = new Date(hop1.mergedAt).getTime();
      const hop2List = outgoingByBranch.get(hop1.intoBranch) ?? [];
      for (const hop2 of hop2List) {
        if (hop2.intoBranch === seed.name) continue;
        const thenAtTs = new Date(hop2.mergedAt).getTime();
        if (thenAtTs < viaAtTs) continue;
        const key = `${hop1.intoBranch}|${hop2.intoBranch}|${hop2.commit.short}`;
        if (seenPath.has(key)) continue;
        seenPath.add(key);
        integrationPath.push({
          viaBranch: hop1.intoBranch,
          viaKind: hop1.kind ?? hop1.mergeType,
          viaCommit: hop1.commit.short,
          viaAt: hop1.mergedAt,
          thenIntoBranch: hop2.intoBranch,
          thenKind: hop2.kind ?? hop2.mergeType,
          thenPr: hop2.pr?.primary ?? null,
          thenCommit: hop2.commit.short,
          thenAt: hop2.mergedAt,
          summary: `${seed.name} -> ${hop1.intoBranch} -> ${hop2.intoBranch}${
            hop2.pr ? ` (PR #${hop2.pr.primary})` : ''
          }`,
          visual: VISUAL_HINTS.integration_path,
        });
      }
    }

    const outgoingPrNumbers = outgoing
      .map((m) => m.pr?.primary)
      .filter((n): n is number => typeof n === 'number');
    const incomingPrNumbers = incoming
      .map((m) => m.pr?.primary)
      .filter((n): n is number => typeof n === 'number');

    const ffList = fastForwardContainments.get(seed.name) ?? [];
    const impliedContainedIn: ImpliedContainedEntry[] = [];
    for (const trunk of trunksUsedForInference) {
      if (trunk === seed.name || tipContainedIn[trunk] !== true) continue;
      if (outgoing.some((m) => m.intoBranch === trunk)) continue;
      const ffMatch = ffList.find((f) => f.intoBranch === trunk);
      if (ffMatch) {
        impliedContainedIn.push({
          intoBranch: trunk,
          mergeType: 'fast_forward_merge',
          mergedAt: ffMatch.mergedAt,
          pr: null,
          details: `origin/${trunk} fast-forwarded over origin/${seed.name} tip ${seed.tip.oid.slice(0, 8)}${
            ffMatch.nextCommitShort ? ` (continued at ${ffMatch.nextCommitShort})` : ''
          }.`,
        });
      } else if ((co?.uniqueCommitCount ?? 0) > 0) {
        impliedContainedIn.push({
          intoBranch: trunk,
          mergeType: 'tip_sha_contained_no_explicit_merge_event',
          mergedAt: null,
          pr: null,
          details: `Tip SHA ${seed.tip.oid.slice(0, 8)} is reachable from origin/${trunk} with no explicit direct/PR merge commit targeting origin/${trunk}.`,
        });
      }
    }

    return {
      name: seed.name,
      ref: `origin/${seed.name}`,
      gitRef: `refs/remotes/origin/${seed.name}`,
      tip: toCommitSummary({
        oid: seed.tip.oid,
        committedDate: seed.tip.committedDate,
        messageHeadline: seed.tip.messageHeadline,
        authorName: seed.tip.authorName,
        authorEmail: seed.tip.authorEmail,
        parents: seed.tip.parents,
        parentTotalCount: seed.tip.parentTotalCount,
      }),
      tipContainedIn,
      likelyParent: co
        ? {
            parent: co.fromBranch,
            parentRef: `origin/${co.fromBranch}`,
            relation: co.method,
            mergeBase: co.firstUniqueCommit ?? toCommitSummary(seed.tip),
            parentTipIsAncestorOfBranch: false,
            branchTipIsAncestorOfParent: Boolean(tipContainedIn[co.fromBranch]),
          }
        : null,
      checkedOut: co,
      mergedInto: outgoing,
      receivedMerges: incoming,
      integrationPath,
      ...(impliedContainedIn.length > 0 ? { impliedContainedIn } : {}),
      summary: {
        parent: co?.fromBranch ?? null,
        approxCheckedOutAt: co?.approxDate ?? null,
        outgoingMergeCount: outgoing.length,
        outgoingPrNumbers,
        incomingMergeCount: incoming.length,
        incomingPrNumbers,
        integrationPathCount: integrationPath.length,
        integrationPathSummaries: integrationPath.map((ip) => ip.summary),
      },
    };
  });

  // Build CheckedOutEdges & Timeline
  const checkedOutEdges: CheckedOutEdge[] = [];
  const timeline: TimelineEventRecord[] = [];

  for (const b of branches) {
    if (!b.checkedOut) continue;
    checkedOutEdges.push({
      from: b.checkedOut.fromBranch,
      to: b.name,
      type: 'checked_out',
      checkedOutApproxDate: b.checkedOut.approxDate,
      confidence: b.checkedOut.confidence,
      method: b.checkedOut.method,
      relation: b.checkedOut.method,
      branchTipDate: b.tip.date,
      mergeBase: b.checkedOut.firstUniqueCommit ?? b.tip,
      visual: VISUAL_HINTS.checkout,
    });

    timeline.push({
      type: 'checked_out',
      date: b.checkedOut.approxDate,
      branch: b.name,
      fromBranch: b.checkedOut.fromBranch,
      summary: `origin/${b.name} checked out from origin/${b.checkedOut.fromBranch}`,
      details: b.checkedOut,
      visual: VISUAL_HINTS.checkout,
    });
  }

  for (const b of branches) {
    for (const m of b.mergedInto) {
      timeline.push({
        type: 'merged',
        date: m.mergedAt,
        branch: b.name,
        intoBranch: m.intoBranch,
        kind: m.kind ?? m.mergeType,
        pr: m.pr,
        summary: `origin/${b.name} merged into origin/${m.intoBranch}${
          m.pr ? ` (PR #${m.pr.primary})` : ''
        }`,
        details: m,
        visual: m.visual,
      });
    }
  }

  timeline.sort((a, b) => a.date.localeCompare(b.date));

  const notes: string[] = [
    token
      ? 'Fetched dynamically via GitHub GraphQL API with bounded history pagination and REST compare fallback.'
      : 'Fetched via public GitHub REST API (connect GitHub OAuth or PAT for private repos and full GraphQL depth).',
    `Analyzed ${branches.length}/${allSeeds.length} remote branches, ${mergedPrs.length} merged PRs, ${commitMap.size} commits (${compareBases.size} via compare fallback).`,
  ];
  if (totalRemoteBranches > selectedSeeds.length) {
    notes.push(
      `Repository has ${totalRemoteBranches} branches; showing trunks + ${selectedSeeds.length} most recently active branches.`
    );
  }

  const graphData: OriginBranchGraphData = {
    meta: {
      repo: nameWithOwner,
      repoUrl,
      remote: 'origin',
      scope: 'origin-branches-only',
      generatedAt: new Date().toISOString(),
      branchCount: branches.length,
      mergeEventCount: mergeEvents.length,
      timelineEventCount: timeline.length,
      droppedNonOriginOrSelfMergeEvents: droppedNonOriginOrSelf,
      notes,
      trunksUsedForInference,
      fieldsGuide: FIELDS_GUIDE,
      visualLegend: VISUAL_LEGEND,
    },
    branches,
    mergeEvents,
    timeline,
    diagram: {
      checkedOutEdges,
      mergeEdges,
    },
  };

  if (graphCache.size >= MAX_CACHE_ENTRIES) {
    const oldestKey = graphCache.keys().next().value;
    if (oldestKey) graphCache.delete(oldestKey);
  }
  graphCache.set(cacheKey, {
    expiresAt: Date.now() + CACHE_TTL_MS,
    data: graphData,
  });

  emit('done', `Built graph for ${nameWithOwner} (${branches.length} branches, ${mergeEvents.length} merges)`, 100);
  return graphData;
}
