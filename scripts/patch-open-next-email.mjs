import { readFile, writeFile } from "node:fs/promises";

const workerPath = new URL("../.open-next/worker.js", import.meta.url);
const marker = "/* hskkit-feedback-email-runtime */";
const injection = `${marker}\nimport { EmailMessage as HskkitEmailMessage } from "cloudflare:email";\nglobalThis.__hskkitEmailMessage = HskkitEmailMessage;\n`;
const handlerPath = new URL("../.open-next/server-functions/default/handler.mjs", import.meta.url);
const middlewareManifestLookup = "getMiddlewareManifest(){return this.minimalMode?null:require(this.middlewareManifestPath)}";
const middlewareManifestDisabled = "getMiddlewareManifest(){return null}";

const source = await readFile(workerPath, "utf8");
const deliveryMarker = "/* hskkit-public-document-fallback */";
if (!source.includes(deliveryMarker)) {
  const anchor = "async fetch(request, env, ctx) {";
  if (!source.includes(anchor)) throw new Error("Unexpected Worker template: document fallback insertion point missing");
  const delivery = `${deliveryMarker}\nimport { restorePublicDocumentRequest } from "../src/lib/runtime/public-page-delivery.ts";\n`;
  const fallback = `const restored = restorePublicDocumentRequest(request);
        if (restored instanceof Response) return restored;
        request = restored;`;
  await writeFile(workerPath, delivery + source.replace(anchor, `${anchor}\n        ${fallback}`));
}
const workerWithDelivery = await readFile(workerPath, "utf8");
const analyticsMarker = "/* hskkit-admin-analytics-rpc */";
if (!workerWithDelivery.includes(analyticsMarker)) {
  const rpc = `${analyticsMarker}\nimport { WorkerEntrypoint as HskkitAnalyticsEntrypoint } from "cloudflare:workers";\nimport { refreshBoundAnalytics } from "../src/lib/admin/analytics-runtime.ts";\nexport class AdminAnalyticsSync extends HskkitAnalyticsEntrypoint { async refresh(days) { return refreshBoundAnalytics(this.env, days); } }\n`;
  await writeFile(workerPath, rpc + workerWithDelivery);
}
if (!source.includes(marker)) {
  if (!source.includes("export default")) {
    throw new Error("Unexpected OpenNext worker output: default export not found.");
  }
  await writeFile(workerPath, `${injection}${await readFile(workerPath, "utf8")}`);
}

const costMarker = "/* hskkit-stateless-account-runtime */";
const costSource = await readFile(workerPath, "utf8");
if (!costSource.includes(costMarker)) {
  const anchor = "const url = new URL(request.url);";
  if (!costSource.includes(anchor)) throw new Error("Unexpected Worker template: account fast-path insertion point missing.");
  const prelude = `${costMarker}\nimport { anonymousAccountResponse } from "../src/lib/runtime/anonymous-account.ts";\n`;
  await writeFile(workerPath, prelude + costSource.replace(anchor, `const anonymousResponse = anonymousAccountResponse(request);\n            if (anonymousResponse) return anonymousResponse;\n            ${anchor}`));
}

const handler = await readFile(handlerPath, "utf8");
if (handler.includes(middlewareManifestLookup)) {
  await writeFile(handlerPath, handler.replaceAll(middlewareManifestLookup, middlewareManifestDisabled));
} else if (!handler.includes(middlewareManifestDisabled)
  && !/getMiddlewareManifest\(\)\s*\{\s*return null;?\s*\}/.test(handler)) {
  throw new Error("Unexpected OpenNext server output: middleware manifest lookup not found.");
}

// Reuse the generated NotFound component and current JS/CSS references verbatim.
// Keep this outside the full Next handler so invalid document requests stay cheap.
const wordMarker = "/* hskkit-word-not-found-runtime */";
const wordSource = await readFile(workerPath, "utf8");
const notFoundHtml = await readFile(new URL("../.next/server/app/_not-found.html", import.meta.url), "utf8");
if (!notFoundHtml.includes("Study item not found")) throw new Error("Missing built 404 template");
await writeFile(new URL("../.open-next/word-not-found-html.mjs", import.meta.url), `export default ${JSON.stringify(notFoundHtml)};\n`);
if (!wordSource.includes(wordMarker)) {
  const anchor = 'const { handler } = await import("./server-functions/default/handler.mjs");';
  if (!wordSource.includes(anchor)) throw new Error("Unexpected Worker template: Next import missing");
  const prelude = `${wordMarker}\nimport { missingWordResponse } from "../src/lib/runtime/word-not-found.ts";\nimport wordNotFoundHtml from "./word-not-found-html.mjs";\n`;
  await writeFile(workerPath, prelude + wordSource.replace(anchor, `const missingWord = missingWordResponse(request, wordNotFoundHtml);\n            if (missingWord) return missingWord;\n            ${anchor}`));
}

const studyMarker = "/* hskkit-anonymous-study-documents */";
const studySource = await readFile(workerPath, "utf8");
if (!studySource.includes(studyMarker)) {
  const anchor = "const reqOrResp = await middlewareHandler(request, env, ctx);";
  if (!studySource.includes(anchor)) throw new Error("Missing pre-middleware study document insertion point");
  const build = (await readFile(new URL("../.next/BUILD_ID", import.meta.url), "utf8")).trim();
  const prelude = `${studyMarker}\nimport { anonymousStudyDocument } from "../src/lib/runtime/anonymous-study-document.ts";\n`;
  const shortcut = `if (url.pathname.startsWith("/word/") || url.pathname === "/start" || url.pathname === "/dashboard") {
                const study = await anonymousStudyDocument(request, url, env.ASSETS, ${JSON.stringify(build)}, wordNotFoundHtml);
                if (study) return study;
            }
            `;
  await writeFile(workerPath, prelude + studySource.replace(anchor, shortcut + anchor));
}

// Run after the existing middleware and before importing the full Next handler.
// Cookie-bearing requests, special query forms and failures keep that handler.
const googleStartMarker = "/* hskkit-stateless-google-start-runtime */";
const googleStartSource = await readFile(workerPath, "utf8");
if (!googleStartSource.includes(googleStartMarker)) {
  const anchor = 'const { handler } = await import("./server-functions/default/handler.mjs");';
  if (!googleStartSource.includes(anchor)) throw new Error("Unexpected Worker template: Google start insertion point missing");
  const prelude = `${googleStartMarker}\nimport { anonymousGoogleStartResponse } from "../src/lib/runtime/google-start.ts";\n`;
  const shortcut = `if (url.pathname === "/api/v1/auth/google/start") {\n                const googleStart = await anonymousGoogleStartResponse(request, env);\n                if (googleStart) return googleStart;\n            }\n            `;
  await writeFile(workerPath, prelude + googleStartSource.replace(anchor, shortcut + anchor));
}

const documentMarker = "/* hskkit-built-public-documents */";
const documentSource = await readFile(workerPath, "utf8");
if (!documentSource.includes(documentMarker)) {
  const anchor = 'const { handler } = await import("./server-functions/default/handler.mjs");';
  if (!documentSource.includes(anchor)) throw new Error("Missing public document insertion point");
  const build = (await readFile(new URL("../.next/BUILD_ID", import.meta.url), "utf8")).trim();
  const prelude = `${documentMarker}\nimport { publicDocumentResponse } from "../src/lib/runtime/public-document-assets.ts";\n`;
  const shortcut = `const documentResponse = await publicDocumentResponse(request, env.ASSETS, ${JSON.stringify(build)});\n            if (documentResponse) return documentResponse;\n            `;
  await writeFile(workerPath, prelude + documentSource.replace(anchor, shortcut + anchor));
}

// Public blog responses reuse their original renderer/bytes. Current publication
// stamps gate every edge lookup; private and unusual requests retain Next.
const blogMarker = "/* hskkit-public-blog-response-cache */";
const blogSource = await readFile(workerPath, "utf8");
if (!blogSource.includes(blogMarker)) {
  const anchor = 'const { handler } = await import("./server-functions/default/handler.mjs");';
  if (!blogSource.includes(anchor)) throw new Error("Missing public blog cache insertion point");
  const build = (await readFile(new URL("../.next/BUILD_ID", import.meta.url), "utf8")).trim();
  const prelude = `${blogMarker}\nimport { publicBlogResponse } from "../src/lib/runtime/public-blog-response.ts";\n`;
  const shortcut = `const blogResponse = await publicBlogResponse(request, env, ${JSON.stringify(build)}, async () => {\n                const { handler: renderBlog } = await import("./server-functions/default/handler.mjs");\n                return renderBlog(reqOrResp, env, ctx, request.signal);\n            });\n            if (blogResponse) return blogResponse;\n            `;
  await writeFile(workerPath, prelude + blogSource.replace(anchor, shortcut + anchor));
}
