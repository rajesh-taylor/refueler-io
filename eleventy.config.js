const crypto = require("crypto");
const fs = require("fs");
const path = require("path");
const { fetchSatoshi } = require("./scripts/fetch-satoshi.js");

module.exports = function (eleventyConfig) {
  // Cache-busting: "/assets/css/home.css" -> "/assets/css/home.css?v=3f9a1c2e"
  // The hash changes whenever the file's contents change, so browsers fetch the new CSS.
  eleventyConfig.addFilter("cssv", (url) => {
    const file = path.join(__dirname, "src", url);
    const hash = crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex").slice(0, 8);
    return `${url}?v=${hash}`;
  });

  // Fonts-Self-Host-1: Satoshi is never committed (licence); each build fetches the official file.
  eleventyConfig.on("eleventy.before", fetchSatoshi);

  // Static assets — copied verbatim to _site/
  eleventyConfig.addPassthroughCopy("src/assets");
  eleventyConfig.addPassthroughCopy("src/analytics.js");
  eleventyConfig.addPassthroughCopy("src/notes/notes.css");
  eleventyConfig.addPassthroughCopy("src/notes/notes.js");

  // Share — since X5-2 only refueler.io's own Share pages live here (landing, Plans, Status);
  // the app itself is at https://share.refueler.io. Navy Office moved to admin.share.refueler.io
  // (refueler-share navy-office/, H6a Admin-Access-1b, 31 Oct 2026); /share/admin/ forwards (_redirects).
  eleventyConfig.addPassthroughCopy("src/share/assets");
  eleventyConfig.addPassthroughCopy("src/share/forward.js");   // X5-2: old links → share.refueler.io (remove 12 Jan 2027)

  // Merchant tablet — companion CSS and JS copied verbatim
  eleventyConfig.addPassthroughCopy("src/merchant/merchant-tablet-styles.css");
  eleventyConfig.addPassthroughCopy("src/merchant/merchant-tablet-logic.js");
  eleventyConfig.addPassthroughCopy("src/merchant/merchant-tablet-pure.js");

  // Cloudflare Pages headers and redirects
  eleventyConfig.addPassthroughCopy("src/_headers");
  eleventyConfig.addPassthroughCopy("src/_redirects");
  eleventyConfig.addPassthroughCopy("src/robots.txt");   // Search-Listing-1

  eleventyConfig.addWatchTarget("src/_includes/");

  // Notes — every src/notes/<slug>/index.njk is an article, newest first.
  // Feeds the /notes/ cards.
  eleventyConfig.addCollection("notes", (api) =>
    api.getFilteredByGlob("src/notes/*/index.njk").sort((a, b) => b.date - a.date)
  );
  // /notes/latest.json is the card people see after a Share download. It shows the one article with
  // `shareCard: true` in its front matter, not the newest (Rajesh, 22 Dec 2026). To change it, move
  // that line to another article. None or two stops the build, so the live card stays as it was.
  eleventyConfig.addFilter("shareCardNote", (notes) => {
    const picked = notes.filter((n) => n.data.shareCard === true);
    if (picked.length !== 1) {
      throw new Error(`shareCard: true must be on exactly one note, found ${picked.length}`);
    }
    return picked[0];
  });
  eleventyConfig.addFilter("monthYear", (d) =>
    d.toLocaleDateString("en-GB", { month: "long", year: "numeric", timeZone: "UTC" })
  );
  eleventyConfig.addFilter("isoDate", (d) => d.toISOString().slice(0, 10));
  // Search-Listing-1: an allowlist, so an internal page can't reach the sitemap by being added.
  // New Notes and editorial pieces appear by themselves.
  eleventyConfig.addFilter("sitemapPages", (pages) => {
    const exact = new Set(["/", "/share/", "/share/plans/", "/share/status/", "/notes/", "/editorial/", "/labs/", "/privacy/", "/support/"]);
    return pages
      .filter((p) => p.url && (exact.has(p.url) || /^\/(notes|editorial)\/[^/]+\/$/.test(p.url)))
      .sort((a, b) => a.url.localeCompare(b.url));
  });

  return {
    dir: {
      input:    "src",
      output:   "_site",
      includes: "_includes",
      data:     "_data",
    },
    templateFormats: ["njk", "html"],
    htmlTemplateEngine: "njk",
    markdownTemplateEngine: "njk",
  };
};
