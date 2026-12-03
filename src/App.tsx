import { useState } from 'react';
import { ExternalLink, Info, PanelRightOpen } from 'lucide-react';
import rawGraphData from './data/origin-branch-graph.json';
import type { OriginBranchGraphData } from './types/branchGraph';
import { BranchGraph } from './components/BranchGraph';
import { TimelineView } from './components/TimelineView';
import { PrIndexView } from './components/PrIndexView';
import { BranchDirectoryView } from './components/BranchDirectoryView';
import { BranchDetailPanel } from './components/BranchDetailPanel';
import { formatIsoShort } from './utils/formatters';

type ActiveTab = 'graph' | 'timeline' | 'prs' | 'branches';

const graphData = rawGraphData as unknown as OriginBranchGraphData;

export default function App() {
  const [activeTab, setActiveTab] = useState<ActiveTab>('graph');
  const [selectedBranchName, setSelectedBranchName] = useState<string | null>('feature/ewh-174');
  const [graphBranchFilter, setGraphBranchFilter] = useState<string>('ALL');
  const [isInspectorOpen, setIsInspectorOpen] = useState<boolean>(true);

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

  return (
    <div className="flex h-screen flex-col overflow-hidden bg-slate-50 text-slate-900">
      {/* Strict 3-Zone Top Bar */}
      <header className="flex shrink-0 items-center justify-between gap-8 border-b border-slate-200 bg-white px-6 py-3">
        {/* Zone 1: Single-line Brand Wordmark */}
        <a
          href={graphData.meta.repoUrl}
          target="_blank"
          rel="noreferrer"
          className="inline-flex items-center gap-2.5 whitespace-nowrap shrink-0 font-display text-base font-bold tracking-tight text-slate-950 hover:text-blue-700 transition-colors"
        >
          <img
            src="/app-icon.png"
            alt={`${graphData.meta.repo} icon`}
            className="h-7 w-7 shrink-0 rounded-lg border border-slate-200/80 object-cover shadow-xs"
          />
          <span>{graphData.meta.repo}</span>
        </a>

        {/* Zone 2: Clean single-line navigation links */}
        <nav aria-label="Primary views" className="flex items-center gap-6 overflow-x-auto">
          {navItems.map((item) => {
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
          <a
            href={graphData.meta.repoUrl}
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 rounded-lg bg-slate-900 px-3.5 py-2 text-xs font-medium text-white transition-colors hover:bg-slate-800 focus-visible:outline-2 focus-visible:outline-blue-600"
          >
            <span>GitHub Repo</span>
            <ExternalLink className="h-3.5 w-3.5" />
          </a>
        </div>
      </header>

      {/* Repository Metadata & Squash-Merge Caveat Strip */}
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

          <div className="flex items-center gap-1.5 text-xs text-slate-600">
            <Info className="h-3.5 w-3.5 shrink-0 text-amber-600" />
            <span>
              PR sources matched via <span className="font-mono text-slate-800">refs/pull/*/head</span> to{' '}
              <span className="font-mono text-slate-800">origin/*</span> tips; merges use{' '}
              <span className="font-mono text-slate-800">mergedInto</span> +{' '}
              <span className="font-mono text-slate-800">mergeEdges</span>.
            </span>
          </div>
        </div>
      </div>

      {/* Main Master-Detail Workspace */}
      <main className="flex min-h-0 flex-1 flex-col lg:flex-row">
        <div className="min-h-0 min-w-0 flex-1 overflow-hidden">
          {activeTab === 'graph' && (
            <BranchGraph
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
    </div>
  );
}
