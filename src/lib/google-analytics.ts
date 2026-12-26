import { readCookiePreferences } from "./cookie-consent.ts";
export const MEASUREMENT_ID = "G-W19896DKRJ";
const DISABLE_KEY = `ga-disable-${MEASUREMENT_ID}` as const;
type AnalyticsWindow = Window & { dataLayer?:unknown[];gtag?:(...args:unknown[])=>void;[DISABLE_KEY]?:boolean };
export function setGoogleAnalyticsConsent(allowed: boolean) {
  const target = window as AnalyticsWindow;
  target[DISABLE_KEY] = !allowed;
  if (!allowed) {
    target.gtag?.("consent", "update", {analytics_storage:"denied"});
    for (const item of document.cookie.split(";")) {
      const name = item.split("=",1)[0].trim();
      if (name !== "_ga" && !name.startsWith("_ga_")) continue;
      for (const domain of ["",`; domain=${location.hostname}`,`; domain=.${location.hostname}`]) document.cookie = `${name}=; Max-Age=0; path=/${domain}; SameSite=Lax`;
    }
    return;
  }
  if (target.gtag) {
    target.gtag("consent", "update", {analytics_storage:"granted"});
    if (document.querySelector("script[data-hskkit-ga4]")) return;
  }
  target.dataLayer ||= [];
  target.gtag = function () {
    // Google expects IArguments commands rather than plain arrays.
    // eslint-disable-next-line prefer-rest-params
    target.dataLayer?.push(arguments);
  };
  target.gtag("consent", "default", {analytics_storage:"granted",ad_storage:"denied",ad_user_data:"denied",ad_personalization:"denied"});
  target.gtag("js", new Date());
  const sensitive = /^(?:\/checkout|\/account|\/login|\/auth)(?:\/|$)/.test(location.pathname);
  target.gtag("config", MEASUREMENT_ID, sensitive ? safePage() : {});
  const script = document.createElement("script");
  script.async = true;
  script.src = `https://www.googletagmanager.com/gtag/js?id=${MEASUREMENT_ID}`;
  script.setAttribute("data-hskkit-ga4", "");
  document.head.appendChild(script);
}

type Conversion = "word_practice_answered" | "save_word" | "add_to_today" | "add_to_review" | "sign_up" | "begin_checkout" | "store_payment_confirmed";

function safePage() {
  return { page_location: location.origin + location.pathname, page_referrer: document.referrer?.split(/[?#]/)[0] || "" };
}

function allowedTracker() {
  const target = window as AnalyticsWindow;
  return target[DISABLE_KEY] === false && readCookiePreferences(window.localStorage).ga4 === true ? target.gtag : undefined;
}

export function trackConversion(event: Conversion) {
  try {
    const send = allowedTracker();
    if (!send) return false;
    send("event", event, safePage());
    return true;
  } catch { return false; } // Measurement cannot block learning or checkout.
}

export function consumeSignup(allowed: boolean) {
  try {
    const name = "__Host-hskkit_registration";
    if (!document.cookie.split(";").some(item => item.trim() === name + "=1")) return;
    document.cookie = name + "=; Max-Age=0; Path=/; Secure; SameSite=Lax";
    if (allowed) trackConversion("sign_up");
  } catch { /* Storage blocked. */ }
}

export async function recordStorePayment(sessionId: string, order: { order_status: string; order_id: string }) {
  try {
    if (order.order_status !== "paid" || !order.order_id || !sessionId.startsWith("cs_live_") || !allowedTracker()) return;
    // Never send the order or checkout ID. Bound local replay protection.
    const hash = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(order.order_id));
    const key = "hskkit.ga4.receipts";
    const receipt = Array.from(new Uint8Array(hash, 0, 12)).join("-");
    const seen = (window.localStorage.getItem(key) || "").split(",").filter(Boolean);
    if (!seen.includes(receipt) && trackConversion("store_payment_confirmed")) {
      window.localStorage.setItem(key, [...seen.slice(-31), receipt].join(","));
    }
  } catch { /* Missing secure storage must not affect delivery. */ }
}
