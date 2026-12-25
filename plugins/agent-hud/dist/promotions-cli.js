// ../../packages/provider/dist/io.js
import os from "node:os";
import path from "node:path";
var MAX_STDIN_BYTES = 256 * 1024;
var DEFAULT_SWEEP_INTERVAL_MS = 6 * 60 * 60 * 1e3;
var DEFAULT_STALE_LOCK_MS = 5 * 60 * 1e3;
var DEFAULT_TEMP_MAX_AGE_MS = 24 * 60 * 60 * 1e3;
function resolveBaseDir(env = process.env, home = os.homedir()) {
  return env.AGENT_HUD_DATA_DIR || path.join(home, ".agent-hud");
}
function safeText(value, max = 80) {
  if (typeof value !== "string")
    return "";
  return value.replace(/[\u0000-\u001f\u007f-\u009f\u001b]/g, " ").replace(/\s+/g, " ").trim().slice(0, max);
}

// ../../packages/provider/dist/promotions.js
import path3 from "node:path";

// ../../packages/provider/dist/promotions/remote.js
import fs from "node:fs";
import path2 from "node:path";

// ../../packages/provider/dist/promotions/bundled.js
var BUNDLED_PROMOTIONS = {
  "version": 1,
  "updated": "2026-12-25",
  "notes": `Shared promotional windows. Vendor campaigns appear in no host's status payload and change without notice, so they are maintained here by pull request instead of being hardcoded in the runtime. Clock times are UTC unless a window sets "timezone". DeepSeek's idle-hour pricing is permanent: Beijing weekdays (Monday to Friday) 09:00-12:00 and 14:00-18:00 are peak, and every other hour, weekends included, is idle at half price. Chinese statutory holidays are not modeled yet, so a holiday that falls on a weekday still reads as peak. The three idle-hour entries share "group": "deepseek-offpeak", so the countdown covers the whole continuous idle stretch instead of stopping at the end of whichever entry is open. Claude's Holiday 2026 promotion grants 2x usage on eligible paid subscriptions (including Claude Code, excluding API billing and non-first-party routes) from 2026-12-21 11:00 PT through 2027-01-03 16:00 PT; its three entries share "group": "claude-holiday-2026". Note that endpoint routing alone cannot distinguish ANTHROPIC_API_KEY pay-as-you-go from subscription OAuth on api.anthropic.com; API-key users can hide these IDs in ~/.agent-hud/config.json. See the README for the field reference.`,
  "promotions": [
    {
      "id": "deepseek-offpeak-overnight",
      "label": "50%",
      "group": "deepseek-offpeak",
      "endpoints": [
        "api.deepseek.com"
      ],
      "timezone": "Asia/Shanghai",
      "start": "18:00",
      "end": "09:00"
    },
    {
      "id": "deepseek-offpeak-weekday-noon",
      "label": "50%",
      "group": "deepseek-offpeak",
      "endpoints": [
        "api.deepseek.com"
      ],
      "timezone": "Asia/Shanghai",
      "days": [
        1,
        2,
        3,
        4,
        5
      ],
      "start": "12:00",
      "end": "14:00"
    },
    {
      "id": "deepseek-offpeak-weekend",
      "label": "50%",
      "group": "deepseek-offpeak",
      "endpoints": [
        "api.deepseek.com"
      ],
      "timezone": "Asia/Shanghai",
      "days": [
        0,
        6
      ],
      "start": "00:00",
      "end": "00:00"
    },
    {
      "id": "claude-holiday-2026-start",
      "label": "2x",
      "group": "claude-holiday-2026",
      "platforms": [
        "claude"
      ],
      "endpoints": [
        "api.anthropic.com"
      ],
      "timezone": "America/Los_Angeles",
      "from": "2026-12-21",
      "until": "2026-12-21",
      "start": "11:00",
      "end": "00:00"
    },
    {
      "id": "claude-holiday-2026-main",
      "label": "2x",
      "group": "claude-holiday-2026",
      "platforms": [
        "claude"
      ],
      "endpoints": [
        "api.anthropic.com"
      ],
      "timezone": "America/Los_Angeles",
      "from": "2026-12-22",
      "until": "2027-01-02",
      "start": "00:00",
      "end": "00:00"
    },
    {
      "id": "claude-holiday-2026-end",
      "label": "2x",
      "group": "claude-holiday-2026",
      "platforms": [
        "claude"
      ],
      "endpoints": [
        "api.anthropic.com"
      ],
      "timezone": "America/Los_Angeles",
      "from": "2027-01-03",
      "until": "2027-01-03",
      "start": "00:00",
      "end": "16:00"
    }
  ]
};

// ../../packages/provider/dist/promotions/remote.js
var CACHE_FILE_NAME = "promotions-cache.json";
var ATTEMPT_FILE_NAME = "promotions-attempt";
var CACHE_TTL_SECONDS = 6 * 60 * 60;
var CLOCK_SKEW_SECONDS = 5;
var MAX_DOCUMENT_BYTES = 64 * 1024;
var SHARED_PROMOTIONS_URL = "https://raw.githubusercontent.com/lbb00/a-hud/main/packages/provider/promotions.json";
function sharedPromotionsUrl(env = process.env) {
  return env.AGENT_HUD_PROMOTIONS_URL || SHARED_PROMOTIONS_URL;
}
function remoteFetchDisabled(env = process.env) {
  const value = String(env.AGENT_HUD_NO_REMOTE ?? "").trim().toLowerCase();
  return value === "1" || value === "true";
}
function sharedCachePath(env = process.env) {
  return path2.join(resolveBaseDir(env), CACHE_FILE_NAME);
}
function attemptPath(env) {
  return path2.join(resolveBaseDir(env), ATTEMPT_FILE_NAME);
}
function readSmallFile(filePath, maxBytes) {
  try {
    const stats = fs.statSync(filePath);
    if (!stats.isFile() || stats.size > maxBytes)
      return null;
    return fs.readFileSync(filePath, "utf8");
  } catch {
    return null;
  }
}
function readCachedSchedule(env) {
  try {
    const text = readSmallFile(sharedCachePath(env), MAX_DOCUMENT_BYTES);
    if (text == null)
      return null;
    const parsed = JSON.parse(text);
    if (!parsed || typeof parsed !== "object" || !parsed.document)
      return null;
    if (parsed.url !== sharedPromotionsUrl(env))
      return null;
    return {
      document: parsed.document,
      fetchedAt: typeof parsed.fetchedAt === "number" ? parsed.fetchedAt : null,
      source: typeof parsed.source === "string" ? parsed.source : null
    };
  } catch {
    return null;
  }
}
function documentUpdated(document) {
  const updated = document?.updated;
  return typeof updated === "string" ? updated : "";
}
function readSharedDocument(env = process.env) {
  const cached = readCachedSchedule(env);
  const bundledUpdated = documentUpdated(BUNDLED_PROMOTIONS);
  const cachedUpdated = cached ? documentUpdated(cached.document) : "";
  const supersededByPackage = Boolean(cachedUpdated) && Boolean(bundledUpdated) && bundledUpdated > cachedUpdated;
  if (cached && !supersededByPackage) {
    return {
      document: cached.document,
      origin: "remote",
      fetchedAt: cached.fetchedAt,
      source: cached.source
    };
  }
  return {
    document: BUNDLED_PROMOTIONS,
    origin: "bundled",
    fetchedAt: null,
    source: null
  };
}
function sharedCacheStale(env = process.env, now = Date.now() / 1e3) {
  if (remoteFetchDisabled(env))
    return false;
  const cacheAge = readCachedSchedule(env) ? mtimeSeconds(sharedCachePath(env)) : 0;
  const attemptAge = attemptForCurrentUrl(env) ? mtimeSeconds(attemptPath(env)) : 0;
  const age = now - Math.max(cacheAge, attemptAge);
  return !(age > -CLOCK_SKEW_SECONDS && age < CACHE_TTL_SECONDS);
}
function mtimeSeconds(filePath) {
  try {
    return fs.statSync(filePath).mtimeMs / 1e3;
  } catch {
    return 0;
  }
}
function attemptForCurrentUrl(env) {
  const text = readSmallFile(attemptPath(env), 4096);
  if (text == null)
    return false;
  const fields = text.trim().split(/\s+/);
  return fields.length === 2 && fields[1] === sharedPromotionsUrl(env);
}

// ../../packages/provider/dist/promotions/clock.js
var CLOCK_PATTERN = /^([01]\d|2[0-3]):([0-5]\d)$/;
var DEFAULT_ZONE = "UTC";
var SCAN_DAYS_BACK = 1;
var SCAN_DAYS_FORWARD = 8;
function clockMinutes(value) {
  if (typeof value !== "string")
    return null;
  const match = CLOCK_PATTERN.exec(value);
  return match ? Number(match[1]) * 60 + Number(match[2]) : null;
}
function knownZone(timeZone) {
  try {
    return new Intl.DateTimeFormat("en-US", { timeZone }).resolvedOptions().timeZone.length > 0;
  } catch {
    return false;
  }
}
function zonedParts(timeZone, epochSeconds) {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone,
    hourCycle: "h23",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit"
  }).formatToParts(new Date(epochSeconds * 1e3));
  const read = (type) => Number(parts.find((part) => part.type === type)?.value ?? "0");
  return {
    year: read("year"),
    month: read("month"),
    day: read("day"),
    hour: read("hour"),
    minute: read("minute"),
    second: read("second")
  };
}
function zoneOffsetSeconds(timeZone, epochSeconds) {
  const parts = zonedParts(timeZone, epochSeconds);
  const asUtc = Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute, parts.second) / 1e3;
  return asUtc - Math.floor(epochSeconds);
}
function zonedEpoch(timeZone, year, month, day, minutes) {
  const naive = Date.UTC(year, month - 1, day, 0, minutes) / 1e3;
  const first = naive - zoneOffsetSeconds(timeZone, naive);
  const second = naive - zoneOffsetSeconds(timeZone, first);
  if (second === first)
    return second;
  return zoneOffsetSeconds(timeZone, second) === zoneOffsetSeconds(timeZone, first) ? second : first;
}
function civilDateKey(year, month, day) {
  return `${String(year).padStart(4, "0")}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}
function windowBounds(window) {
  const startMinutes = clockMinutes(window.start);
  const endMinutes = clockMinutes(window.end);
  if (startMinutes == null || endMinutes == null)
    return null;
  return { zone: window.timezone || DEFAULT_ZONE, startMinutes, endMinutes };
}
function scanBase(zone, now) {
  const today = zonedParts(zone, now);
  return Date.UTC(today.year, today.month - 1, today.day);
}
function occurrenceOn(window, bounds, base, offset) {
  const civil = new Date(base + offset * 864e5);
  const year = civil.getUTCFullYear();
  const month = civil.getUTCMonth() + 1;
  const day = civil.getUTCDate();
  if (window.days && !window.days.includes(civil.getUTCDay()))
    return null;
  const key = civilDateKey(year, month, day);
  if (window.from && key < window.from)
    return null;
  if (window.until && key > window.until)
    return null;
  const startsAt = zonedEpoch(bounds.zone, year, month, day, bounds.startMinutes);
  const endsAt = bounds.endMinutes > bounds.startMinutes ? zonedEpoch(bounds.zone, year, month, day, bounds.endMinutes) : zonedEpoch(bounds.zone, year, month, day + 1, bounds.endMinutes);
  return { window, startsAt, endsAt };
}
function occurrencesFor(window, now) {
  const bounds = windowBounds(window);
  if (!bounds)
    return [];
  const base = scanBase(bounds.zone, now);
  const occurrences = [];
  for (let offset = -SCAN_DAYS_BACK; offset <= SCAN_DAYS_FORWARD; offset += 1) {
    const occurrence = occurrenceOn(window, bounds, base, offset);
    if (occurrence)
      occurrences.push(occurrence);
  }
  return occurrences;
}
var MAX_CHAIN_STEPS = 64;
function extendGroupRunEnd(windows, initialEnd) {
  let end = initialEnd;
  for (let step = 0; step < MAX_CHAIN_STEPS; step += 1) {
    let nextEnd = end;
    for (const window of windows) {
      const bounds = windowBounds(window);
      if (!bounds)
        continue;
      const base = scanBase(bounds.zone, end);
      for (const offset of [-1, 0]) {
        const occurrence = occurrenceOn(window, bounds, base, offset);
        if (!occurrence || occurrence.startsAt > end || occurrence.endsAt <= end) {
          continue;
        }
        if (bounds.startMinutes === bounds.endMinutes && !window.days) {
          const until = civilDate(window.until);
          if (!until)
            return null;
          const last = occurrenceOn(window, bounds, base, Math.round((until - base) / 864e5));
          if (last && last.endsAt > nextEnd)
            nextEnd = last.endsAt;
        } else if (occurrence.endsAt > nextEnd) {
          nextEnd = occurrence.endsAt;
        }
      }
    }
    if (nextEnd <= end)
      return end;
    end = nextEnd;
  }
  return end;
}
function runEnd(occurrences, active, now, options = {}) {
  let end = active.endsAt;
  for (const occurrence of occurrences) {
    if (occurrence.startsAt <= end && occurrence.endsAt > end)
      end = occurrence.endsAt;
  }
  if (options.horizon === false) {
    return options.groupWindows?.length ? extendGroupRunEnd(options.groupWindows, end) : end;
  }
  const bounds = windowBounds(active.window);
  if (!bounds)
    return end;
  const base = scanBase(bounds.zone, now);
  const beyond = occurrenceOn(active.window, bounds, base, SCAN_DAYS_FORWARD + 1);
  if (!beyond || beyond.startsAt > end)
    return end;
  const until = civilDate(active.window.until);
  if (!until)
    return null;
  const last = occurrenceOn(active.window, bounds, base, Math.round((until - base) / 864e5));
  return last ? last.endsAt : end;
}
function civilDate(value) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value ?? "");
  if (!match)
    return null;
  return Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
}

// ../../packages/provider/dist/promotions.js
var CONFIG_FILE_NAME = "config.json";
var DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
var WEEKDAY_NAMES = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"];
var MAX_WINDOWS = 64;
var MAX_ENDPOINT_LENGTH = 200;
var MAX_CONFIG_BYTES = 64 * 1024;
function resolveConfigPath(env = process.env) {
  return env.AGENT_HUD_CONFIG || path3.join(resolveBaseDir(env), CONFIG_FILE_NAME);
}
function normalizeDays(value) {
  if (!Array.isArray(value))
    return void 0;
  const days = value.map((entry) => {
    if (typeof entry === "number") {
      return Number.isInteger(entry) && entry >= 0 && entry <= 6 ? entry : -1;
    }
    if (typeof entry !== "string")
      return -1;
    return WEEKDAY_NAMES.indexOf(entry.slice(0, 3).toLowerCase());
  }).filter((day) => day >= 0);
  return days.length ? [...new Set(days)] : void 0;
}
function dateBound(value) {
  return typeof value === "string" && DATE_PATTERN.test(value) ? value : null;
}
function endpointHost(value) {
  const text = safeText(value, MAX_ENDPOINT_LENGTH + 1);
  if (!text || text.length > MAX_ENDPOINT_LENGTH)
    return "";
  try {
    const parsed = new URL(/^[a-z][a-z0-9+.-]*:\/\//iu.test(text) ? text : `https://${text}`);
    if (!["http:", "https:"].includes(parsed.protocol) || !parsed.hostname) {
      return "";
    }
    return parsed.hostname.toLowerCase().replace(/\.$/, "");
  } catch {
    return "";
  }
}
function normalizeWindow(value, index) {
  if (!value || typeof value !== "object")
    return null;
  const raw = value;
  if (raw.enabled === false)
    return null;
  if (clockMinutes(raw.start) == null || clockMinutes(raw.end) == null)
    return null;
  const window = {
    id: safeText(raw.id, 64) || `promotion-${index + 1}`,
    label: safeText(raw.label, 8),
    start: raw.start,
    end: raw.end
  };
  if (raw.timezone !== void 0) {
    const timezone = safeText(raw.timezone, 64);
    if (!timezone || !knownZone(timezone))
      return null;
    window.timezone = timezone;
  }
  if (raw.group !== void 0) {
    const group = safeText(raw.group, 64);
    if (!group)
      return null;
    window.group = group;
  }
  if (raw.platforms !== void 0) {
    if (!Array.isArray(raw.platforms))
      return null;
    const platforms = raw.platforms.map((entry) => safeText(entry, 16)).filter(Boolean);
    if (!platforms.length)
      return null;
    window.platforms = platforms;
  }
  if (raw.endpoints !== void 0) {
    if (!Array.isArray(raw.endpoints))
      return null;
    const endpoints = raw.endpoints.map(endpointHost).filter(Boolean);
    if (!endpoints.length)
      return null;
    window.endpoints = endpoints;
  }
  if (raw.models !== void 0) {
    if (!Array.isArray(raw.models))
      return null;
    const models = [...new Set(raw.models.map((entry) => safeText(entry, 64).toLowerCase()).filter(Boolean))];
    if (!models.length)
      return null;
    window.models = models;
  }
  if (raw.days !== void 0) {
    const days = normalizeDays(raw.days);
    if (!days)
      return null;
    window.days = days;
  }
  for (const field of ["from", "until"]) {
    if (raw[field] === void 0)
      continue;
    const bound = dateBound(raw[field]);
    if (!bound)
      return null;
    window[field] = bound;
  }
  return window;
}
function promotionEntries(document) {
  const list = Array.isArray(document) ? document : document?.promotions;
  if (!Array.isArray(list))
    return [];
  return list.slice(0, MAX_WINDOWS);
}
function windowsFromDocument(document) {
  return promotionEntries(document).map((entry, index) => normalizeWindow(entry, index)).filter((window) => window != null);
}
function switchedOffIds(document) {
  return promotionEntries(document).map((entry) => {
    const raw = entry && typeof entry === "object" ? entry : null;
    return raw?.enabled === false ? safeText(raw.id, 64) : "";
  }).filter(Boolean);
}
function readUserConfig(env) {
  const empty = { windows: [], shared: true, disabled: /* @__PURE__ */ new Set() };
  let parsed;
  try {
    const text = readSmallFile(resolveConfigPath(env), MAX_CONFIG_BYTES);
    if (text == null)
      return empty;
    parsed = JSON.parse(text);
  } catch {
    return empty;
  }
  const record = (Array.isArray(parsed) ? null : parsed) ?? {};
  const disabled = new Set(Array.isArray(record.disabled) ? record.disabled.map((id) => safeText(id, 64)).filter(Boolean) : []);
  for (const id of switchedOffIds(parsed))
    disabled.add(id);
  return {
    windows: windowsFromDocument(parsed),
    shared: record.shared !== false,
    disabled
  };
}
function promotionSources(env = process.env) {
  const config = readUserConfig(env);
  if (!config.shared) {
    return {
      local: config.windows,
      shared: [],
      sharedOrigin: "off",
      sharedFetchedAt: null,
      sharedSource: null,
      sharedStale: false
    };
  }
  const document = readSharedDocument(env);
  const localIds = new Set(config.windows.map((window) => window.id));
  return {
    local: config.windows,
    shared: windowsFromDocument(document.document).filter((window) => !config.disabled.has(window.id) && !localIds.has(window.id)),
    sharedOrigin: document.origin,
    sharedFetchedAt: document.fetchedAt,
    sharedSource: document.source,
    sharedStale: sharedCacheStale(env)
  };
}
function resolvePromotion(windows, options = {}) {
  const now = options.now ?? Math.floor(Date.now() / 1e3);
  const endpoint = endpointHost(options.endpoint);
  const model = safeText(options.model, 128).toLowerCase();
  const applicable = windows.filter((window) => (!window.platforms?.length || !options.platform || window.platforms.includes(options.platform)) && // An unstated platform is a caller that did not narrow the question; an
  // unstated endpoint or model is a caller that cannot tell which API or
  // model pool is billed, and scoped campaigns must not survive that.
  (!window.endpoints?.length || endpoint !== "" && window.endpoints.includes(endpoint)) && (!window.models?.length || model !== "" && window.models.some((pattern) => model.includes(pattern.toLowerCase()))));
  const occurrencesByWindow = /* @__PURE__ */ new Map();
  const byGroup = /* @__PURE__ */ new Map();
  const groupWindows = /* @__PURE__ */ new Map();
  for (const window of applicable) {
    const occurrences = occurrencesFor(window, now);
    occurrencesByWindow.set(window, occurrences);
    const key = window.group === void 0 ? window : `group:${window.group}`;
    const bucket = byGroup.get(key);
    if (bucket)
      bucket.push(...occurrences);
    else
      byGroup.set(key, [...occurrences]);
    const members = groupWindows.get(key);
    if (members)
      members.push(window);
    else
      groupWindows.set(key, [window]);
  }
  for (const bucket of byGroup.values()) {
    bucket.sort((left, right) => left.startsAt - right.startsAt);
  }
  let pending = null;
  for (const window of applicable) {
    const occurrences = occurrencesByWindow.get(window) ?? [];
    for (const occurrence of occurrences) {
      if (occurrence.startsAt <= now && now < occurrence.endsAt) {
        const key = window.group === void 0 ? window : `group:${window.group}`;
        const members = groupWindows.get(key) ?? [window];
        return {
          id: window.id,
          label: window.label,
          active: true,
          changesAt: runEnd(byGroup.get(key) ?? occurrences, occurrence, now, {
            horizon: members.length === 1,
            groupWindows: members.length > 1 ? members : void 0
          })
        };
      }
      if (occurrence.startsAt > now && (!pending || occurrence.startsAt < pending.startsAt)) {
        pending = occurrence;
      }
    }
  }
  if (!pending)
    return null;
  return {
    id: pending.window.id,
    label: pending.window.label,
    active: false,
    changesAt: pending.startsAt
  };
}

// src/promotions-cli.ts
function promotions(platform, endpoint, model) {
  const sources = promotionSources();
  const localZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  process.stdout.write(`config: ${resolveConfigPath()}
`);
  process.stdout.write(`cache: ${sharedCachePath()}
`);
  process.stdout.write(`local zone: ${localZone}
`);
  process.stdout.write(`shared: ${sharedSummary(sources)}
`);
  const normalizedEndpoint = endpoint === void 0 ? void 0 : endpointHost(endpoint);
  const endpointFilter = endpoint === void 0 ? "not provided (endpoint-scoped windows excluded)" : normalizedEndpoint || "invalid";
  const sanitizedModel = model === void 0 ? void 0 : safeText(model, 128);
  const modelFilter = sanitizedModel === void 0 ? "" : `; model ${sanitizedModel || "empty"}`;
  process.stdout.write(
    `filter: platform ${platform ?? "all"}; endpoint ${endpointFilter}${modelFilter}
`
  );
  const windows = [...sources.local, ...sources.shared];
  if (!windows.length) {
    process.stdout.write("windows: none configured\n");
  }
  for (const window of sources.local) describe(window, "local");
  for (const window of sources.shared) describe(window, "shared");
  const status = resolvePromotion(windows, { platform, endpoint, model });
  process.stdout.write(
    status === null ? "now: no window active or upcoming\n" : status.changesAt === null ? `now: ${status.id} active, no end date
` : `now: ${status.id} ${status.active ? "active until" : "starts"} ${localTime(status.changesAt)}
`
  );
}
function sharedSummary(sources) {
  if (sources.sharedOrigin === "off") return "off (disabled in config)";
  const frozen = remoteFetchDisabled();
  if (sources.sharedOrigin === "bundled") {
    return frozen ? "bundled copy (AGENT_HUD_NO_REMOTE is set)" : `bundled copy, not fetched yet from ${sharedPromotionsUrl()}`;
  }
  const fetched = sources.sharedFetchedAt ? localTime(sources.sharedFetchedAt) : "an unknown time";
  const refresh = frozen ? " (AGENT_HUD_NO_REMOTE is set, not refreshing)" : sources.sharedStale ? ", refresh due" : "";
  return `fetched ${fetched}${refresh} from ${sources.sharedSource ?? sharedPromotionsUrl()}`;
}
function describe(window, origin) {
  const scope = [
    window.timezone || "UTC",
    window.platforms?.join(",") || "all hosts",
    window.endpoints?.join(",") || "",
    window.models ? `models ${window.models.join(",")}` : "",
    window.group ? `group ${window.group}` : "",
    window.days ? `days ${window.days.join(",")}` : "",
    window.from || window.until ? `${window.from || "\u2026"}..${window.until || "\u2026"}` : ""
  ].filter(Boolean).join("  ");
  process.stdout.write(
    `  ${origin}  ${window.id}  ${window.label || "-"}  ${window.start}-${window.end}  ${scope}
`
  );
}
function localTime(epochSeconds) {
  return new Intl.DateTimeFormat("sv-SE", {
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    timeZoneName: "short"
  }).format(new Date(epochSeconds * 1e3));
}
export {
  promotions
};
//# sourceMappingURL=promotions-cli.js.map
