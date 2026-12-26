import { numberValue, reportWindow, type Provider, type Report, type ReportDays, type Totals, type QueryGroup, type OrganicLanding } from "./analytics-model.ts";

export type AnalyticsCredentials = {
  ADMIN_ANALYTICS_GOOGLE_SERVICE_ACCOUNT?: string;
  ADMIN_ANALYTICS_GOOGLE_REFRESH_TOKEN?: string;
  GOOGLE_CLIENT_ID?: string; GOOGLE_CLIENT_SECRET?: string;
  GOOGLE_REDIRECT_URI?: string;
  ADMIN_ANALYTICS_GSC_SITE?: string; ADMIN_ANALYTICS_GA4_PROPERTY_ID?: string;
};
export type JsonFetch = (url: string, init?: RequestInit) => Promise<Response>;

export function providerConfigured(provider: Provider, env: AnalyticsCredentials) {
  const google = Boolean(env.ADMIN_ANALYTICS_GOOGLE_SERVICE_ACCOUNT ||
    (env.ADMIN_ANALYTICS_GOOGLE_REFRESH_TOKEN && env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET));
  return google && (provider === "gsc" ? Boolean(env.ADMIN_ANALYTICS_GSC_SITE) : /^\d+$/.test(env.ADMIN_ANALYTICS_GA4_PROPERTY_ID || ""));
}

async function jsonRequest(url: string, init: RequestInit, fetcher: JsonFetch) {
  // Manual preserves the no-follow policy on the Workers runtime.
  const response = await fetcher(url, { ...init, signal: AbortSignal.timeout(8_000), redirect: "manual" });
  if (response.status >= 300 && response.status < 400) throw new Error("REPORT_PROVIDER_UNAVAILABLE");
  // Never expose provider error bodies, tokens or personal identifiers in errors/logs.
  if (!response.ok) {
    if (response.status === 403) {
      const details = await response.json().catch(() => null) as { error?: { details?: { reason?: string }[] } } | null;
      if (details?.error?.details?.some(detail => detail.reason === "SERVICE_DISABLED")) throw new Error("REPORT_API_DISABLED");
    }
    throw new Error(response.status === 401 || response.status === 403 ? "REPORT_ACCESS_DENIED" : "REPORT_PROVIDER_UNAVAILABLE");
  }
  return response.json();
}

const encode = (input: string | Uint8Array) => {
  const bytes = typeof input === "string" ? new TextEncoder().encode(input) : input;
  let binary = "";
  for (const value of bytes) binary += String.fromCharCode(value);
  return btoa(binary).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "");
};

export async function googleReportingToken(env: AnalyticsCredentials, fetcher: JsonFetch = fetch) {
  let body: URLSearchParams;
  if (env.ADMIN_ANALYTICS_GOOGLE_SERVICE_ACCOUNT) {
    const account = JSON.parse(env.ADMIN_ANALYTICS_GOOGLE_SERVICE_ACCOUNT) as { client_email: string; private_key: string };
    if (!account.client_email || !account.private_key) throw new Error("REPORT_CREDENTIALS_INVALID");
    const now = Math.floor(Date.now() / 1_000);
    const unsigned = `${encode(JSON.stringify({ alg: "RS256", typ: "JWT" }))}.${encode(JSON.stringify({
      iss: account.client_email, scope: "https://www.googleapis.com/auth/webmasters.readonly https://www.googleapis.com/auth/analytics.readonly",
      aud: "https://oauth2.googleapis.com/token", iat: now, exp: now + 3_600,
    }))}`;
    const pem = account.private_key.replace(/-----[^-]+-----/g, "").replace(/\s/g, "");
    const key = await crypto.subtle.importKey("pkcs8", Uint8Array.from(atob(pem), char => char.charCodeAt(0)), { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["sign"]);
    const signature = await crypto.subtle.sign("RSASSA-PKCS1-v1_5", key, new TextEncoder().encode(unsigned));
    body = new URLSearchParams({ grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer", assertion: `${unsigned}.${encode(new Uint8Array(signature))}` });
  } else {
    if (!env.ADMIN_ANALYTICS_GOOGLE_REFRESH_TOKEN || !env.GOOGLE_CLIENT_ID || !env.GOOGLE_CLIENT_SECRET) throw new Error("REPORT_NOT_CONFIGURED");
    body = new URLSearchParams({ grant_type: "refresh_token", refresh_token: env.ADMIN_ANALYTICS_GOOGLE_REFRESH_TOKEN, client_id: env.GOOGLE_CLIENT_ID, client_secret: env.GOOGLE_CLIENT_SECRET });
  }
  const data = await jsonRequest("https://oauth2.googleapis.com/token", { method: "POST", body }, fetcher) as { access_token?: string };
  if (!data.access_token) throw new Error("REPORT_CREDENTIALS_INVALID");
  return data.access_token;
}

type SearchRow = { keys?: string[]; clicks: number; impressions: number; ctr: number; position: number };
type SearchResponse = { rows?: SearchRow[] };
const searchTotals = (row?: SearchRow): Totals => ({ clicks: row ? numberValue(row.clicks) : 0, impressions: row ? numberValue(row.impressions) : 0, ctr: row ? numberValue(row.ctr) : 0, position: row && row.impressions > 0 ? numberValue(row.position) : null });

// Match the same classes in the API filters and in the page/query sample.
const sitePattern = "(^|\\s)site\\s*:";
const brandPattern = "hsk[\\s.-]*kit";
const siteOperator = new RegExp(sitePattern, "i");
const brand = new RegExp(brandPattern, "i");
export function queryGroup(query: string): QueryGroup {
  return siteOperator.test(query) ? "site" : brand.test(query) ? "brand" : "generic";
}

function publicPath(value = "") {
  if (!value.startsWith("/") && !/^https:\/\/(?:www\.)?hskkit\.com\//i.test(value)) return;
  try {
    const url = new URL(value, "https://hskkit.com");
    if (!["hskkit.com", "www.hskkit.com"].includes(url.hostname) || url.pathname.length > 180 ||
        /^\/(?:admin|api|account|checkout|login|auth|downloads?)(?:\/|$)/i.test(url.pathname)) return;
    return url.pathname;
  } catch { return; }
}

function opportunities(rows: SearchRow[]) {
  const pairs = rows.flatMap(row => {
    const query = row.keys?.[0]?.trim();
    const page = publicPath(row.keys?.[1]);
    if (!query || query.length > 100 || query.includes("@") || !page || queryGroup(query) !== "generic" ||
        ![row.clicks, row.impressions, row.position].every(Number.isFinite) || row.impressions < 20) return [];
    return [{ query, page, clicks: row.clicks, impressions: row.impressions, position: row.position }];
  }).sort((a,b) => b.impressions - a.impressions);
  return {
    lowCtr: pairs.filter(row => row.position <= 10 && row.clicks / row.impressions < .01).slice(0, 10),
    nearTop: pairs.filter(row => row.position > 10 && row.position <= 20).slice(0, 10),
  };
}

function declines(current: SearchRow[], previous: SearchRow[]) {
  // Absence from a top-N report does not imply zero impressions.
  const latest = new Map(current.map(row => [row.keys?.[0], row.impressions]));
  return previous.flatMap(row => {
    const page = publicPath(row.keys?.[0]);
    const after = latest.get(row.keys?.[0]);
    const before = row.impressions;
    return page && after != null && before >= 20 && after <= before * .5 ? [{ page, before, after }] : [];
  }).sort((a,b) => (b.before - b.after) - (a.before - a.after)).slice(0, 10);
}

export async function collectSearchConsole(site: string, token: string, days: ReportDays, now = new Date(), fetcher: JsonFetch = fetch): Promise<Report> {
  const window = reportWindow(days, now);
  const endpoint = `https://www.googleapis.com/webmasters/v3/sites/${encodeURIComponent(site)}/searchAnalytics/query`;
  const query = (startDate: string, endDate: string, dimensions: string[] = [], rowLimit = 100, group?: QueryGroup) => jsonRequest(endpoint, {
    method: "POST", headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify({ startDate, endDate, dimensions, rowLimit, type: "web", dataState: "final",
      ...(group && { dimensionFilterGroups: [{ filters: [
        { dimension: "query", operator: group === "site" ? "includingRegex" : "excludingRegex", expression: "(?i)" + sitePattern },
        ...(group === "site" ? [] : [{ dimension: "query", operator: group === "brand" ? "includingRegex" : "excludingRegex", expression: "(?i)" + brandPattern }]),
      ] }] }) }),
  }, fetcher) as Promise<SearchResponse>;
  // Property totals are queried separately: anonymized queries and top-row truncation
  // make summing the keyword/page tables an incorrect way to calculate totals.
  const segment = (group: QueryGroup) => query(window.start, window.end, [], 1, group)
    .then(data => searchTotals(data.rows?.[0])).catch(() => undefined);
  const [current, previous, daily, keywords, pages, pairs, priorPages, generic, brandTotals, siteTotals] = await Promise.all([
    query(window.start, window.end), query(window.previousStart, window.previousEnd),
    query(window.start, window.end, ["date"]), query(window.start, window.end, ["query"], 10), query(window.start, window.end, ["page"], 500),
    query(window.start, window.end, ["query", "page"], 1000).then(data => opportunities(data.rows ?? [])).catch(() => undefined),
    query(window.previousStart, window.previousEnd, ["page"], 500).catch(() => undefined),
    segment("generic"), segment("brand"), segment("site"),
  ]);
  return {
    opportunities: pairs, segments: { generic, brand: brandTotals, site: siteTotals },
    declines: priorPages && declines(pages.rows || [], priorPages.rows || []),
    provider: "gsc", days, ...window, timezone: "America/Los_Angeles",
    totals: searchTotals(current.rows?.[0]), previous: searchTotals(previous.rows?.[0]),
    trend: (daily.rows || []).map(row => ({ date: row.keys?.[0] || "", value: numberValue(row.clicks) })).sort((a, b) => a.date.localeCompare(b.date)),
    keywords: (keywords.rows || []).map(row => ({ label: (row.keys?.[0] || "").slice(0, 120), value: numberValue(row.clicks), secondary: numberValue(row.impressions) })),
    pages: (pages.rows || []).slice(0, 10).map(row => ({ label: (row.keys?.[0] || "").split(/[?#]/)[0].slice(0, 240), value: numberValue(row.clicks), secondary: numberValue(row.impressions) })),
  };
}

type GaResponse = { rowCount?: number; rows?: { dimensionValues?: { value: string }[]; metricValues: { value: string }[] }[]; metadata?: { timeZone?: string; subjectToThresholding?: boolean } };
const gaMetrics = ["activeUsers", "sessions", "screenPageViews"];
const gaTotals = (report: GaResponse): Totals => Object.fromEntries(gaMetrics.map((metric, index) => [metric, numberValue(report.rows?.[0]?.metricValues[index]?.value || 0)]));

const learningEvents = ["word_practice_answered", "save_word", "add_to_today", "add_to_review", "placement_test_complete", "skills_check_complete", "practice_test_complete", "level_test_complete", "worksheet_generate", "tone_training_complete", "reading_story_complete"];
const eventColumns = new Map<string, Exclude<keyof OrganicLanding, "sessions" | "page">>([
  ...learningEvents.map(name => [name, "learning"] as const),
  ["blog_learning_action", "referrals"], ["sign_up", "registrations"],
  ["begin_checkout", "checkouts"], ["store_payment_confirmed", "payments"],
]);
const events = Array.from(eventColumns.keys());
const channel = { filter: { fieldName: "sessionDefaultChannelGroup", stringFilter: { matchType: "EXACT", value: "Organic Search" } } };
const eventFilter = { andGroup: { expressions: [channel, { filter: { fieldName: "eventName", inListFilter: { values: events } } }] } };

function organicRows(traffic: GaResponse, actions?: GaResponse): Report["organic"] {
  const pages = new Map<string, OrganicLanding>();
  for (const row of traffic.rows ?? []) {
    const page = publicPath(row.dimensionValues?.[0]?.value);
    if (!page) continue;
    const entry = pages.get(page) ?? { page, sessions: 0, referrals: 0, learning: 0, registrations: 0, checkouts: 0, payments: 0 };
    entry.sessions += numberValue(row.metricValues[0].value);
    pages.set(page, entry);
  }
  for (const row of actions?.rows ?? []) {
    const page = publicPath(row.dimensionValues?.[0]?.value);
    const name = row.dimensionValues?.[1]?.value;
    const entry = page && pages.get(page);
    const key = name && eventColumns.get(name);
    if (!entry || !key) continue;
    entry[key] += numberValue(row.metricValues[0].value);
  }
  return { rows: Array.from(pages.values()).slice(0, 20), eventsAvailable: !!actions,
    limited: !!(traffic.metadata?.subjectToThresholding || actions?.metadata?.subjectToThresholding || (actions?.rowCount ?? 0) > 1000) };
}

export async function collectGa4(property: string, token: string, days: ReportDays, now = new Date(), fetcher: JsonFetch = fetch): Promise<Report> {
  if (!/^\d+$/.test(property)) throw new Error("REPORT_CREDENTIALS_INVALID");
  const window = reportWindow(days, now, 2);
  const endpoint = `https://analyticsdata.googleapis.com/v1beta/properties/${property}:runReport`;
  const query = (startDate: string, endDate: string, metrics: string[], dimensions: string[] = [], organic = false, limit = 100) => jsonRequest(endpoint, {
    method: "POST", headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify({ dateRanges: [{ startDate, endDate }], metrics: metrics.map(name => ({ name })), dimensions: dimensions.map(name => ({ name })),
      limit, ...(dimensions.length ? { orderBys: dimensions[0] === "date" ? [{ dimension: { dimensionName: "date" } }] : [{ metric: { metricName: metrics[0] }, desc: true }] } : {}),
      ...(organic ? { dimensionFilter: dimensions.includes("eventName") ? eventFilter : channel } : {}),
    }),
  }, fetcher) as Promise<GaResponse>;
  const breakdown = Promise.all([
    query(window.start, window.end, ["sessions"], ["landingPage"], true, 30),
    query(window.start, window.end, ["eventCount"], ["landingPage", "eventName"], true, 1000).catch(() => undefined),
  ]).then(([traffic, actions]) => organicRows(traffic, actions)).catch(() => undefined);
  const [current, previous, organic, oldOrganic, daily, pages, landings] = await Promise.all([
    query(window.start, window.end, gaMetrics), query(window.previousStart, window.previousEnd, gaMetrics),
    query(window.start, window.end, ["sessions"], [], true), query(window.previousStart, window.previousEnd, ["sessions"], [], true),
    query(window.start, window.end, ["sessions"], ["date"]), query(window.start, window.end, ["sessions"], ["landingPage"], false, 10), breakdown,
  ]);
  return {
    organic: landings,
    provider: "ga4", days, ...window, timezone: current.metadata?.timeZone || "Property timezone",
    totals: { ...gaTotals(current), organicSessions: numberValue(organic.rows?.[0]?.metricValues[0]?.value || 0) },
    previous: { ...gaTotals(previous), organicSessions: numberValue(oldOrganic.rows?.[0]?.metricValues[0]?.value || 0) },
    trend: (daily.rows || []).map(row => ({ date: (row.dimensionValues?.[0]?.value || "").replace(/^(\d{4})(\d{2})(\d{2})$/, "$1-$2-$3"), value: numberValue(row.metricValues[0]?.value || 0) })),
    keywords: [], pages: (pages.rows || []).map(row => ({ label: publicPath(row.dimensionValues?.[0]?.value) || "(not set)", value: numberValue(row.metricValues[0]?.value || 0) })),
  };
}
