import type { CursorPlanUsage } from "./cursor-usage.js";
import type {
  AntigravityStatusInput,
  CursorStatusInput,
  HostSessionFacts,
  ProviderState,
  SessionStatus,
  UsageLimit,
  UsageReset,
} from "./types.js";

const FIVE_HOUR_SECONDS = 18_000;
const ONE_DAY_SECONDS = 86_400;
const SEVEN_DAY_SECONDS = 604_800;

function finite(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function statusModel(input: CursorStatusInput | AntigravityStatusInput): string {
  return typeof input.model === "object"
    ? String(input.model?.display_name || input.model?.id || "")
    : "";
}

function effortFromStatus(
  input: CursorStatusInput | AntigravityStatusInput,
): string {
  const model = (input.model || {}) as Record<string, unknown>;
  if (model.max_mode === true) return "max";
  const cursorSummary = typeof model.param_summary === "string"
    ? model.param_summary
    : "";
  const values = [
    cursorSummary,
    input.model?.effort,
    input.effort,
    input.reasoning_effort,
    statusModel(input).match(/\(([^()]*)\)\s*$/)?.[1],
  ];
  for (const value of values) {
    const text = typeof value === "string"
      ? value
      : typeof value === "object" && value
        ? value.level || value.effort || ""
        : "";
    const match = String(text).toLowerCase().match(
      /(?:effort|reasoning)\s*=\s*(low|medium|high|xhigh|max)|\b(low|medium|high|xhigh|max)\b/,
    );
    if (match) return match[1] || match[2] || "";
  }
  return "";
}

function statusCwd(input: CursorStatusInput | AntigravityStatusInput): string {
  return input.workspace?.current_dir || input.cwd || "";
}

function sharedFacts(
  platform: HostSessionFacts["platform"],
  input: CursorStatusInput | AntigravityStatusInput,
  state: ProviderState,
  observedAt: number,
): Omit<HostSessionFacts, "limits" | "resets" | "git" | "status" | "agents"> {
  const cwd = statusCwd(input) || state.cwd;
  return {
    platform,
    observedAt,
    model: statusModel(input) || state.model,
    cwd,
    context: finite(input.context_window?.used_percentage),
    contextSize: finite(input.context_window?.context_window_size),
    totalInput: finite(input.context_window?.total_input_tokens),
    turns: state.turns || 0,
    effort: effortFromStatus(input),
    tools: state.tools,
    plan: state.plan,
  };
}

function cursorPlanLimits(usage: CursorPlanUsage | null): UsageLimit[] {
  if (!usage) return [];
  const limits: UsageLimit[] = [];
  for (const [label, percent] of [
    ["auto", usage.autoPercent],
    ["api", usage.apiPercent],
  ] as const) {
    if (percent == null) continue;
    limits.push({ label, percent });
  }
  return limits;
}

/**
 * Cursor's live status payload carries context, not the account's Auto and
 * API pools. Those percents arrive from a cached account read. An empty cache
 * leaves the pools out; a missing pool is not reported as zero.
 */
export function normalizeCursorStatus(
  input: CursorStatusInput,
  state: ProviderState,
  observedAt = Math.floor(Date.now() / 1_000),
  usage: CursorPlanUsage | null = null,
): HostSessionFacts {
  return {
    ...sharedFacts("cursor", input, state, observedAt),
    limits: cursorPlanLimits(usage),
    resets: [],
    git: null,
    status: state.status,
    agents: state.agents,
  };
}

function antigravityStatus(
  input: AntigravityStatusInput,
  state: ProviderState,
): SessionStatus {
  if (input.tool_confirmation_pending) return "waiting";
  if ((finite(input.task_count) || 0) > 0) return "working";
  if (input.agent_state === "idle") return "idle";
  if (
    ["thinking", "working", "tool_use", "initializing", "authenticating"].includes(
      String(input.agent_state),
    )
  ) return "working";
  return state.status;
}

function antigravityQuotaPoolMeta(
  bucket: string,
  hasBothPools: boolean,
  isThirdPartyModel: boolean,
): { group?: string; groupOrder: number } {
  if (!hasBothPools) return { groupOrder: 0 };
  if (/^gemini-/i.test(bucket)) {
    return { group: "G", groupOrder: isThirdPartyModel ? 1 : 0 };
  }
  if (/^3p-/i.test(bucket)) {
    return { group: "C", groupOrder: isThirdPartyModel ? 0 : 1 };
  }
  return { groupOrder: 2 };
}

function antigravityQuotaWindow(bucket: string): {
  label: string;
  windowSeconds?: number;
  order: number;
} {
  if (/5h|five.?hour/i.test(bucket)) {
    return { label: "5h", windowSeconds: FIVE_HOUR_SECONDS, order: 0 };
  }
  if (/daily|one.?day|1d/i.test(bucket)) {
    return { label: "1d", windowSeconds: ONE_DAY_SECONDS, order: 1 };
  }
  if (/weekly|seven.?day|7d/i.test(bucket)) {
    return { label: "7d", windowSeconds: SEVEN_DAY_SECONDS, order: 2 };
  }
  return { label: bucket, order: 3 };
}

function validResetAt(
  resetTime: number | string | undefined,
  resetInSeconds: number | undefined,
  observedAt: number,
): number | string | undefined {
  if (resetTime != null && resetTime !== "") {
    const numeric = Number(resetTime);
    if (Number.isFinite(numeric)) {
      if (numeric > 0) return resetTime;
    } else {
      const parsed = Date.parse(String(resetTime));
      if (Number.isFinite(parsed) && parsed > 0) return resetTime;
    }
  }
  const delta = finite(resetInSeconds);
  if (delta != null && delta > 0) {
    return observedAt + delta;
  }
  return undefined;
}

function antigravityQuota(
  input: AntigravityStatusInput,
  model: string,
  observedAt: number,
): {
  limits: UsageLimit[];
  resets: UsageReset[];
} {
  const entries = Object.entries(input.quota || {});
  const hasBothPools = entries.some(([key]) => /^gemini-/i.test(key)) &&
    entries.some(([key]) => /^3p-/i.test(key));
  const isThirdPartyModel = /\b(claude|opus|sonnet|haiku|gpt|codex)\b|^o[134](?:-|\b)/i.test(model);
  const items: Array<{
    groupOrder: number;
    order: number;
    limit: UsageLimit;
    reset?: UsageReset;
  }> = [];
  for (const [bucket, value] of entries) {
    const remaining = finite(value?.remaining_fraction);
    if (remaining == null) continue;
    const { group, groupOrder } = antigravityQuotaPoolMeta(
      bucket,
      hasBothPools,
      isThirdPartyModel,
    );
    const { label, windowSeconds, order } = antigravityQuotaWindow(bucket);
    const resetAt = validResetAt(value.reset_time, value.reset_in_seconds, observedAt);
    items.push({
      groupOrder,
      order,
      limit: {
        label,
        percent: Math.max(0, Math.min(100, (1 - remaining) * 100)),
        ...(windowSeconds == null ? {} : { windowSeconds }),
        ...(resetAt == null ? {} : { resetAt }),
        ...(group == null ? {} : { group }),
      },
      ...(resetAt != null
        ? { reset: { label, resetAt, ...(group == null ? {} : { group }) } }
        : {}),
    });
  }
  items.sort((a, b) => a.groupOrder - b.groupOrder || a.order - b.order);
  return {
    limits: items.map((item) => item.limit),
    resets: items.flatMap((item) => (item.reset ? [item.reset] : [])),
  };
}

/**
 * Antigravity's live status payload is authoritative for lifecycle, quota and
 * VCS. Hooks contribute exact recent tool names without transcript scraping.
 */
export function normalizeAntigravityStatus(
  input: AntigravityStatusInput,
  state: ProviderState,
  observedAt = Math.floor(Date.now() / 1_000),
): HostSessionFacts {
  const model = statusModel(input) || state.model;
  const quota = antigravityQuota(input, model, observedAt);
  const taskCount = Math.max(0, Math.floor(finite(input.task_count) || 0));
  const agents = taskCount > 0 && !state.agents.some((agent) => agent.status === "running")
    ? [
        {
          id: "antigravity:tasks",
          type: taskCount === 1 ? "task" : `${taskCount} tasks`,
          status: "running" as const,
        },
        ...state.agents,
      ]
    : state.agents;
  return {
    ...sharedFacts("antigravity", input, state, observedAt),
    limits: quota.limits,
    resets: quota.resets,
    git: input.vcs?.branch
      ? {
          branch: input.vcs.branch,
          detached: false,
          dirty: input.vcs.dirty === true,
          ahead: 0,
          behind: 0,
        }
      : null,
    status: antigravityStatus(input, state),
    agents,
  };
}
