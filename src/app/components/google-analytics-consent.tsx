"use client";
import { useEffect } from "react";
import { consumeSignup, setGoogleAnalyticsConsent } from "@/lib/google-analytics";
export function GoogleAnalyticsConsent({allowed}:{allowed:boolean}) {
  useEffect(() => { setGoogleAnalyticsConsent(allowed); consumeSignup(allowed); }, [allowed]);
  return null;
}
