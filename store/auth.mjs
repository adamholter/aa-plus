// Renews the refresh token store/publish.mjs uses (the OAuth consent screen is in testing, so a token lasts 7 days).
//   node store/auth.mjs url               writes the consent URL to store/dist/auth-url.txt (and a PKCE verifier beside it)
//   node store/auth.mjs exchange <code>   trades the code from the redirect for a refresh token, kept in the keychain
// Open the URL in a browser signed in to the account that owns the item, approve, and take `code` from the address it
// lands on (http://127.0.0.1:8765/?code=...; nothing needs to listen there). The client id and secret are read from,
// and the token written to, the keychain entry "aa-plus-cws-client". store/dist is git-ignored.
import { execFileSync } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const dist = path.join(path.dirname(fileURLToPath(import.meta.url)), "dist"), verifier = path.join(dist, "auth-pkce.txt"), urlFile = path.join(dist, "auth-url.txt");
const REDIRECT = "http://127.0.0.1:8765";
const client = JSON.parse(execFileSync("security", ["find-generic-password", "-s", "aa-plus-cws-client", "-w"]).toString());
const [cmd, code] = process.argv.slice(2);
if (cmd === "url") {
  mkdirSync(dist, { recursive: true });
  const v = randomBytes(48).toString("base64url");
  writeFileSync(verifier, v, { mode: 0o600 });
  const q = new URLSearchParams({ client_id: client.id, redirect_uri: REDIRECT, response_type: "code", scope: "https://www.googleapis.com/auth/chromewebstore", access_type: "offline", prompt: "consent", code_challenge: createHash("sha256").update(v).digest("base64url"), code_challenge_method: "S256" });
  writeFileSync(urlFile, `https://accounts.google.com/o/oauth2/v2/auth?${q}\n`, { mode: 0o600 });
  console.log(urlFile);
} else if (cmd === "exchange" && code) {
  const r = await (await fetch("https://oauth2.googleapis.com/token", { method: "POST", body: new URLSearchParams({ code, client_id: client.id, client_secret: client.secret, redirect_uri: REDIRECT, grant_type: "authorization_code", code_verifier: readFileSync(verifier, "utf8") }) })).json();
  if (!r.refresh_token) throw new Error(`no refresh token: ${r.error} ${r.error_description ?? ""}`);
  execFileSync("security", ["add-generic-password", "-U", "-s", "aa-plus-cws-client", "-a", "adamholter", "-w", JSON.stringify({ ...client, refresh_token: r.refresh_token })]);
  rmSync(verifier, { force: true }); rmSync(urlFile, { force: true });
  console.log(`refresh token saved; it lasts ${Math.round((r.refresh_token_expires_in ?? 604800) / 86400)} days`);
} else {
  console.log("node store/auth.mjs url | exchange <code>");
}
