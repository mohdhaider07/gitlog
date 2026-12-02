const FIXED_BRANCH_COLORS: Record<string, string> = {
  main: '#0F172A',
  'pre-release-261130': '#4F46E5',
  'pre-release-261126': '#7C3AED',
  FAT: '#9333EA',
  dev: '#059669',
  'feature/ewh-174': '#0284C7',
  'feature/ewh-refactor-style': '#DB2777',
  'feature/ewh-142-message-center': '#EA580C',
  'feat/ewh-78-funds': '#0891B2',
  'feature/ewh-79-funds-subscription': '#16A34A',
};

export function buildBranchColorMap(branchNames: string[]): Map<string, string> {
  const map = new Map<string, string>();
  let dynamicIndex = 0;

  const sorted = branchNames.slice().sort((a, b) => a.localeCompare(b));
  for (const name of sorted) {
    if (FIXED_BRANCH_COLORS[name]) {
      map.set(name, FIXED_BRANCH_COLORS[name]);
    } else {
      // Golden-angle hue distribution with controlled saturation & lightness for crisp contrast on white
      const hue = Math.round((dynamicIndex * 137.508 + 22) % 360);
      const isYellowRange = hue >= 42 && hue <= 72;
      const lightness = isYellowRange ? 36 : 42;
      const saturation = 74;
      map.set(name, `hsl(${hue}, ${saturation}%, ${lightness}%)`);
      dynamicIndex++;
    }
  }

  return map;
}
