import { useMemo, useState } from 'react';
import { Search } from 'lucide-react';
import type { BranchRecord, OriginBranchGraphData } from '../types/branchGraph';
import { formatIsoShort, formatOriginBranch } from '../utils/formatters';

interface BranchDirectoryViewProps {
  data: OriginBranchGraphData;
  selectedBranchName: string | null;
  onSelectBranch: (branchName: string) => void;
}

export function BranchDirectoryView({
  data,
  selectedBranchName,
  onSelectBranch,
}: BranchDirectoryViewProps) {
  const [query, setQuery] = useState('');
  const [onlyTrunks, setOnlyTrunks] = useState(false);

  const trunkSet = useMemo(
    () => new Set(data.meta.trunksUsedForInference),
    [data.meta.trunksUsedForInference]
  );

  const filteredBranches = useMemo(() => {
    const q = query.trim().toLowerCase();
    return data.branches
      .filter((b) => {
        if (onlyTrunks && !trunkSet.has(b.name)) return false;
        if (!q) return true;
        return (
          b.name.toLowerCase().includes(q) ||
          b.tip.subject.toLowerCase().includes(q) ||
          (b.tip.authorName?.toLowerCase().includes(q) ?? false) ||
          (b.checkedOut?.fromBranch.toLowerCase().includes(q) ?? false)
        );
      })
      .slice()
      .sort((a, b) => b.tip.date.localeCompare(a.tip.date));
  }, [data.branches, query, onlyTrunks, trunkSet]);

  return (
    <div className="flex h-full flex-col bg-white">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 px-5 py-3.5">
        <div className="flex flex-wrap items-center gap-3">
          <div className="relative">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search origin/* branch, commit, or author..."
              aria-label="Search origin branches"
              className="h-8 w-72 rounded-lg border border-slate-200 bg-white pl-8 pr-3 text-xs text-slate-900 placeholder:text-slate-400 focus-visible:outline-2 focus-visible:outline-blue-600"
            />
          </div>
          <div className="flex items-center gap-1 rounded-lg bg-slate-100 p-1">
            <button
              type="button"
              onClick={() => setOnlyTrunks(false)}
              className={`whitespace-nowrap shrink-0 rounded-md px-3 py-1 text-xs font-medium transition-colors ${
                !onlyTrunks ? 'bg-white text-slate-950 shadow-sm' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              All Origin ({data.branches.length})
            </button>
            <button
              type="button"
              onClick={() => setOnlyTrunks(true)}
              className={`whitespace-nowrap shrink-0 rounded-md px-3 py-1 text-xs font-medium transition-colors ${
                onlyTrunks ? 'bg-white text-slate-950 shadow-sm' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Inference Trunks ({data.meta.trunksUsedForInference.length})
            </button>
          </div>
        </div>

        <div className="text-xs text-slate-500 tabular-nums">
          <strong className="font-semibold text-slate-900">{filteredBranches.length}</strong> origin
          branches
        </div>
      </div>

      <div className="flex-1 overflow-auto">
        {filteredBranches.length === 0 ? (
          <div className="m-5 flex flex-col items-center justify-center rounded-lg border border-slate-200 bg-slate-50/70 px-6 py-12 text-center">
            <p className="text-sm font-medium text-slate-800">No origin branches match filters</p>
            <button
              type="button"
              onClick={() => {
                setQuery('');
                setOnlyTrunks(false);
              }}
              className="mt-3 rounded-lg bg-slate-900 px-4 py-2 text-xs font-medium text-white hover:bg-slate-800"
            >
              Reset filters
            </button>
          </div>
        ) : (
          <table className="w-full border-collapse text-left text-xs">
            <thead className="sticky top-0 z-10 border-b border-slate-200 bg-slate-50 text-slate-600">
              <tr>
                <th className="px-4 py-2.5 font-semibold">Origin Branch</th>
                <th className="px-4 py-2.5 font-semibold">Checked Out From</th>
                <th className="whitespace-nowrap px-4 py-2.5 font-semibold">Approx Checkout</th>
                <th className="whitespace-nowrap px-4 py-2.5 font-semibold text-right">Merges</th>
                <th className="whitespace-nowrap px-4 py-2.5 font-semibold">Tip Date</th>
                <th className="px-4 py-2.5 font-semibold">Tip Commit</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200">
              {filteredBranches.map((b: BranchRecord) => {
                const isSelected = selectedBranchName === b.name;
                return (
                  <tr
                    key={b.name}
                    onClick={() => onSelectBranch(b.name)}
                    className={`cursor-pointer transition-colors ${
                      isSelected ? 'bg-blue-50/60' : 'hover:bg-slate-50'
                    }`}
                  >
                    <td className="min-w-[220px] max-w-[300px] px-4 py-2.5">
                      <div className="break-all font-mono font-semibold text-slate-950" title={formatOriginBranch(b.name)}>
                        {formatOriginBranch(b.name)}
                      </div>
                      {trunkSet.has(b.name) && (
                        <div className="text-[11px] font-medium text-blue-700">Inference trunk</div>
                      )}
                    </td>
                    <td className="min-w-[160px] max-w-[220px] break-all px-4 py-2.5 font-mono text-blue-700">
                      {b.checkedOut ? formatOriginBranch(b.checkedOut.fromBranch) : 'Unknown'}
                    </td>
                    <td className="whitespace-nowrap px-4 py-2.5 font-mono text-slate-600 tabular-nums">
                      {b.checkedOut ? formatIsoShort(b.checkedOut.approxDate) : 'Checkout time unknown'}
                    </td>
                    <td className="whitespace-nowrap px-4 py-2.5 text-right font-mono text-slate-700 tabular-nums">
                      {b.mergedInto.length}
                    </td>
                    <td className="whitespace-nowrap px-4 py-2.5 font-mono text-slate-600 tabular-nums">
                      {formatIsoShort(b.tip.date)}
                    </td>
                    <td className="min-w-[240px] px-4 py-2.5 text-slate-700">
                      <div className="line-clamp-1">{b.tip.subject}</div>
                      <div className="mt-0.5 font-mono text-[11px] text-slate-500">
                        {b.tip.short} · {b.tip.authorName ?? 'Unknown'}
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
