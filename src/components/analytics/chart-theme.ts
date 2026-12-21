"use client";

import { useTheme } from "next-themes";

/**
 * Chart palettes validated with the dataviz six-checks validator against the
 * app's card surfaces (#ffffff light, #171717 dark).
 *
 * - Status = ordinal single-hue blue ramp, one step per status category
 *   (backlog → not started → in progress → completed → canceled).
 * - Priority = reserved status palette (severity), identity carried by
 *   axis labels + value labels, never color alone.
 * - Trend pair = categorical slots 1 (blue) & 2 (aqua).
 */
const LIGHT = {
  status: ["#86b6ef", "#5598e7", "#2a78d6", "#1c5cab", "#104281"],
  // Last slot is "No priority": a neutral grey, never the only cue.
  priority: ["#d03b3b", "#ec835a", "#fab219", "#0ca30c", "#9a9a96"],
  single: "#2a78d6",
  created: "#2a78d6",
  completed: "#1baf7a",
  grid: "#e5e5e2",
  axis: "#898781",
};

const DARK = {
  status: ["#9ec5f4", "#6da7ec", "#3987e5", "#256abf", "#184f95"],
  priority: ["#d03b3b", "#ec835a", "#fab219", "#0ca30c", "#898781"],
  single: "#3987e5",
  created: "#3987e5",
  completed: "#199e70",
  grid: "#2c2c2a",
  axis: "#898781",
};

export function useChartTheme() {
  const { resolvedTheme } = useTheme();
  return resolvedTheme === "dark" ? DARK : LIGHT;
}
