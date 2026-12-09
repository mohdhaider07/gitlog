import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Check,
  Copy,
  Download,
  ExternalLink,
  Github,
  Info,
  Loader2,
  PanelRightOpen,
} from 'lucide-react';
import type { OriginBranchGraphData } from './types/branchGraph';
import { BranchGraph } from './components/BranchGraph';
import { TimelineView } from './components/TimelineView';
import { PrIndexView } from './components/PrIndexView';
import { BranchDirectoryView } from './components/BranchDirectoryView';
import { BranchDetailPanel } from './components/BranchDetailPanel';
import {
  ConnectRepoModal,
  GithubConnectPanel,
  type AuthUserInfo,
} from './components/ConnectRepoModal';
import { copyToClipboard, formatIsoShort, safeExternalUrl } from './utils/formatters';

type ActiveTab = 'graph' | 'timeline' | 'prs' | 'branches';

export default function App() {
  const [activeTab, setActiveTab] = useState<ActiveTab>('graph');
  const [graphData, setGraphData] = useState<OriginBranchGraphData | null>(null);
  const [selectedBranchName, setSelectedBranchName] = useState<string | null>(null);
  const [graphBranchFilter, setGraphBranchFilter] = useState<string>('ALL');
  const [isInspectorOpen, setIsInspectorOpen] = useState<boolean>(true);
  const [isConnectModalOpen, setIsConnectModalOpen] = useState<boolean>(false);
  const [authUser, setAuthUser] = useState<AuthUserInfo | null>(null);
  const [authChecking, setAuthChecking] = useState<boolean>(true);
  const [jsonCopied, setJsonCopied] = useState<boolean>(false);
  const copyTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    fetch('/api/auth/status')
      .then((res) => (res.ok ? res.json() : null))
      .then((status: { connected?: boolean; user?: AuthUserInfo | null } | null) => {
        if (status?.connected && status.user) {
          setAuthUser(status.user);
        } else {
          setAuthUser(null);
        }
      })
      .catch(() => {
        setAuthUser(null);
      })
      .finally(() => {
        setAuthChecking(false);
      });
  }, []);

  const handleAuthChange = useCallback((nextUser: AuthUserInfo | null) => {
    setAuthUser(nextUser);
    if (!nextUser) {
      setGraphData(null);
      setSelectedBranchName(null);
      setGraphBranchFilter('ALL');
    }
  }, []);

  const handleLoadGraphData = useCallback((nextData: OriginBranchGraphData) => {
    setGraphData(nextData);
    setGraphBranchFilter('ALL');
    const preferredBranch =
      nextData.meta.trunksUsedForInference[0] ??
      nextData.branches[0]?.name ??
      null;
    setSelectedBranchName(preferredBranch);
    setActiveTab('graph');
  }, []);

  const handleSelectBranch = (branchName: string) => {
    setSelectedBranchName(branchName);
    setIsInspectorOpen(true);
  };

  const handleFilterGraphToBranch = (branchName: string) => {
    setSelectedBranchName(branchName);
    setGraphBranchFilter(branchName);
    setIsInspectorOpen(true);
    setActiveTab('graph');
  };

  const navItems: { id: ActiveTab; label: string }[] = [
    { id: 'graph', label: 'Branch Graph' },
    { id: 'timeline', label: 'Timeline' },
    { id: 'prs', label: 'PR Index' },
    { id: 'branches', label: 'Origin Branches' },
  ];

  const hasLoadedWorkspace = Boolean(authUser && graphData);
  const safeRepoHref = graphData ? safeExternalUrl(graphData.meta.repoUrl) : undefined;
  const graphInstanceKey = graphData
    ? `${graphData.meta.repo}|${graphData.meta.generatedAt}`
    : 'empty';

  return (
    <div className="flex h-screen flex-col overflow-hidden bg-slate-50 text-slate-900">
      {/* Strict 3-Zone Top Bar */}
      <header className="flex shrink-0 items-center justify-between gap-8 border-b border-slate-200 bg-white px-6 py-3">
        {/* Zone 1: Single-line Brand Wordmark */}
        {hasLoadedWorkspace && graphData ? (
          <a
            href={safeRepoHref}
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-2.5 whitespace-nowrap shrink-0 font-display text-base font-bold tracking-tight text-slate-950 transition-colors hover:text-blue-700"
          >
            <img
              src="/app-icon.png"
              alt={`${graphData.meta.repo} icon`}
              className="h-7 w-7 shrink-0 rounded-lg border border-slate-200/80 object-cover shadow-xs"
            />
            <span>{graphData.meta.repo}</span>
            <ExternalLink className="h-3.5 w-3.5 text-slate-400" />
          </a>
        ) : (
          <div className="inline-flex items-center gap-2.5 whitespace-nowrap shrink-0 font-display text-base font-bold tracking-tight text-slate-950">
            <img
              src="/app-icon.png"
              alt="Origin Branch Graph icon"
              className="h-7 w-7 shrink-0 rounded-lg border border-slate-200/80 object-cover shadow-xs"
            />
            <span>Origin Branch Graph</span>
          </div>
        )}

        {/* Zone 2: Clean single-line navigation links */}
        <nav aria-label="Primary views" className="flex items-center gap-6 overflow-x-auto">
          {hasLoadedWorkspace &&
            navItems.map((item) => {
              const isActive = activeTab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setActiveTab(item.id)}
                  className={`whitespace-nowrap shrink-0 border-b-2 py-1 text-sm font-medium transition-colors focus-visible:outline-2 focus-visible:outline-blue-600 ${
                    isActive
                      ? 'border-blue-600 text-slate-950'
                      : 'border-transparent text-slate-600 hover:border-slate-300 hover:text-slate-950'
                  }`}
                >
                  {item.label}
                </button>
              );
            })}
        </nav>

        {/* Zone 3: 1 Primary Action */}
        <div className="flex shrink-0 items-center">
          <button
            type="button"
            onClick={() => setIsConnectModalOpen(true)}
            className="inline-flex items-center gap-2 whitespace-nowrap shrink-0 rounded-lg bg-slate-900 px-3.5 py-2 text-xs font-medium text-white transition-colors hover:bg-slate-800 focus-visible:outline-2 focus-visible:outline-blue-600"
          >
            <Github className="h-3.5 w-3.5" />
            <span>
              {authUser
                ? `@${authUser.login} · ${graphData ? 'Switch Repo' : 'Select Repo'}`
                : 'Connect GitHub'}
            </span>
          </button>
        </div>
      </header>

      {/* Connected Metadata Strip (only when repo data is loaded) */}
      {hasLoadedWorkspace && graphData && (
        <div className="shrink-0 border-b border-slate-200 bg-slate-50 px-6 py-2.5">
          <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-1.5">
            <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs text-slate-600">
              <span className="font-mono font-medium text-slate-800">{graphData.meta.scope}</span>
              <span aria-hidden="true">·</span>
              <span>
                Generated{' '}
                <span
                  className="font-mono text-slate-800 tabular-nums"
                  title={graphData.meta.generatedAt}
                >
                  {formatIsoShort(graphData.meta.generatedAt)}
                </span>
              </span>
              <span aria-hidden="true">·</span>
              <span className="tabular-nums">
                <strong className="font-semibold text-slate-900">
                  {graphData.meta.branchCount}
                </strong>{' '}
                origin branches
              </span>
              <span aria-hidden="true">·</span>
              <span className="tabular-nums">
                <strong className="font-semibold text-slate-900">
                  {graphData.meta.mergeEventCount}
                </strong>{' '}
                merge events
              </span>
              <span aria-hidden="true">·</span>
              <span className="tabular-nums">
                <strong className="font-semibold text-slate-900">
                  {graphData.meta.timelineEventCount}
                </strong>{' '}
                timeline events
              </span>
            </div>

            <div className="flex flex-wrap items-center gap-3 text-xs text-slate-600">
              <div className="flex items-center gap-1.5">
                <Info className="h-3.5 w-3.5 shrink-0 text-amber-600" />
                <span>Live GitHub GraphQL + REST branch divergence &amp; PR attribution.</span>
              </div>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={async () => {
                    const ok = await copyToClipboard(JSON.stringify(graphData, null, 2));
                    if (!ok) return;
                    setJsonCopied(true);
                    if (copyTimerRef.current !== null) {
                      window.clearTimeout(copyTimerRef.current);
                    }
                    copyTimerRef.current = window.setTimeout(() => setJsonCopied(false), 1500);
                  }}
                  title="Copy full repository graph JSON to clipboard"
                  className={`inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1 text-[11px] font-medium transition-colors ${
                    jsonCopied
                      ? 'border-emerald-200 bg-emerald-50 text-emerald-700'
                      : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-100'
                  }`}
                >
                  {jsonCopied ? <Check className="h-3 w-3" /> : <Copy className="h-3 w-3" />}
                  <span>{jsonCopied ? 'Copied JSON' : 'Copy JSON'}</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const safeName = graphData.meta.repo.replace(/[^a-zA-Z0-9._-]+/g, '-');
                    const blob = new Blob([JSON.stringify(graphData, null, 2)], {
                      type: 'application/json',
                    });
                    const url = URL.createObjectURL(blob);
                    const a = document.createElement('a');
                    a.href = url;
                    a.download = `${safeName}-branch-graph.json`;
                    document.body.appendChild(a);
                    a.click();
                    document.body.removeChild(a);
                    URL.revokeObjectURL(url);
                  }}
                  title="Download full repository graph JSON file"
                  className="inline-flex items-center gap-1.5 rounded-md border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-medium text-slate-700 transition-colors hover:bg-slate-100"
                >
                  <Download className="h-3 w-3" />
                  <span>Download JSON</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Main Workspace or GitHub Connect Gate */}
      {authChecking ? (
        <main className="flex flex-1 items-center justify-center p-6">
          <div className="inline-flex items-center gap-2.5 rounded-lg border border-slate-200 bg-white px-4 py-2.5 text-xs font-medium text-slate-600 shadow-xs">
            <Loader2 className="h-4 w-4 animate-spin text-slate-500" />
            <span>Checking GitHub connection...</span>
          </div>
        </main>
      ) : !hasLoadedWorkspace || !graphData ? (
        <main className="flex-1 overflow-y-auto px-6 py-10">
          <div className="mx-auto w-full max-w-2xl">
            <GithubConnectPanel
              mode="inline"
              currentRepo={null}
              authUser={authUser}
              onAuthChange={handleAuthChange}
              onLoadGraphData={handleLoadGraphData}
            />
          </div>
        </main>
      ) : (
        <main className="flex min-h-0 flex-1 flex-col lg:flex-row">
          <div className="min-h-0 min-w-0 flex-1 overflow-hidden">
            {activeTab === 'graph' && (
              <BranchGraph
                key={graphInstanceKey}
                data={graphData}
                selectedBranchName={selectedBranchName}
                onSelectBranch={handleSelectBranch}
                branchFilter={graphBranchFilter}
                onChangeBranchFilter={setGraphBranchFilter}
              />
            )}
            {activeTab === 'timeline' && (
              <TimelineView
                data={graphData}
                selectedBranchName={selectedBranchName}
                onSelectBranch={handleSelectBranch}
              />
            )}
            {activeTab === 'prs' && (
              <PrIndexView
                data={graphData}
                selectedBranchName={selectedBranchName}
                onSelectBranch={handleSelectBranch}
              />
            )}
            {activeTab === 'branches' && (
              <BranchDirectoryView
                data={graphData}
                selectedBranchName={selectedBranchName}
                onSelectBranch={handleSelectBranch}
              />
            )}
          </div>

          {/* Synchronized Collapsible Branch Detail Inspector */}
          {isInspectorOpen ? (
            <div className="h-[42vh] shrink-0 overflow-hidden lg:h-auto lg:w-[420px] xl:w-[450px]">
              <BranchDetailPanel
                data={graphData}
                selectedBranchName={selectedBranchName}
                onSelectBranch={handleSelectBranch}
                onFilterGraphToBranch={handleFilterGraphToBranch}
                onClose={() => setSelectedBranchName(null)}
                onCollapse={() => setIsInspectorOpen(false)}
              />
            </div>
          ) : (
            <div className="shrink-0 border-t border-slate-200 bg-white lg:w-11 lg:border-t-0 lg:border-l">
              <button
                type="button"
                onClick={() => setIsInspectorOpen(true)}
                aria-label="Expand branch inspector"
                title={
                  selectedBranchName
                    ? `Expand Branch Inspector (origin/${selectedBranchName})`
                    : 'Expand Branch Inspector'
                }
                className="flex w-full items-center justify-between gap-2 px-4 py-2 text-xs font-medium text-slate-600 transition-colors hover:bg-slate-50 hover:text-slate-950 focus-visible:outline-2 focus-visible:outline-blue-600 lg:h-full lg:flex-col lg:justify-start lg:px-0 lg:py-4"
              >
                <span className="inline-flex items-center gap-2 lg:flex-col lg:gap-4">
                  <PanelRightOpen className="h-4 w-4 shrink-0 text-slate-500" />
                  <span className="whitespace-nowrap font-medium lg:[writing-mode:vertical-rl] lg:rotate-180">
                    Branch Inspector
                  </span>
                </span>
                {selectedBranchName && (
                  <span className="truncate font-mono text-[11px] text-blue-700 lg:hidden">
                    origin/{selectedBranchName}
                  </span>
                )}
              </button>
            </div>
          )}
        </main>
      )}

      <ConnectRepoModal
        isOpen={isConnectModalOpen}
        onClose={() => setIsConnectModalOpen(false)}
        currentRepo={graphData?.meta.repo ?? null}
        authUser={authUser}
        onAuthChange={handleAuthChange}
        onLoadGraphData={handleLoadGraphData}
      />
    </div>
  );
}
