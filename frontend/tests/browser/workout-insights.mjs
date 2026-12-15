import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { test } from "node:test";
import { chromium, expect } from "playwright/test";
import { fixture } from "./personal-running-fixture.mjs";

const api = process.env.RUNRACE_BROWSER_API;
const jwt = process.env.RUNRACE_BROWSER_JWT;
const otherJwt = process.env.RUNRACE_BROWSER_OTHER_JWT;
const baseline = process.env.RUNRACE_INSIGHTS_BASELINE;
const artifacts = resolve("../backend/target/workout-insights-screens");
const latitude = 0.12555;
const longitude = -137.22255;
const step = 0.00017;
const points = 200;
const prefix = "runrace_route_insights_v1:";
const copy = {
  en: ["Ghost replay", "See where you ran", "Km Splits", "Show splits"],
  ko: ["고스트 리플레이", "달린 동네 살펴보기", "구간 기록", "펼치기"],
  ja: ["ゴーストリプレイ", "走ったエリアを見る", "区間記録", "展開する"],
  es: ["Repetición fantasma", "Mira por dónde corriste", "Segmentos", "Ver segmentos"],
  zh: ["幽灵回放", "看看跑过的街区", "分段记录", "展开"],
};

async function record({ page, go }, day, { reverse = false, varied = false, pause = false, lng = longitude } = {}) {
  await page.clock.setSystemTime(new Date(`2026-10-${day}T12:00:00Z`));
  await go("/workout");
  const emit = (index) => {
    const i = reverse ? points - index : index;
    const point = [latitude + step * i, lng + 0.002 * Math.sin(2 * Math.PI * i / points)];
    return page.evaluate(([lat, long]) => window.emitRunPoint(lat, long), point);
  };
  await page.getByRole("button", { name: "Start", exact: true }).waitFor();
  await emit(0);
  await page.getByRole("button", { name: "Start", exact: true }).tap();
  await page.clock.runFor(4500);
  await page.getByRole("button", { name: "Pause", exact: true }).waitFor();
  for (let index = 1; index <= points; index++) {
    if (pause && index === 70) {
      await page.getByRole("button", { name: "Pause", exact: true }).tap();
      await page.clock.runFor(45_000);
      await page.getByRole("button", { name: "Resume", exact: true }).tap();
      await page.clock.runFor(1000);
      await emit(index - 1);
    }
    await page.clock.runFor(varied && index > 58 ? 7500 : 5000);
    await emit(index);
  }
  await page.getByRole("button", { name: "Pause", exact: true }).tap();
  const saved = page.waitForResponse((r) => new URL(r.url()).pathname === "/api/workouts" && r.request().method() === "POST");
  await page.getByRole("button", { name: "Finish", exact: true }).tap();
  const response = await saved;
  assert.ok(response.ok(), await response.text());
  const body = response.request().postDataJSON();
  assert.ok(body.distanceM > 3500 && body.distanceM < 4100, `Credited route distance: ${body.distanceM}`);
  if (pause) {
    assert.ok(body.path.some(({ breakBefore }) => breakBefore), "Pause/resume produces a GPS anchor");
    assert.ok(Date.parse(body.endedAt) - Date.parse(body.startedAt) > body.durationSec * 1000 + 35_000);
  }
  const { id } = await response.json();
  await page.getByRole("dialog").getByRole("button", { name: "Skip for now" }).tap();
  await page.waitForURL((url) => url.pathname === `/workouts/${id}`);
  await expect(page.getByTestId("workout-insights")).toBeVisible();
  return { id, body };
}

async function checkLayout(page, region) {
  await expect(region).toBeVisible();
  const issues = await region.evaluate((node) => {
    const max = document.documentElement.clientWidth;
    const overflow = [...node.querySelectorAll("button, input, select, svg, li, p, dd")]
      .filter((el) => {
        const rect = el.getBoundingClientRect();
        return rect.width > 0 && (rect.left < -1 || rect.right > max + 1 ||
          (el.clientWidth > 0 && el.scrollWidth > el.clientWidth + 2));
      }).map((el) => el.textContent || el.tagName);
    if (document.documentElement.scrollWidth > max + 1) overflow.push("page width");
    return overflow;
  });
  assert.deepEqual(issues, []);
  for (const button of await region.getByRole("button").all()) await button.tap({ trial: true });
}

const measure = async (page, requests) => ({
  appApi: requests.filter(({ kind }) => kind === "api").length,
  external: requests.filter(({ kind }) => kind === "external").length,
  maps: await page.evaluate(() => window.fixtureMapInstances),
});

const entryKeys = (page) => page.evaluate((root) => Object.keys(localStorage).filter((key) => key.startsWith(root) && key !== root + "owner"), prefix);
const capture = (panel, file) => panel.screenshot({
  path: resolve(artifacts, file),
  // Capture the whole card unobscured by the fixed app chrome.
  style: "header, nav { visibility: hidden !important; }",
});

function splitPaces(splits) {
  return Promise.all([1, 2, 3, 4].map((km) => splits.getByText(`${km} km`, { exact: true }).last()
    .locator("..").locator("span").nth(1).innerText()));
}

test("GPS saves, active-time replay, private exploration and original splits in the mobile export", { skip: !api, timeout: 220_000 }, async (t) => {
  mkdirSync(artifacts, { recursive: true });
  const browser = await chromium.launch({ channel: process.env.RUNRACE_LAYOUT_BROWSER_CHANNEL || "chrome" });
  t.after(() => browser.close());
  const time = "2026-10-26T12:00:00Z";
  const requests = [];
  const mobile = await fixture(browser, 360, "en", time, { notify: false, initial: [latitude, longitude], meters: requests });
  const { page, go } = mobile;
  t.after(() => mobile.context.close());
  const errors = [];
  page.on("pageerror", ({ message }) => errors.push(message));
  const panel = page.getByTestId("workout-insights");
  const replay = panel.getByRole("button", { name: "Ghost replay" });
  const explore = page.getByTestId("exploration-card");
  const openExplore = () => explore.getByRole("button", { name: copy.en[1] }).tap();

  const { id: first } = await record(mobile, 26);
  await replay.tap();
  await expect(panel).toContainText(/No earlier GPS run/);
  await expect(page.getByTestId("local-replay").locator("circle")).toHaveCount(1);

  const { id: second, body: secondBody } = await record(mobile, 27, { varied: true, pause: true });
  await page.clock.runFor(2500);
  await page.waitForFunction(() => window.fixtureMapInstances === 1);
  await expect.poll(() => requests.filter(({ host }) => host.includes("mapbox.com")).length).toBeGreaterThan(0);
  await page.waitForLoadState("networkidle");
  const detailEntry = await measure(page, requests);
  await replay.tap();
  await expect(page.getByTestId("local-replay").locator("circle")).toHaveCount(2);
  await expect(panel).toContainText("Previous run");
  await panel.getByRole("button", { name: "Play", exact: true }).tap();
  await page.clock.runFor(3500);
  await panel.getByRole("button", { name: "Pause", exact: true }).tap();
  const paused = await panel.getByTestId("replay-clock").innerText();
  await expect(panel.getByTestId("replay-gap")).toContainText(/\d+m/);
  await page.clock.runFor(900);
  await expect(panel.getByTestId("replay-clock")).toHaveText(paused);
  await panel.getByRole("button", { name: "Play", exact: true }).tap();
  await page.clock.runFor(1100);
  await expect(panel.getByTestId("replay-clock")).not.toHaveText(paused);
  await panel.getByRole("slider").fill("480000");
  await expect(panel.getByTestId("replay-clock")).toContainText("08:00");
  await capture(panel, "01-ghost-replay-en-360.png");
  await panel.getByRole("button", { name: "Replay from start" }).tap();
  await page.clock.runFor(500);
  await expect(panel.getByTestId("replay-clock")).toContainText(/00:\d\d/);
  await expect(panel.getByRole("button", { name: "Pace by segment" })).toHaveCount(0);
  await expect(panel.getByTestId("local-pace")).toHaveCount(0);
  const detailAfter = await measure(page, requests);
  assert.deepEqual(detailAfter, detailEntry, "Replay adds zero API requests, external requests, or map instances");

  await go("/records");
  await expect(explore).toBeVisible();
  await page.clock.runFor(2500);
  await page.waitForLoadState("networkidle");
  const recordsEntry = await measure(page, requests);
  await openExplore();
  const map = explore.getByTestId("local-exploration");
  await expect(map.locator("text").first()).toHaveText("2");
  await explore.getByText("How cells are counted", { exact: true }).tap();
  const total = await explore.getByText(/^Visited cells/).innerText();
  await expect(explore.getByTestId("exploration-result")).toHaveText("New cells this run: 0");
  await explore.getByText("Choose a workout or preview the grid", { exact: true }).tap();
  await explore.getByRole("button", { name: "Pan north" }).tap();
  await explore.getByRole("button", { name: "Pan south" }).tap();
  await explore.getByTestId("exploration-workout").tap();
  await explore.getByRole("option").last().tap();
  await capture(explore, "03-exploration-en-360.png");
  const recordsAfter = await measure(page, requests);
  assert.deepEqual(recordsAfter, { ...recordsEntry, appApi: recordsEntry.appApi + 1 },
    "Exploration adds one account aggregation request and zero external requests or map instances");

  await go(`/workouts/${second}`);
  await replay.tap();
  await expect(panel.getByTestId("local-replay").locator("circle")).toHaveCount(2);
  const retried = await fetch(api + "/api/workouts", {
    method: "POST", headers: { Authorization: `Bearer ${jwt}`, "Content-Type": "application/json" },
    body: JSON.stringify(secondBody),
  });
  assert.ok(retried.ok);
  assert.equal((await retried.json()).id, second);
  await go("/records");
  await openExplore();
  await explore.getByText("How cells are counted", { exact: true }).tap();
  await expect(explore.getByText(/^Visited cells/)).toHaveText(total);
  await expect(map.locator("text").first()).toHaveText("2");

  // Compare identical page entry and elapsed settle time on the two static exports.
  const comparison = {};
  let originalPaces;
  if (baseline) {
    for (const [name, exportDir] of [["baseline", resolve(baseline)], ["candidate", resolve("out")]]) {
      const attempted = [];
      const matched = await fixture(browser, 360, "en", time, { notify: false, exportDir, meters: attempted });
      try {
        comparison[name] = {};
        for (const [entry, path] of [["detail", `/workouts/${second}`], ["records", "/records"], ["tracking", "/workout"]]) {
          attempted.length = 0;
          await matched.go(path);
          await matched.page.clock.runFor(3000);
          if (entry === "detail") await matched.page.waitForFunction(() => window.fixtureMapInstances === 1);
          await matched.page.waitForLoadState("networkidle");
          comparison[name][entry] = { ...(await measure(matched.page, attempted)),
            attempted: [...attempted].sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b))) };
        }
        if (name === "baseline") {
          await matched.go(`/workouts/${second}`);
          const original = matched.page.getByText("Km Splits", { exact: true }).locator("../..");
          await original.getByRole("button", { name: "Show splits" }).tap();
          originalPaces = await splitPaces(original);
        }
      } finally {
        await matched.context.close();
      }
    }
    for (const entry of Object.keys(comparison.baseline)) {
      assert.deepEqual(comparison.candidate[entry], comparison.baseline[entry], entry);
    }
    assert.ok(comparison.candidate.detail.maps > 0, "Detects the pre-existing Mapbox constructor");
    assert.ok(comparison.candidate.detail.attempted.some(({ host }) => host.includes("mapbox.com")), "Detects the blocked pre-existing map request");
  }
  writeFileSync(resolve(artifacts, "network.json"), JSON.stringify({ detailEntry, detailAfter, recordsEntry, recordsAfter, comparison }, null, 2));

  for (const [locale, [replayTitle, exploreTitle, splitsTitle, showSplits]] of Object.entries(copy)) {
    for (const width of [320, 412]) {
      const localized = await fixture(browser, width, locale, time, { notify: false, unit: width === 320 ? "mi" : "km" });
      try {
        const local = localized.page;
        const panels = local.getByTestId("workout-insights");
        await localized.go(`/workouts/${first}`);
        await expect(panels).toBeVisible();
        await localized.go(`/workouts/${second}`);
        await panels.getByRole("button", { name: replayTitle }).tap();
        await expect(local.getByTestId("local-replay").locator("circle")).toHaveCount(2);
        await checkLayout(local, panels);
        if (width === 320) await capture(panels, `replay-${locale}-320.png`);
        await expect(local.getByTestId("local-pace")).toHaveCount(0);
        const title = local.getByText(splitsTitle, { exact: true });
        await expect(title).toHaveCount(1);
        const splits = title.locator("../..");
        await splits.getByRole("button", { name: showSplits }).tap();
        const paces = await splitPaces(splits);
        for (const pace of paces) assert.match(pace, /^\d+'\d{2}"$/);
        if (originalPaces) assert.deepEqual(paces, originalPaces);
        const unit = width === 320 ? "mi" : "km";
        const distance = secondBody.distanceM / (unit === "mi" ? 1609.344 : 1000);
        const pace = Math.round(secondBody.durationSec / distance);
        const stats = local.locator(".rr-number.text-xl");
        await expect(stats.filter({ hasText: `${distance.toFixed(2)} ${unit}` })).toBeVisible();
        await expect(stats.filter({ hasText: `${Math.floor(pace / 60)}'${String(pace % 60).padStart(2, "0")}"` })).toBeVisible();
        await checkLayout(local, splits);
        if (locale === "ko") await capture(splits, `original-splits-ko-${width}.png`);
        await localized.go("/records");
        const localExplore = local.getByTestId("exploration-card");
        await localExplore.getByRole("button", { name: exploreTitle }).tap();
        await expect(localExplore.getByTestId("exploration-result")).toBeVisible();
        await checkLayout(local, localExplore);
        if (width === 320) await capture(localExplore, `explore-${locale}-320.png`);
      } finally {
        await localized.context.close();
      }
    }
  }

  const { id: reversed } = await record(mobile, 28, { reverse: true });
  await replay.tap();
  await expect(panel).toContainText(/opposite direction/);
  await expect(panel.getByTestId("local-replay").locator("circle")).toHaveCount(1);
  const { id: different } = await record(mobile, 29, { lng: longitude + 0.021 });
  await replay.tap();
  await expect(panel).toContainText(/route differs/);
  await go("/records");
  await openExplore();
  await expect(explore.getByTestId("exploration-result")).toHaveText(/New cells this run: [1-9]/);

  const indoor = await fetch(api + "/api/workouts/indoor", {
    method: "POST", headers: { Authorization: `Bearer ${jwt}`, "Content-Type": "application/json" },
    body: JSON.stringify({ clientWorkoutId: crypto.randomUUID(), distanceM: 1000, durationSec: 400,
      startedAt: "2026-10-30T12:00:00Z", startedAtLocal: "2026-10-30T17:30:00", imageUrl: null }),
  });
  assert.ok(indoor.ok, await indoor.clone().text());
  await go(`/workouts/${(await indoor.json()).id}`);
  await replay.tap();
  await expect(panel).toContainText("no recorded GPS route");
  await go(`/workouts/${second}/share`);
  await expect(panel).toHaveCount(0);
  await expect(explore).toHaveCount(0);

  await go(`/workouts/${different}`);
  await page.getByRole("button", { name: "Delete", exact: true }).tap();
  await page.getByRole("alertdialog").getByRole("button", { name: "Delete", exact: true }).tap();
  await page.waitForURL((url) => url.pathname === "/records");
  assert.ok(!(await entryKeys(page)).some((key) => key.endsWith(":" + different) && !key.includes("deleted:")));
  assert.ok((await entryKeys(page)).some((key) => key.endsWith(":" + reversed)));
  const profile = { localId: "browser-other", displayName: "Other Runner", email: "other@example.test", emailVerified: true };
  await page.evaluate(({ profile, otherJwt }) => window.fixtureSwitchUser({ nextProfile: profile, nextToken: otherJwt }), { profile, otherJwt });
  await go("/records");
  await openExplore();
  await expect(explore).toContainText("Record an outdoor GPS run to fill cells as you pass through them.");
  assert.deepEqual(await entryKeys(page), []);
  const denied = page.waitForResponse((response) =>
    new URL(response.url()).pathname === `/api/workouts/${second}` && response.request().method() === "GET");
  await go(`/workouts/${second}`);
  assert.equal((await denied).status(), 404);
  await expect(page.getByText("This workout doesn't exist or was deleted.")).toBeVisible();
  await go("/");
  await page.getByRole("button", { name: "Sign out" }).tap();
  await expect(page.getByRole("link", { name: "Sign in", exact: true }).first()).toBeVisible();
  assert.deepEqual(await entryKeys(page), []);
  assert.equal(await page.evaluate((root) => localStorage.getItem(root + "owner"), prefix), null);
  const original = { localId: "browser-runner", displayName: "Browser Fixture Runner", email: "fixture@example.test", emailVerified: true };
  await page.evaluate(({ original, jwt }) => window.fixtureSwitchUser({ nextProfile: original, nextToken: jwt }), { original, jwt });
  await go(`/workouts/${second}`);
  await expect(panel).toBeVisible();
  assert.ok((await entryKeys(page)).some((key) => key.endsWith(":" + second)));
  await go("/my/settings");
  await page.getByRole("button", { name: "Delete account", exact: true }).tap();
  const deletion = page.waitForResponse((response) =>
    new URL(response.url()).pathname === "/api/me" && response.request().method() === "DELETE");
  await page.getByRole("alertdialog").getByRole("button", { name: "Delete", exact: true }).tap();
  assert.equal((await deletion).status(), 204);
  await expect.poll(() => entryKeys(page)).toEqual([]);
  assert.deepEqual(errors, []);
});
