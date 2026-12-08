import { useMemo, useState } from 'react';
import { ExternalLink, GitBranch, GitMerge, Info, Search } from 'lucide-react';
import type {
  CheckedOutInfo,
  MergedIntoEntry,
  OriginBranchGraphData,
  TimelineEventRecord,
} from '../types/branchGraph';
import {
  formatEmbeddedIsoDates,
  formatIsoShort,
  formatMergeType,
  formatOriginBranch,
} from '../utils/formatters';

interface TimelineViewProps {
  data: OriginBranchGraphData;
  selectedBranchName: string | null;
  onSelectBranch: (branchName: string) => void;
}

export function TimelineView({
  data,
  selectedBranchName,
  onSelectBranch,
}: TimelineViewProps) {
  const [branchFilter, setBranchFilter] = useState<string>('ALL');
  const [typeFilter, setTypeFilter] = useState<
    'all' | 'checked_out' | 'pr_merge' | 'local_merge'
  >('all');
  const [prSearch, setPrSearch] = useState<string>('');
  const [sortOrder, setSortOrder] = useState<'asc' | 'desc'>('asc');

  const branchOptions = useMemo(() => {
    const names = new Set<string>();
    data.timeline.forEach((ev) => {
      names.add(ev.branch);
      if (ev.fromBranch) names.add(ev.fromBranch);
      if (ev.intoBranch) names.add(ev.intoBranch);
    });
    return Array.from(names).sort((a, b) => a.localeCompare(b));
  }, [data.timeline]);

  const filteredEvents = useMemo(() => {
    const q = prSearch.trim().replace(/^#/, '').toLowerCase();

    const list = data.timeline.filter((ev) => {
      if (typeFilter === 'checked_out' && ev.type !== 'checked_out') return false;
      if (typeFilter === 'pr_merge' || typeFilter === 'local_merge') {
        if (ev.type !== 'merged') return false;
        const details = ev.details as MergedIntoEntry;
        const isLocal =
          ev.visual?.isLocalBranchMerge === true ||
          ev.visual?.colorKey === 'local_branch_merge' ||
          details.visual?.isLocalBranchMerge === true ||
          (ev.kind ?? details.kind ?? details.mergeType) === 'direct_merge' ||
          !(ev.pr ?? details.pr);
        if (typeFilter === 'local_merge' && !isLocal) return false;
        if (typeFilter === 'pr_merge' && isLocal) return false;
      }

      if (branchFilter !== 'ALL') {
        const matchesBranch =
          ev.branch === branchFilter ||
          ev.fromBranch === branchFilter ||
          ev.intoBranch === branchFilter;
        if (!matchesBranch) return false;
      }

      if (q) {
        const prPrimary = ev.pr?.primary ? String(ev.pr.primary) : '';
        const prNums = ev.pr?.numbers ? ev.pr.numbers.map(String).join(' ') : '';
        const subject =
          ev.type === 'merged'
            ? ((ev.details as MergedIntoEntry).details ||
                (ev.details as MergedIntoEntry).commit?.subject ||
                '')
            : ((ev.details as CheckedOutInfo).firstUniqueCommit?.subject || '');
        const commitShort =
          ev.type === 'merged'
            ? ((ev.details as MergedIntoEntry).commit?.short ?? '')
            : ((ev.details as CheckedOutInfo).firstUniqueCommit?.short ?? '');
        const matchesQuery =
          prPrimary.includes(q) ||
          prNums.includes(q) ||
          commitShort.toLowerCase().includes(q) ||
          ev.branch.toLowerCase().includes(q) ||
          (ev.fromBranch?.toLowerCase().includes(q) ?? false) ||
          (ev.intoBranch?.toLowerCase().includes(q) ?? false) ||
          ev.summary.toLowerCase().includes(q) ||
          subject.toLowerCase().includes(q);
        if (!matchesQuery) return false;
      }

      return true;
    });

    return list.slice().sort((a, b) => {
      const tA = new Date(a.date).getTime();
      const tB = new Date(b.date).getTime();
      return sortOrder === 'asc' ? tA - tB : tB - tA;
    });
  }, [data.timeline, typeFilter, branchFilter, prSearch, sortOrder]);

  return (
    <div className="flex h-full flex-col bg-white">
      {/* Filter Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 px-5 py-3.5">
        <div className="flex flex-wrap items-center gap-2.5">
          {/* Event type segmented control */}
          <div className="flex items-center gap-1 rounded-lg bg-slate-100 p-1">
            {(
              [
                { id: 'all', label: 'All Events' },
                { id: 'checked_out', label: 'Checked Out' },
                { id: 'pr_merge', label: 'PR Merges' },
                { id: 'local_merge', label: 'Local Merges' },
              ] as const
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => setTypeFilter(opt.id)}
                className={`whitespace-nowrap shrink-0 rounded-md px-3 py-1.5 text-xs font-medium transition-colors focus-visible:outline-2 focus-visible:outline-blue-600 ${
                  typeFilter === opt.id
                    ? 'bg-white text-slate-950 shadow-sm'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>

          {/* Branch filter */}
          <label className="flex items-center gap-2 text-xs text-slate-600">
            <span className="sr-only">Filter by branch</span>
            <select
              value={branchFilter}
              onChange={(e) => setBranchFilter(e.target.value)}
              className="h-8 max-w-[260px] rounded-lg border border-slate-200 bg-white px-2.5 font-mono text-xs text-slate-800 focus-visible:outline-2 focus-visible:outline-blue-600"
            >
              <option value="ALL">All origin branches ({branchOptions.length})</option>
              {branchOptions.map((name) => (
                <option key={name} value={name}>
                  {formatOriginBranch(name)}
                </option>
              ))}
            </select>
          </label>

          {/* PR number / keyword search */}
          <div className="relative">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
            <input
              type="text"
              value={prSearch}
              onChange={(e) => setPrSearch(e.target.value)}
              placeholder="Search PR # (e.g. 825) or text..."
              aria-label="Search timeline by PR number or keyword"
              className="h-8 w-56 rounded-lg border border-slate-200 bg-white pl-8 pr-3 text-xs text-slate-900 placeholder:text-slate-400 focus-visible:outline-2 focus-visible:outline-blue-600"
            />
          </div>

          {(branchFilter !== 'ALL' || typeFilter !== 'all' || prSearch.trim() !== '') && (
            <button
              type="button"
              onClick={() => {
                setBranchFilter('ALL');
                setTypeFilter('all');
                setPrSearch('');
              }}
              className="whitespace-nowrap shrink-0 rounded-md px-2.5 py-1.5 text-xs font-medium text-blue-700 hover:bg-blue-50"
            >
              Reset filters
            </button>
          )}
        </div>

        <div className="flex items-center gap-3 text-xs text-slate-500">
          <span className="tabular-nums">
            Showing <strong className="font-semibold text-slate-900">{filteredEvents.length}</strong>{' '}
            of {data.timeline.length} events
          </span>
          <button
            type="button"
            onClick={() => setSortOrder((prev) => (prev === 'asc' ? 'desc' : 'asc'))}
            className="whitespace-nowrap shrink-0 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-50 focus-visible:outline-2 focus-visible:outline-blue-600"
          >
            {sortOrder === 'asc' ? 'Oldest → Newest' : 'Newest → Oldest'}
          </button>
        </div>
      </div>

      {/* Timeline List */}
      <div className="flex-1 overflow-y-auto px-5 py-4">
        {filteredEvents.length === 0 ? (
          <div className="flex flex-col items-center justify-center rounded-lg border border-slate-200 bg-slate-50/70 px-6 py-12 text-center">
            <p className="text-sm font-medium text-slate-800">No timeline events match filters</p>
            <p className="mt-1 text-xs text-slate-500">
              Try clearing the PR search or switching branch filters.
            </p>
            <button
              type="button"
              onClick={() => {
                setBranchFilter('ALL');
                setTypeFilter('all');
                setPrSearch('');
              }}
              className="mt-4 rounded-lg bg-slate-900 px-4 py-2 text-xs font-medium text-white hover:bg-slate-800"
            >
              Reset all filters
            </button>
          </div>
        ) : (
          <ol className="divide-y divide-slate-200 border-t border-b border-slate-200">
            {filteredEvents.map((ev: TimelineEventRecord, idx: number) => {
              const isSelected =
                selectedBranchName === ev.branch ||
                selectedBranchName === ev.fromBranch ||
                selectedBranchName === ev.intoBranch;

              if (ev.type === 'checked_out') {
                const details = ev.details as CheckedOutInfo;
                return (
                  <li
                    key={`co-${ev.branch}-${ev.date}-${idx}`}
                    className={`flex flex-col gap-2 px-3 py-3.5 transition-colors sm:flex-row sm:items-start sm:gap-4 ${
                      isSelected ? 'bg-blue-50/40' : 'hover:bg-slate-50'
                    }`}
                  >
                    <div className="flex w-44 shrink-0 items-center gap-2 pt-0.5 text-xs text-slate-500">
                      <GitBranch className="h-3.5 w-3.5 shrink-0 text-blue-600" />
                      <span className="font-mono tabular-nums" title={ev.date}>
                        {formatIsoShort(ev.date)}
                      </span>
                    </div>

                    <div className="min-w-0 flex-1 space-y-1">
                      <div className="flex flex-wrap items-baseline gap-x-1.5 gap-y-1 text-sm text-slate-700">
                        <button
                          type="button"
                          onClick={() => onSelectBranch(ev.branch)}
                          className={`font-mono text-xs font-semibold hover:underline focus-visible:outline-2 focus-visible:outline-blue-600 ${
                            selectedBranchName === ev.branch ? 'text-blue-700' : 'text-slate-950'
                          }`}
                        >
                          {formatOriginBranch(ev.branch)}
                        </button>
                        <span className="text-xs text-slate-600">checked out from</span>
                        <button
                          type="button"
                          onClick={() => ev.fromBranch && onSelectBranch(ev.fromBranch)}
                          className="font-mono text-xs font-medium text-blue-700 hover:underline focus-visible:outline-2 focus-visible:outline-blue-600"
                        >
                          {formatOriginBranch(ev.fromBranch)}
                        </button>
                        <span className="text-xs text-slate-500">
                          on{' '}
                          <span className="font-mono" title={ev.date}>
                            {formatIsoShort(ev.date)}
                          </span>
                        </span>
                      </div>

                      <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-slate-500">
                        <span>Checked out</span>
                        <span aria-hidden="true">·</span>
                        <span className="font-mono">{details.method}</span>
                        <span aria-hidden="true">·</span>
                        <span className="tabular-nums">{details.uniqueCommitCount} unique commits</span>
                        {details.firstUniqueCommit && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span className="font-mono text-slate-700">
                              {details.firstUniqueCommit.short}
                            </span>
                            <span>({details.firstUniqueCommit.authorName ?? 'Unknown'})</span>
                          </>
                        )}
                      </div>

                      {details.firstUniqueCommit && (
                        <p className="text-xs text-slate-700">
                          First unique commit: {details.firstUniqueCommit.subject}
                        </p>
                      )}

                      {details.note && (
                        <div className="flex items-start gap-1.5 text-xs text-slate-500">
                          <Info className="mt-0.5 h-3 w-3 shrink-0 text-slate-400" />
                          <span>{formatEmbeddedIsoDates(details.note)}</span>
                        </div>
                      )}
                    </div>
                  </li>
                );
              }

              // Merged event
              const details = ev.details as MergedIntoEntry;
              const prInfo = ev.pr ?? details.pr;
              const isLocal =
                ev.visual?.isLocalBranchMerge === true ||
                ev.visual?.colorKey === 'local_branch_merge' ||
                details.visual?.isLocalBranchMerge === true ||
                (ev.kind ?? details.kind ?? details.mergeType) === 'direct_merge' ||
                !prInfo;
              return (
                <li
                  key={`mg-${ev.branch}-${ev.intoBranch}-${ev.date}-${idx}`}
                  className={`flex flex-col gap-2 px-3 py-3.5 transition-colors sm:flex-row sm:items-start sm:gap-4 ${
                    isSelected
                      ? isLocal
                        ? 'bg-pink-50/40'
                        : 'bg-emerald-50/40'
                      : 'hover:bg-slate-50'
                  }`}
                >
                  <div className="flex w-44 shrink-0 items-center gap-2 pt-0.5 text-xs text-slate-500">
                    <GitMerge
                      className={`h-3.5 w-3.5 shrink-0 ${
                        isLocal ? 'text-pink-600' : 'text-emerald-600'
                      }`}
                    />
                    <span className="font-mono tabular-nums" title={ev.date}>
                      {formatIsoShort(ev.date)}
                    </span>
                  </div>

                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="flex flex-wrap items-baseline gap-x-1.5 gap-y-1 text-sm text-slate-700">
                      <button
                        type="button"
                        onClick={() => onSelectBranch(ev.branch)}
                        className={`font-mono text-xs font-semibold hover:underline focus-visible:outline-2 focus-visible:outline-blue-600 ${
                          selectedBranchName === ev.branch ? 'text-blue-700' : 'text-slate-950'
                        }`}
                      >
                        {formatOriginBranch(ev.branch)}
                      </button>
                      <span className="text-xs text-slate-600">merged into</span>
                      <button
                        type="button"
                        onClick={() => ev.intoBranch && onSelectBranch(ev.intoBranch)}
                        className={`font-mono text-xs font-semibold hover:underline focus-visible:outline-2 focus-visible:outline-blue-600 ${
                          isLocal ? 'text-pink-700' : 'text-emerald-700'
                        }`}
                      >
                        {formatOriginBranch(ev.intoBranch)}
                      </button>
                      <span className="text-xs text-slate-500">
                        on{' '}
                        <span className="font-mono" title={ev.date}>
                          {formatIsoShort(ev.date)}
                        </span>
                      </span>
                      {prInfo && (
                        <a
                          href={prInfo.url}
                          target="_blank"
                          rel="noreferrer"
                          className="ml-1 inline-flex items-center gap-1 font-mono text-xs font-semibold text-emerald-700 hover:text-emerald-800 hover:underline"
                        >
                          PR #{prInfo.primary}
                          <ExternalLink className="h-3 w-3" />
                        </a>
                      )}
                      {prInfo && prInfo.numbers.length > 1 && (
                        <span className="font-mono text-xs text-slate-500">
                          ({prInfo.numbers.map((n) => `#${n}`).join(', ')})
                        </span>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-slate-500">
                      <span className={isLocal ? 'font-medium text-pink-700' : 'font-medium text-emerald-700'}>
                        {isLocal ? 'Local branch merge (no PR)' : 'PR-backed merge'}
                      </span>
                      <span aria-hidden="true">·</span>
                      <span className="font-mono">
                        {formatMergeType(details.mergeType ?? details.kind ?? ev.kind)}
                      </span>
                      <span aria-hidden="true">·</span>
                      <span className="font-mono text-slate-700">{details.commit?.short ?? 'Unknown'}</span>
                      <span aria-hidden="true">·</span>
                      <span>{details.commit?.authorName ?? 'Unknown'}</span>
                    </div>

                    <p className="text-xs leading-relaxed text-slate-800">
                      {details.details || details.commit?.subject}
                    </p>
                  </div>
                </li>
              );
            })}
          </ol>
        )}
      </div>
    </div>
  );
}
