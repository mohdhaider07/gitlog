export interface CommitSummary {
  hash: string;
  short: string;
  date: string;
  subject: string;
  authorName?: string;
  authorEmail?: string;
  timestamp?: number;
}

export interface PrInfo {
  numbers: number[];
  primary: number;
  url: string;
  headSha?: string;
  headBranches?: string[];
}

export interface CheckedOutInfo {
  approxDate: string;
  method: string;
  fromBranch: string;
  firstUniqueCommit: CommitSummary | null;
  uniqueCommitCount: number;
  note: string;
  confidence?: string;
  mergeFirstParent?: CommitSummary;
  mergedSourceCommit?: CommitSummary;
  subjectMergedSource?: string;
}

export interface VisualHint {
  colorKey: string;
  label: string;
  suggestedColor: string;
  suggestedStroke: 'solid' | 'dashed' | 'dotted' | string;
  isLocalBranchMerge: boolean;
  isPullRequest: boolean;
  isIntegrationPath?: boolean;
}

export interface VisualLegendEntry {
  colorKey: string;
  label: string;
  suggestedColor: string;
  suggestedStroke: string;
}

export interface IntegrationPathEntry {
  viaBranch: string;
  viaKind: string;
  viaCommit: string;
  viaAt: string;
  thenIntoBranch: string;
  thenKind: string;
  thenPr: number | null;
  thenCommit: string;
  thenAt: string;
  summary: string;
  visual?: VisualHint;
}

export interface MergedIntoEntry {
  mergedAt: string;
  intoBranch: string;
  kind?: string;
  mergeType: string;
  attributionMethod?: string;
  confidence?: string;
  commit: {
    hash: string;
    short: string;
    subject: string;
    authorName: string;
  };
  pr: PrInfo | null;
  details: string;
  visual?: VisualHint;
}

export interface ReceivedMergeEntry {
  mergedAt: string;
  fromBranch: string;
  kind?: string;
  mergeType: string;
  attributionMethod?: string;
  confidence?: string;
  commit: {
    hash: string;
    short: string;
    subject: string;
    authorName: string;
  };
  pr: PrInfo | null;
  details: string;
  visual?: VisualHint;
}

export interface ImpliedContainedEntry {
  intoBranch: string;
  mergeType: string;
  mergedAt: string | null;
  pr: PrInfo | null;
  details: string;
}

export interface LikelyParentInfo {
  parent: string;
  parentRef: string;
  relation: string;
  mergeBase: CommitSummary;
  parentTipIsAncestorOfBranch: boolean;
  branchTipIsAncestorOfParent: boolean;
}

export interface BranchParentInfo {
  branch: string;
  ref: string;
  approxCheckedOutAt: string;
  method: string;
  confidence?: string;
  evidence?: {
    firstUniqueCommit?: CommitSummary | null;
    mergeFirstParent?: CommitSummary | null;
    likelyParent?: LikelyParentInfo | null;
  };
}

export interface BranchSummaryInfo {
  parent: string | null;
  approxCheckedOutAt: string | null;
  outgoingMergeCount: number;
  outgoingPrNumbers: number[];
  incomingMergeCount: number;
  incomingPrNumbers: number[];
  integrationPathCount?: number;
  integrationPathSummaries?: string[];
}

export interface BranchRecord {
  name: string;
  ref: string;
  gitRef: string;
  tip: CommitSummary;
  tipContainedIn: Record<string, boolean | 'self'>;
  likelyParent: LikelyParentInfo | null;
  checkedOut: CheckedOutInfo | null;
  parent?: BranchParentInfo | null;
  mergedInto: MergedIntoEntry[];
  receivedMerges?: ReceivedMergeEntry[];
  summary?: BranchSummaryInfo;
  integrationPath?: IntegrationPathEntry[];
  impliedContainedIn?: ImpliedContainedEntry[];
}

export interface MergeEventRecord {
  hash: string;
  short: string;
  date: string;
  authorName: string;
  subject: string;
  kind?: string;
  mergeType: string;
  sourceBranch: string | null;
  targetBranch: string;
  targetBranchRaw?: string | null;
  attributionMethod?: string;
  confidence?: string;
  prNumbers: number[];
  primaryPr: number | null;
  prUrl: string | null;
  prHeadSha?: string | null;
  prHeadBranches?: string[];
  tipOwners?: string[];
  reachableFromOriginBranches?: string[];
  visual?: VisualHint;
}

export interface TimelineEventRecord {
  type: 'checked_out' | 'merged';
  date: string;
  branch: string;
  fromBranch?: string;
  intoBranch?: string;
  kind?: string;
  pr?: PrInfo | null;
  summary: string;
  details: CheckedOutInfo | MergedIntoEntry;
  visual?: VisualHint;
}

export interface CheckedOutEdge {
  from: string;
  to: string;
  type: string;
  checkedOutApproxDate: string;
  confidence?: string;
  method?: string;
  relation?: string;
  branchTipDate?: string;
  mergeBase?: CommitSummary;
  visual?: VisualHint;
}

export interface MergeEdge {
  from: string;
  to: string;
  type: string;
  kind?: string;
  date: string;
  hash: string;
  subject: string;
  confidence?: string;
  mergeType?: string;
  attributionMethod?: string;
  prNumbers: number[];
  primaryPr: number | null;
  prUrl: string | null;
  prHeadBranches?: string[];
  visual?: VisualHint;
}

export interface OriginBranchGraphData {
  meta: {
    repo: string;
    repoUrl: string;
    remote: string;
    scope: string;
    generatedAt: string;
    branchCount: number;
    mergeEventCount: number;
    timelineEventCount: number;
    droppedNonOriginOrSelfMergeEvents?: number;
    skippedBidirectionalCheckedOutEdges?: number;
    prHeadRefsLoaded?: number;
    prHeadsMatchedToOriginTips?: number;
    notes?: string[];
    accuracyPolicy?: string[];
    trunksUsedForInference: string[];
    fieldsGuide: Record<string, string>;
    visualLegend?: {
      checkout?: VisualLegendEntry;
      pr_merge?: VisualLegendEntry;
      local_branch_merge?: VisualLegendEntry;
      integration_path?: VisualLegendEntry;
      usage?: string[];
    };
  };
  branches: BranchRecord[];
  mergeEvents: MergeEventRecord[];
  timeline: TimelineEventRecord[];
  diagram: {
    checkedOutEdges: CheckedOutEdge[];
    mergeEdges: MergeEdge[];
  };
}
