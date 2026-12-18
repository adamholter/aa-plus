// Uploads store/dist/aa-plus-<version>.zip (from `node store/package.mjs`) to the Chrome Web Store and submits it for
// review; the store publishes it once approved.
//   node store/publish.mjs            upload and submit the manifest's version
//   node store/publish.mjs --status   show what is published and what is in review
// Credentials come from the macOS keychain entry "aa-plus-cws-client" (JSON: id, secret, refresh_token): an OAuth
// desktop client in Adam's Google Cloud project aa-plus-store-626846 with only the chromewebstore scope. Nothing secret
// is in this repo. The consent screen is in testing, so the refresh token lasts 7 days: renewing it is in store/listing.md.
// The listing's description and images are edited in the developer console, not here.
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const PUBLISHER = "f00b5e6e-9c0a-44f1-9e14-a6f5b8de3812", ITEM = "fhbfiaogiefochmlpcchdepheecbanip";
const API = `https://chromewebstore.googleapis.com/v2/publishers/${PUBLISHER}/items/${ITEM}`;
const UPLOAD = `https://chromewebstore.googleapis.com/upload/v2/publishers/${PUBLISHER}/items/${ITEM}:upload`;
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

const client = JSON.parse(execFileSync("security", ["find-generic-password", "-s", "aa-plus-cws-client", "-w"]).toString());
const token = await (await fetch("https://oauth2.googleapis.com/token", { method: "POST", body: new URLSearchParams({ client_id: client.id, client_secret: client.secret, refresh_token: client.refresh_token, grant_type: "refresh_token" }) })).json();
if (!token.access_token) throw new Error(`no access token (${token.error}: ${token.error_description}); the refresh token may have expired, see store/listing.md`);
const auth = { Authorization: `Bearer ${token.access_token}` };
const call = async (url, init = {}) => {
  const res = await fetch(url, { ...init, headers: { ...auth, ...init.headers } });
  const body = await res.text();
  if (!res.ok) throw new Error(`${res.status} ${url.split("/items/")[1] ?? url}: ${body.slice(0, 500)}`);
  return body ? JSON.parse(body) : {};
};
const status = async () => {
  const s = await call(`${API}:fetchStatus`);
  const line = (r) => r ? `${r.state} ${(r.distributionChannels ?? []).map((c) => c.crxVersion).join(", ")}` : "none";
  return `published: ${line(s.publishedItemRevisionStatus)} · in review: ${line(s.submittedItemRevisionStatus)}${s.lastAsyncUploadState ? ` · last upload: ${s.lastAsyncUploadState}` : ""}`;
};

if (process.argv.includes("--status")) { console.log(await status()); process.exit(0); }

const { version } = JSON.parse(readFileSync(path.join(root, "manifest.json"), "utf8"));
const zip = readFileSync(path.join(root, "store/dist", `aa-plus-${version}.zip`));
let up = await call(UPLOAD, { method: "POST", headers: { "Content-Type": "application/zip" }, body: zip });
for (let i = 0; up.uploadState === "IN_PROGRESS" && i < 30; i++) {
  await new Promise((r) => setTimeout(r, 5000));
  const s = await call(`${API}:fetchStatus`);
  up = { ...up, uploadState: s.lastAsyncUploadState ?? up.uploadState };
}
if (up.uploadState !== "SUCCEEDED") throw new Error(`upload ${up.uploadState}: ${JSON.stringify(up).slice(0, 500)}`);
if (up.crxVersion && up.crxVersion !== version) throw new Error(`the store read version ${up.crxVersion}, the manifest says ${version}`);
console.log(`uploaded ${version}`);
const pub = await call(`${API}:publish`, { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" });
console.log(`submitted: ${pub.state ?? JSON.stringify(pub)}`);
console.log(await status());
