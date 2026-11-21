import { createRequire } from "node:module";

const require = createRequire(`${process.cwd()}/`);
let chromium;
try {
  ({ chromium } = require("playwright"));
} catch {
  console.error("probe: run from a repo with playwright installed, or install it with npm i -D playwright");
  process.exit(1);
}

function usage() {
  console.log(`usage: node probe.mjs --url URL [options]
  --viewport 1280x720
  --wait-for 'body[data-state="waiting"]'
  --selectors '.app,.composer,#messages'
  --fake-keyboard 430
  --type '#chat-input' --type-text 'hello'
  --tolerance 1
  --screenshot /tmp/probe.png
  --ignore-https`);
}

function parseSize(value) {
  const match = /^(\d+)x(\d+)$/.exec(value);
  if (!match) throw new Error(`bad size "${value}", expected WIDTHxHEIGHT`);
  return { width: Number(match[1]), height: Number(match[2]) };
}

const args = new Map();
for (let i = 2; i < process.argv.length; i += 1) {
  const key = process.argv[i];
  if (!key.startsWith("--")) continue;
  const next = process.argv[i + 1];
  args.set(key.slice(2), next && !next.startsWith("--") ? (i += 1, next) : "true");
}

if (args.has("help")) {
  usage();
  process.exit(0);
}

const url = args.get("url");
if (!url) {
  usage();
  process.exit(1);
}

const viewport = parseSize(args.get("viewport") ?? "1280x720");
const waitFor = args.get("wait-for") ?? "body";
const selectors = (args.get("selectors") ?? "body")
  .split(",")
  .map((selector) => selector.trim())
  .filter(Boolean);
const keyboardHeight = args.has("fake-keyboard") ? Number(args.get("fake-keyboard")) : 0;
const tolerance = Number(args.get("tolerance") ?? 1);
const typeSelector = args.get("type") ?? "";
const typeText = args.get("type-text") ?? "typing stays still";
const screenshot = args.get("screenshot") ?? "";

const browser = await chromium.launch({
  headless: true,
  args: [
    "--use-fake-device-for-media-stream",
    "--use-fake-ui-for-media-stream",
    "--autoplay-policy=no-user-gesture-required",
  ],
});

const errors = [];
let exitCode = 0;
try {
  const context = await browser.newContext({
    viewport,
    ignoreHTTPSErrors: args.has("ignore-https"),
  });
  await context.grantPermissions(["microphone"], { origin: new URL(url).origin });
  const page = await context.newPage();
  page.on("pageerror", (error) => errors.push(String(error?.message ?? error).split("\n")[0]));
  page.on("console", (message) => {
    if (message.type() === "error") errors.push(message.text());
  });

  if (keyboardHeight) {
    await page.addInitScript(() => {
      const fake = new EventTarget();
      Object.assign(fake, {
        width: window.innerWidth,
        height: window.innerHeight,
        scale: 1,
        offsetTop: 0,
        offsetLeft: 0,
        pageTop: 0,
        pageLeft: 0,
      });
      Object.defineProperty(window, "visualViewport", { configurable: true, get: () => fake });
      window.__fakeViewport = fake;
    });
  }

  await page.goto(url, { waitUntil: "load", timeout: 15_000 });
  await page.locator(waitFor).first().waitFor({ state: "visible", timeout: 15_000 });

  if (keyboardHeight) {
    const steps = 12;
    for (let step = 0; step <= steps; step += 1) {
      const height = Math.round(viewport.height + ((keyboardHeight - viewport.height) * step) / steps);
      await page.evaluate((height) => {
        window.__fakeViewport.height = height;
        window.__fakeViewport.dispatchEvent(new Event("resize"));
      }, height);
      await page.waitForTimeout(16);
    }
    await page.waitForTimeout(200);
  }

  await page.evaluate((selectors) => {
    window.__probeFrames = [];
    const sample = () => {
      const frame = { t: Math.round(performance.now()) };
      for (const selector of selectors) {
        const element = document.querySelector(selector);
        if (!element) {
          frame[selector] = null;
          continue;
        }
        const rect = element.getBoundingClientRect();
        frame[selector] = {
          top: Math.round(rect.top),
          bottom: Math.round(rect.bottom),
          height: Math.round(rect.height),
        };
      }
      window.__probeFrames.push(frame);
      window.__probeRaf = requestAnimationFrame(sample);
    };
    sample();
  }, selectors);

  if (typeSelector) {
    await page.locator(typeSelector).first().focus();
    for (const character of typeText) {
      await page.keyboard.type(character);
      if (keyboardHeight) {
        await page.evaluate(() => window.__fakeViewport.dispatchEvent(new Event("scroll")));
      }
      await page.waitForTimeout(30);
    }
  }
  await page.waitForTimeout(400);

  const result = await page.evaluate(() => {
    cancelAnimationFrame(window.__probeRaf);
    return {
      frames: window.__probeFrames,
      visibleHeight: Math.round(window.__fakeViewport?.height ?? window.visualViewport?.height ?? window.innerHeight),
      innerWidth: window.innerWidth,
      scrollWidth: document.documentElement.scrollWidth,
    };
  });
  const frames = result.frames;

  if (screenshot) await page.screenshot({ path: screenshot });

  const ranges = {};
  for (const selector of selectors) {
    const values = frames.map((frame) => frame[selector]).filter(Boolean);
    if (values.length === 0) {
      ranges[selector] = { missing: true };
      continue;
    }
    const pick = (key) => values.map((value) => value[key]);
    const top = pick("top");
    const bottom = pick("bottom");
    const height = pick("height");
    const range = (values) => [Math.min(...values), Math.max(...values)];
    const moved =
      Math.max(...top) - Math.min(...top) > tolerance ||
      Math.max(...bottom) - Math.min(...bottom) > tolerance ||
      Math.max(...height) - Math.min(...height) > tolerance;
    const last = values[values.length - 1];
    const inside = last.top >= -1 && last.bottom <= result.visibleHeight + 1;
    ranges[selector] = {
      top: range(top),
      bottom: range(bottom),
      height: range(height),
      last,
      moved,
      inside,
    };
    if (moved || !inside) exitCode = 1;
  }
  const overflow = result.scrollWidth > result.innerWidth + 1;
  if (overflow) exitCode = 1;

  console.log(
    JSON.stringify(
      {
        url,
        viewport,
        keyboardHeight: keyboardHeight || null,
        visibleHeight: result.visibleHeight,
        overflow,
        selectors,
        frames: frames.length,
        ranges,
        errors,
      },
      null,
      2,
    ),
  );
  if (errors.length > 0) exitCode = 1;
} finally {
  await browser.close();
}

process.exitCode = exitCode;
