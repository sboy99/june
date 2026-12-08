// Page script run inside the browser Sandbox: node browse.mjs '<json {url, click?}>'
// Prints one JSON line {url, title, text} on stdout. Any failure exits non-zero with the reason on stderr.
import { chromium } from "playwright";

const NAVIGATION_TIMEOUT_MS = 30_000;
const SETTLE_TIMEOUT_MS = 5_000;

async function main() {
  const { url, click } = JSON.parse(process.argv[2] ?? "{}");
  if (typeof url !== "string" || !/^https?:\/\//i.test(url)) throw new Error("url must be http or https");

  const browser = await chromium.launch({ args: ["--no-sandbox", "--disable-dev-shm-usage"] });
  try {
    const page = await (await browser.newContext({ acceptDownloads: false })).newPage();
    page.setDefaultTimeout(NAVIGATION_TIMEOUT_MS);
    await page.goto(url, { waitUntil: "domcontentloaded" });
    if (typeof click === "string" && click.length > 0) {
      await page.click(click);
      await page.waitForLoadState("domcontentloaded", { timeout: SETTLE_TIMEOUT_MS }).catch(() => {});
    }
    const text = await page.evaluate(() => document.body?.innerText ?? "");
    process.stdout.write(`${JSON.stringify({ url: page.url(), title: await page.title(), text })}\n`);
  } finally {
    await browser.close();
  }
}

main().catch((error) => {
  process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
  process.exit(1);
});
