import { HUD_DESIGN, type Severity } from "./design.js";
import type { HudSnapshot } from "./types.js";

type WarningTone = "yellow" | "red";
type Colorize = (value: string, tone: WarningTone | null) => string;

const IMPLICIT_QUOTA_LABELS = new Set(["5h", "7d", "1d"]);

function isFiniteNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

function warningTone(value: unknown, yellowAt: number, redAt: number): WarningTone | null {
  if (!isFiniteNumber(value)) return null;
  if (value >= redAt) return "red";
  if (value >= yellowAt) return "yellow";
  return null;
}

function severityRank(severity: Severity): number {
  return severity === "red" ? 2 : severity === "yellow" ? 1 : 0;
}

function worseSeverity(left: Severity, right: Severity): Severity {
  return severityRank(right) > severityRank(left) ? right : left;
}

function severityTone(severity: Severity): WarningTone | null {
  return severity === "plain" ? null : severity;
}

function toEpochSeconds(value: number | string | null | undefined): number | null {
  if (value == null || value === "") return null;
  const numeric = Number(value);
  if (Number.isFinite(numeric)) {
    return numeric < 10_000_000_000 ? numeric : numeric / 1_000;
  }
  const parsed = Date.parse(String(value));
  return Number.isFinite(parsed) ? parsed / 1_000 : null;
}

export function formatReset(
  value: number | string | null | undefined,
  includeWeekday = false,
): string {
  if (value == null || value === "") return "";
  const epoch = toEpochSeconds(value);
  if (epoch == null) return "";
  const date = new Date(epoch * 1_000);
  if (Number.isNaN(date.getTime())) return "";
  const hhmm = new Intl.DateTimeFormat("en-GB", {
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).format(date);
  if (!includeWeekday || date.toDateString() === new Date().toDateString()) return hhmm;
  const weekday = new Intl.DateTimeFormat("en-US", { weekday: "short" }).format(date);
  return `${weekday}${hhmm}`;
}

function groupByPool<T extends { group?: string }>(
  items: T[],
): Array<{ name: string; items: T[] }> {
  const groups: Array<{ name: string; items: T[] }> = [];
  for (const item of items) {
    const name = item.group || "";
    const current = groups.find((entry) => entry.name === name);
    if (current) current.items.push(item);
    else groups.push({ name, items: [item] });
  }
  return groups;
}

function windowSeverity(limit: HudSnapshot["limits"][number], now: number): Severity {
  let severity: Severity = warningTone(
    Math.floor(limit.percent),
    HUD_DESIGN.warning.quotaUsage.yellow,
    HUD_DESIGN.warning.quotaUsage.red,
  ) || "plain";

  // Absolute percentage alone misses a low-looking quota that is burning fast.
  // Project the window to reset, ignoring its noisy first 10%.
  const reset = toEpochSeconds(limit.resetAt);
  const windowSeconds = limit.windowSeconds;
  if (
    Math.floor(limit.percent) < HUD_DESIGN.quota.paceNoiseFloorUsage ||
    reset == null ||
    !windowSeconds
  ) return severity;
  const remaining = Math.max(1, Math.min(windowSeconds, reset - now));
  const elapsed = windowSeconds - remaining;
  if (elapsed < windowSeconds * HUD_DESIGN.quota.paceNoiseFloorFraction) return severity;
  const projected = Math.floor(limit.percent) * windowSeconds / elapsed;
  const pace: Severity = warningTone(
    projected,
    HUD_DESIGN.warning.quotaPace.yellow,
    HUD_DESIGN.warning.quotaPace.red,
  ) || "plain";
  return worseSeverity(severity, pace);
}

function quotaSeverity(snapshot: HudSnapshot, now = snapshot.observedAt): Severity {
  // Match the shell's binding-window rule exactly: floor displayed percentages,
  // let 5h win a tie, and apply pace only to that highest-used window.
  let binding = snapshot.limits[0];
  for (const limit of snapshot.limits) {
    if (!binding || Math.floor(limit.percent) > Math.floor(binding.percent)) {
      binding = limit;
    }
  }
  return binding ? windowSeverity(binding, now) : "plain";
}

export function renderQuota(snapshot: HudSnapshot, colorize: Colorize): string {
  const { limits } = snapshot;
  if (limits.some((limit) => Boolean(limit.group))) {
    const rendered = groupByPool(limits).map((group) => {
      const parts = group.items.map((limit) => colorize(
        `${Math.floor(limit.percent)}%`,
        severityTone(windowSeverity(limit, snapshot.observedAt)),
      ));
      return `${group.name}${parts.join("/")}`;
    });
    return `#${rendered.join(" ")}`;
  }
  if (limits.every((limit) => IMPLICIT_QUOTA_LABELS.has(limit.label))) {
    const text = `#${limits.map((limit) => `${Math.floor(limit.percent)}%`).join("/")}`;
    return colorize(text, severityTone(quotaSeverity(snapshot)));
  }
  // Each pool keeps its own warning color. A full API pool must not paint a
  // healthy Auto figure red, and the labels stay off the line.
  const parts = limits.map((limit) => colorize(
    `${Math.floor(limit.percent)}%`,
    warningTone(
      Math.floor(limit.percent),
      HUD_DESIGN.warning.quotaUsage.yellow,
      HUD_DESIGN.warning.quotaUsage.red,
    ),
  ));
  return `#${parts.join("/")}`;
}

export function renderResets(snapshot: HudSnapshot): string {
  const resets = snapshot.resets || [];
  if (!resets.length) return "";
  const formattedEntries = resets
    .map((reset) => ({
      group: reset.group,
      text: formatReset(reset.resetAt, reset.label === "7d"),
    }))
    .filter((entry) => Boolean(entry.text));
  if (!formattedEntries.length) return "";
  if (formattedEntries.some((entry) => Boolean(entry.group))) {
    const rendered = groupByPool(formattedEntries).map(
      (group) => `${group.name}${group.items.map((entry) => entry.text).join("/")}`,
    );
    return `↻${rendered.join(" ")}`;
  }
  return `↻${formattedEntries.map((entry) => entry.text).join("/")}`;
}
