import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  ChevronsUpDown,
  Copy,
  GitBranch,
  GitMerge,
  Maximize2,
  Plus,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
  CommandSeparator,
} from '@/components/ui/command';
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from '@/components/ui/popover';
import type {
  BranchRecord,
  CheckedOutEdge,
  IntegrationPathEntry,
  MergeEdge,
  OriginBranchGraphData,
  VisualHint,
} from '../types/branchGraph';
import { buildBranchColorMap } from '../utils/branchColors';
import {
  copyToClipboard,
  formatEmbeddedIsoDates,
  formatIsoDateOnly,
  formatIsoShort,
  formatMergeType,
  formatOriginBranch,
} from '../utils/formatters';

interface BranchGraphProps {
  data: OriginBranchGraphData;
  selectedBranchName: string | null;
  onSelectBranch: (branchName: string) => void;
  branchFilter: string;
  onChangeBranchFilter: (branchName: string) => void;
}

interface HoveredEventTooltip {
  kind: 'checkout' | 'pr_merge' | 'local_merge' | 'integration_path' | 'tip';
  from?: string | null;
  to?: string | null;
  via?: string | null;
  branch?: string;
  date: string;
  short?: string;
  prNumber?: number | null;
  prUrl?: string | null;
  mergeType?: string;
  subject: string;
  note?: string;
  clientX: number;
  clientY: number;
}

const STANDARD_TRUNKS = [
  'main',
  'master',
  'dev',
  'develop',
  'development',
  'staging',
  'uat',
  'production',
  'prod',
];

function getTrunkOrderRank(name: string): number {
  const idx = STANDARD_TRUNKS.indexOf(name.toLowerCase());
  if (idx !== -1) return idx;
  if (/^pre-release/i.test(name)) return 20;
  if (/^release/i.test(name)) return 21;
  if (/^hotfix\/release/i.test(name)) return 22;
  return -1;
}

function isLocalBranchMergeEdge(edge: {
  visual?: VisualHint;
  kind?: string;
  mergeType?: string;
  primaryPr?: number | null;
  prNumbers?: number[];
}): boolean {
  if (
    edge.visual?.isLocalBranchMerge === true ||
    edge.visual?.colorKey === 'local_branch_merge' ||
    (edge.kind ?? edge.mergeType) === 'direct_merge'
  ) {
    return true;
  }
  const hasPr =
    edge.visual?.isPullRequest === true ||
    edge.primaryPr != null ||
    (edge.prNumbers != null && edge.prNumbers.length > 0);
  return !hasPr;
}

function isPrMergeEdge(edge: {
  visual?: VisualHint;
  kind?: string;
  mergeType?: string;
  primaryPr?: number | null;
  prNumbers?: number[];
}): boolean {
  if (isLocalBranchMergeEdge(edge)) return false;
  return (
    edge.visual?.isPullRequest === true ||
    edge.primaryPr != null ||
    (edge.prNumbers != null && edge.prNumbers.length > 0)
  );
}

const ROW_HEIGHT = 100;
const LEFT_COL_WIDTH = 320;
const BASE_TIMELINE_WIDTH = 1680;

export function BranchGraph({
  data,
  selectedBranchName,
  onSelectBranch,
  branchFilter,
  onChangeBranchFilter,
}: BranchGraphProps) {
  const scrollContainerRef = useRef<HTMLDivElement>(null);

  // Colors & legend metadata from JSON (with exact spec fallbacks)
  const legend = data.meta.visualLegend;
  const checkoutColor = legend?.checkout?.suggestedColor ?? '#3B82F6';
  const prMergeColor = legend?.pr_merge?.suggestedColor ?? '#10B981';
  const localMergeColor = legend?.local_branch_merge?.suggestedColor ?? '#EC4899';
  const integrationColor = legend?.integration_path?.suggestedColor ?? '#F59E0B';

  // Selected branches for the horizontal swimlane graph (all active branches from current dataset)
  const [selectedChips, setSelectedChips] = useState<string[]>(() =>
    data.branches.map((b) => b.name)
  );
  const [branchPickerOpen, setBranchPickerOpen] = useState(false);

  // Layer & display controls
  const [showCheckoutEdges, setShowCheckoutEdges] = useState(true);
  const [showPrMerges, setShowPrMerges] = useState(true);
  const [showLocalMerges, setShowLocalMerges] = useState(true);
  const [showIntegrationPaths, setShowIntegrationPaths] = useState(false);
  const [showExternalStubs, setShowExternalStubs] = useState(true);
  const [showLabels, setShowLabels] = useState(true);
  const [hZoom, setHZoom] = useState(1.0);

  const [hoveredBranch, setHoveredBranch] = useState<string | null>(null);
  const [hoveredTooltip, setHoveredTooltip] = useState<HoveredEventTooltip | null>(null);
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
    const formatted = formatOriginBranch(branchName);
    const ok = await copyToClipboard(formatted);
    if (!ok) return;
    setCopiedBranch(branchName);
    if (copyTimerRef.current !== null) {
      window.clearTimeout(copyTimerRef.current);
    }
    copyTimerRef.current = window.setTimeout(() => {
      setCopiedBranch((prev) => (prev === branchName ? null : prev));
    }, 1500);
  };

  const branchMap = useMemo(() => {
    const map = new Map<string, BranchRecord>();
    data.branches.forEach((b) => map.set(b.name, b));
    return map;
  }, [data.branches]);

  // All origin branch names (active branches + any historical PR refs in mergeEdges)
  const allOriginNames = useMemo(() => {
    const set = new Set<string>(data.branches.map((b) => b.name));
    data.diagram.mergeEdges.forEach((e) => {
      set.add(e.from);
      set.add(e.to);
    });
    return Array.from(set);
  }, [data.branches, data.diagram.mergeEdges]);

  const inferenceTrunks = useMemo(() => {
    const raw = (data.meta.trunksUsedForInference ?? []).filter((n) => branchMap.has(n));
    return raw.slice().sort((a, b) => {
      const ia = getTrunkOrderRank(a);
      const ib = getTrunkOrderRank(b);
      if (ia !== -1 || ib !== -1) {
        if (ia === -1) return 1;
        if (ib === -1) return -1;
        if (ia !== ib) return ia - ib;
      }
      return a.localeCompare(b);
    });
  }, [data.meta.trunksUsedForInference, branchMap]);

  const coreTrunks = useMemo(() => {
    const set = new Set<string>();
    data.branches.forEach((b) => {
      if (getTrunkOrderRank(b.name) !== -1) {
        set.add(b.name);
      }
    });
    inferenceTrunks.forEach((name) => {
      const b = branchMap.get(name);
      if (b && (!b.checkedOut || getTrunkOrderRank(name) !== -1)) {
        set.add(name);
      }
    });
    return Array.from(set).sort((a, b) => {
      const ra = getTrunkOrderRank(a);
      const rb = getTrunkOrderRank(b);
      if (ra !== -1 || rb !== -1) {
        if (ra === -1) return 1;
        if (rb === -1) return -1;
        if (ra !== rb) return ra - rb;
      }
      return a.localeCompare(b);
    });
  }, [data.branches, branchMap, inferenceTrunks]);

  // Deterministic unique color for every origin branch
  const colorMap = useMemo(() => buildBranchColorMap(allOriginNames), [allOriginNames]);

  // Sync when user clicks "Trace" from BranchDetailPanel
  useEffect(() => {
    if (branchFilter === 'ALL') return;
    const connected = new Set<string>([branchFilter]);
    const rec = branchMap.get(branchFilter);
    if (rec?.checkedOut?.fromBranch) {
      connected.add(rec.checkedOut.fromBranch);
    }
    data.diagram.checkedOutEdges.forEach((e) => {
      if (e.from === branchFilter) connected.add(e.to);
      if (e.to === branchFilter) connected.add(e.from);
    });
    data.diagram.mergeEdges.forEach((e) => {
      if (e.from === branchFilter) connected.add(e.to);
      if (e.to === branchFilter && branchMap.has(e.from)) connected.add(e.from);
    });
    setSelectedChips(Array.from(connected));
  }, [branchFilter, branchMap, data.diagram]);

  const selectedSet = useMemo(() => new Set(selectedChips), [selectedChips]);

  // Sort branches for the chip list: Primary/core trunks first, then other inference trunks, then alphabetically
  const orderedAllBranches = useMemo(() => {
    return data.branches
      .map((b) => b.name)
      .slice()
      .sort((a, b) => {
        const pa = getTrunkOrderRank(a);
        const pb = getTrunkOrderRank(b);
        if (pa !== -1 || pb !== -1) {
          if (pa === -1) return 1;
          if (pb === -1) return -1;
          if (pa !== pb) return pa - pb;
        }
        const ia = inferenceTrunks.indexOf(a);
        const ib = inferenceTrunks.indexOf(b);
        if (ia !== -1 || ib !== -1) {
          if (ia === -1) return 1;
          if (ib === -1) return -1;
          return ia - ib;
        }
        return a.localeCompare(b);
      });
  }, [data.branches, inferenceTrunks]);

  const trunkBranchOptions = useMemo(
    () => orderedAllBranches.filter((name) => inferenceTrunks.includes(name)),
    [orderedAllBranches, inferenceTrunks]
  );

  const otherBranchOptions = useMemo(
    () => orderedAllBranches.filter((name) => !inferenceTrunks.includes(name)),
    [orderedAllBranches, inferenceTrunks]
  );

  const toggleChip = (name: string) => {
    onChangeBranchFilter('ALL');
    setSelectedChips((prev) =>
      prev.includes(name) ? prev.filter((x) => x !== name) : [...prev, name]
    );
  };

  const addConnectedBranches = () => {
    onChangeBranchFilter('ALL');
    const next = new Set(selectedChips);
    selectedChips.forEach((name) => {
      const rec = branchMap.get(name);
      if (rec?.checkedOut?.fromBranch && branchMap.has(rec.checkedOut.fromBranch)) {
        next.add(rec.checkedOut.fromBranch);
      }
      data.diagram.checkedOutEdges.forEach((e) => {
        if (e.from === name && branchMap.has(e.to)) next.add(e.to);
        if (e.to === name && branchMap.has(e.from)) next.add(e.from);
      });
      data.diagram.mergeEdges.forEach((e) => {
        if (e.from === name && branchMap.has(e.to)) next.add(e.to);
        if (e.to === name && branchMap.has(e.from)) next.add(e.from);
      });
    });
    setSelectedChips(Array.from(next));
  };

  // Order the active lanes cleanly: primary trunks first, then inference trunks, then by parent & name
  const activeLanes = useMemo(() => {
    return selectedChips.slice().sort((a, b) => {
      const pa = getTrunkOrderRank(a);
      const pb = getTrunkOrderRank(b);
      if (pa !== -1 || pb !== -1) {
        if (pa === -1) return 1;
        if (pb === -1) return -1;
        if (pa !== pb) return pa - pb;
      }
      const ia = inferenceTrunks.indexOf(a);
      const ib = inferenceTrunks.indexOf(b);
      if (ia !== -1 || ib !== -1) {
        if (ia === -1) return 1;
        if (ib === -1) return -1;
        return ia - ib;
      }
      const ba = branchMap.get(a);
      const bb = branchMap.get(b);
      const parA = ba?.checkedOut?.fromBranch ?? '';
      const parB = bb?.checkedOut?.fromBranch ?? '';
      if (parA !== parB) return parA.localeCompare(parB);
      return a.localeCompare(b);
    });
  }, [selectedChips, branchMap, inferenceTrunks]);

  const timelineWidth = Math.round(BASE_TIMELINE_WIDTH * hZoom);

  // Build monotonic rank-blended timeline X scale & coordinates for lanes + edges
  const {
    laneLayouts,
    betweenCheckoutEdges,
    betweenMergeEdges,
    betweenIntegrationPaths,
    externalStubs,
    monthTicks,
    svgHeight,
  } = useMemo(() => {
    const timestamps: number[] = [];

    const pushIso = (iso: string | null | undefined) => {
      if (!iso) return;
      const t = new Date(iso).getTime();
      if (!Number.isNaN(t)) timestamps.push(t);
    };

    // Collect real dataset timestamps only so rank-blended spacing reflects actual repo events
    data.branches.forEach((b) => {
      pushIso(b.tip.date);
      pushIso(b.checkedOut?.approxDate);
    });
    data.diagram.checkedOutEdges.forEach((e) => pushIso(e.checkedOutApproxDate));
    data.diagram.mergeEdges.forEach((e) => pushIso(e.date));

    const uniqueSortedTs = Array.from(new Set(timestamps)).sort((a, b) => a - b);
    const minTs = uniqueSortedTs[0] ?? Date.now();
    const maxTs = uniqueSortedTs[uniqueSortedTs.length - 1] ?? minTs + 1;
    const span = Math.max(1, maxTs - minTs);
    const padLeft = 48;
    const padRight = 230;
    const drawable = Math.max(320, timelineWidth - padLeft - padRight);

    const tsToX = (ts: number): number => {
      if (uniqueSortedTs.length <= 1) return padLeft + drawable * 0.5;
      let rankFrac: number;
      if (ts <= minTs) {
        rankFrac = 0;
      } else if (ts >= maxTs) {
        rankFrac = 1;
      } else {
        let lo = 0;
        let hi = uniqueSortedTs.length - 1;
        while (lo < hi) {
          const mid = (lo + hi) >> 1;
          if (uniqueSortedTs[mid] < ts) lo = mid + 1;
          else hi = mid;
        }
        const t1 = uniqueSortedTs[lo];
        const t0 = uniqueSortedTs[Math.max(0, lo - 1)];
        const seg = t1 > t0 ? (ts - t0) / (t1 - t0) : 0;
        const idxFrac = Math.max(0, lo - 1) + seg;
        rankFrac = idxFrac / (uniqueSortedTs.length - 1);
      }
      const linearFrac = Math.min(1, Math.max(0, (ts - minTs) / span));
      const blended = 0.72 * rankFrac + 0.28 * linearFrac;
      return padLeft + blended * drawable;
    };

    const timeToX = (iso: string | null | undefined): number => {
      if (!iso) return padLeft;
      const ts = new Date(iso).getTime();
      if (Number.isNaN(ts)) return padLeft;
      return tsToX(ts);
    };

    // Build dynamic UTC ticks across [minTs, maxTs] in dd/mm/yyyy
    const toDdMmYyyy = (d: Date) => {
      const dd = String(d.getUTCDate()).padStart(2, '0');
      const mm = String(d.getUTCMonth() + 1).padStart(2, '0');
      const yyyy = d.getUTCFullYear();
      return `${dd}/${mm}/${yyyy}`;
    };

    const rawTicks: { label: string; x: number }[] = [];
    const minUtc = new Date(minTs);
    const maxUtc = new Date(maxTs);
    rawTicks.push({ label: toDdMmYyyy(minUtc), x: tsToX(minTs) });

    const spanDays = (maxTs - minTs) / (24 * 3600 * 1000);
    if (spanDays < 45) {
      // Weekly midnight-UTC ticks for shorter-lived repos
      const firstNextDay = Date.UTC(
        minUtc.getUTCFullYear(),
        minUtc.getUTCMonth(),
        minUtc.getUTCDate() + 7,
        0,
        0,
        0
      );
      for (let t = firstNextDay; t < maxTs; t += 7 * 24 * 3600 * 1000) {
        rawTicks.push({ label: toDdMmYyyy(new Date(t)), x: tsToX(t) });
      }
    } else {
      let curY = minUtc.getUTCFullYear();
      let curM = minUtc.getUTCMonth() + 1;
      if (curM > 11) {
        curY += 1;
        curM = 0;
      }
      const endY = maxUtc.getUTCFullYear();
      const endM = maxUtc.getUTCMonth();
      while (curY < endY || (curY === endY && curM <= endM)) {
        const mStr = String(curM + 1).padStart(2, '0');
        const boundaryIso = `${curY}-${mStr}-01T00:00:00Z`;
        const boundaryTs = new Date(boundaryIso).getTime();
        if (boundaryTs > minTs && boundaryTs <= maxTs) {
          rawTicks.push({ label: `01/${mStr}/${curY}`, x: tsToX(boundaryTs) });
        }
        curM += 1;
        if (curM > 11) {
          curY += 1;
          curM = 0;
        }
      }
    }
    rawTicks.push({ label: toDdMmYyyy(maxUtc), x: tsToX(maxTs) });

    const ticks: { label: string; x: number }[] = [];
    rawTicks.forEach((tick, i) => {
      const isLast = i === rawTicks.length - 1;
      if (ticks.length === 0) {
        ticks.push(tick);
        return;
      }
      const prev = ticks[ticks.length - 1];
      if (tick.x - prev.x >= 84) {
        ticks.push(tick);
      } else if (isLast && ticks.length > 1) {
        // Keep the final repo-end date if it replaces a very close month start
        const prevPrev = ticks[ticks.length - 2];
        if (tick.x - prevPrev.x >= 84) {
          ticks[ticks.length - 1] = tick;
        }
      }
    });

    // Compute each selected branch's horizontal span [xStart, xEnd]
    const layouts = activeLanes.map((name, idx) => {
      const b = branchMap.get(name);
      const color = colorMap.get(name) ?? '#334155';
      const y = idx * ROW_HEIGHT + ROW_HEIGHT / 2;

      const branchTsList: string[] = [];
      if (b?.checkedOut?.approxDate) branchTsList.push(b.checkedOut.approxDate);
      if (b?.tip.date) branchTsList.push(b.tip.date);
      data.diagram.checkedOutEdges.forEach((e) => {
        if (e.from === name || e.to === name) branchTsList.push(e.checkedOutApproxDate);
      });
      data.diagram.mergeEdges.forEach((e) => {
        if (e.from === name || e.to === name) branchTsList.push(e.date);
      });

      const xs = branchTsList.map((iso) => timeToX(iso));
      const minX = xs.length > 0 ? Math.min(...xs) : padLeft;
      const maxX = xs.length > 0 ? Math.max(...xs) : padLeft + 120;
      const xTip = b?.tip.date ? timeToX(b.tip.date) : maxX;
      const rawXCheckout = b?.checkedOut?.approxDate ? timeToX(b.checkedOut.approxDate) : minX;
      const xCheckout = Math.min(xTip, rawXCheckout);

      const earliestIso = branchTsList.reduce<string | null>((best, iso) => {
        const t = new Date(iso).getTime();
        if (Number.isNaN(t)) return best;
        if (!best) return iso;
        return t < new Date(best).getTime() ? iso : best;
      }, null);

      return {
        name,
        row: idx,
        y,
        color,
        branch: b,
        earliestIso,
        xStart: Math.min(minX, xCheckout),
        xEnd: Math.max(minX + 18, maxX),
        xCheckout,
        xTip,
      };
    });

    const lMap = new Map(layouts.map((l) => [l.name, l]));

    // Track placed badge rectangles across merge & checkout edges to avoid text collisions
    interface BadgeBox {
      x1: number;
      y1: number;
      x2: number;
      y2: number;
    }
    const placedBadges: BadgeBox[] = [];
    const overlapsExisting = (box: BadgeBox): boolean =>
      placedBadges.some(
        (b) =>
          box.x1 < b.x2 + 4 &&
          box.x2 + 4 > b.x1 &&
          box.y1 < b.y2 + 3 &&
          box.y2 + 3 > b.y1
      );

    // Merge edges between selected branches (both PR merges & local/direct merges)
    const rawBetweenMg = data.diagram.mergeEdges
      .filter((e) => {
        if (!lMap.has(e.from) || !lMap.has(e.to)) return false;
        const isLocal = isLocalBranchMergeEdge(e);
        if (isLocal && !showLocalMerges) return false;
        if (!isLocal && !showPrMerges) return false;
        return true;
      })
      .map((e, idx) => {
        const isLocal = isLocalBranchMergeEdge(e);
        const isPr = isPrMergeEdge(e);
        return {
          edge: e,
          key: `mg-${e.hash}-${e.from}-${e.to}-${idx}`,
          x: timeToX(e.date),
          isLocal,
          isPr,
          color: e.visual?.suggestedColor ?? (isLocal ? localMergeColor : prMergeColor),
          fromLane: lMap.get(e.from)!,
          toLane: lMap.get(e.to)!,
        };
      })
      .sort((a, b) => a.x - b.x);

    // Assign fanned bows & collision-free badge positions for dense merge bundles
    const pairRecentXs = new Map<string, number[]>();
    const betweenMg = rawBetweenMg.map((item) => {
      const { edge, x, isPr, fromLane, toLane } = item;
      const y1 = fromLane.y;
      const y2 = toLane.y;
      const isSelf = edge.from === edge.to;
      const pairKey =
        fromLane.row <= toLane.row
          ? `${edge.from}|${edge.to}`
          : `${edge.to}|${edge.from}`;
      const prevXs = pairRecentXs.get(pairKey) ?? [];
      const nearbyCount = prevXs.filter((px) => Math.abs(x - px) < 56).length;
      prevXs.push(x);
      pairRecentXs.set(pairKey, prevXs);

      const labelText = isPr
        ? `PR #${edge.primaryPr}`
        : edge.mergeType === 'fast_forward_merge'
        ? `FF ${edge.hash}`
        : `Local ${edge.hash}`;
      const badgeW = Math.max(66, labelText.length * 6.6 + 16);

      let pathD: string;
      let baseLabelX: number;
      let baseLabelY: number;

      if (isSelf) {
        const lift = 28 + (nearbyCount % 3) * 16;
        pathD = `M ${x - 16} ${y1} C ${x - 16} ${y1 - lift}, ${x + 16} ${y1 - lift}, ${x} ${y1}`;
        baseLabelX = x;
        baseLabelY = y1 - lift + 2;
      } else {
        const dy = Math.abs(y2 - y1);
        const baseBow = Math.min(64, Math.max(24, dy * 0.16));
        const bowStep = nearbyCount === 0 ? 0 : (nearbyCount % 2 === 1 ? 1 : -1) * Math.ceil(nearbyCount / 2) * 20;
        const bow = Math.max(-72, Math.min(110, baseBow + bowStep));
        const signBow = bow === 0 ? baseBow : bow;
        pathD = `M ${x} ${y1} C ${x + signBow} ${y1}, ${x + signBow} ${y2}, ${x} ${y2}`;
        baseLabelX = x + signBow * 0.72;
        baseLabelY = (y1 + y2) / 2;
      }

      const clampX = (cx: number) =>
        Math.max(badgeW / 2 + 8, Math.min(timelineWidth - badgeW / 2 - 8, cx));

      let labelX = clampX(baseLabelX);
      let labelY = baseLabelY;
      const minYBound = isSelf ? Math.max(12, y1 - 80) : Math.min(y1, y2) + 14;
      const maxYBound = isSelf ? y1 - 16 : Math.max(y1, y2) - 14;
      const yOffsets = [0, -20, 20, -40, 40, -60, 60, -80, 80, -100, 100];
      const xOffsets = [0, 28, -28, 56, -56];

      let placed = false;
      for (const dx of xOffsets) {
        if (placed) break;
        for (const dyOff of yOffsets) {
          const candY = baseLabelY + dyOff;
          if (candY < minYBound || candY > maxYBound) continue;
          const candX = clampX(baseLabelX + dx);
          const box: BadgeBox = {
            x1: candX - badgeW / 2,
            y1: candY - 9,
            x2: candX + badgeW / 2,
            y2: candY + 8,
          };
          if (!overlapsExisting(box)) {
            placedBadges.push(box);
            labelX = candX;
            labelY = candY;
            placed = true;
            break;
          }
        }
      }
      if (!placed) {
        placedBadges.push({
          x1: labelX - badgeW / 2,
          y1: labelY - 9,
          x2: labelX + badgeW / 2,
          y2: labelY + 8,
        });
      }

      return {
        ...item,
        pathD,
        labelText,
        badgeW,
        labelX,
        labelY,
      };
    });

    // Checkout edges between selected branches (exclude self-loops where from === to)
    const betweenCo = showCheckoutEdges
      ? data.diagram.checkedOutEdges
          .filter((e) => e.from !== e.to && lMap.has(e.from) && lMap.has(e.to))
          .map((e, idx) => {
            const fromLane = lMap.get(e.from)!;
            const toLane = lMap.get(e.to)!;
            const x = timeToX(e.checkedOutApproxDate);
            const y1 = fromLane.y;
            const y2 = toLane.y;
            const x1 = Math.max(fromLane.xStart, Math.min(fromLane.xEnd, x - 26));
            const x2 = toLane.xCheckout;
            const midX = (x1 + x2) / 2;
            const pathD = `M ${x1} ${y1} C ${midX} ${y1}, ${midX} ${y2}, ${x2} ${y2}`;
            const badgeW = 108;
            const baseY = (y1 + y2) / 2;
            const minYBound = Math.min(y1, y2) + 14;
            const maxYBound = Math.max(y1, y2) - 14;
            let labelX = Math.max(badgeW / 2 + 8, Math.min(timelineWidth - badgeW / 2 - 8, midX));
            let labelY = baseY;
            const yOffsets = [0, -20, 20, -40, 40, -60, 60];
            for (const dyOff of yOffsets) {
              const candY = baseY + dyOff;
              if (candY < minYBound || candY > maxYBound) continue;
              const box: BadgeBox = {
                x1: labelX - badgeW / 2,
                y1: candY - 9,
                x2: labelX + badgeW / 2,
                y2: candY + 8,
              };
              if (!overlapsExisting(box)) {
                placedBadges.push(box);
                labelY = candY;
                break;
              }
            }
            return {
              edge: e,
              key: `co-${e.from}-${e.to}-${idx}`,
              x,
              color: e.visual?.suggestedColor ?? checkoutColor,
              fromLane,
              toLane,
              pathD,
              labelX,
              labelY,
            };
          })
      : [];

    // Multi-hop integrationPath entries (branches[].integrationPath) where all 3 branches are visible
    interface IntegrationPathRenderItem {
      key: string;
      sourceBranch: string;
      entry: IntegrationPathEntry;
      sourceLane: (typeof layouts)[number];
      viaLane: (typeof layouts)[number];
      thenLane: (typeof layouts)[number];
      xVia: number;
      xThen: number;
      color: string;
    }

    const integrationPaths: IntegrationPathRenderItem[] = [];
    const seenPathKeys = new Set<string>();
    data.branches.forEach((b) => {
      if (!b.integrationPath || b.integrationPath.length === 0) return;
      const sourceLane = lMap.get(b.name);
      if (!sourceLane) return;
      b.integrationPath.forEach((ip) => {
        const viaLane = lMap.get(ip.viaBranch);
        const thenLane = lMap.get(ip.thenIntoBranch);
        if (!viaLane || !thenLane) return;
        const dedupeKey = `${b.name}|${ip.viaBranch}|${ip.thenIntoBranch}|${ip.thenCommit}`;
        if (seenPathKeys.has(dedupeKey)) return;
        seenPathKeys.add(dedupeKey);
        integrationPaths.push({
          key: `ip-${dedupeKey}`,
          sourceBranch: b.name,
          entry: ip,
          sourceLane,
          viaLane,
          thenLane,
          xVia: timeToX(ip.viaAt),
          xThen: timeToX(ip.thenAt),
          color: ip.visual?.suggestedColor ?? integrationColor,
        });
      });
    });

    // External Stubs: connections touching a selected branch where the other side is NOT selected
    interface StubItem {
      key: string;
      kind: 'checkout_in' | 'checkout_out' | 'merge_in' | 'merge_out';
      lane: (typeof layouts)[number];
      otherBranch: string;
      x: number;
      xStub: number;
      yStub: number;
      showPermanentLabel: boolean;
      date: string;
      isLocal: boolean;
      isPr: boolean;
      color: string;
      prNumber?: number | null;
      prUrl?: string | null;
      hash?: string;
      mergeType?: string;
      subject: string;
    }

    const rawStubs: Omit<StubItem, 'xStub' | 'yStub' | 'showPermanentLabel'>[] = [];
    if (showExternalStubs) {
      if (showCheckoutEdges) {
        data.diagram.checkedOutEdges.forEach((e: CheckedOutEdge, idx: number) => {
          if (e.from === e.to) return;
          const hasFrom = lMap.has(e.from);
          const hasTo = lMap.has(e.to);
          const toBranch = branchMap.get(e.to);
          const coHash =
            toBranch?.checkedOut?.firstUniqueCommit?.short ??
            toBranch?.likelyParent?.mergeBase?.short ??
            e.mergeBase?.short;
          const coColor = e.visual?.suggestedColor ?? checkoutColor;
          if (hasFrom && !hasTo) {
            rawStubs.push({
              key: `stub-co-out-${e.from}-${e.to}-${idx}`,
              kind: 'checkout_out',
              lane: lMap.get(e.from)!,
              otherBranch: e.to,
              x: timeToX(e.checkedOutApproxDate),
              date: e.checkedOutApproxDate,
              isLocal: false,
              isPr: false,
              color: coColor,
              hash: coHash,
              subject: `Cut ${formatOriginBranch(e.to)} from ${formatOriginBranch(e.from)}`,
            });
          } else if (!hasFrom && hasTo) {
            rawStubs.push({
              key: `stub-co-in-${e.from}-${e.to}-${idx}`,
              kind: 'checkout_in',
              lane: lMap.get(e.to)!,
              otherBranch: e.from,
              x: timeToX(e.checkedOutApproxDate),
              date: e.checkedOutApproxDate,
              isLocal: false,
              isPr: false,
              color: coColor,
              hash: coHash,
              subject: `Cut from ${formatOriginBranch(e.from)}`,
            });
          }
        });
      }

      data.diagram.mergeEdges.forEach((e: MergeEdge, idx: number) => {
        const isLocal = isLocalBranchMergeEdge(e);
        const isPr = isPrMergeEdge(e);
        if (isLocal && !showLocalMerges) return;
        if (!isLocal && !showPrMerges) return;

        const hasFrom = lMap.has(e.from);
        const hasTo = lMap.has(e.to);
        const edgeColor =
          e.visual?.suggestedColor ?? (isLocal ? localMergeColor : prMergeColor);
        if (hasFrom && !hasTo) {
          rawStubs.push({
            key: `stub-mg-out-${e.hash}-${e.from}-${e.to}-${idx}`,
            kind: 'merge_out',
            lane: lMap.get(e.from)!,
            otherBranch: e.to,
            x: timeToX(e.date),
            date: e.date,
            isLocal,
            isPr,
            color: edgeColor,
            prNumber: e.primaryPr,
            prUrl: e.prUrl,
            hash: e.hash,
            mergeType: e.mergeType ?? e.kind,
            subject: e.subject,
          });
        } else if (!hasFrom && hasTo) {
          rawStubs.push({
            key: `stub-mg-in-${e.hash}-${e.from}-${e.to}-${idx}`,
            kind: 'merge_in',
            lane: lMap.get(e.to)!,
            otherBranch: e.from,
            x: timeToX(e.date),
            date: e.date,
            isLocal,
            isPr,
            color: edgeColor,
            prNumber: e.primaryPr,
            prUrl: e.prUrl,
            hash: e.hash,
            mergeType: e.mergeType ?? e.kind,
            subject: e.subject,
          });
        }
      });
    }

    // Stagger nearby stub curves & suppress colliding permanent stub text labels (tooltip always works)
    const stubTrack = new Map<string, { lastX: number; lastLabeledX: number; toggle: number }>();
    const stubs: StubItem[] = rawStubs
      .slice()
      .sort((a, b) => a.lane.row - b.lane.row || a.x - b.x)
      .map((s) => {
        const isIncoming = s.kind === 'checkout_in' || s.kind === 'merge_in';
        const trackKey = `${s.lane.name}:${isIncoming ? 'in' : 'out'}`;
        const prev = stubTrack.get(trackKey) ?? {
          lastX: -Infinity,
          lastLabeledX: -Infinity,
          toggle: 0,
        };
        const closeToPrev = s.x - prev.lastX < 24;
        const nextToggle = closeToPrev ? (prev.toggle + 1) % 2 : 0;
        const offsetY = nextToggle === 0 ? 24 : 36;
        const yStub = isIncoming ? s.lane.y - offsetY : s.lane.y + offsetY;
        const xStub = Math.max(
          20,
          Math.min(timelineWidth - 24, s.x - (isIncoming ? 14 : -14))
        );
        const canLabel =
          (s.isPr || s.isLocal) && xStub - prev.lastLabeledX >= 56;
        stubTrack.set(trackKey, {
          lastX: s.x,
          lastLabeledX: canLabel ? xStub : prev.lastLabeledX,
          toggle: nextToggle,
        });
        return {
          ...s,
          xStub,
          yStub,
          showPermanentLabel: canLabel,
        };
      });

    return {
      laneLayouts: layouts,
      betweenCheckoutEdges: betweenCo,
      betweenMergeEdges: betweenMg,
      betweenIntegrationPaths: integrationPaths,
      externalStubs: stubs,
      monthTicks: ticks,
      svgHeight: Math.max(220, layouts.length * ROW_HEIGHT),
    };
  }, [
    activeLanes,
    branchMap,
    colorMap,
    data.branches,
    data.diagram,
    timelineWidth,
    showCheckoutEdges,
    showPrMerges,
    showLocalMerges,
    showExternalStubs,
    checkoutColor,
    prMergeColor,
    localMergeColor,
    integrationColor,
  ]);

  const activeFocus = hoveredBranch ?? selectedBranchName;

  return (
    <div className="flex h-full flex-col bg-white">
      {/* 1. COMPACT SHADCN BRANCH FILTER BAR */}
      <div className="shrink-0 border-b border-slate-200 bg-slate-50/90 px-5 py-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2.5">
            <span className="text-xs font-semibold text-slate-700">Branches</span>

            <Popover open={branchPickerOpen} onOpenChange={setBranchPickerOpen}>
              <PopoverTrigger
                render={
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    role="combobox"
                    aria-expanded={branchPickerOpen}
                    className="h-8 min-w-[260px] max-w-[380px] justify-between gap-2 rounded-lg border-slate-200 bg-white px-2.5 text-xs font-medium text-slate-800 shadow-none hover:bg-slate-50"
                  />
                }
              >
                <span className="flex min-w-0 items-center gap-2">
                  {selectedChips.length > 0 ? (
                    <span className="flex shrink-0 items-center -space-x-1">
                      {selectedChips.slice(0, 4).map((name) => (
                        <span
                          key={name}
                          className="h-2.5 w-2.5 rounded-full ring-2 ring-white"
                          style={{ backgroundColor: colorMap.get(name) ?? '#334155' }}
                        />
                      ))}
                    </span>
                  ) : (
                    <GitBranch className="h-3.5 w-3.5 shrink-0 text-slate-400" />
                  )}
                  <span className="truncate font-mono text-[11.5px]">
                    {selectedChips.length === 0
                      ? `Select origin branches (0 / ${orderedAllBranches.length})`
                      : selectedChips.length === 1
                      ? formatOriginBranch(selectedChips[0])
                      : `${selectedChips.length} / ${orderedAllBranches.length} branches selected`}
                  </span>
                </span>
                <ChevronsUpDown className="h-3.5 w-3.5 shrink-0 text-slate-400" />
              </PopoverTrigger>

              <PopoverContent className="w-[420px] p-0" align="start" sideOffset={6}>
                <Command className="rounded-lg">
                  <CommandInput
                    placeholder="Search origin/* branches..."
                    className="font-mono text-xs"
                  />
                  <div className="flex items-center justify-between gap-1 border-b border-slate-100 bg-slate-50/80 px-2.5 py-1.5 text-[11px]">
                    <span className="font-medium text-slate-500 tabular-nums">
                      {selectedChips.length} of {orderedAllBranches.length} selected
                    </span>
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() => {
                          onChangeBranchFilter('ALL');
                          setSelectedChips(coreTrunks);
                        }}
                        className="rounded px-1.5 py-0.5 font-medium text-slate-700 hover:bg-slate-200/70"
                      >
                        Trunks ({coreTrunks.length})
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          onChangeBranchFilter('ALL');
                          setSelectedChips(inferenceTrunks);
                        }}
                        className="rounded px-1.5 py-0.5 font-medium text-slate-700 hover:bg-slate-200/70"
                      >
                        Inference ({inferenceTrunks.length})
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          onChangeBranchFilter('ALL');
                          setSelectedChips(orderedAllBranches);
                        }}
                        className="rounded px-1.5 py-0.5 font-medium text-slate-700 hover:bg-slate-200/70"
                      >
                        All
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          onChangeBranchFilter('ALL');
                          setSelectedChips([]);
                        }}
                        className="rounded px-1.5 py-0.5 font-medium text-slate-500 hover:bg-slate-200/70 hover:text-slate-900"
                      >
                        Clear
                      </button>
                    </div>
                  </div>
                  <CommandList className="max-h-72">
                    <CommandEmpty className="py-5 text-center text-xs text-slate-500">
                      No matching origin branches.
                    </CommandEmpty>

                    {trunkBranchOptions.length > 0 && (
                      <CommandGroup heading="Core & Inference Trunks">
                        {trunkBranchOptions.map((name) => {
                          const isSelected = selectedSet.has(name);
                          const color = colorMap.get(name) ?? '#334155';
                          return (
                            <CommandItem
                              key={name}
                              value={formatOriginBranch(name)}
                              onSelect={() => toggleChip(name)}
                              className="cursor-pointer gap-2 py-1.5 font-mono text-xs [&>svg:last-child]:hidden"
                            >
                              <span
                                className={`flex h-4 w-4 shrink-0 items-center justify-center rounded border transition-colors ${
                                  isSelected
                                    ? 'border-slate-900 bg-slate-900 text-white'
                                    : 'border-slate-300 bg-white'
                                }`}
                              >
                                {isSelected && <Check className="h-3 w-3" />}
                              </span>
                              <span
                                className="h-2.5 w-2.5 shrink-0 rounded-full"
                                style={{ backgroundColor: color }}
                              />
                              <span className="min-w-0 flex-1 truncate text-slate-900">
                                {formatOriginBranch(name)}
                              </span>
                              {coreTrunks.includes(name) && (
                                <span className="shrink-0 rounded bg-slate-100 px-1.5 py-0.5 font-sans text-[10px] font-medium text-slate-600">
                                  Trunk
                                </span>
                              )}
                            </CommandItem>
                          );
                        })}
                      </CommandGroup>
                    )}

                    {trunkBranchOptions.length > 0 && otherBranchOptions.length > 0 && (
                      <CommandSeparator />
                    )}

                    {otherBranchOptions.length > 0 && (
                      <CommandGroup heading="Topic & Refactor Branches">
                        {otherBranchOptions.map((name) => {
                          const isSelected = selectedSet.has(name);
                          const color = colorMap.get(name) ?? '#334155';
                          return (
                            <CommandItem
                              key={name}
                              value={formatOriginBranch(name)}
                              onSelect={() => toggleChip(name)}
                              className="cursor-pointer gap-2 py-1.5 font-mono text-xs [&>svg:last-child]:hidden"
                            >
                              <span
                                className={`flex h-4 w-4 shrink-0 items-center justify-center rounded border transition-colors ${
                                  isSelected
                                    ? 'border-slate-900 bg-slate-900 text-white'
                                    : 'border-slate-300 bg-white'
                                }`}
                              >
                                {isSelected && <Check className="h-3 w-3" />}
                              </span>
                              <span
                                className="h-2.5 w-2.5 shrink-0 rounded-full"
                                style={{ backgroundColor: color }}
                              />
                              <span className="min-w-0 flex-1 truncate text-slate-900">
                                {formatOriginBranch(name)}
                              </span>
                            </CommandItem>
                          );
                        })}
                      </CommandGroup>
                    )}
                  </CommandList>
                </Command>
              </PopoverContent>
            </Popover>
          </div>

          {/* Preset Selection Buttons */}
          <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
            <Button
              type="button"
              variant="outline"
              size="xs"
              onClick={() => {
                onChangeBranchFilter('ALL');
                setSelectedChips(coreTrunks);
              }}
              className="h-7 border-slate-200 bg-white px-2.5 text-[11px] font-medium text-slate-700 shadow-none hover:bg-slate-100"
              title="Core release and integration trunks"
            >
              Trunks ({coreTrunks.length})
            </Button>
            <Button
              type="button"
              variant="outline"
              size="xs"
              onClick={() => {
                onChangeBranchFilter('ALL');
                setSelectedChips(inferenceTrunks);
              }}
              className="h-7 border-slate-200 bg-white px-2.5 text-[11px] font-medium text-slate-700 shadow-none hover:bg-slate-100"
              title="All trunks used for ancestry inference"
            >
              Inference ({inferenceTrunks.length})
            </Button>
            <Button
              type="button"
              variant="outline"
              size="xs"
              onClick={addConnectedBranches}
              className="h-7 gap-1 border-blue-200 bg-blue-50 px-2.5 text-[11px] font-medium text-blue-800 shadow-none hover:bg-blue-100 hover:text-blue-900"
              title="Add branches that cut from or merged with your selected branches"
            >
              <Plus className="h-3 w-3" />
              <span>Add Connected</span>
            </Button>
            <Button
              type="button"
              variant="outline"
              size="xs"
              onClick={() => {
                onChangeBranchFilter('ALL');
                setSelectedChips(orderedAllBranches);
              }}
              className="h-7 border-slate-200 bg-white px-2.5 text-[11px] font-medium text-slate-700 shadow-none hover:bg-slate-100"
            >
              All ({orderedAllBranches.length})
            </Button>
            <Button
              type="button"
              variant="outline"
              size="xs"
              onClick={() => {
                onChangeBranchFilter('ALL');
                setSelectedChips([]);
              }}
              className="h-7 border-slate-200 bg-white px-2.5 text-[11px] font-medium text-slate-500 shadow-none hover:bg-slate-100 hover:text-slate-800"
            >
              Clear
            </Button>
          </div>
        </div>
      </div>

      {/* 2. EDGE TYPE & ZOOM TOOLBAR */}
      <div className="shrink-0 flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 bg-white px-5 py-2 text-xs">
        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={() => setShowCheckoutEdges((v) => !v)}
            aria-pressed={showCheckoutEdges}
            className={`inline-flex whitespace-nowrap shrink-0 items-center gap-1.5 rounded-md border px-2.5 py-1 font-medium transition-colors ${
              showCheckoutEdges
                ? 'border-blue-200 bg-blue-50 text-blue-800'
                : 'border-slate-200 bg-white text-slate-500'
            }`}
          >
            <span className="h-[2.5px] w-4" style={{ backgroundColor: checkoutColor }} />
            <span>Cut / Checkout ({betweenCheckoutEdges.length})</span>
          </button>

          <button
            type="button"
            onClick={() => setShowPrMerges((v) => !v)}
            aria-pressed={showPrMerges}
            className={`inline-flex whitespace-nowrap shrink-0 items-center gap-1.5 rounded-md border px-2.5 py-1 font-medium transition-colors ${
              showPrMerges
                ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
                : 'border-slate-200 bg-white text-slate-500'
            }`}
          >
            <span className="h-[2.5px] w-4" style={{ backgroundColor: prMergeColor }} />
            <span>
              PR Merges ({betweenMergeEdges.filter((e) => e.isPr).length})
            </span>
          </button>

          <button
            type="button"
            onClick={() => setShowLocalMerges((v) => !v)}
            aria-pressed={showLocalMerges}
            className={`inline-flex whitespace-nowrap shrink-0 items-center gap-1.5 rounded-md border px-2.5 py-1 font-medium transition-colors ${
              showLocalMerges
                ? 'border-pink-200 bg-pink-50 text-pink-800'
                : 'border-slate-200 bg-white text-slate-500'
            }`}
            title={
              legend?.local_branch_merge?.label ??
              'Local/direct merge between origin branches (no PR)'
            }
          >
            <span
              className="h-0.5 w-4 border-b-2 border-dashed"
              style={{ borderColor: localMergeColor }}
            />
            <span>
              Local branch merges ({betweenMergeEdges.filter((e) => e.isLocal).length})
            </span>
          </button>

          <button
            type="button"
            onClick={() => setShowIntegrationPaths((v) => !v)}
            aria-pressed={showIntegrationPaths}
            className={`inline-flex whitespace-nowrap shrink-0 items-center gap-1.5 rounded-md border px-2.5 py-1 font-medium transition-colors ${
              showIntegrationPaths
                ? 'border-amber-200 bg-amber-50 text-amber-800'
                : 'border-slate-200 bg-white text-slate-500 hover:text-slate-800'
            }`}
            title={
              legend?.integration_path?.label ??
              'Multi-hop path (local merge then later PR)'
            }
          >
            <span
              className="h-0.5 w-4 border-b-2 border-dotted"
              style={{ borderColor: integrationColor }}
            />
            <span>
              Integration paths ({betweenIntegrationPaths.length})
            </span>
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setShowExternalStubs((v) => !v)}
            aria-pressed={showExternalStubs}
            className={`whitespace-nowrap shrink-0 rounded-md border px-2.5 py-1 font-medium transition-colors ${
              showExternalStubs
                ? 'border-slate-900 bg-slate-900 text-white'
                : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
            }`}
            title="Show incoming/outgoing cut and merge stubs to branches outside your current chip selection"
          >
            {showExternalStubs ? 'Selected + External Stubs' : 'Between Selected Only'}
          </button>

          <button
            type="button"
            onClick={() => setShowLabels((v) => !v)}
            aria-pressed={showLabels}
            className={`whitespace-nowrap shrink-0 rounded-md border px-2.5 py-1 font-medium transition-colors ${
              showLabels
                ? 'border-slate-300 bg-slate-100 text-slate-900'
                : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
            }`}
          >
            Labels: {showLabels ? 'On' : 'Hover'}
          </button>

          {/* Horizontal Timeline Zoom */}
          <div className="flex items-center rounded-md border border-slate-200 bg-white">
            <button
              type="button"
              onClick={() => setHZoom((z) => Math.max(0.6, Number((z - 0.2).toFixed(2))))}
              aria-label="Zoom out timeline"
              className="p-1 text-slate-600 hover:bg-slate-50 hover:text-slate-950"
            >
              <ZoomOut className="h-3.5 w-3.5" />
            </button>
            <span className="px-2 font-mono text-[11px] text-slate-700 tabular-nums">
              {Math.round(hZoom * 100)}%
            </span>
            <button
              type="button"
              onClick={() => setHZoom((z) => Math.min(2.4, Number((z + 0.2).toFixed(2))))}
              aria-label="Zoom in timeline"
              className="p-1 text-slate-600 hover:bg-slate-50 hover:text-slate-950"
            >
              <ZoomIn className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              onClick={() => setHZoom(1.0)}
              aria-label="Reset zoom"
              title="Reset timeline width"
              className="border-l border-slate-200 p-1 text-slate-600 hover:bg-slate-50 hover:text-slate-950"
            >
              <Maximize2 className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      </div>

      {/* 2b. VISUAL LEGEND STRIP */}
      <div className="shrink-0 flex flex-wrap items-center gap-x-5 gap-y-1.5 border-b border-slate-200 bg-slate-50/70 px-5 py-1.5 text-[11px] text-slate-600">
        <span className="font-semibold text-slate-700">Legend:</span>
        <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
          <svg width="22" height="10" aria-hidden="true">
            <line x1="0" y1="5" x2="17" y2="5" stroke={checkoutColor} strokeWidth="2" />
            <polygon points="15,2 22,5 15,8" fill={checkoutColor} />
          </svg>
          <span>{legend?.checkout?.label ?? 'Checked out / branched from'}</span>
        </span>
        <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
          <svg width="22" height="10" aria-hidden="true">
            <line x1="0" y1="5" x2="17" y2="5" stroke={prMergeColor} strokeWidth="2.5" />
            <polygon points="15,2 22,5 15,8" fill={prMergeColor} />
          </svg>
          <span>{legend?.pr_merge?.label ?? 'Merged via Pull Request (squash)'}</span>
        </span>
        <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
          <svg width="24" height="10" aria-hidden="true">
            <line
              x1="0"
              y1="5"
              x2="19"
              y2="5"
              stroke={localMergeColor}
              strokeWidth="2"
              strokeDasharray="4 3"
            />
            <polygon points="17,2 24,5 17,8" fill={localMergeColor} />
          </svg>
          <span className="font-medium text-pink-800">
            {legend?.local_branch_merge?.label ??
              'Local/direct merge between origin branches (no PR)'}
          </span>
        </span>
        <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
          <svg width="24" height="10" aria-hidden="true">
            <line
              x1="0"
              y1="5"
              x2="19"
              y2="5"
              stroke={integrationColor}
              strokeWidth="2"
              strokeDasharray="2 3"
            />
            <polygon points="17,2 24,5 17,8" fill={integrationColor} />
          </svg>
          <span>{legend?.integration_path?.label ?? 'Multi-hop path (local merge then later PR)'}</span>
        </span>
        <span className="inline-flex items-center gap-1.5 whitespace-nowrap text-slate-500">
          <span className="h-2.5 w-2.5 rounded-full border-2 border-slate-600 bg-white" />
          <span>Cut point</span>
        </span>
        <span className="inline-flex items-center gap-1.5 whitespace-nowrap text-slate-500">
          <span className="h-2.5 w-2.5 rounded-full bg-slate-700" />
          <span>Branch tip</span>
        </span>
      </div>

      {/* 3. LONG HORIZONTAL COLORED-LINE SWIMLANE CANVAS */}
      {laneLayouts.length === 0 ? (
        <div className="flex flex-1 flex-col items-center justify-center bg-slate-50/50 p-8 text-center">
          <p className="text-sm font-semibold text-slate-800">No branches selected</p>
          <p className="mt-1 text-xs text-slate-500">
            Select two or more origin branches from the dropdown above (such as{' '}
            <span className="font-mono">origin/main</span> and{' '}
            <span className="font-mono">origin/dev</span>) to display their timeline lines and
            connections.
          </p>
          <button
            type="button"
            onClick={() => setSelectedChips(orderedAllBranches)}
            className="mt-4 rounded-lg bg-slate-900 px-4 py-2 text-xs font-medium text-white hover:bg-slate-800"
          >
            Load All Origin Branches ({orderedAllBranches.length})
          </button>
        </div>
      ) : (
        <div
          ref={scrollContainerRef}
          className="relative min-h-0 flex-1 overflow-auto bg-white"
        >
          <div style={{ width: LEFT_COL_WIDTH + timelineWidth }}>
            {/* Sticky Top Header: Corner + Date Axis */}
            <div className="sticky top-0 z-20 flex border-b border-slate-200 bg-slate-50">
              <div
                style={{ width: LEFT_COL_WIDTH, minWidth: LEFT_COL_WIDTH }}
                className="sticky left-0 z-30 flex items-center justify-between border-r border-slate-200 bg-slate-50 px-4 py-2.5 text-xs font-semibold text-slate-700"
              >
                <span>Origin Branch</span>
                <span className="font-mono text-[11px] font-normal text-slate-500">
                  {laneLayouts.length} lanes
                </span>
              </div>

              <svg
                width={timelineWidth}
                height={36}
                className="block shrink-0 bg-slate-50"
              >
                {monthTicks.map((tick) => (
                  <g key={`hdr-${tick.label}`}>
                    <line
                      x1={tick.x}
                      y1={24}
                      x2={tick.x}
                      y2={36}
                      stroke="#94A3B8"
                      strokeWidth={1}
                    />
                    <text
                      x={tick.x}
                      y={19}
                      textAnchor="middle"
                      fontSize={11}
                      fontWeight={600}
                      fill="#475569"
                      fontFamily="JetBrains Mono, monospace"
                    >
                      {tick.label}
                    </text>
                  </g>
                ))}
              </svg>
            </div>

            {/* Body: Sticky Left Branch Column + Right Horizontal Colored-Line SVG */}
            <div className="flex">
              {/* Left Sticky Column */}
              <div
                style={{ width: LEFT_COL_WIDTH, minWidth: LEFT_COL_WIDTH }}
                className="sticky left-0 z-10 shrink-0 border-r border-slate-200 bg-white"
              >
                {laneLayouts.map((lane, idx) => {
                  const isSelected = selectedBranchName === lane.name;
                  return (
                    <div
                      key={`lbl-${lane.name}`}
                      style={{ height: ROW_HEIGHT }}
                      onClick={() => onSelectBranch(lane.name)}
                      onMouseEnter={() => setHoveredBranch(lane.name)}
                      onMouseLeave={() => setHoveredBranch(null)}
                      className={`relative flex cursor-pointer flex-col justify-center border-b border-slate-100 px-4 transition-colors ${
                        isSelected
                          ? 'bg-blue-50/80'
                          : idx % 2 === 0
                          ? 'bg-white hover:bg-slate-50'
                          : 'bg-slate-50/60 hover:bg-slate-100/70'
                      }`}
                    >
                      {/* Unique Color Indicator Bar */}
                      <span
                        className="absolute left-0 top-2 bottom-2 w-1.5 rounded-r"
                        style={{ backgroundColor: lane.color }}
                      />
                      <div className="flex items-start justify-between gap-1.5 pl-1">
                        <div className="flex min-w-0 items-start gap-2">
                          <span
                            className="mt-1 h-2.5 w-2.5 shrink-0 rounded-full"
                            style={{ backgroundColor: lane.color }}
                          />
                          <span className="break-all font-mono text-[11px] font-bold leading-snug text-slate-950">
                            {formatOriginBranch(lane.name)}
                          </span>
                        </div>
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            void handleCopyBranch(lane.name);
                          }}
                          title={
                            copiedBranch === lane.name
                              ? `Copied ${formatOriginBranch(lane.name)}`
                              : `Copy ${formatOriginBranch(lane.name)}`
                          }
                          aria-label={`Copy ${formatOriginBranch(lane.name)}`}
                          className={`mt-0.5 shrink-0 rounded p-1 transition-colors focus-visible:outline-2 focus-visible:outline-blue-600 ${
                            copiedBranch === lane.name
                              ? 'bg-emerald-50 text-emerald-700'
                              : 'text-slate-400 hover:bg-slate-200/70 hover:text-slate-700'
                          }`}
                        >
                          {copiedBranch === lane.name ? (
                            <Check className="h-3.5 w-3.5" />
                          ) : (
                            <Copy className="h-3.5 w-3.5" />
                          )}
                        </button>
                      </div>

                      <div className="mt-0.5 pl-5 break-all text-[10.5px] leading-snug text-slate-500">
                        {lane.branch?.checkedOut ? (
                          <>
                            Cut from{' '}
                            <span className="font-mono text-slate-700">
                              {formatOriginBranch(lane.branch.checkedOut.fromBranch)}
                            </span>
                          </>
                        ) : (
                          'Checkout time unknown'
                        )}
                      </div>

                      <div className="mt-0.5 pl-5 font-mono text-[10px] text-slate-400 tabular-nums">
                        {lane.branch
                          ? `${formatIsoDateOnly(
                              lane.branch.checkedOut?.approxDate ??
                                lane.earliestIso ??
                                lane.branch.tip.date
                            )} → ${formatIsoDateOnly(lane.branch.tip.date)}`
                          : ''}
                      </div>
                    </div>
                  );
                })}
              </div>

              {/* Right Horizontal Colored-Line SVG Canvas */}
              <svg
                width={timelineWidth}
                height={svgHeight}
                className="block shrink-0 select-none"
              >
                <defs>
                  <marker
                    id="hl-arrow-checkout"
                    viewBox="0 0 10 10"
                    refX="8"
                    refY="5"
                    markerWidth="6.5"
                    markerHeight="6.5"
                    orient="auto-start-reverse"
                  >
                    <path d="M 0 1.5 L 8.5 5 L 0 8.5 z" fill={checkoutColor} />
                  </marker>
                  <marker
                    id="hl-arrow-pr"
                    viewBox="0 0 10 10"
                    refX="8"
                    refY="5"
                    markerWidth="7"
                    markerHeight="7"
                    orient="auto-start-reverse"
                  >
                    <path d="M 0 1 L 9 5 L 0 9 z" fill={prMergeColor} />
                  </marker>
                  <marker
                    id="hl-arrow-local-merge"
                    viewBox="0 0 10 10"
                    refX="8"
                    refY="5"
                    markerWidth="6.5"
                    markerHeight="6.5"
                    orient="auto-start-reverse"
                  >
                    <path d="M 0 1.5 L 8.5 5 L 0 8.5 z" fill={localMergeColor} />
                  </marker>
                  <marker
                    id="hl-arrow-integration"
                    viewBox="0 0 10 10"
                    refX="8"
                    refY="5"
                    markerWidth="6.5"
                    markerHeight="6.5"
                    orient="auto-start-reverse"
                  >
                    <path d="M 0 1.5 L 8.5 5 L 0 8.5 z" fill={integrationColor} />
                  </marker>
                </defs>

                {/* Row stripes & faint timeline guides */}
                {laneLayouts.map((lane, idx) => (
                  <g key={`bg-${lane.name}`}>
                    <rect
                      x={0}
                      y={idx * ROW_HEIGHT}
                      width={timelineWidth}
                      height={ROW_HEIGHT}
                      fill={
                        selectedBranchName === lane.name
                          ? '#EFF6FF'
                          : idx % 2 === 0
                          ? '#FFFFFF'
                          : '#F8FAFC'
                      }
                    />
                    <line
                      x1={0}
                      y1={(idx + 1) * ROW_HEIGHT}
                      x2={timelineWidth}
                      y2={(idx + 1) * ROW_HEIGHT}
                      stroke="#F1F5F9"
                      strokeWidth={1}
                    />
                    {/* Subtle baseline rail across whole time axis */}
                    <line
                      x1={24}
                      y1={lane.y}
                      x2={timelineWidth - 24}
                      y2={lane.y}
                      stroke="#E2E8F0"
                      strokeWidth={1}
                      strokeDasharray="2 4"
                    />
                  </g>
                ))}

                {/* Monthly Vertical Gridlines */}
                {monthTicks.map((tick) => (
                  <line
                    key={`grid-${tick.label}`}
                    x1={tick.x}
                    y1={0}
                    x2={tick.x}
                    y2={svgHeight}
                    stroke="#E2E8F0"
                    strokeWidth={1}
                    strokeDasharray="3 4"
                  />
                ))}

                {/* LONG HORIZONTAL COLORED BRANCH LINES */}
                {laneLayouts.map((lane) => {
                  const isFocused = activeFocus === lane.name;
                  const dimmed = activeFocus !== null && !isFocused;
                  const isTrunk = coreTrunks.includes(lane.name);
                  const isSamePoint = Math.abs(lane.xTip - lane.xCheckout) < 9;
                  const tipLabelText = lane.branch
                    ? `${lane.branch.tip.short} · ${formatIsoDateOnly(lane.branch.tip.date)}`
                    : '';
                  const approxTipWidth = tipLabelText.length * 6.2;
                  const hasTrailingSpan = lane.xEnd - lane.xTip > 22;
                  const tipRightFits = lane.xTip + 12 + approxTipWidth <= timelineWidth - 12;

                  return (
                    <g
                      key={`line-${lane.name}`}
                      style={{ opacity: dimmed ? 0.52 : 1 }}
                      className="cursor-pointer transition-opacity"
                      onClick={() => onSelectBranch(lane.name)}
                      onMouseEnter={() => setHoveredBranch(lane.name)}
                      onMouseLeave={() => setHoveredBranch(null)}
                    >
                      {/* Invisible wider click area */}
                      <line
                        x1={lane.xStart}
                        y1={lane.y}
                        x2={lane.xEnd}
                        y2={lane.y}
                        stroke="transparent"
                        strokeWidth={16}
                      />

                      {/* Long Horizontal Branch Line in Unique Color */}
                      <line
                        x1={lane.xStart}
                        y1={lane.y}
                        x2={lane.xEnd}
                        y2={lane.y}
                        stroke={lane.color}
                        strokeWidth={isFocused ? 5.5 : isTrunk ? 4.5 : 3.5}
                        strokeLinecap="round"
                      />

                      {/* Inline Branch Name printed cleanly right on the line without overflowing SVG bounds */}
                      {(() => {
                        const originText = formatOriginBranch(lane.name);
                        const approxWidth = originText.length * 6.7;
                        const placeEnd = lane.xStart + 10 + approxWidth > timelineWidth - 20;
                        const textX = placeEnd
                          ? Math.max(approxWidth + 16, Math.min(lane.xEnd, timelineWidth - 20))
                          : Math.max(16, lane.xStart + 10);
                        return (
                          <text
                            x={textX}
                            y={lane.y - 11}
                            textAnchor={placeEnd ? 'end' : 'start'}
                            fontSize={11}
                            fontWeight={700}
                            fill={lane.color}
                            fontFamily="JetBrains Mono, monospace"
                            style={{
                              paintOrder: 'stroke',
                              stroke: '#FFFFFF',
                              strokeWidth: 4,
                              strokeLinejoin: 'round',
                            }}
                          >
                            {originText}
                          </text>
                        );
                      })()}

                      {/* Start / Cut-point Hollow Ring Dot */}
                      <circle
                        cx={lane.xCheckout}
                        cy={lane.y}
                        r={isSamePoint ? 7.5 : 5.5}
                        fill="#FFFFFF"
                        stroke={lane.color}
                        strokeWidth={isSamePoint ? 2.5 : 3}
                        onMouseEnter={(ev) =>
                          setHoveredTooltip({
                            kind: 'checkout',
                            branch: lane.name,
                            from: lane.branch?.checkedOut?.fromBranch ?? null,
                            to: lane.branch?.checkedOut ? lane.name : null,
                            date:
                              lane.branch?.checkedOut?.approxDate ??
                              lane.branch?.tip.date ??
                              '',
                            short:
                              lane.branch?.checkedOut?.firstUniqueCommit?.short ??
                              lane.branch?.tip.short,
                            subject: lane.branch?.checkedOut
                              ? lane.branch.checkedOut.firstUniqueCommit?.subject ??
                                `Checked out ${formatOriginBranch(lane.name)}`
                              : `Checkout time unknown (earliest recorded tip for ${formatOriginBranch(
                                  lane.name
                                )})`,
                            note: lane.branch?.checkedOut?.note,
                            clientX: ev.clientX,
                            clientY: ev.clientY,
                          })
                        }
                        onMouseLeave={() => setHoveredTooltip(null)}
                      />

                      {/* End / Branch Tip Solid Dot (nested cleanly if same timestamp as checkout) */}
                      <circle
                        cx={lane.xTip}
                        cy={lane.y}
                        r={isSamePoint ? 3.8 : 6}
                        fill={lane.color}
                        stroke={isSamePoint ? 'none' : '#FFFFFF'}
                        strokeWidth={isSamePoint ? 0 : 2}
                        onMouseEnter={(ev) =>
                          setHoveredTooltip({
                            kind: 'tip',
                            branch: lane.name,
                            date: lane.branch?.tip.date ?? '',
                            short: lane.branch?.tip.short,
                            subject: lane.branch?.tip.subject ?? '',
                            clientX: ev.clientX,
                            clientY: ev.clientY,
                          })
                        }
                        onMouseLeave={() => setHoveredTooltip(null)}
                      />

                      {/* Tip Label (clamped inside canvas and dropped below line if branch continues) */}
                      {tipLabelText && (
                        <text
                          x={
                            hasTrailingSpan
                              ? lane.xTip + 8
                              : tipRightFits
                              ? Math.max(lane.xTip + 11, lane.xEnd + 6)
                              : Math.max(approxTipWidth + 8, lane.xTip - 11)
                          }
                          y={hasTrailingSpan ? lane.y + 17 : lane.y + 4}
                          textAnchor={!hasTrailingSpan && !tipRightFits ? 'end' : 'start'}
                          fontSize={10}
                          fontWeight={600}
                          fill="#475569"
                          fontFamily="JetBrains Mono, monospace"
                          style={{
                            paintOrder: 'stroke',
                            stroke: '#FFFFFF',
                            strokeWidth: 4,
                            strokeLinejoin: 'round',
                          }}
                        >
                          {tipLabelText}
                        </text>
                      )}
                    </g>
                  );
                })}

                {/* CHECKOUT ("CUT / DISCONNECTED") ARCS BETWEEN SELECTED BRANCHES */}
                {betweenCheckoutEdges.map(
                  ({ edge, key, color, pathD, labelX, labelY }) => {
                    const isConnected =
                      activeFocus === edge.from || activeFocus === edge.to;
                    const opacity = activeFocus ? (isConnected ? 0.96 : 0.18) : 0.85;
                    const showThisLabel = isConnected || showLabels;

                    return (
                      <g
                        key={key}
                        style={{ opacity }}
                        className="cursor-pointer transition-opacity"
                        onClick={() => onSelectBranch(edge.to)}
                        onMouseEnter={(ev) => {
                          const toBranch = branchMap.get(edge.to);
                          setHoveredTooltip({
                            kind: 'checkout',
                            from: edge.from,
                            to: edge.to,
                            date: edge.checkedOutApproxDate,
                            short:
                              toBranch?.checkedOut?.firstUniqueCommit?.short ??
                              toBranch?.likelyParent?.mergeBase?.short ??
                              edge.mergeBase?.short,
                            subject:
                              toBranch?.checkedOut?.firstUniqueCommit?.subject ??
                              toBranch?.likelyParent?.mergeBase?.subject ??
                              edge.mergeBase?.subject ??
                              edge.method ??
                              edge.relation ??
                              `Checked out ${formatOriginBranch(edge.to)}`,
                            note: toBranch?.checkedOut?.note,
                            clientX: ev.clientX,
                            clientY: ev.clientY,
                          });
                        }}
                        onMouseLeave={() => setHoveredTooltip(null)}
                      >
                        <path d={pathD} fill="none" stroke="transparent" strokeWidth={12} />
                        <path
                          d={pathD}
                          fill="none"
                          stroke={color}
                          strokeWidth={isConnected ? 2.4 : 1.75}
                          markerEnd="url(#hl-arrow-checkout)"
                        />
                        {showThisLabel && (
                          <g transform={`translate(${labelX}, ${labelY})`}>
                            <rect
                              x={-54}
                              y={-9}
                              width={108}
                              height={17}
                              rx={4}
                              fill="#EFF6FF"
                              stroke="#93C5FD"
                              strokeWidth={1}
                            />
                            <text
                              x={0}
                              y={3}
                              textAnchor="middle"
                              fontSize={9.5}
                              fontWeight={600}
                              fill="#1D4ED8"
                              fontFamily="JetBrains Mono, monospace"
                            >
                              Cut {formatIsoDateOnly(edge.checkedOutApproxDate)}
                            </text>
                          </g>
                        )}
                      </g>
                    );
                  }
                )}

                {/* MERGE ARCS (GREEN SOLID PR MERGES & MAGENTA DASHED LOCAL BRANCH MERGES) */}
                {betweenMergeEdges.map(
                  ({
                    edge,
                    key,
                    x,
                    isLocal,
                    isPr,
                    color,
                    toLane,
                    pathD,
                    labelText,
                    badgeW,
                    labelX,
                    labelY,
                  }) => {
                    const isConnected =
                      activeFocus === edge.from || activeFocus === edge.to;
                    const opacity = activeFocus ? (isConnected ? 0.98 : 0.16) : 0.9;
                    const y2 = toLane.y;

                    const showThisLabel =
                      isConnected ||
                      (showLabels && (isPr || isLocal || laneLayouts.length <= 16));

                    return (
                      <g
                        key={key}
                        style={{ opacity }}
                        className="cursor-pointer transition-opacity"
                        onClick={() => onSelectBranch(edge.from)}
                        onMouseEnter={(ev) =>
                          setHoveredTooltip({
                            kind: isPr ? 'pr_merge' : 'local_merge',
                            from: edge.from,
                            to: edge.to,
                            date: edge.date,
                            short: edge.hash,
                            prNumber: edge.primaryPr,
                            prUrl: edge.prUrl,
                            mergeType: edge.mergeType ?? edge.kind,
                            subject: edge.subject,
                            note:
                              edge.mergeType === 'fast_forward_merge'
                                ? 'Fast-forward merge between origin branches (no PR)'
                                : isLocal
                                ? 'Local/direct merge between origin branches (no PR)'
                                : undefined,
                            clientX: ev.clientX,
                            clientY: ev.clientY,
                          })
                        }
                        onMouseLeave={() => setHoveredTooltip(null)}
                      >
                        <path d={pathD} fill="none" stroke="transparent" strokeWidth={12} />
                        <path
                          d={pathD}
                          fill="none"
                          stroke={color}
                          strokeWidth={isPr ? (isConnected ? 3 : 2.2) : isConnected ? 2.6 : 1.9}
                          strokeDasharray={isLocal ? '5 4' : undefined}
                          markerEnd={isPr ? 'url(#hl-arrow-pr)' : 'url(#hl-arrow-local-merge)'}
                        />

                        {/* Merge connection dot on target horizontal line */}
                        <circle
                          cx={x}
                          cy={y2}
                          r={isPr ? 5 : 4.5}
                          fill={color}
                          stroke="#FFFFFF"
                          strokeWidth={1.5}
                        />

                        {showThisLabel &&
                          (isPr && edge.prUrl ? (
                            <a
                              href={edge.prUrl}
                              target="_blank"
                              rel="noreferrer"
                              onClick={(ev) => ev.stopPropagation()}
                            >
                              <g transform={`translate(${labelX}, ${labelY})`}>
                                <rect
                                  x={-badgeW / 2}
                                  y={-9}
                                  width={badgeW}
                                  height={17}
                                  rx={4}
                                  fill="#ECFDF5"
                                  stroke="#6EE7B7"
                                  strokeWidth={1}
                                />
                                <text
                                  x={0}
                                  y={3}
                                  textAnchor="middle"
                                  fontSize={9.5}
                                  fontWeight={700}
                                  fill="#047857"
                                  fontFamily="JetBrains Mono, monospace"
                                >
                                  {labelText}
                                </text>
                              </g>
                            </a>
                          ) : (
                            <g transform={`translate(${labelX}, ${labelY})`}>
                              <rect
                                x={-badgeW / 2}
                                y={-9}
                                width={badgeW}
                                height={17}
                                rx={4}
                                fill="#FDF2F8"
                                stroke="#F9A8D4"
                                strokeWidth={1}
                              />
                              <text
                                x={0}
                                y={3}
                                textAnchor="middle"
                                fontSize={9.5}
                                fontWeight={700}
                                fill="#BE185D"
                                fontFamily="JetBrains Mono, monospace"
                              >
                                {labelText}
                              </text>
                            </g>
                          ))}
                      </g>
                    );
                  }
                )}

                {/* MULTI-HOP INTEGRATION PATHS (AMBER DOTTED LOCAL → PR CHAINS) */}
                {showIntegrationPaths &&
                  betweenIntegrationPaths.map((ip, ipIdx) => {
                    const isConnected =
                      activeFocus === ip.sourceBranch ||
                      activeFocus === ip.entry.viaBranch ||
                      activeFocus === ip.entry.thenIntoBranch;
                    const opacity = activeFocus ? (isConnected ? 0.96 : 0.14) : 0.78;
                    const xVia = Math.max(
                      ip.sourceLane.xStart,
                      Math.min(ip.viaLane.xEnd, ip.xVia)
                    );
                    const xThen = Math.max(
                      ip.viaLane.xStart,
                      Math.min(ip.thenLane.xEnd, ip.xThen)
                    );
                    const ySrc = ip.sourceLane.y;
                    const yVia = ip.viaLane.y;
                    const yThen = ip.thenLane.y;
                    const stagger = (ipIdx % 4) * 6;
                    const mid1X = xVia + 16 + stagger;
                    const mid2X = Math.max(xVia, xThen) + 26 + stagger;
                    const pathD = `M ${xVia} ${ySrc} Q ${mid1X} ${(ySrc + yVia) / 2}, ${xVia} ${yVia} L ${xThen} ${yVia} Q ${mid2X} ${(yVia + yThen) / 2}, ${xThen} ${yThen}`;

                    return (
                      <g
                        key={ip.key}
                        style={{ opacity }}
                        className="cursor-pointer transition-opacity"
                        onClick={() => onSelectBranch(ip.sourceBranch)}
                        onMouseEnter={(ev) =>
                          setHoveredTooltip({
                            kind: 'integration_path',
                            from: ip.sourceBranch,
                            via: ip.entry.viaBranch,
                            to: ip.entry.thenIntoBranch,
                            date: ip.entry.thenAt,
                            short: `${ip.entry.viaCommit} → ${ip.entry.thenCommit}`,
                            prNumber: ip.entry.thenPr,
                            subject: ip.entry.summary,
                            note: `${formatOriginBranch(ip.sourceBranch)} merged into ${formatOriginBranch(ip.entry.viaBranch)} (${formatIsoShort(ip.entry.viaAt)}), then landed into ${formatOriginBranch(ip.entry.thenIntoBranch)}`,
                            clientX: ev.clientX,
                            clientY: ev.clientY,
                          })
                        }
                        onMouseLeave={() => setHoveredTooltip(null)}
                      >
                        <path d={pathD} fill="none" stroke="transparent" strokeWidth={10} />
                        <path
                          d={pathD}
                          fill="none"
                          stroke={ip.color}
                          strokeWidth={isConnected ? 2.4 : 1.75}
                          strokeDasharray="2 4"
                          markerEnd="url(#hl-arrow-integration)"
                        />
                        <circle
                          cx={xVia}
                          cy={yVia}
                          r={3.5}
                          fill="#FFFFFF"
                          stroke={ip.color}
                          strokeWidth={2}
                        />
                      </g>
                    );
                  })}

                {/* EXTERNAL STUBS (CONNECTIONS TO UNSELECTED BRANCHES) */}
                {externalStubs.map((stub) => {
                  const isFocused = activeFocus === stub.lane.name;
                  const opacity = activeFocus ? (isFocused ? 0.92 : 0.25) : 0.72;
                  const y = stub.lane.y;

                  const isCheckout =
                    stub.kind === 'checkout_in' || stub.kind === 'checkout_out';
                  const color = stub.color;

                  const isIncoming =
                    stub.kind === 'checkout_in' || stub.kind === 'merge_in';
                  const yStub = stub.yStub;
                  const xStub = stub.xStub;

                  const pathD = isIncoming
                    ? `M ${xStub} ${yStub} Q ${stub.x - 4} ${yStub}, ${stub.x} ${y}`
                    : `M ${stub.x} ${y} Q ${stub.x + 4} ${yStub}, ${xStub} ${yStub}`;

                  const isFastForward = stub.mergeType === 'fast_forward_merge';
                  const stubLabel = stub.isPr
                    ? `PR #${stub.prNumber}`
                    : isCheckout
                    ? 'Cut'
                    : isFastForward
                    ? `FF ${stub.hash ?? ''}`.trim()
                    : `Local ${stub.hash ?? ''}`.trim();

                  const shouldDrawStubText =
                    (isFocused && stub.showPermanentLabel) ||
                    (showLabels && stub.showPermanentLabel);

                  return (
                    <g
                      key={stub.key}
                      style={{ opacity }}
                      className="cursor-pointer transition-opacity"
                      onClick={() => {
                        onSelectBranch(stub.otherBranch);
                        if (branchMap.has(stub.otherBranch) && !selectedSet.has(stub.otherBranch)) {
                          setSelectedChips((prev) => [...prev, stub.otherBranch]);
                        }
                      }}
                      onMouseEnter={(ev) =>
                        setHoveredTooltip({
                          kind: isCheckout
                            ? 'checkout'
                            : stub.isPr
                            ? 'pr_merge'
                            : 'local_merge',
                          from: isIncoming ? stub.otherBranch : stub.lane.name,
                          to: isIncoming ? stub.lane.name : stub.otherBranch,
                          date: stub.date,
                          short: stub.hash,
                          prNumber: stub.prNumber,
                          prUrl: stub.prUrl,
                          mergeType: stub.mergeType,
                          subject: stub.subject,
                          note: isFastForward
                            ? 'Fast-forward merge between origin branches (no PR)'
                            : stub.isLocal
                            ? 'Local/direct merge between origin branches (no PR)'
                            : undefined,
                          clientX: ev.clientX,
                          clientY: ev.clientY,
                        })
                      }
                      onMouseLeave={() => setHoveredTooltip(null)}
                    >
                      <path
                        d={pathD}
                        fill="none"
                        stroke="transparent"
                        strokeWidth={8}
                      />
                      <path
                        d={pathD}
                        fill="none"
                        stroke={color}
                        strokeWidth={1.6}
                        strokeDasharray={stub.isLocal ? '4 3' : undefined}
                      />
                      <circle
                        cx={stub.x}
                        cy={y}
                        r={3.5}
                        fill={color}
                        stroke="#FFFFFF"
                        strokeWidth={1.2}
                      />
                      {shouldDrawStubText && (
                        <text
                          x={xStub}
                          y={isIncoming ? yStub - 3 : yStub + 9}
                          textAnchor="middle"
                          fontSize={9}
                          fontWeight={600}
                          fill={color}
                          fontFamily="JetBrains Mono, monospace"
                          style={{
                            paintOrder: 'stroke',
                            stroke: '#FFFFFF',
                            strokeWidth: 3,
                            strokeLinejoin: 'round',
                          }}
                        >
                          {stubLabel}
                        </text>
                      )}
                    </g>
                  );
                })}
              </svg>
            </div>
          </div>
        </div>
      )}

      {/* Floating Event Hover Tooltip */}
      {hoveredTooltip && (
        <div
          className="pointer-events-none fixed z-50 max-w-sm rounded-lg border border-slate-200 bg-white p-3 text-xs shadow-xl"
          style={{
            left: Math.min(hoveredTooltip.clientX + 14, window.innerWidth - 360),
            top: Math.min(hoveredTooltip.clientY + 14, window.innerHeight - 180),
          }}
        >
          <div className="flex items-center gap-1.5 font-semibold text-slate-900">
            {hoveredTooltip.kind === 'checkout' ? (
              <>
                <GitBranch className="h-3.5 w-3.5" style={{ color: checkoutColor }} />
                <span>Cut / Checked Out</span>
              </>
            ) : hoveredTooltip.kind === 'pr_merge' ? (
              <>
                <GitMerge className="h-3.5 w-3.5" style={{ color: prMergeColor }} />
                <span>PR #{hoveredTooltip.prNumber} Merge</span>
              </>
            ) : hoveredTooltip.kind === 'local_merge' ? (
              <>
                <GitMerge className="h-3.5 w-3.5" style={{ color: localMergeColor }} />
                <span>Local Branch Merge (no PR)</span>
              </>
            ) : hoveredTooltip.kind === 'integration_path' ? (
              <>
                <GitMerge className="h-3.5 w-3.5" style={{ color: integrationColor }} />
                <span>
                  Integration Path{hoveredTooltip.prNumber ? ` (PR #${hoveredTooltip.prNumber})` : ''}
                </span>
              </>
            ) : (
              <>
                <GitBranch className="h-3.5 w-3.5 text-slate-700" />
                <span>Branch Tip Commit</span>
              </>
            )}
          </div>

          {hoveredTooltip.from && hoveredTooltip.via && hoveredTooltip.to ? (
            <div className="mt-1 break-all font-mono text-[11px] text-slate-700">
              {formatOriginBranch(hoveredTooltip.from)} →{' '}
              {formatOriginBranch(hoveredTooltip.via)} →{' '}
              {formatOriginBranch(hoveredTooltip.to)}
            </div>
          ) : hoveredTooltip.from && hoveredTooltip.to ? (
            <div className="mt-1 break-all font-mono text-[11px] text-slate-700">
              {formatOriginBranch(hoveredTooltip.from)} →{' '}
              {formatOriginBranch(hoveredTooltip.to)}
            </div>
          ) : hoveredTooltip.branch ? (
            <div className="mt-1 break-all font-mono text-[11px] text-slate-700">
              {formatOriginBranch(hoveredTooltip.branch)}
            </div>
          ) : null}

          <div className="mt-1 flex flex-wrap items-center gap-x-2 font-mono text-[11px] text-slate-500">
            <span>{formatIsoShort(hoveredTooltip.date)}</span>
            {hoveredTooltip.short && (
              <>
                <span>·</span>
                <span>{hoveredTooltip.short}</span>
              </>
            )}
            {hoveredTooltip.mergeType && (
              <>
                <span>·</span>
                <span>{formatMergeType(hoveredTooltip.mergeType)}</span>
              </>
            )}
          </div>

          <p className="mt-1.5 leading-snug text-slate-800">{hoveredTooltip.subject}</p>
          {hoveredTooltip.note && (
            <p className="mt-1 text-[11px] text-slate-500">
              {formatEmbeddedIsoDates(hoveredTooltip.note)}
            </p>
          )}
        </div>
      )}
    </div>
  );
}
