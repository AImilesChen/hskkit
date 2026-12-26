import { sitemapResponse } from "../site-map";

export const dynamic = "force-static";
export function GET() {
  return sitemapResponse("vocabulary");
}
