// Fonts-Self-Host-1 (22 Dec 2026): fails if the built site could ask anyone else for a font.
// Run after a build: npm run check:fonts. CI runs it on every push and pull request.
const { execFileSync } = require("child_process");
const fs = require("fs");
const path = require("path");
const { isOfficial } = require("./fetch-satoshi.js");

const ROOT = path.join(__dirname, "..");
const SITE = path.resolve(process.argv[2] || path.join(ROOT, "_site"));
const FONT_HOSTS = /fonts\.googleapis\.com|fonts\.gstatic\.com|fontshare\.com|fonts\.bunny\.net|use\.typekit\.net|fonts\.adobe\.com|use\.fontawesome\.com|rsms\.me/i;
// The one stylesheet from elsewhere: Mapbox GL on /merchant/, pinned with SRI. It loads no fonts.
const STYLES_ALLOWED = ["https://api.mapbox.com/mapbox-gl-js/v3.3.0/mapbox-gl.css"];
const problems = [];

if (!fs.existsSync(SITE)) {
  console.error(`check-fonts: ${SITE} is missing, build first`);
  process.exit(1);
}
const walk = (dir) => fs.readdirSync(dir, { withFileTypes: true })
  .flatMap((f) => (f.isDirectory() ? walk(path.join(dir, f.name)) : [path.join(dir, f.name)]));

// 1. Built pages, styles and scripts: no outside font host, stylesheet, @import or @font-face file.
let faces = 0;
const files = walk(SITE).filter((f) => /\.(html|css|js|svg)$/.test(f));
for (const file of files) {
  const name = path.relative(SITE, file);
  const text = fs.readFileSync(file, "utf8");
  const host = text.match(FONT_HOSTS);
  if (host) problems.push(`${name}: names an outside font host (${host[0]})`);
  if (/\.js$/.test(file)) continue;
  for (const [tag] of text.matchAll(/<link\b[^>]*>/gi)) {
    const href = (tag.match(/\bhref\s*=\s*["']?([^"'\s>]+)/i) || [])[1] || "";
    if (/^(https?:)?\/\//i.test(href) && /\brel\s*=\s*["']?[^"'>]*\bstylesheet\b|\bas\s*=\s*["']?(font|style)\b/i.test(tag) && !STYLES_ALLOWED.includes(href)) {
      problems.push(`${name}: loads a style or font from ${href}`);
    }
  }
  for (const [, url] of text.matchAll(/@import\s+(?:url\(\s*)?["']?([^"')\s;]+)/gi)) {
    if (/^(https?:)?\/\//i.test(url)) problems.push(`${name}: @import from ${url}`);
  }
  for (const [block] of text.matchAll(/@font-face\s*{[^}]*}/gi)) {
    faces++;
    for (const [, url] of block.matchAll(/url\(\s*["']?([^"')\s]+)/gi)) {
      if (!url.startsWith("/assets/fonts/")) problems.push(`${name}: @font-face file outside /assets/fonts/: ${url.slice(0, 80)}`);
      else if (!fs.existsSync(path.join(SITE, url)) && !(process.env.SATOSHI_SKIP === "1" && url.endsWith("/Satoshi-Variable.woff2"))) problems.push(`${name}: font file missing: ${url}`);
    }
  }
}
if (faces === 0) problems.push("no @font-face rule found: is fonts.css still built?");

// 2. The CSP: /* sets it for every page, and a rule that removes it must set it again.
const rules = [];
for (const line of fs.readFileSync(path.join(SITE, "_headers"), "utf8").split("\n")) {
  if (/^\s*(#|$)/.test(line)) continue;
  if (/^\S/.test(line)) rules.push({ path: line.trim(), lines: [] });
  else if (rules.length) rules[rules.length - 1].lines.push(line.trim());
}
const cspOf = (r) => r.lines.filter((l) => /^Content-Security-Policy:/i.test(l)).join(" ");
const strict = (csp) => /font-src 'self'(;|$)/.test(csp) && /style-src 'self' 'unsafe-inline'( https:\/\/api\.mapbox\.com)?(;|$)/.test(csp);
if (!rules[0] || rules[0].path !== "/*" || !strict(cspOf(rules[0])) || /mapbox/.test(cspOf(rules[0]))) {
  problems.push("_headers: the first rule must be /* with style-src 'self' 'unsafe-inline' and font-src 'self'");
}
for (const r of rules) {
  if (r.lines.some((l) => /^!\s*Content-Security-Policy\b/i.test(l)) && !strict(cspOf(r))) {
    problems.push(`_headers: ${r.path} removes the site CSP without setting style-src and font-src again`);
  }
}

// 3. Satoshi: never in git (licence), and the official file in any build that has it.
const tracked = execFileSync("git", ["ls-files"], { cwd: ROOT, encoding: "utf8", maxBuffer: 1 << 26 })
  .split("\n").filter((f) => /satoshi[^/]*\.(woff2?|ttf|otf|eot|zip)$/i.test(f));
for (const f of tracked) problems.push(`${f} is in git: Satoshi's licence forbids that (git rm --cached)`);
if (process.env.SATOSHI_SKIP !== "1" && !isOfficial()) problems.push("Satoshi-Variable.woff2 is missing or not the official file");

if (problems.length) {
  console.error(`✗ check-fonts: ${problems.length} problem(s)\n  ${problems.join("\n  ")}`);
  process.exit(1);
}
console.log(`✓ check-fonts: ${files.length} files, ${faces} @font-face rules, all fonts from this site`);
