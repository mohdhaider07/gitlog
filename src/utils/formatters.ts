export function formatOriginBranch(name: string | null | undefined): string {
  if (!name) return 'Unknown';
  return name.startsWith('origin/') ? name : `origin/${name}`;
}

export function formatIsoShort(iso: string | null | undefined): string {
  if (!iso) return 'Unknown';
  // Preserve original timezone offset from ISO string while formatting dd/mm/yyyy and 12-hr AM/PM time
  const match = iso.match(
    /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::\d{2}(?:\.\d+)?)?(Z|[+-]\d{2}:\d{2})?$/
  );
  if (match) {
    const [, year, month, day, hourStr, minute, tz] = match;
    const hour24 = Number(hourStr);
    const period = hour24 >= 12 ? 'PM' : 'AM';
    const hour12 = String(hour24 % 12 === 0 ? 12 : hour24 % 12).padStart(2, '0');
    const dateStr = `${day}/${month}/${year}`;
    const timeStr = `${hour12}:${minute} ${period}`;
    if (!tz) return `${dateStr} ${timeStr}`;
    const tzLabel = tz === 'Z' ? 'UTC' : tz;
    return `${dateStr} ${timeStr} ${tzLabel}`;
  }
  const dateOnlyMatch = iso.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (dateOnlyMatch) {
    const [, year, month, day] = dateOnlyMatch;
    return `${day}/${month}/${year}`;
  }
  return iso;
}

export function formatIsoDateOnly(iso: string | null | undefined): string {
  if (!iso) return 'Unknown';
  const match = iso.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!match) return iso;
  const [, year, month, day] = match;
  return `${day}/${month}/${year}`;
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
  const match = iso.match(/^\d{4}-(\d{2})-(\d{2})/);
  return match ? `${match[2]}/${match[1]}` : iso;
}

export function formatEmbeddedIsoDates(text: string): string {
  return text.replace(
    /\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2})?(?:Z|[+-]\d{2}:\d{2})?/g,
    (match) => formatIsoShort(match)
  );
}

export async function copyToClipboard(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Fall back to execCommand below
  }
  try {
    const textarea = document.createElement('textarea');
    textarea.value = text;
    textarea.setAttribute('readonly', '');
    textarea.style.position = 'fixed';
    textarea.style.left = '-9999px';
    document.body.appendChild(textarea);
    textarea.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(textarea);
    return ok;
  } catch {
    return false;
  }
}

export function safeExternalUrl(url: string | null | undefined): string | undefined {
  if (!url) return undefined;
  try {
    const parsed = new URL(url);
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
      return parsed.toString();
    }
    return undefined;
  } catch {
    return undefined;
  }
}

