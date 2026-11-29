// default open-next.config.ts file created by @opennextjs/cloudflare
import { defineCloudflareConfig } from "@opennextjs/cloudflare";
import r2IncrementalCache from "@opennextjs/cloudflare/overrides/incremental-cache/r2-incremental-cache";
import { withRegionalCache } from "@opennextjs/cloudflare/overrides/incremental-cache/regional-cache";
import staticAssetsIncrementalCache from "@opennextjs/cloudflare/overrides/incremental-cache/static-assets-incremental-cache";
import { publicWordCache } from "./src/lib/runtime/public-word-cache";
import doQueue from "@opennextjs/cloudflare/overrides/queue/do-queue";
import queueCache from "@opennextjs/cloudflare/overrides/queue/queue-cache";

const config = defineCloudflareConfig({
	// Return cached public SSG/ISR responses before importing the full Next server.
	// Dynamic account/API routes and the media middleware retain their own checks.
	enableCacheInterception: true,
	routePreloadingBehavior: "none",
	// The default dummy queue throws when an ISR entry expires (production 500).
	// Deduplicate regeneration rather than starting it for every stale request.
	queue: queueCache(doQueue),
	incrementalCache: publicWordCache(staticAssetsIncrementalCache, withRegionalCache(r2IncrementalCache, {
		mode: "short-lived",
		bypassTagCacheOnCacheHit: false,
		shouldLazilyUpdateOnCacheHit: false,
	})),
});
config.buildCommand = "npm run build && node scripts/compact-public-word-manifest.cjs";
export default config;
