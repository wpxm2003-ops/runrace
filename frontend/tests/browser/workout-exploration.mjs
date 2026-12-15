import assert from "node:assert/strict";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { test } from "node:test";
import { chromium, expect } from "playwright/test";
import { completeFixtureRequest, fixture } from "./personal-running-fixture.mjs";

const api = process.env.RUNRACE_BROWSER_API;
const jwt = process.env.RUNRACE_EXPLORATION_JWT;
const uid = "browser-history";
const otherJwt = process.env.RUNRACE_BROWSER_OTHER_JWT;
const importer = process.env.RUNRACE_IMPORT_JWT;
const output = resolve("../backend/target/workout-exploration-screens");
const comparison = process.env.RUNRACE_EXPLORATION_UI_BASELINE;
const basemap = process.env.RUNRACE_EXPLORATION_FIXTURE_MAP;
const mapToken = process.env.RUNRACE_BROWSER_JWT;
const now = "2026-10-26T12:00:00Z";
const endpoint = "/api/workouts/exploration";
const titles = {
  ko: "동네 탐험 지도", en: "Neighborhood exploration", ja: "近所の探索マップ",
  es: "Mapa de exploración del barrio", zh: "街区探索地图",
};
const actions = {
  ko: "달린 동네 살펴보기", en: "See where you ran", ja: "走ったエリアを見る",
  es: "Mira por dónde corriste", zh: "看看跑过的街区",
};
const controls = {
  ko: "운동 선택 및 격자 미리보기", en: "Choose a workout or preview the grid", ja: "運動の選択・マスのプレビュー",
  es: "Elegir entrenamiento o ver la cuadrícula", zh: "选择运动或预览格子",
};

const getExploration = (token = jwt) =>
  fetch(api + endpoint, { headers: { Authorization: `Bearer ${token}` } });

test("distance-only Health Connect history gains a private route without a duplicate workout", {
  skip: !api || !importer, timeout: 30_000,
}, async () => {
  const time = Date.now() - 86_400_000;
  const item = {
    externalId: "fixture-route", externalApp: "com.fixture.health",
    startedAt: new Date(time).toISOString(), endedAt: new Date(time + 900_000).toISOString(),
    durationSec: 900, distanceM: 2300,
  };
  const path = [{ lat: 0.1252, lng: -137.2225, t: 0 }, { lat: 0.1258, lng: -137.2225, t: 10000 }];
  const headers = { Authorization: `Bearer ${importer}`, "Content-Type": "application/json" };
  const submit = async (input) => {
    const response = await fetch(api + "/api/workouts/import", {
      method: "POST", headers, body: JSON.stringify({ items: [input] }),
    });
    assert.equal(response.status, 200);
    return response.json();
  };
  const original = (await submit(item)).imported[0].recordId;
  const previewMissing = async () => {
    const response = await fetch(api + "/api/workouts/import/preview", {
      method: "POST", headers, body: JSON.stringify({ items: [item], includeMissingRoutes: true }),
    });
    assert.equal(response.status, 200);
    return (await response.json()).skipped[0].reason;
  };
  assert.equal(await previewMissing(), "ROUTE_BACKFILL");
  assert.equal((await (await getExploration(importer)).json()).workouts.length, 0);
  assert.equal((await submit({ ...item, path: [{ lat: 91, lng: 0, t: 0 }, path[1]] })).skipped[0].reason, "INVALID_PATH");
  assert.equal((await submit({ ...item, path: Array(5001).fill(path[0]) })).skipped[0].reason, "INVALID_PATH");
  const requests = await Promise.all([submit({ ...item, path }), submit({ ...item, path })]);
  assert.deepEqual(requests.flatMap((result) => result.imported).map((row) => row.recordId), [original]);
  assert.equal((await submit(item)).skipped[0].reason, "DUPLICATE_EXTERNAL");
  assert.equal(await previewMissing(), "DUPLICATE_EXTERNAL");
  const history = await (await getExploration(importer)).json();
  assert.deepEqual(history.workouts.map(({ id }) => id), [original]);
  assert.equal(Object.keys(history.visits).length, 1);
  assert.equal((await (await getExploration(otherJwt)).json()).workouts.length, 0);
  const detail = await (await fetch(api + "/api/workouts/" + original, { headers })).json();
  assert.deepEqual(detail.path, []);
  const running = await (await fetch(api + "/api/personal-running", { headers })).json();
  assert.deepEqual([running.runs, running.ghostId, running.badges], [0, null, []]);
  assert.equal((await fetch(api + "/api/me", { method: "DELETE", headers })).status, 204);
  assert.equal((await getExploration(importer)).status, 401);
});

async function open(page, locale = "en") {
  const card = page.getByTestId("exploration-card");
  await card.getByRole("button", { name: actions[locale] }).tap();
  return card;
}

test("Korean growth card stays unique across records navigation and conditional sections", {
  skip: !api || !jwt || !otherJwt, timeout: 75_000,
}, async (t) => {
  const browser = await chromium.launch({ channel: process.env.RUNRACE_LAYOUT_BROWSER_CHANNEL || "chrome" });
  t.after(() => browser.close());
  mkdirSync(output, { recursive: true });
  const evidence = {};
  const requestsByView = {};
  const growthNow = "2026-12-14T07:00:00Z";
  const setServerTime = async (value) => {
    assert.ok((await fetch(api + "/__runrace-test/time", {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ now: value }),
    })).ok);
  };
  try {
    for (const [version, exportDir] of [["baseline", process.env.RUNRACE_GROWTH_BASELINE], ["candidate", resolve("out")]]) {
      if (!exportDir) continue;
      const meters = [];
      const phone = await fixture(browser, 320, "ko", growthNow, { uid, token: jwt, exportDir, notify: false, meters });
      const { page, go, context } = phone;
      const growth = page.getByTestId("running-growth");
      const count = [];
      const sample = async () => {
        await expect(growth.first()).toBeVisible();
        count.push(await growth.count());
        if (version === "candidate") await expect(growth).toHaveCount(1);
      };
      try {
        await setServerTime(growthNow);
        const meter = async (route) => {
          meters.length = 0;
          await go(route);
          await page.waitForLoadState("networkidle");
          return meters.filter(({ path }) => path.startsWith("/api/personal-running") || path === "/api/weekly-goal")
            .map(({ path }) => path);
        };
        requestsByView[version] = {};
        for (const route of ["/", "/records", "/workout"]) requestsByView[version][route] = await meter(route);
        await go("/records");
        await sample();
        if (version === "baseline" && await growth.count() > 1) {
          await page.screenshot({ path: resolve(output, "baseline-growth-duplicate-ko.png"), fullPage: true });
        }
        assert.equal(requestsByView[version]["/"].length, version === "baseline" ? 2 : 1);
        await expect(growth.first().locator("dd").first()).toHaveText("0");
        await expect(growth.first().locator("li")).toHaveCount(4);
        await page.getByRole("button", { name: "이전 달" }).tap();
        await sample();
        await page.getByRole("button", { name: "통계", exact: true }).tap();
        await sample();
        await page.keyboard.press("Escape");
        await go("/records");
        const card = await open(page, "ko");
        await expect(card.getByTestId("exploration-result")).toBeVisible();
        await sample();
        await card.getByRole("button", { name: titles.ko }).tap();
        await sample();
        if (version === "candidate") await growth.screenshot({ path: resolve(output, "growth-ko-old-badges.png") });
        const path = page.getByRole("navigation");
        await path.getByRole("link", { name: "홈", exact: true }).tap();
        await expect(growth).toHaveCount(0);
        await path.getByRole("link", { name: "기록", exact: true }).tap();
        await sample();
        const yearList = (url) => url.pathname === "/api/workouts" && url.searchParams.has("year");
        await page.route(yearList, (route) => completeFixtureRequest(() =>
          route.fulfill({ status: 503, json: { error: "fixture_year_list" } })), { times: 1 });
        await go("/records");
        await expect(page.locator("main .bg-red-50")).toBeVisible();
        await sample();
        const recovered = page.waitForResponse((response) => yearList(new URL(response.url())) && response.ok());
        await page.clock.runFor(10_000);
        await recovered;
        await expect(page.locator("main .bg-red-50")).toHaveCount(0);
        await sample();
        if (version === "baseline" && await growth.count() > 1) {
          await page.screenshot({ path: resolve(output, "baseline-growth-duplicate-ko.png"), fullPage: true });
        }
        await setServerTime("2020-05-12T12:00:00Z");
        await go("/records");
        await sample();
        await expect(growth.first().locator("dd").first()).toHaveText("7");
        if (version === "candidate") await growth.screenshot({ path: resolve(output, "growth-ko-recent.png") });
      } finally {
        evidence[version] = count;
        await context.close();
      }
    }
  } finally {
    await setServerTime(now);
    writeFileSync(resolve(output, "growth-counts.json"), JSON.stringify(evidence, null, 2));
    writeFileSync(resolve(output, "personal-running-requests.json"), JSON.stringify(requestsByView, null, 2));
  }
});

async function assertHistory(card, locale = "en") {
  const result = card.getByTestId("exploration-result");
  await expect(result).toContainText("2");
  const mapControls = card.getByText(controls[locale], { exact: true });
  if (await mapControls.locator("..").getAttribute("open") === null) await mapControls.tap();
  const ranges = card.getByTestId("exploration-range");
  const selection = card.getByTestId("exploration-workout");
  const dialog = card.getByRole("dialog");
  const options = dialog.getByRole("option");
  await ranges.tap();
  await expect(dialog).toHaveAccessibleName(await dialog.getByRole("listbox").getAttribute("aria-label"));
  await expect(options).toHaveCount(2);
  await options.first().tap();
  await expect(ranges).toBeFocused();
  await selection.tap();
  await expect(options).toHaveCount(100);
  const visibleRows = await options.evaluateAll((buttons) => {
    const list = buttons[0].closest('[role="listbox"]').getBoundingClientRect();
    return buttons.filter((button) => {
      const bounds = button.getBoundingClientRect();
      return bounds.top >= list.top && bounds.bottom <= list.bottom;
    }).length;
  });
  assert.ok(visibleRows >= 4);
  await card.page().keyboard.press("End");
  await expect(options.last()).toBeFocused();
  await card.page().keyboard.press("Home");
  await expect(options.first()).toBeFocused();
  await card.page().keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  await expect(selection).toBeFocused();
  await ranges.tap();
  await options.last().tap();
  await selection.tap();
  await expect(options).toHaveCount(33);
  await options.last().tap();
  await expect(selection).toBeFocused();
  await expect(card.getByTestId("local-exploration").locator("text")).toHaveText("2");
  await expect(card.getByTestId("exploration-new-cell")).toHaveCount(0);
  await expect(result).toContainText("2");
  await selection.tap();
  await expect(options.last()).toHaveAttribute("aria-selected", "true");
  await dialog.getByRole("button").first().tap();
  await expect(selection).toBeFocused();
}

const captureCard = (card, name) => card.screenshot({
  path: resolve(output, `${name}.png`),
  style: "header, nav { visibility: hidden !important; }",
});

async function compareKoreanCards(browser) {
  const results = {};
  for (const version of comparison ? ["before", "after"] : ["after"]) {
    const before = version === "before";
    const meters = [];
    const device = await fixture(browser, 320, "ko", now, {
      notify: false, uid, token: jwt, meters, exportDir: before ? comparison : undefined,
    });
    const { page, context, go } = device;
    try {
      const card = page.getByTestId("exploration-card");
      const toggle = card.getByRole("button", { name: before ? titles.ko : actions.ko });
      async function measure(action) {
        meters.length = 0;
        await action();
        await page.waitForLoadState("networkidle");
        return meters.map(({ kind, path, method }) => `${kind} ${method} ${path}`).sort();
      }
      results[version] = {
        home: await measure(async () => { await go("/"); await expect(page.getByTestId("weekly-goal-card")).toBeVisible(); }),
        closed: await measure(async () => { await go("/records"); await expect(toggle).toBeVisible(); }),
      };
      await captureCard(card, `${version}-ko-320-closed`);
      const maps = await page.evaluate(() => window.fixtureMapInstances);
      results[version].open = await measure(async () => {
        await toggle.focus();
        await page.keyboard.press("Enter");
        await expect(card.getByTestId(before ? "local-exploration" : "exploration-result")).toBeVisible();
      });
      assert.deepEqual(results[version].open, [`api GET ${endpoint}`]);
      assert.equal(await page.evaluate(() => window.fixtureMapInstances), maps);
      if (!before) {
        await expect(card.getByTestId("local-exploration")).toBeHidden();
        await expect(card.getByTestId("exploration-result")).toHaveText("이번 러닝에서 새 구역 2칸");
        await expect(card.getByTestId("exploration-new-cell")).toHaveCount(2);
      }
      await captureCard(card, `${version}-ko-320-latest`);
      await card.getByRole("button", { name: titles.ko }).tap();
      results[version].reopen = await measure(async () => {
        await toggle.tap();
        await expect(card.getByTestId(before ? "local-exploration" : "exploration-result")).toBeVisible();
      });
      assert.deepEqual(results[version].reopen, []);
    } finally {
      await context.close();
    }
  }
  if (comparison) assert.deepEqual(results.after, results.before);
  writeFileSync(resolve(output, "before-after-requests.json"), JSON.stringify(results, null, 2));
}

test("the existing detail map draws exploration cells over an offline street map", {
  skip: !api || !basemap || !mapToken, timeout: 65_000,
}, async (t) => {
  const browser = await chromium.launch({
    channel: process.env.RUNRACE_LAYOUT_BROWSER_CHANNEL || "chrome",
    args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader"],
  });
  t.after(() => browser.close());
  const response = await getExploration(mapToken);
  assert.ok(response.ok);
  const { latestNew, workouts } = await response.json();
  assert.equal(latestNew.length, 2);
  const { id } = workouts[0];
  const meters = [];
  const { page, context, go } = await fixture(browser, 320, "ko", now, { notify: false, token: mapToken, meters });
  t.after(() => context.close());
  const external = [];
  page.on("request", (request) => {
    const url = new URL(request.url());
    if (/^https?:$/.test(url.protocol) && url.hostname !== "runrace-personal-running.test") {
      external.push(url.hostname);
    }
  });

  let styleRequests = 0;
  const png = readFileSync(basemap).toString("base64");
  await page.route("https://api.mapbox.com/styles/v1/mapbox/streets-v12**", (route) => {
    styleRequests++;
    return route.fulfill({ json: {
      version: 8,
      sources: { "offline-streets": {
        type: "image", url: `data:image/png;base64,${png}`,
        coordinates: [[-122.472, 37.774], [-122.463, 37.774], [-122.463, 37.766], [-122.472, 37.766]],
        attribution: '<a href="https://www.openstreetmap.org/copyright">© OpenStreetMap contributors</a>',
      } },
      layers: [
        { id: "block-background", type: "background", paint: { "background-color": "#e9e6e0" } },
        { id: "offline-streets", type: "raster", source: "offline-streets", paint: { "raster-fade-duration": 0 } },
      ],
    } });
  });

  await go(`/workouts/${id}`);
  const detailMap = page.getByRole("region", { name: titles.ko });
  const toggle = detailMap.getByRole("button", { name: "탐험 구역 표시" });
  const legend = detailMap.getByRole("list", { name: "탐험 구역 범례" });
  const canvas = detailMap.locator(".mapboxgl-canvas");
  await expect(canvas).toBeVisible();
  await expect.poll(() => styleRequests).toBe(1);
  await page.waitForLoadState("networkidle");
  await page.clock.runFor(1500);
  const beforeSize = await canvas.boundingBox();
  const before = await canvas.screenshot();
  await captureCard(detailMap, "before-ko-320-street-map");
  const externalBefore = external.length;
  const apiBefore = meters.length;
  assert.equal(await page.evaluate(() => window.fixtureMapInstances), 1);
  await toggle.focus();
  await page.keyboard.press("Enter");
  await expect(toggle).toHaveAttribute("aria-pressed", "true");
  await expect(legend).toContainText("실선: 최근 운동에서 새로 방문");
  await expect(legend).toContainText("점선: 이미 방문");
  await page.clock.runFor(1500);
  await expect.poll(async () => (await canvas.screenshot()).equals(before)).toBe(false);
  await captureCard(detailMap, "after-ko-320-street-map");
  await toggle.tap();
  await expect(legend).toHaveCount(0);
  await expect.poll(async () => (await canvas.screenshot()).equals(before)).toBe(true);
  await toggle.tap();
  await expect(legend).toBeVisible();
  await page.waitForLoadState("networkidle");
  assert.deepEqual(await canvas.boundingBox(), beforeSize);
  assert.deepEqual(meters.slice(apiBefore).map(({ kind, path }) => ({ kind, path })), [{ kind: "api", path: endpoint }]);
  assert.equal(external.length - externalBefore, 0);
  assert.equal(styleRequests, 1);
  assert.equal(await page.evaluate(() => window.fixtureMapInstances), 1);
  const painted = await canvas.screenshot();
  await canvas.focus();
  await page.keyboard.press("ArrowRight");
  await page.clock.runFor(1000);
  await expect.poll(async () => (await canvas.screenshot()).equals(painted)).toBe(false);
  writeFileSync(resolve(output, "street-map-requests.json"), JSON.stringify({
    existingMapInstances: 1, existingStyleRequests: 1, overlayMapInstances: 0,
    overlayExternalAttempts: 0, overlayAggregateRequests: 1, cachedToggleRequests: 0,
  }, null, 2));
  const overlayNames = {
    en: "Exploration zones", ja: "探索エリアを表示", es: "Mostrar zonas de exploración", zh: "显示探索区域",
  };
  for (const [locale, name] of Object.entries(overlayNames)) {
    await page.goto(new URL(`/workouts/${id}?lang=${locale}&exploration=1`, page.url()).href);
    const panel = page.getByRole("region", { name: titles[locale] });
    await expect(panel.getByRole("button", { name })).toHaveAttribute("aria-pressed", "true");
    await expect(panel.getByRole("list")).toBeVisible();
    assert.ok(await panel.evaluate((element) => element.scrollWidth <= element.clientWidth &&
      document.documentElement.scrollWidth <= document.documentElement.clientWidth));
  }
});

test("account-wide exploration restores unread routes and never shows the previous account", {
  skip: !api || !jwt || !otherJwt, timeout: 180_000,
}, async (t) => {
  // The local harness seeds 130 repeated, two oldest imported/revisited and one latest unique route.
  assert.equal(new URL(api).hostname, "127.0.0.1");
  assert.equal((await fetch(api + endpoint)).status, 401);
  const response = await getExploration();
  assert.equal(response.status, 200);
  assert.match(response.headers.get("cache-control"), /no-store/);
  const history = await response.clone().json();
  assert.equal(history.workouts.length, 133);
  assert.equal(Object.keys(history.visits).length, 4);
  assert.equal(history.latestNew.length, 2);
  const bytes = (await response.arrayBuffer()).byteLength;
  assert.deepEqual(await (await getExploration(otherJwt)).json(), { visits: {}, latestNew: [], workouts: [] });
  mkdirSync(output, { recursive: true });

  const browser = await chromium.launch({ channel: process.env.RUNRACE_LAYOUT_BROWSER_CHANNEL || "chrome" });
  t.after(() => browser.close());
  await compareKoreanCards(browser);
  const requests = [];
  const mobile = await fixture(browser, 360, "en", now, {
    notify: false, uid, token: jwt, meters: requests,
  });
  const { page, context, go } = mobile;
  const errors = [];
  page.on("pageerror", ({ message }) => errors.push(message));
  await go("/");
  await page.waitForLoadState("networkidle");
  assert.equal(requests.filter(({ path }) => path === endpoint).length, 0);
  await go("/records");
  await expect(page.getByTestId("exploration-card")).toBeVisible();
  await page.waitForLoadState("networkidle");
  assert.equal(requests.filter(({ path }) => path === endpoint).length, 0);
  const start = requests.length;
  const mapCount = await page.evaluate(() => window.fixtureMapInstances);
  const started = performance.now();
  const card = await open(page);
  await expect(card.getByTestId("exploration-result")).toHaveText("New cells this run: 2");
  await expect(card.getByTestId("exploration-new-cell")).toHaveCount(2);
  const firstOpenMs = Math.round(performance.now() - started);
  await assertHistory(card);
  await card.getByRole("button", { name: "Pan north" }).tap();
  await card.getByRole("button", { name: "Pan south" }).tap();
  await card.getByRole("button", { name: "Jump to another visited area" }).tap();
  await expect(card.getByTestId("local-exploration").locator("text")).toHaveText(["1", "1"]);
  await page.waitForLoadState("networkidle");
  assert.deepEqual(requests.slice(start).map(({ kind, path, method }) => ({ kind, path, method })),
    [{ kind: "api", path: endpoint, method: "GET" }]);
  assert.equal(await page.evaluate(() => window.fixtureMapInstances), mapCount);
  await card.getByRole("button", { name: titles.en }).tap();
  await open(page);
  await expect(card.getByTestId("local-exploration")).toBeVisible();
  assert.equal(requests.slice(start).filter(({ path }) => path === endpoint).length, 1);
  writeFileSync(resolve(output, "network.json"), JSON.stringify({
    firstOpenMs, responseBytes: bytes, homeExplorationRequests: 0, closedExplorationRequests: 0,
    accountRequests: 1, cachedReopenRequests: 0, detailRequests: 0,
    externalRequests: 0, mapInstancesAdded: 0,
  }, null, 2));

  await card.getByRole("button", { name: titles.en }).tap();
  await page.clock.fastForward(61_000);
  await open(page);
  await expect.poll(() => requests.slice(start).filter(({ path }) => path === endpoint).length).toBe(2);
  await expect(card.getByTestId("local-exploration")).toBeVisible();
  await page.evaluate((account) => window.dispatchEvent(
    new CustomEvent("runrace-workout-routes-changed", { detail: account })), uid);
  await expect.poll(() => requests.slice(start).filter(({ path }) => path === endpoint).length).toBe(3);
  await expect(card.getByTestId("exploration-result")).toBeVisible();
  const writer = await context.newPage();
  await writer.goto(new URL("/privacy", page.url()).href);
  await writer.evaluate((account) => {
    const channel = new BroadcastChannel("runrace-workout-routes-changed");
    channel.postMessage(account);
    channel.close();
  }, uid);
  await expect.poll(() => requests.slice(start).filter(({ path }) => path === endpoint).length).toBe(4);
  await writer.close();

  for (const locale of Object.keys(titles)) {
    const device = await fixture(browser, 320, locale, now, { notify: false, uid, token: jwt });
    try {
      await device.go("/records");
      await expect(device.page.getByRole("button", { name: actions[locale] })).toBeVisible();
      const newCard = await open(device.page, locale);
      await assertHistory(newCard, locale);
      if (locale === "ko") {
        await expect(newCard.getByTestId("exploration-focus")).toContainText("이전 운동");
        await expect(newCard.getByTestId("exploration-result")).toHaveText("이번 러닝에서 새 구역 2칸");
        await expect(newCard.getByRole("link", { name: "운동 지도에서 탐험 구역 보기" }))
          .toHaveAttribute("href", `/workouts/${history.workouts.at(-1).id}?exploration=1`);
        await expect(newCard.getByRole("img", { name: "격자 미리보기" })).toHaveAccessibleDescription(/이전 운동.*숫자 = 방문 횟수/);
        await captureCard(newCard, "after-ko-320-earlier");
        await newCard.getByTestId("exploration-workout").tap();
        await device.page.screenshot({ path: resolve(output, "open-workout-ko-320.png") });
        await device.page.keyboard.press("Escape");
        await newCard.getByTestId("exploration-range").tap();
        await device.page.screenshot({ path: resolve(output, "open-range-ko-320.png") });
        await device.page.keyboard.press("Escape");
        await device.page.emulateMedia({ colorScheme: "dark" });
        await newCard.getByTestId("exploration-workout").tap();
        await expect(newCard.getByRole("option", { selected: true })).toBeVisible();
        await device.page.screenshot({ path: resolve(output, "open-workout-ko-dark-320.png") });
        await device.page.keyboard.press("Escape");
      }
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
  await expect(card.getByRole("button", { name: actions.en })).toHaveAttribute("aria-expanded", "false");
  releaseReply();
  await expect(card.getByTestId("local-exploration")).toHaveCount(0);
  // The original document proved the old reply cannot repopulate its map. Model a
  // completed sign-in before the next records document starts Firebase restoration.
  await tab.close();
  await page.evaluate((account) => window.fixtureRestoreUserOnReentry(account), {
    nextProfile: session("browser-other"), nextToken: otherJwt,
  });
  await go("/records");
  await page.bringToFront();
  const mapButton = card.getByRole("button", { name: actions.en });
  const pendingOther = page.waitForResponse((r) => new URL(r.url()).pathname === endpoint, { timeout: 8_000 })
    .then((response) => ({ response }), (failure) => ({ failure }));
  await mapButton.tap();
  await expect(card.getByRole("button", { name: titles.en })).toHaveAttribute("aria-expanded", "true");
  const observed = await pendingOther;
  if (!observed.response) {
    throw new Error(JSON.stringify({
      location: new URL(page.url()).pathname,
      card: await card.innerText(),
      requests: requests.slice(-18).map(({ host, path, method }) => ({ host, path, method })),
      authUid: await page.evaluate(() => localStorage.getItem("runrace_auth_uid")),
    }), { cause: observed.failure });
  }
  const other = observed.response;
  assert.equal(other.status(), 200);
  assert.equal((await other.request().allHeaders()).authorization, `Bearer ${otherJwt}`);
  await expect(card).toContainText("Record an outdoor GPS run to fill cells as you pass through them.");
  await expect(card.getByTestId("local-exploration")).toHaveCount(0);

  const empty = await fixture(browser, 320, "ko", now, { notify: false, uid: "browser-other", token: otherJwt });
  try {
    await empty.go("/records");
    const emptyCard = await open(empty.page, "ko");
    const startWorkout = emptyCard.getByRole("link", { name: "운동 시작하기" });
    await expect(startWorkout).toHaveAttribute("href", "/workout");
    await captureCard(emptyCard, "after-ko-320-empty");
    await startWorkout.tap();
    await empty.page.waitForURL((url) => url.pathname === "/workout");
  } finally {
    await empty.context.close();
  }

  // Delete the latest workout in its own detail page while the Korean map is open.
  const korean = await fixture(browser, 320, "ko", now, { notify: false, uid, token: jwt });
  try {
    await korean.go("/records");
    const koreanCard = await open(korean.page, "ko");
    await expect(koreanCard.getByTestId("exploration-result")).toHaveText("이번 러닝에서 새 구역 2칸");
    const latest = history.workouts[0].id;
    const detail = koreanCard.getByRole("link", { name: "운동 지도에서 탐험 구역 보기" });
    await expect(detail).toHaveAttribute("href", `/workouts/${latest}?exploration=1`);
    const reader = await korean.context.newPage();
    await reader.goto(korean.page.url());
    const readerCard = await open(reader, "ko");
    await expect(readerCard.getByTestId("exploration-result")).toHaveText("이번 러닝에서 새 구역 2칸");
    await korean.page.bringToFront();
    await detail.tap();
    await korean.page.waitForURL((url) => url.pathname === `/workouts/${latest}`);
    await expect(korean.page.getByRole("button", { name: "탐험 구역 표시" })).toHaveAttribute("aria-pressed", "true");
    await korean.page.getByRole("button", { name: "삭제하기", exact: true }).tap();
    const deleted = korean.page.waitForResponse((r) => new URL(r.url()).pathname === `/api/workouts/${latest}/delete`);
    await korean.page.getByRole("alertdialog").getByRole("button", { name: "삭제", exact: true }).tap();
    assert.ok((await deleted).ok());
    await expect(readerCard.getByTestId("exploration-result")).toHaveText("이번 러닝에서 새 구역 0칸");
    await korean.go("/records");
    await open(korean.page, "ko");
    await expect(koreanCard.getByTestId("exploration-result")).toHaveText("이번 러닝에서 새 구역 0칸");
    await expect(koreanCard).toContainText("이번 운동도 GPS 기록에 남았어요.");
    await expect(koreanCard.getByTestId("exploration-new-cell")).toHaveCount(0);
    await expect(detail).not.toHaveAttribute("href", `/workouts/${latest}?exploration=1`);
    await captureCard(koreanCard, "after-ko-320-zero");
  } finally {
    await korean.context.close();
  }
  await page.evaluate((account) => window.fixtureRestoreUserOnReentry(account), {
    nextProfile: session(uid), nextToken: jwt,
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
