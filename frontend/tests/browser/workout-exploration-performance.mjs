import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { chromium } from "playwright";
import { expect } from "playwright/test";
import { fixture } from "./personal-running-fixture.mjs";

const api = process.env.RUNRACE_BROWSER_API;
const baseline = process.env.RUNRACE_INSIGHTS_BASELINE;
const groups = JSON.parse(process.env.RUNRACE_EXPLORATION_BENCH ?? "[]");
const apiPath = "/api/workouts/exploration";
const repeats = 5;
const clock = "2026-10-26T12:00:00Z";
assert.equal(new URL(api).hostname, "127.0.0.1", "Run the benchmark on an isolated loopback backend");
assert.ok(baseline && groups.length === 3);

function percentiles(values) {
  const sorted = [...values].sort((a, b) => a - b);
  const at = (q) => Math.round(sorted[Math.ceil(q * sorted.length) - 1]);
  return { min: at(0.01), median: at(0.5), p90: at(0.9) };
}

async function run(browser, group, kind, exportDir) {
  const requests = [];
  const device = await fixture(browser, 360, "en", clock, { ...group, exportDir, notify: false, meters: requests });
  try {
    const { page, context, go } = device;
    const cdp = await context.newCDPSession(page);
    await cdp.send("Emulation.setCPUThrottlingRate", { rate: 4 });
    const card = page.getByTestId("exploration-card");
    const button = card.getByRole("button", { name: kind === "baseline" ? "Neighborhood exploration" : "See where you ran" });
    const close = card.getByRole("button", { name: "Neighborhood exploration" });
    const metrics = {};
    let buffers = [];
    page.on("response", (response) => {
      const url = new URL(response.url());
      if (!url.pathname.startsWith("/api/") || url.hostname !== "runrace-personal-running.test") return;
      buffers.push(response.body().then((body) => ({
        path: url.pathname, bytes: body.byteLength,
        ms: response.request().timing().responseEnd,
      })));
    });
    async function measure(key, action, ready) {
      const before = requests.length;
      const instancesBefore = await page.evaluate(() => window.fixtureMapInstances ?? 0);
      buffers = [];
      const start = performance.now();
      await action();
      await ready();
      const interactiveMs = performance.now() - start;
      await page.waitForLoadState("networkidle");
      const responses = await Promise.all(buffers);
      const attempted = requests.slice(before);
      metrics[key] = {
        interactiveMs,
        accountRequests: attempted.filter(({ path }) => path === apiPath).length,
        apiRequests: attempted.filter(({ kind }) => kind === "api").length,
        apiBytes: responses.reduce((total, response) => total + response.bytes, 0),
        explorationBytes: responses.find(({ path }) => path === apiPath)?.bytes ?? 0,
        explorationMs: responses.find(({ path }) => path === apiPath)?.ms ?? 0,
        externalRequests: attempted.filter(({ kind }) => kind === "external").length,
        maps: (await page.evaluate(() => window.fixtureMapInstances)) - instancesBefore,
      };
    }

    const mapReady = async (seen) => {
      if (kind === "baseline" && !seen) {
        await expect(card).toContainText("Save or open an outdoor GPS run");
        return;
      }
      if (kind !== "baseline") {
        const controls = card.getByText("Choose a workout or preview the grid", { exact: true });
        if (await controls.locator("..").getAttribute("open") === null) await controls.tap();
      }
      await expect(card.getByTestId("local-exploration")).toBeVisible();
      await card.getByRole("button", { name: "Pan east" }).tap({ trial: true });
      const pages = kind === "baseline" ? 1 : Math.ceil(group.count / 100);
      if (kind === "baseline") {
        await expect(card.getByRole("combobox").last().locator("option")).toHaveCount(Math.min(100, group.count));
      } else {
        await expect(card.getByTestId("exploration-workout")).toBeVisible();
        await expect(card.getByTestId("exploration-range")).toHaveCount(pages > 1 ? 1 : 0);
      }
    };
    const goRecords = () => go("/records");
    const recordsReady = async () => {
      await page.getByRole("button", { name: "Previous month", exact: true }).tap({ trial: true });
      await expect(button).toHaveAttribute("aria-expanded", "false");
    };
    await measure("home", () => go("/"), () => page.getByTestId("weekly-goal-card").tap({ trial: true }));
    await measure("recordsClosed", goRecords, recordsReady);
    await measure("firstOpen", () => button.tap(), () => mapReady(false));
    await close.tap();
    await measure("reopen", () => button.tap(), () => mapReady(false));

    // Model the previously viewed local sample for the old build, with accurate cells and dates
    // seeded by the same SQL fixture. The new build runs with identical local storage.
    await page.evaluate(({ uid, sample }) => {
      const prefix = "runrace_route_insights_v1:";
      const owner = uid + ":benchmark";
      localStorage.setItem(prefix + "owner", owner);
      for (const workout of sample) {
        const cells = Array.from({ length: 78 }, (_, i) => `${200 + i}:${10_000 + workout.lane * 3}`);
        localStorage.setItem(prefix + owner + ":" + workout.id, JSON.stringify({
          ...workout, day: workout.startedAt.slice(0, 10), cells, replay: [], observedAt: Date.now(),
        }));
      }
    }, group);
    await goRecords();
    await recordsReady();
    await page.waitForLoadState("networkidle");
    await measure("firstOpenWithKnownWorkouts", () => button.tap(), () => mapReady(true));

    for (const key of ["home", "recordsClosed", "reopen"]) assert.equal(metrics[key].accountRequests, 0, key);
    for (const key of ["firstOpen", "firstOpenWithKnownWorkouts"]) {
      const summary = metrics[key];
      assert.equal(summary.accountRequests, kind === "baseline" ? 0 : 1);
      assert.equal(summary.apiRequests, summary.accountRequests);
      assert.equal(summary.externalRequests, 0);
      assert.equal(summary.maps, 0);
    }
    return metrics;
  } finally {
    await device.context.close();
  }
}

const browser = await chromium.launch({ channel: process.env.RUNRACE_LAYOUT_BROWSER_CHANNEL || "chrome" });
const output = { repetitionsPerVariant: repeats, mobileViewport: 360, chromeCpuThrottle: 4, cases: [] };
try {
  for (const group of groups) {
    const direct = [];
    let responseBytes;
    for (let i = 0; i <= repeats; i++) {
      const start = performance.now();
      const response = await fetch(api + apiPath, {
        cache: "no-store", headers: { Authorization: "Bearer " + group.token },
      });
      assert.equal(response.status, 200);
      const data = await response.arrayBuffer();
      responseBytes = data.byteLength;
      direct.push(performance.now() - start);
    }
    const samples = { baseline: [], candidate: [] };
    for (let i = 0; i < repeats; i++) {
      const variants = i % 2 ? ["candidate", "baseline"] : ["baseline", "candidate"];
      for (const kind of variants) samples[kind].push(await run(browser, group, kind, kind === "baseline" ? resolve(baseline) : resolve("out")));
    }
    const summary = Object.fromEntries(Object.entries(samples).map(([kind, entries]) => [kind,
      Object.fromEntries(Object.keys(entries[0]).map((stage) => [stage,
        Object.fromEntries(Object.keys(entries[0][stage]).map((metric) =>
          [metric, percentiles(entries.map((entry) => entry[stage][metric]))]))]))]));
    output.cases.push({
      workouts: group.count, points: group.count * 550, responseBytes,
      directApi: { firstMs: Math.round(direct[0]), subsequentMs: percentiles(direct.slice(1)) },
      summary, samples,
    });
    writeFileSync(resolve("../backend/target/workout-exploration-screens/performance.json"), JSON.stringify(output, null, 2));
    console.log(`Measured ${group.count} workouts against both builds.`);
  }
} finally {
  await browser.close();
}
