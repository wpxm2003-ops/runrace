import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { test } from "node:test";
import { chromium, expect } from "playwright/test";
import { fixture } from "./personal-running-fixture.mjs";

const api = process.env.RUNRACE_BROWSER_API;
const jwt = process.env.RUNRACE_EXPLORATION_JWT;
const uid = "browser-history";
const otherJwt = process.env.RUNRACE_BROWSER_OTHER_JWT;
const output = resolve("../backend/target/workout-exploration-screens");
const now = "2026-10-26T12:00:00Z";
const endpoint = "/api/workouts/exploration";
const titles = {
  ko: "동네 탐험 지도", en: "Neighborhood exploration", ja: "近所の探索マップ",
  es: "Mapa de exploración del barrio", zh: "街区探索地图",
};

const getExploration = (token = jwt) =>
  fetch(api + endpoint, { headers: { Authorization: `Bearer ${token}` } });

async function open(page, locale = "en") {
  const card = page.getByTestId("exploration-card");
  await card.getByRole("button", { name: titles[locale] }).tap();
  return card;
}

function counters(card) {
  return card.locator("dd");
}

async function assertHistory(card) {
  const values = counters(card);
  await expect(values.first()).toHaveText("3");
  await expect(values.last()).toHaveText("1");
  const ranges = card.getByRole("combobox").first();
  const selection = card.getByTestId("exploration-workout");
  await expect(ranges.locator("option")).toHaveCount(2);
  await ranges.selectOption({ index: 0 });
  await expect(selection.locator("option")).toHaveCount(100);
  await ranges.selectOption({ index: 1 });
  await expect(selection.locator("option")).toHaveCount(33);
  await selection.selectOption({ index: 32 });
  await expect(card.getByTestId("local-exploration").locator("text")).toHaveText("2");
}

test("account-wide exploration restores unread routes and never shows the previous account", {
  skip: !api || !jwt || !otherJwt, timeout: 150_000,
}, async (t) => {
  // The local harness seeds 130 repeated, two oldest imported/revisited and one latest unique route.
  assert.equal(new URL(api).hostname, "127.0.0.1");
  assert.equal((await fetch(api + endpoint)).status, 401);
  const response = await getExploration();
  assert.equal(response.status, 200);
  assert.match(response.headers.get("cache-control"), /no-store/);
  const bytes = (await response.arrayBuffer()).byteLength;
  assert.deepEqual(await (await getExploration(otherJwt)).json(), { visits: {}, latestNew: [], workouts: [] });
  mkdirSync(output, { recursive: true });

  const browser = await chromium.launch({ channel: process.env.RUNRACE_LAYOUT_BROWSER_CHANNEL || "chrome" });
  t.after(() => browser.close());
  const requests = [];
  const mobile = await fixture(browser, 360, "en", now, { notify: false, uid, token: jwt, meters: requests });
  const { page, context, go } = mobile;
  const errors = [];
  page.on("pageerror", ({ message }) => errors.push(message));
  await go("/records");
  await expect(page.getByTestId("exploration-card")).toBeVisible();
  await page.waitForLoadState("networkidle");
  assert.equal(requests.filter(({ path }) => path === endpoint).length, 0);
  const start = requests.length;
  const mapCount = await page.evaluate(() => window.fixtureMapInstances);
  const started = performance.now();
  const card = await open(page);
  await assertHistory(card);
  const firstOpenMs = Math.round(performance.now() - started);
  await card.getByRole("button", { name: "Pan north" }).tap();
  await card.getByRole("button", { name: "Pan south" }).tap();
  await card.getByRole("button", { name: "Jump to another visited area" }).tap();
  await expect(card.getByTestId("local-exploration").locator("text")).toHaveText("1");
  await page.waitForLoadState("networkidle");
  assert.deepEqual(requests.slice(start).map(({ kind, path, method }) => ({ kind, path, method })),
    [{ kind: "api", path: endpoint, method: "GET" }]);
  assert.equal(await page.evaluate(() => window.fixtureMapInstances), mapCount);
  await card.getByRole("button", { name: titles.en }).tap();
  await open(page);
  await expect(card.getByTestId("local-exploration")).toBeVisible();
  assert.equal(requests.slice(start).filter(({ path }) => path === endpoint).length, 1);
  writeFileSync(resolve(output, "network.json"), JSON.stringify({
    firstOpenMs, responseBytes: bytes, accountRequests: 1, detailRequests: 0,
    externalRequests: 0, mapInstancesAdded: 0,
  }, null, 2));

  for (const [locale, title] of Object.entries(titles)) {
    const device = await fixture(browser, 320, locale, now, { notify: false, uid, token: jwt });
    try {
      await device.go("/records");
      await expect(device.page.getByRole("button", { name: title })).toBeVisible();
      const newCard = await open(device.page, locale);
      await assertHistory(newCard);
      assert.ok(await newCard.evaluate((node) => {
        const width = document.documentElement.clientWidth;
        return document.documentElement.scrollWidth <= width && [...node.querySelectorAll("button, select, svg")]
          .every((element) => element.getBoundingClientRect().right <= width + 1);
      }));
      await newCard.screenshot({ path: resolve(output, `history-${locale}-320.png`),
        style: "header, nav { visibility: hidden !important; }" });
    } finally {
      await device.context.close();
    }
  }

  // Slow first response, communication error and recovery on the same card.
  await go("/records");
  let releaseFailure;
  const failure = new Promise((resolve) => { releaseFailure = resolve; });
  await page.route(`**${endpoint}`, async (route) => {
    await failure;
    await route.fulfill({ status: 503 });
  }, { times: 1 });
  await open(page);
  await expect(card.getByRole("status")).toContainText("Loading");
  await expect(card.getByTestId("local-exploration")).toHaveCount(0);
  releaseFailure();
  await expect(card.getByRole("alert")).toContainText("could not load");
  await card.getByRole("button", { name: "Refresh map" }).tap();
  await assertHistory(card);

  // A snapshot made before a history traversal already has its private grid removed.
  await page.evaluate(() => window.dispatchEvent(new PageTransitionEvent("pagehide", { persisted: true })));
  await expect(card.getByTestId("local-exploration")).toHaveCount(0);
  await go("/records");
  await open(page);
  await assertHistory(card);

  const session = (id) => ({ localId: id, displayName: "Synthetic Runner", emailVerified: true });
  await go("/");
  await page.getByRole("button", { name: "Sign out" }).tap();
  await expect(page.getByRole("link", { name: "Sign in", exact: true }).first()).toBeVisible();
  await expect(page.getByTestId("local-exploration")).toHaveCount(0);
  assert.equal(await page.evaluate(() => Object.keys(localStorage).some((key) =>
    key.startsWith("runrace_route_insights_v1:"))), false);
  await page.evaluate(({ profile, jwt }) => window.fixtureSwitchUser({ nextProfile: profile, nextToken: jwt }), {
    profile: session(uid), jwt,
  });
  await go("/records");
  await open(page);
  await assertHistory(card);

  // An in-flight reply carries the old aggregate after Firebase has switched accounts in another tab.
  const tab = await context.newPage();
  await tab.goto(new URL("/privacy", page.url()).href);
  let releaseReply;
  const held = new Promise((resolve) => { releaseReply = resolve; });
  const pending = page.waitForRequest((request) => new URL(request.url()).pathname === endpoint);
  await page.route(`**${endpoint}`, async (route) => {
    const old = await route.fetch({ url: api + endpoint });
    await held;
    await route.fulfill({ response: old }).catch(() => {});
  }, { times: 1 });
  await card.getByRole("button", { name: "Refresh map" }).tap();
  const oldRequest = await pending;
  assert.equal((await oldRequest.allHeaders()).authorization === `Bearer ${jwt}`, true,
    "delayed request uses the previous account's token");
  await tab.evaluate(({ profile, otherJwt }) => window.fixtureSwitchUser({ nextProfile: profile, nextToken: otherJwt }), {
    profile: session("browser-other"), otherJwt,
  });
  await expect(card.getByRole("button", { name: titles.en })).toHaveAttribute("aria-expanded", "false");
  releaseReply();
  await expect(card.getByTestId("local-exploration")).toHaveCount(0);
  // Model the new sign-in's token exchange after Firebase listeners have observed the account change.
  await tab.evaluate(({ profile, otherJwt }) => window.fixtureSwitchUser({ nextProfile: profile, nextToken: otherJwt }), {
    profile: session("browser-other"), otherJwt,
  });
  const otherResponse = page.waitForResponse(async (r) => new URL(r.url()).pathname === endpoint
    && (await r.request().allHeaders()).authorization === `Bearer ${otherJwt}`);
  await open(page);
  const other = await otherResponse;
  assert.equal(other.status(), 200);
  await expect(card).toContainText("Your account has no workouts with a usable GPS route yet.");
  await expect(card.getByTestId("local-exploration")).toHaveCount(0);
  await tab.close();

  await page.evaluate(({ profile, jwt }) => window.fixtureSwitchUser({ nextProfile: profile, nextToken: jwt }), {
    profile: session(uid), jwt,
  });
  await go("/my/settings");
  await page.getByRole("button", { name: "Delete account", exact: true }).tap();
  const deletion = page.waitForResponse((r) => new URL(r.url()).pathname === "/api/me" && r.request().method() === "DELETE");
  await page.getByRole("alertdialog").getByRole("button", { name: "Delete", exact: true }).tap();
  assert.equal((await deletion).status(), 204);
  assert.equal((await getExploration()).status, 401);
  await page.goBack();
  await expect(page.getByTestId("local-exploration")).toHaveCount(0);
  assert.deepEqual(errors, []);
});
