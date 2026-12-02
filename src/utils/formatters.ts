export function formatOriginBranch(name: string | null | undefined): string {
  if (!name) return 'Unknown';
  return name.startsWith('origin/') ? name : `origin/${name}`;
}

export function formatIsoShort(iso: string | null | undefined): string {
  if (!iso) return 'Unknown';
  // Preserve original timezone offset from ISO string, e.g. 2026-11-30T15:50:33+08:00
  const match = iso.match(/^(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2})(?::\d{2})?(Z|[+-]\d{2}:\d{2})?$/);
  if (match) {
    const [, date, time, tz] = match;
    return tz ? `${date} ${time} ${tz}` : `${date} ${time}`;
  }
  return iso;
}

export function formatIsoDateOnly(iso: string | null | undefined): string {
  if (!iso) return 'Unknown';
  const match = iso.match(/^(\d{4}-\d{2}-\d{2})/);
  return match ? match[1] : iso;
}

export function formatMergeType(mergeType: string | null | undefined): string {
  if (!mergeType) return 'Unknown';
  switch (mergeType) {
    case 'merge_commit':
      return 'merge_commit';
    case 'squash_pr_merge':
      return 'squash_pr_merge';
    case 'squash_or_pr_commit':
      return 'squash_or_pr_commit';
    case 'github_merge_pull_request':
      return 'github_merge_pull_request';
    case 'tip_sha_contained_no_explicit_merge_event':
      return 'tip_sha_contained_no_explicit_merge_event';
    default:
      return mergeType;
  }
}

export function getMonthDayLabel(iso: string | null | undefined): string {
  if (!iso) return 'Unknown';
  const match = iso.match(/^\d{4}-(\d{2}-\d{2})/);
  return match ? match[1] : iso;
}
