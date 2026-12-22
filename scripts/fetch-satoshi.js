// Fonts-Self-Host-1 (22 Dec 2026). Satoshi, the heading font, is served from our own site but never
// committed: the ITF Free Font License v2.0 allows self-hosting on our own pages and forbids putting
// the file in a repository. So each build fetches the official file from Fontshare, once, and
// eleventy.config.js runs this before anything is copied. Visitors never contact Fontshare.
//
// The build takes only the exact official file (SHA-256 below, the same one refueler-share pins in
// bin/ship-app.sh), unmodified: the licence also forbids subsetting or converting it. Any other
// answer stops the build, and Cloudflare Pages keeps serving the last good site.
//
// If Fontshare moves the file: open https://api.fontshare.com/v2/css?f[]=satoshi@1 and copy the new
// .woff2 address, or put Fonts/WEB/fonts/Satoshi-Variable.woff2 from Fontshare's zip at FILE.
const crypto = require("crypto");
const fs = require("fs");
const path = require("path");

const URL_ = "https://cdn.fontshare.com/wf/NWBQYJIM7GCZ5XWD7D26ARB3VDY55ZRT/K63EV2KZIGKLE7RANQ2U42S6SVHU5RJ7/X6XYTKIVDUW7GZTZPZNN4EUM5KH54KHF.woff2";
const SHA256 = "e739aff9b4d02c264341d6d4872edcda28e79373aeda936f659566a1cd3eb47f";
const FILE = path.join(__dirname, "..", "src", "assets", "fonts", "Satoshi-Variable.woff2");
const TRIES = 3;

const sha256 = (buf) => crypto.createHash("sha256").update(buf).digest("hex");
const isOfficial = () => fs.existsSync(FILE) && sha256(fs.readFileSync(FILE)) === SHA256;

async function fetchSatoshi() {
  if (isOfficial()) return;
  // CI only: builds without the font, so a Fontshare outage can't fail a test run.
  if (process.env.SATOSHI_SKIP === "1") {
    console.warn("[fonts] SATOSHI_SKIP=1: building without Satoshi (CI only, never a deploy)");
    return;
  }
  let last;
  for (let i = 1; i <= TRIES; i++) {
    try {
      const res = await fetch(URL_, { signal: AbortSignal.timeout(20000) });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const buf = Buffer.from(await res.arrayBuffer());
      const got = sha256(buf);
      if (got !== SHA256) throw new Error(`not the official file (SHA-256 ${got})`);
      fs.writeFileSync(FILE, buf);
      console.log(`[fonts] Satoshi fetched from Fontshare, ${buf.length} bytes, hash checked`);
      return;
    } catch (e) {
      last = e;
      if (i < TRIES) await new Promise((r) => setTimeout(r, 2000 * i));
    }
  }
  throw new Error(`Satoshi could not be fetched, so this build stops: ${last.message}. See scripts/fetch-satoshi.js`);
}

module.exports = { fetchSatoshi, isOfficial, SHA256 };
