import { shouldBlockCrawler } from "../traffic/bot-guard.ts";

function noAccountCredentials(cookie: string | null) {
  if (!cookie) return true;
  return cookie.split(";").every(part => {
    const equals = part.indexOf("=");
    if (equals < 1) return false;
    const name = part.slice(0, equals).trim();
    // Unusual/encoded names retain the framework's own cookie parser.
    return /^[A-Za-z0-9_.-]+$/.test(name) && name !== "hskkit_session" && name !== "hskkit_account";
  });
}

/** Session presence depends only on the two identity cookies. Other account
 * routes still require an entirely cookie-free request, including guest state.
 */
export function anonymousAccountResponse(request: Request): Response | undefined {
  if (shouldBlockCrawler(request.headers.get("user-agent"))) return;
  const cookie = request.headers.get("cookie");
  const path = new URL(request.url).pathname;
  if (request.method === "GET" && path === "/api/v1/account/session" && !request.headers.has("authorization") && noAccountCredentials(cookie)) {
    return Response.json({ account: null }, { headers: { "cache-control": "private, no-store" } });
  }
  if (cookie) return;
  if (request.method === "GET" && path === "/api/v1/account") {
    return Response.json({ account: null, connection: null, guest: { hasData: false, attempts: 0, learningSessions: 0, plannerVersions: 0, revision: 0 } }, { headers: { "cache-control": "private, no-store" } });
  }
  if (["GET", "POST"].includes(request.method) && path === "/api/v1/account/learning-rewards") {
    return Response.json({ error: "ACCOUNT_REQUIRED" }, { status: 401, headers: { "cache-control": "private, no-store" } });
  }
}
