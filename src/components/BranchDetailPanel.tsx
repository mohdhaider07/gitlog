import { useEffect, useRef, useState } from 'react';
import {
  ArrowDownLeft,
  ArrowRight,
  ArrowUpRight,
  Check,
  Copy,
  ExternalLink,
  Filter,
  GitBranch,
  GitCommitHorizontal,
  GitMerge,
  Info,
  Minus,
  PanelRightClose,
  Route,
  X,
} from 'lucide-react';
import type {
  BranchRecord,
  MergeEdge,
  MergeEventRecord,
  OriginBranchGraphData,
} from '../types/branchGraph';
import {
  copyToClipboard,
  formatEmbeddedIsoDates,
  formatIsoShort,
  formatMergeType,
  formatOriginBranch,
} from '../utils/formatters';

interface BranchDetailPanelProps {
  data: OriginBranchGraphData;
  selectedBranchName: string | null;
  onSelectBranch: (branchName: string) => void;
  onFilterGraphToBranch?: (branchName: string) => void;
  onClose: () => void;
  onCollapse?: () => void;
}

export function BranchDetailPanel({
  data,
  selectedBranchName,
  onSelectBranch,
  onFilterGraphToBranch,
  onClose,
  onCollapse,
}: BranchDetailPanelProps) {
  const [copiedBranch, setCopiedBranch] = useState<string | null>(null);
  const copyTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
    };
  }, []);

  const handleCopyBranch = async (branchName: string) => {
    const ok = await copyToClipboard(formatOriginBranch(branchName));
    if (!ok) return;
    setCopiedBranch(branchName);
    if (copyTimerRef.current !== null) {
      window.clearTimeout(copyTimerRef.current);
    }
    copyTimerRef.current = window.setTimeout(() => {
      setCopiedBranch((prev) => (prev === branchName ? null : prev));
    }, 1500);
  };

  if (!selectedBranchName) {
    return (
      <aside
        aria-label="Branch Inspector"
        className="flex h-full flex-col justify-between overflow-y-auto border-t border-slate-200 bg-white p-6 lg:border-t-0 lg:border-l"
      >
        <div className="space-y-4">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-xs font-medium text-slate-500">
              <GitBranch className="h-4 w-4 text-slate-400" />
              <span>Branch Inspector</span>
            </div>
            {onCollapse && (
              <button
                type="button"
                onClick={onCollapse}
                title="Collapse sidebar"
                aria-label="Collapse branch inspector"
                className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2 py-1 text-[11px] font-medium text-slate-600 transition-colors hover:bg-slate-100 hover:text-slate-900 focus-visible:outline-2 focus-visible:outline-blue-600"
              >
                <PanelRightClose className="h-3.5 w-3.5" />
                <span>Collapse</span>
              </button>
            )}
          </div>
          <h2 className="text-lg font-semibold text-slate-900">Select an origin branch</h2>
          <p className="text-sm leading-relaxed text-slate-600">
            Click any branch node in the graph, or any row in the Timeline, PR Index, or Branch
            Directory to inspect its tip commit, approximate checkout origin, PR-backed merges,
            and trunk containment.
          </p>
          <div className="space-y-3 border-t border-slate-200 pt-4">
            <p className="text-xs font-medium text-slate-700">Tracked trunks used for inference</p>
            <div className="flex flex-col gap-1.5">
              {data.meta.trunksUsedForInference.map((trunk) => (
                <button
                  key={trunk}
                  type="button"
                  onClick={() => onSelectBranch(trunk)}
                  className="flex items-center justify-between rounded-md px-2.5 py-1.5 text-left font-mono text-xs text-slate-700 transition-colors hover:bg-slate-100 hover:text-slate-950 focus-visible:outline-2 focus-visible:outline-blue-600"
                >
                  <span className="truncate">{formatOriginBranch(trunk)}</span>
                  <ArrowUpRight className="h-3.5 w-3.5 shrink-0 text-slate-400" />
                </button>
              ))}
            </div>
          </div>
        </div>
        <div className="border-t border-slate-200 pt-4 text-xs text-slate-500">
          Scope: <span className="font-mono text-slate-700">{data.meta.scope}</span> ·{' '}
          <span className="tabular-nums">{data.branches.length}</span> origin branches
        </div>
      </aside>
    );
  }

  const branch: BranchRecord | undefined = data.branches.find(
    (b) => b.name === selectedBranchName
  );

  // Incoming merges targeting this branch (from diagram.mergeEdges + mergeEvents)
  const incomingMergeEdges: MergeEdge[] = data.diagram.mergeEdges.filter(
    (e) => e.to === selectedBranchName
  );
  const outgoingEventsIfHistorical: MergeEventRecord[] = !branch
    ? data.mergeEvents.filter((e) => e.sourceBranch === selectedBranchName)
    : [];

  const isTrunk = data.meta.trunksUsedForInference.includes(selectedBranchName);

  // Historical / deleted origin branch referenced in mergeEdges or mergeEvents
  if (!branch) {
    return (
      <aside
        aria-label="Branch Inspector"
        className="flex h-full flex-col overflow-y-auto border-t border-slate-200 bg-white lg:border-t-0 lg:border-l"
      >
        <div className="sticky top-0 z-10 flex items-start justify-between gap-3 border-b border-slate-200 bg-white px-5 py-4">
          <div className="min-w-0">
            <div className="flex items-center gap-2 text-xs text-slate-500">
              <span>Historical origin ref (not in active {data.branches.length}-branch tip snapshot)</span>
            </div>
            <div className="mt-1 flex items-center gap-1.5">
              <h2
                className="truncate font-mono text-sm font-semibold text-slate-900"
                title={formatOriginBranch(selectedBranchName)}
              >
                {formatOriginBranch(selectedBranchName)}
              </h2>
              <button
                type="button"
                onClick={() => void handleCopyBranch(selectedBranchName)}
                title={
                  copiedBranch === selectedBranchName
                    ? `Copied ${formatOriginBranch(selectedBranchName)}`
                    : `Copy ${formatOriginBranch(selectedBranchName)}`
                }
                aria-label={`Copy ${formatOriginBranch(selectedBranchName)}`}
                className={`shrink-0 rounded p-1 transition-colors focus-visible:outline-2 focus-visible:outline-blue-600 ${
                  copiedBranch === selectedBranchName
                    ? 'bg-emerald-50 text-emerald-700'
                    : 'text-slate-400 hover:bg-slate-100 hover:text-slate-700'
                }`}
              >
                {copiedBranch === selectedBranchName ? (
                  <Check className="h-3.5 w-3.5" />
                ) : (
                  <Copy className="h-3.5 w-3.5" />
                )}
              </button>
            </div>
          </div>
          <div className="flex shrink-0 items-center gap-1">
            {onFilterGraphToBranch && (
              <button
                type="button"
                onClick={() => onFilterGraphToBranch(selectedBranchName)}
                title="Filter Git Graph to this branch"
                className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-50"
              >
                <Filter className="h-3 w-3" />
                <span>Trace</span>
              </button>
            )}
            {onCollapse && (
              <button
                type="button"
                onClick={onCollapse}
                title="Collapse sidebar"
                aria-label="Collapse branch inspector"
                className="rounded-md p-1.5 text-slate-400 transition-colors hover:bg-slate-100 hover:text-slate-700 focus-visible:outline-2 focus-visible:outline-blue-600"
              >
                <PanelRightClose className="h-4 w-4" />
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              title="Clear selected branch"
              aria-label="Clear selected branch"
              className="rounded-md p-1.5 text-slate-400 transition-colors hover:bg-slate-100 hover:text-slate-700 focus-visible:outline-2 focus-visible:outline-blue-600"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        <div className="space-y-6 p-5">
          <section className="space-y-1.5">
            <h3 className="text-xs font-semibold text-slate-700">Checkout Origin</h3>
            <p className="text-sm text-slate-600">Checkout time unknown</p>
            <p className="text-xs text-slate-500">
              This branch ref appears in historical merge/PR commits but is no longer present under{' '}
              <span className="font-mono">refs/remotes/origin/*</span>.
            </p>
          </section>

          <section className="space-y-3 border-t border-slate-200 pt-5">
            <h3 className="text-xs font-semibold text-slate-700">
              Recorded Merges From {formatOriginBranch(selectedBranchName)} (
              <span className="tabular-nums">{outgoingEventsIfHistorical.length}</span>)
            </h3>
            {outgoingEventsIfHistorical.length === 0 ? (
              <p className="text-sm text-slate-500">No merge events recorded.</p>
            ) : (
              <ul className="divide-y divide-slate-200">
                {outgoingEventsIfHistorical.map((ev) => {
                  const isLocal =
                    ev.visual?.isLocalBranchMerge === true ||
                    ev.visual?.colorKey === 'local_branch_merge' ||
                    (ev.kind ?? ev.mergeType) === 'direct_merge';
                  return (
                    <li key={`${ev.hash}-${ev.targetBranch}`} className="py-3 first:pt-0 last:pb-0">
                      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                        <button
                          type="button"
                          onClick={() => onSelectBranch(ev.targetBranch)}
                          className={`font-mono font-medium hover:underline focus-visible:outline-2 focus-visible:outline-blue-600 ${
                            isLocal ? 'text-pink-700' : 'text-emerald-700'
                          }`}
                        >
                          → {formatOriginBranch(ev.targetBranch)}
                        </button>
                        <span className="font-mono text-slate-500 tabular-nums" title={ev.date}>
                          {formatIsoShort(ev.date)}
                        </span>
                      </div>
                      <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-slate-500">
                        <span className="font-mono">{ev.short}</span>
                        <span aria-hidden="true">·</span>
                        <span className={isLocal ? 'font-medium text-pink-700' : undefined}>
                          {isLocal ? 'Local branch merge (no PR)' : formatMergeType(ev.mergeType)}
                        </span>
                        <span aria-hidden="true">·</span>
                        <span>{ev.authorName}</span>
                        {ev.primaryPr && ev.prUrl && (
                          <>
                            <span aria-hidden="true">·</span>
                            <a
                              href={ev.prUrl}
                              target="_blank"
                              rel="noreferrer"
                              className="inline-flex items-center gap-1 font-mono font-semibold text-emerald-700 hover:text-emerald-800 hover:underline"
                            >
                              PR #{ev.primaryPr}
                              <ExternalLink className="h-3 w-3" />
                            </a>
                          </>
                        )}
                      </div>
                      <p className="mt-1.5 text-xs leading-relaxed text-slate-800">{ev.subject}</p>
                    </li>
                  );
                })}
              </ul>
            )}
          </section>
        </div>
      </aside>
    );
  }

  const tipContainedEntries = Object.entries(branch.tipContainedIn ?? {});

  return (
    <aside
      aria-label="Branch Inspector"
      className="flex h-full flex-col overflow-y-auto border-t border-slate-200 bg-white lg:border-t-0 lg:border-l"
    >
      {/* Panel Header */}
      <div className="sticky top-0 z-10 flex items-start justify-between gap-3 border-b border-slate-200 bg-white px-5 py-4">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500">
            <span className="font-mono">{branch.gitRef}</span>
            {isTrunk && (
              <>
                <span aria-hidden="true">·</span>
                <span className="font-medium text-blue-700">Inference trunk</span>
              </>
            )}
          </div>
          <div className="mt-1 flex items-start gap-1.5">
            <h2
              className="break-all font-mono text-sm font-semibold text-slate-950"
              title={formatOriginBranch(branch.name)}
            >
              {formatOriginBranch(branch.name)}
            </h2>
            <button
              type="button"
              onClick={() => void handleCopyBranch(branch.name)}
              title={
                copiedBranch === branch.name
                  ? `Copied ${formatOriginBranch(branch.name)}`
                  : `Copy ${formatOriginBranch(branch.name)}`
              }
              aria-label={`Copy ${formatOriginBranch(branch.name)}`}
              className={`mt-0.5 shrink-0 rounded p-1 transition-colors focus-visible:outline-2 focus-visible:outline-blue-600 ${
                copiedBranch === branch.name
                  ? 'bg-emerald-50 text-emerald-700'
                  : 'text-slate-400 hover:bg-slate-100 hover:text-slate-700'
              }`}
            >
              {copiedBranch === branch.name ? (
                <Check className="h-3.5 w-3.5" />
              ) : (
                <Copy className="h-3.5 w-3.5" />
              )}
            </button>
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-1">
          {onFilterGraphToBranch && (
            <button
              type="button"
              onClick={() => onFilterGraphToBranch(branch.name)}
              title="Filter Git Graph to this branch"
              className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-50"
            >
              <Filter className="h-3 w-3" />
              <span>Trace</span>
            </button>
          )}
          {onCollapse && (
            <button
              type="button"
              onClick={onCollapse}
              title="Collapse sidebar"
              aria-label="Collapse branch inspector"
              className="shrink-0 rounded-md p-1.5 text-slate-400 transition-colors hover:bg-slate-100 hover:text-slate-700 focus-visible:outline-2 focus-visible:outline-blue-600"
            >
              <PanelRightClose className="h-4 w-4" />
            </button>
          )}
          <button
            type="button"
            onClick={onClose}
            title="Clear selected branch"
            aria-label="Clear selected branch"
            className="shrink-0 rounded-md p-1.5 text-slate-400 transition-colors hover:bg-slate-100 hover:text-slate-700 focus-visible:outline-2 focus-visible:outline-blue-600"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      </div>

      <div className="space-y-6 p-5">
        {/* 1. Tip Commit */}
        <section className="space-y-2">
          <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-700">
            <GitCommitHorizontal className="h-3.5 w-3.5 text-slate-500" />
            <h3>Tip Commit</h3>
          </div>
          <div className="rounded-lg border border-slate-200 bg-slate-50/70 p-3.5 space-y-2">
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-slate-600">
              <span className="font-mono font-semibold text-slate-900" title={branch.tip.hash}>
                {branch.tip.short}
              </span>
              <span aria-hidden="true">·</span>
              <span className="font-mono tabular-nums" title={branch.tip.date}>
                {formatIsoShort(branch.tip.date)}
              </span>
            </div>
            <p className="text-sm font-medium leading-snug text-slate-900">
              {branch.tip.subject}
            </p>
            <div className="text-xs text-slate-500">
              Author: <span className="text-slate-700">{branch.tip.authorName ?? 'Unknown'}</span>
              {branch.tip.authorEmail ? (
                <span className="font-mono text-slate-400"> &lt;{branch.tip.authorEmail}&gt;</span>
              ) : null}
            </div>
          </div>
        </section>

        {/* 2. Checked Out From */}
        <section className="space-y-2.5 border-t border-slate-200 pt-5">
          <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-700">
            <GitBranch className="h-3.5 w-3.5 text-blue-600" />
            <h3>Checked Out / Diverged Origin</h3>
          </div>

          {!branch.checkedOut ? (
            <div className="rounded-lg border border-slate-200 bg-slate-50 p-3.5 text-sm text-slate-600">
              Checkout time unknown
            </div>
          ) : (
            <div className="space-y-3">
              <dl className="grid grid-cols-[110px_1fr] gap-x-3 gap-y-2 text-xs">
                <dt className="text-slate-500">Checked out from</dt>
                <dd className="min-w-0">
                  <button
                    type="button"
                    onClick={() => onSelectBranch(branch.checkedOut!.fromBranch)}
                    className="break-all text-left font-mono font-semibold text-blue-700 hover:underline focus-visible:outline-2 focus-visible:outline-blue-600"
                  >
                    {formatOriginBranch(branch.checkedOut.fromBranch)}
                  </button>
                </dd>

                <dt className="text-slate-500">Approx date</dt>
                <dd
                  className="min-w-0 break-all font-mono text-slate-900 tabular-nums"
                  title={branch.checkedOut.approxDate}
                >
                  {formatIsoShort(branch.checkedOut.approxDate)}
                </dd>

                <dt className="text-slate-500">Method</dt>
                <dd className="min-w-0 break-all font-mono text-slate-700">{branch.checkedOut.method}</dd>

                <dt className="text-slate-500">Unique commits</dt>
                <dd className="font-mono text-slate-900 tabular-nums">
                  {branch.checkedOut.uniqueCommitCount}
                </dd>
              </dl>

              {/* First Unique Commit Evidence */}
              <div className="rounded-lg border border-slate-200 bg-slate-50/70 p-3 space-y-1.5">
                <div className="text-xs font-medium text-slate-700">
                  Evidence: First Unique Commit
                </div>
                {branch.checkedOut.firstUniqueCommit ? (
                  <>
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-slate-600">
                      <span
                        className="font-mono font-semibold text-slate-900"
                        title={branch.checkedOut.firstUniqueCommit.hash}
                      >
                        {branch.checkedOut.firstUniqueCommit.short}
                      </span>
                      <span aria-hidden="true">·</span>
                      <span>{branch.checkedOut.firstUniqueCommit.authorName ?? 'Unknown'}</span>
                      <span aria-hidden="true">·</span>
                      <span className="font-mono tabular-nums">
                        {formatIsoShort(branch.checkedOut.firstUniqueCommit.date)}
                      </span>
                    </div>
                    <p className="text-xs leading-relaxed text-slate-800">
                      {branch.checkedOut.firstUniqueCommit.subject}
                    </p>
                  </>
                ) : (
                  <div className="space-y-1 text-xs text-slate-600">
                    <p>None (0 unique commits beyond parent merge-base).</p>
                    {branch.likelyParent?.mergeBase && (
                      <p className="text-slate-500">
                        Merge-base:{' '}
                        <span className="font-mono text-slate-700">
                          {branch.likelyParent.mergeBase.short}
                        </span>{' '}
                        · {branch.likelyParent.mergeBase.subject}
                      </p>
                    )}
                  </div>
                )}
              </div>

              {/* Method Note */}
              <div className="flex items-start gap-2 rounded-md bg-slate-100/80 px-3 py-2 text-xs leading-relaxed text-slate-600">
                <Info className="mt-0.5 h-3.5 w-3.5 shrink-0 text-slate-500" />
                <span>{formatEmbeddedIsoDates(branch.checkedOut.note)}</span>
              </div>
            </div>
          )}
        </section>

        {/* 3. Merged Into */}
        <section className="space-y-2.5 border-t border-slate-200 pt-5">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-700">
              <GitMerge className="h-3.5 w-3.5 text-emerald-600" />
              <h3>
                Merged Into (
                <span className="tabular-nums">{branch.mergedInto.length}</span>)
              </h3>
            </div>
            <span className="text-xs text-slate-400">PR merges & local merges</span>
          </div>

          {branch.mergedInto.length === 0 ? (
            <p className="text-xs text-slate-500">
              No explicit merge commits or PR landings recorded from{' '}
              <span className="font-mono">{formatOriginBranch(branch.name)}</span>.
            </p>
          ) : (
            <ul className="divide-y divide-slate-200 rounded-lg border border-slate-200">
              {branch.mergedInto.map((m) => {
                const isLocal =
                  m.visual?.isLocalBranchMerge === true ||
                  m.visual?.colorKey === 'local_branch_merge' ||
                  (m.kind ?? m.mergeType) === 'direct_merge';
                return (
                  <li key={`${m.commit.hash}-${m.intoBranch}-${m.mergedAt}`} className="p-3 space-y-1.5">
                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                      <button
                        type="button"
                        onClick={() => onSelectBranch(m.intoBranch)}
                        className={`flex items-center gap-1 break-all text-left font-mono font-semibold hover:underline focus-visible:outline-2 focus-visible:outline-blue-600 ${
                          isLocal ? 'text-pink-700' : 'text-emerald-700'
                        }`}
                      >
                        <span>→ {formatOriginBranch(m.intoBranch)}</span>
                      </button>
                      <span className="font-mono text-slate-500 tabular-nums" title={m.mergedAt}>
                        {formatIsoShort(m.mergedAt)}
                      </span>
                    </div>

                    <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-slate-500">
                      <span className="font-mono text-slate-700" title={m.commit.hash}>
                        {m.commit.short}
                      </span>
                      <span aria-hidden="true">·</span>
                      <span
                        className={`font-mono ${isLocal ? 'font-medium text-pink-700' : ''}`}
                        title={m.attributionMethod}
                      >
                        {isLocal ? 'local_branch_merge (no PR)' : formatMergeType(m.mergeType ?? m.kind)}
                      </span>
                      <span aria-hidden="true">·</span>
                      <span>{m.commit.authorName}</span>
                      {m.pr && (
                        <>
                          <span aria-hidden="true">·</span>
                          <a
                            href={m.pr.url}
                            target="_blank"
                            rel="noreferrer"
                            className="inline-flex items-center gap-1 font-mono font-semibold text-emerald-700 hover:text-emerald-800 hover:underline"
                          >
                            PR #{m.pr.primary}
                            <ExternalLink className="h-3 w-3" />
                          </a>
                          {m.pr.numbers.length > 1 && (
                            <span className="font-mono text-slate-500">
                              (refs: {m.pr.numbers.map((n) => `#${n}`).join(', ')})
                            </span>
                          )}
                        </>
                      )}
                    </div>

                    <p className="text-xs leading-relaxed text-slate-800">
                      {m.details || m.commit.subject}
                    </p>
                  </li>
                );
              })}
            </ul>
          )}
        </section>

        {/* 3b. Multi-Hop Integration Paths */}
        {branch.integrationPath && branch.integrationPath.length > 0 && (
          <section className="space-y-2.5 border-t border-slate-200 pt-5">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-700">
                <Route className="h-3.5 w-3.5 text-amber-600" />
                <h3>
                  Integration Paths (
                  <span className="tabular-nums">{branch.integrationPath.length}</span>)
                </h3>
              </div>
              <span className="text-xs text-slate-400">2-hop merge chains</span>
            </div>

            <ul className="max-h-60 overflow-y-auto divide-y divide-slate-200 rounded-lg border border-slate-200">
              {branch.integrationPath.map((ip, idx) => {
                const viaIsLocal = ip.viaKind === 'direct_merge';
                const thenIsLocal = ip.thenKind === 'direct_merge';
                return (
                  <li
                    key={`${ip.viaCommit}-${ip.thenCommit}-${ip.thenIntoBranch}-${idx}`}
                    className="p-2.5 space-y-1.5 text-xs"
                  >
                    <div className="flex flex-wrap items-center gap-1 font-mono">
                      <span className="text-slate-600">via</span>
                      <button
                        type="button"
                        onClick={() => onSelectBranch(ip.viaBranch)}
                        className={`break-all text-left font-semibold hover:underline focus-visible:outline-2 focus-visible:outline-blue-600 ${
                          viaIsLocal ? 'text-pink-700' : 'text-emerald-700'
                        }`}
                      >
                        {formatOriginBranch(ip.viaBranch)}
                      </button>
                      <ArrowRight className="h-3 w-3 shrink-0 text-amber-600" />
                      <button
                        type="button"
                        onClick={() => onSelectBranch(ip.thenIntoBranch)}
                        className={`break-all text-left font-semibold hover:underline focus-visible:outline-2 focus-visible:outline-blue-600 ${
                          thenIsLocal ? 'text-pink-700' : 'text-emerald-700'
                        }`}
                      >
                        {formatOriginBranch(ip.thenIntoBranch)}
                      </button>
                      {ip.thenPr != null && (
                        <a
                          href={`${data.meta.repoUrl}/pull/${ip.thenPr}`}
                          target="_blank"
                          rel="noreferrer"
                          className="ml-1 inline-flex items-center gap-0.5 font-mono font-semibold text-emerald-700 hover:underline"
                        >
                          PR #{ip.thenPr}
                          <ExternalLink className="h-3 w-3" />
                        </a>
                      )}
                    </div>
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 font-mono text-[11px] text-slate-500">
                      <span>
                        {ip.viaCommit} ({formatIsoShort(ip.viaAt)})
                      </span>
                      <span>→</span>
                      <span>
                        {ip.thenCommit} ({formatIsoShort(ip.thenAt)})
                      </span>
                    </div>
                    <p className="text-[11px] leading-snug text-slate-600">{ip.summary}</p>
                  </li>
                );
              })}
            </ul>
          </section>
        )}

        {/* 4. Incoming Merges Into This Branch */}
        {((branch.receivedMerges && branch.receivedMerges.length > 0) ||
          incomingMergeEdges.length > 0) && (
          <section className="space-y-2.5 border-t border-slate-200 pt-5">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-700">
                <ArrowDownLeft className="h-3.5 w-3.5 text-slate-500" />
                <h3>
                  Incoming Merges Into This Branch (
                  <span className="tabular-nums">
                    {branch.receivedMerges && branch.receivedMerges.length > 0
                      ? branch.receivedMerges.length
                      : incomingMergeEdges.length}
                  </span>
                  )
                </h3>
              </div>
              <span className="text-xs text-slate-400">
                {branch.receivedMerges && branch.receivedMerges.length > 0
                  ? 'From receivedMerges'
                  : 'From diagram.mergeEdges'}
              </span>
            </div>
            <div className="max-h-60 overflow-y-auto divide-y divide-slate-200 rounded-lg border border-slate-200">
              {branch.receivedMerges && branch.receivedMerges.length > 0
                ? branch.receivedMerges
                    .slice()
                    .sort((a, b) => b.mergedAt.localeCompare(a.mergedAt))
                    .map((rec) => {
                      const isLocal =
                        rec.visual?.isLocalBranchMerge === true ||
                        rec.visual?.colorKey === 'local_branch_merge' ||
                        (rec.kind ?? rec.mergeType) === 'direct_merge';
                      return (
                        <div
                          key={`${rec.commit.hash}-${rec.fromBranch}-${rec.mergedAt}`}
                          className="p-2.5 space-y-1 text-xs"
                        >
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <button
                              type="button"
                              onClick={() => onSelectBranch(rec.fromBranch)}
                              className={`break-all text-left font-mono font-medium hover:underline focus-visible:outline-2 focus-visible:outline-blue-600 ${
                                isLocal ? 'text-pink-700' : 'text-blue-700'
                              }`}
                              title={formatOriginBranch(rec.fromBranch)}
                            >
                              {formatOriginBranch(rec.fromBranch)}
                            </button>
                            <span className="font-mono text-slate-500 tabular-nums" title={rec.mergedAt}>
                              {formatIsoShort(rec.mergedAt)}
                            </span>
                          </div>
                          <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-slate-500">
                            <span className="font-mono text-slate-700" title={rec.commit.hash}>
                              {rec.commit.short}
                            </span>
                            <span aria-hidden="true">·</span>
                            <span
                              className={`font-mono ${isLocal ? 'font-medium text-pink-700' : ''}`}
                              title={rec.attributionMethod}
                            >
                              {isLocal
                                ? 'local_branch_merge (no PR)'
                                : formatMergeType(rec.mergeType ?? rec.kind)}
                            </span>
                            <span aria-hidden="true">·</span>
                            <span>{rec.commit.authorName}</span>
                            {rec.pr && (
                              <>
                                <span aria-hidden="true">·</span>
                                <a
                                  href={rec.pr.url}
                                  target="_blank"
                                  rel="noreferrer"
                                  className="inline-flex items-center gap-1 font-mono font-semibold text-emerald-700 hover:underline"
                                >
                                  PR #{rec.pr.primary}
                                  <ExternalLink className="h-3 w-3" />
                                </a>
                              </>
                            )}
                          </div>
                          <p className="text-slate-700 leading-snug">
                            {rec.details || rec.commit.subject}
                          </p>
                        </div>
                      );
                    })
                : incomingMergeEdges
                    .slice()
                    .sort((a, b) => b.date.localeCompare(a.date))
                    .map((edge) => {
                      const isLocal =
                        edge.visual?.isLocalBranchMerge === true ||
                        edge.visual?.colorKey === 'local_branch_merge' ||
                        (edge.kind ?? edge.mergeType) === 'direct_merge';
                      return (
                        <div key={`${edge.hash}-${edge.from}`} className="p-2.5 space-y-1 text-xs">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <button
                              type="button"
                              onClick={() => onSelectBranch(edge.from)}
                              className={`break-all text-left font-mono font-medium hover:underline focus-visible:outline-2 focus-visible:outline-blue-600 ${
                                isLocal ? 'text-pink-700' : 'text-blue-700'
                              }`}
                              title={formatOriginBranch(edge.from)}
                            >
                              {formatOriginBranch(edge.from)}
                            </button>
                            <span className="font-mono text-slate-500 tabular-nums">
                              {formatIsoShort(edge.date)}
                            </span>
                          </div>
                          <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-slate-500">
                            <span className="font-mono text-slate-700">{edge.hash}</span>
                            <span aria-hidden="true">·</span>
                            <span className={`font-mono ${isLocal ? 'font-medium text-pink-700' : ''}`}>
                              {isLocal
                                ? 'local_branch_merge (no PR)'
                                : formatMergeType(edge.mergeType ?? edge.kind)}
                            </span>
                            {edge.primaryPr && edge.prUrl && (
                              <>
                                <span aria-hidden="true">·</span>
                                <a
                                  href={edge.prUrl}
                                  target="_blank"
                                  rel="noreferrer"
                                  className="inline-flex items-center gap-1 font-mono font-semibold text-emerald-700 hover:underline"
                                >
                                  PR #{edge.primaryPr}
                                  <ExternalLink className="h-3 w-3" />
                                </a>
                              </>
                            )}
                          </div>
                          <p className="text-slate-700 leading-snug">{edge.subject}</p>
                        </div>
                      );
                    })}
            </div>
          </section>
        )}

        {/* 5. Implied Contained In (Weak Secondary Signal) */}
        {branch.impliedContainedIn && branch.impliedContainedIn.length > 0 && (
          <section className="space-y-2 border-t border-slate-200 pt-5">
            <div className="flex items-center justify-between">
              <h3 className="text-xs font-semibold text-slate-700">
                Implied Tip Ancestry (Secondary Signal)
              </h3>
              <span className="text-xs text-slate-400">Not a PR merge</span>
            </div>
            <p className="text-xs text-slate-500">
              Tip SHA is an ancestor of the branches below without an explicit merge/PR commit
              subject.
            </p>
            <ul className="space-y-2">
              {branch.impliedContainedIn.map((imp) => (
                <li
                  key={`${imp.intoBranch}-${imp.mergeType}`}
                  className="rounded-lg border border-slate-200 bg-slate-50/70 p-2.5 text-xs space-y-1"
                >
                  <div className="flex items-center justify-between gap-2">
                    <button
                      type="button"
                      onClick={() => onSelectBranch(imp.intoBranch)}
                      className="font-mono font-medium text-slate-800 hover:text-blue-700 hover:underline"
                    >
                      {formatOriginBranch(imp.intoBranch)}
                    </button>
                    <span
                      className="font-mono text-slate-500"
                      title={imp.mergedAt ?? undefined}
                    >
                      Merged at: {imp.mergedAt ? formatIsoShort(imp.mergedAt) : 'Unknown'}
                    </span>
                  </div>
                  <p className="text-slate-600">{imp.details}</p>
                </li>
              ))}
            </ul>
          </section>
        )}

        {/* 6. Tip Currently Contained In Checklist */}
        <section className="space-y-2.5 border-t border-slate-200 pt-5">
          <div className="flex items-center justify-between">
            <h3 className="text-xs font-semibold text-slate-700">
              Tip Currently Contained In
            </h3>
            <span className="text-xs text-slate-400">Tip SHA ancestry</span>
          </div>
          <div className="divide-y divide-slate-100 rounded-lg border border-slate-200">
            {tipContainedEntries.map(([trunk, status]) => (
              <div
                key={trunk}
                className="flex items-center justify-between px-3 py-1.5 text-xs"
              >
                <button
                  type="button"
                  onClick={() => onSelectBranch(trunk)}
                  className="break-all text-left font-mono text-slate-700 hover:text-blue-700 hover:underline"
                >
                  {formatOriginBranch(trunk)}
                </button>
                {status === 'self' ? (
                  <span className="font-medium text-blue-700">Self</span>
                ) : status === true ? (
                  <span className="inline-flex items-center gap-1 font-medium text-emerald-700">
                    <Check className="h-3.5 w-3.5" />
                    Contained
                  </span>
                ) : (
                  <span className="inline-flex items-center gap-1 text-slate-400">
                    <Minus className="h-3.5 w-3.5" />
                    No
                  </span>
                )}
              </div>
            ))}
          </div>
        </section>
      </div>
    </aside>
  );
}
