import { useMemo, useState } from 'react';
import { ArrowUpDown, ExternalLink, Search } from 'lucide-react';
import type { MergeEventRecord, OriginBranchGraphData } from '../types/branchGraph';
import { formatIsoShort, formatMergeType, formatOriginBranch } from '../utils/formatters';

interface PrIndexViewProps {
  data: OriginBranchGraphData;
  selectedBranchName: string | null;
  onSelectBranch: (branchName: string) => void;
}

export function PrIndexView({
  data,
  selectedBranchName,
  onSelectBranch,
}: PrIndexViewProps) {
  const [query, setQuery] = useState('');
  const [sortBy, setSortBy] = useState<'pr' | 'date'>('pr');
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('desc');

  const prEvents = useMemo(() => {
    return data.mergeEvents.filter(
      (ev) => ev.primaryPr != null || (ev.prNumbers && ev.prNumbers.length > 0)
    );
  }, [data.mergeEvents]);

  const filteredAndSorted = useMemo(() => {
    const q = query.trim().replace(/^#/, '').toLowerCase();
    const list = prEvents.filter((ev) => {
      if (!q) return true;
      const prText = [
        ev.primaryPr != null ? String(ev.primaryPr) : '',
        ...(ev.prNumbers ?? []).map(String),
      ].join(' ');
      return (
        prText.includes(q) ||
        (ev.sourceBranch?.toLowerCase().includes(q) ?? false) ||
        ev.targetBranch.toLowerCase().includes(q) ||
        ev.subject.toLowerCase().includes(q) ||
        ev.authorName.toLowerCase().includes(q)
      );
    });

    return list.slice().sort((a, b) => {
      if (sortBy === 'pr') {
        const diff = (a.primaryPr ?? 0) - (b.primaryPr ?? 0);
        return sortDir === 'asc' ? diff : -diff;
      }
      const diff = new Date(a.date).getTime() - new Date(b.date).getTime();
      return sortDir === 'asc' ? diff : -diff;
    });
  }, [prEvents, query, sortBy, sortDir]);

  const toggleSort = (col: 'pr' | 'date') => {
    if (sortBy === col) {
      setSortDir((prev) => (prev === 'asc' ? 'desc' : 'asc'));
    } else {
      setSortBy(col);
      setSortDir('desc');
    }
  };

  return (
    <div className="flex h-full flex-col bg-white">
      {/* Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 px-5 py-3.5">
        <div className="flex flex-wrap items-center gap-3">
          <div className="relative">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Filter by PR #, branch, author, or subject..."
              aria-label="Filter PR index"
              className="h-8 w-72 rounded-lg border border-slate-200 bg-white pl-8 pr-3 text-xs text-slate-900 placeholder:text-slate-400 focus-visible:outline-2 focus-visible:outline-blue-600"
            />
          </div>
          {query.trim() && (
            <button
              type="button"
              onClick={() => setQuery('')}
              className="whitespace-nowrap shrink-0 rounded-md px-2.5 py-1.5 text-xs font-medium text-blue-700 hover:bg-blue-50"
            >
              Clear
            </button>
          )}
        </div>

        <div className="text-xs text-slate-500 tabular-nums">
          <strong className="font-semibold text-slate-900">{filteredAndSorted.length}</strong> of{' '}
          {prEvents.length} PR-backed merge events
        </div>
      </div>

      {/* Table */}
      <div className="flex-1 overflow-auto">
        {filteredAndSorted.length === 0 ? (
          <div className="m-5 flex flex-col items-center justify-center rounded-lg border border-slate-200 bg-slate-50/70 px-6 py-12 text-center">
            <p className="text-sm font-medium text-slate-800">No PR merge events match "{query}"</p>
            <button
              type="button"
              onClick={() => setQuery('')}
              className="mt-3 rounded-lg bg-slate-900 px-4 py-2 text-xs font-medium text-white hover:bg-slate-800"
            >
              Clear search
            </button>
          </div>
        ) : (
          <table className="w-full border-collapse text-left text-xs">
            <thead className="sticky top-0 z-10 border-b border-slate-200 bg-slate-50 text-slate-600">
              <tr>
                <th className="whitespace-nowrap px-4 py-2.5 font-semibold">
                  <button
                    type="button"
                    onClick={() => toggleSort('pr')}
                    className="inline-flex items-center gap-1 hover:text-slate-950"
                  >
                    <span>PR #</span>
                    <ArrowUpDown className="h-3 w-3" />
                  </button>
                </th>
                <th className="whitespace-nowrap px-4 py-2.5 font-semibold">URL</th>
                <th className="whitespace-nowrap px-4 py-2.5 font-semibold">Source Branch</th>
                <th className="whitespace-nowrap px-4 py-2.5 font-semibold">Target Branch</th>
                <th className="whitespace-nowrap px-4 py-2.5 font-semibold">
                  <button
                    type="button"
                    onClick={() => toggleSort('date')}
                    className="inline-flex items-center gap-1 hover:text-slate-950"
                  >
                    <span>Date</span>
                    <ArrowUpDown className="h-3 w-3" />
                  </button>
                </th>
                <th className="px-4 py-2.5 font-semibold">Subject</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200">
              {filteredAndSorted.map((ev: MergeEventRecord) => {
                const isSelected =
                  (ev.sourceBranch && selectedBranchName === ev.sourceBranch) ||
                  selectedBranchName === ev.targetBranch;
                const extraPrs = (ev.prNumbers ?? []).filter((n) => n !== ev.primaryPr);

                return (
                  <tr
                    key={`${ev.hash}-${ev.primaryPr}`}
                    className={`transition-colors ${
                      isSelected ? 'bg-emerald-50/40' : 'hover:bg-slate-50'
                    }`}
                  >
                    <td className="whitespace-nowrap px-4 py-2.5 font-mono font-semibold text-emerald-700 tabular-nums">
                      {ev.prUrl && ev.primaryPr != null ? (
                        <a
                          href={ev.prUrl}
                          target="_blank"
                          rel="noreferrer"
                          className="inline-flex items-center gap-1 hover:underline"
                        >
                          #{ev.primaryPr}
                        </a>
                      ) : ev.primaryPr != null ? (
                        `#${ev.primaryPr}`
                      ) : (
                        'Unknown'
                      )}
                      {extraPrs.length > 0 && (
                        <span className="ml-1.5 font-normal text-slate-500">
                          ({extraPrs.map((n) => `#${n}`).join(', ')})
                        </span>
                      )}
                    </td>

                    <td className="whitespace-nowrap px-4 py-2.5">
                      {ev.prUrl ? (
                        <a
                          href={ev.prUrl}
                          target="_blank"
                          rel="noreferrer"
                          className="inline-flex items-center gap-1 font-mono text-slate-600 hover:text-emerald-700 hover:underline"
                        >
                          <span>pull/{ev.primaryPr}</span>
                          <ExternalLink className="h-3 w-3" />
                        </a>
                      ) : (
                        <span className="text-slate-400">Unknown</span>
                      )}
                    </td>

                    <td className="min-w-[180px] max-w-[280px] px-4 py-2.5 font-mono">
                      {ev.sourceBranch ? (
                        <button
                          type="button"
                          onClick={() => onSelectBranch(ev.sourceBranch!)}
                          title={formatOriginBranch(ev.sourceBranch)}
                          className="break-all text-left text-blue-700 hover:underline focus-visible:outline-2 focus-visible:outline-blue-600"
                        >
                          {formatOriginBranch(ev.sourceBranch)}
                        </button>
                      ) : (
                        <span className="text-slate-400">Unknown</span>
                      )}
                    </td>

                    <td className="min-w-[150px] max-w-[220px] px-4 py-2.5 font-mono">
                      <button
                        type="button"
                        onClick={() => onSelectBranch(ev.targetBranch)}
                        title={formatOriginBranch(ev.targetBranch)}
                        className="break-all text-left font-medium text-emerald-700 hover:underline focus-visible:outline-2 focus-visible:outline-blue-600"
                      >
                        {formatOriginBranch(ev.targetBranch)}
                      </button>
                    </td>

                    <td
                      className="whitespace-nowrap px-4 py-2.5 font-mono text-slate-600 tabular-nums"
                      title={ev.date}
                    >
                      {formatIsoShort(ev.date)}
                    </td>

                    <td className="min-w-[280px] px-4 py-2.5 text-slate-800">
                      <div className="leading-snug">{ev.subject}</div>
                      <div className="mt-0.5 flex flex-wrap items-center gap-x-2 text-[11px] text-slate-500">
                        <span className="font-mono">{ev.short}</span>
                        <span aria-hidden="true">·</span>
                        <span className="font-mono">{formatMergeType(ev.mergeType ?? ev.kind)}</span>
                        <span aria-hidden="true">·</span>
                        <span>{ev.authorName}</span>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}
