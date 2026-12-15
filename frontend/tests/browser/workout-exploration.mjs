import assert from "node:assert/strict";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { test } from "node:test";
import { chromium, expect } from "playwright/test";
import { fixture } from "./personal-running-fixture.mjs";

const api = process.env.RUNRACE_BROWSER_API;
const historyToken = process.env.RUNRACE_EXPLORATION_JWT;
const otherToken = process.env.RUNRACE_BROWSER_OTHER_JWT;
const runner = process.env.RUNRACE_BROWSER_JWT;
const importer = process.env.RUNRACE_IMPORT_JWT;
const baseline = process.env.RUNRACE_EXPLORATION_UI_BASELINE;
const basemap = process.env.RUNRACE_EXPLORATION_FIXTURE_MAP;
const output = resolve("../backend/target/workout-exploration-screens");
const endpoint = "/api/workouts/exploration";
const now = new Date(Date.now() - 30 * 60_000).toISOString();
const titles = ["내가 달린 동네", "Where I’ve run", "走った街", "Por dónde he corrido", "我跑过的街区"];

const auth = (token) => ({ Authorization: `Bearer ${token}`, "Content-Type": "application/json" });
const get = (token, query = "") => fetch(api + endpoint + query, { headers: auth(token) });
const read = async (token, query) => {
  const response = await get(token, query);
  assert.ok(response.ok, await response.clone().text());
  assert.match(response.headers.get("cache-control"), /no-store/);
  return response.json();
};

test("consented GPS import, delayed duplicate backfill and withdrawal stay private", {
  skip: !api || !importer, timeout: 30_000,
}, async () => {
  const time = Date.now() - 86_400_000;
  const item = {
    externalId: "fixture-route", externalApp: "com.fixture.health",
    startedAt: new Date(time).toISOString(), endedAt: new Date(time + 900_000).toISOString(),
    durationSec: 900, distanceM: 2300,
  };
  const path = [{ lat: 0.1252, lng: -137.2225, t: 0 }, { lat: 0.1258, lng: -137.2225, t: 10000 }];
  const submit = async (input) => {
    const response = await fetch(api + "/api/workouts/import", {
      method: "POST", headers: auth(importer), body: JSON.stringify({ items: [input] }),
    });
    assert.equal(response.status, 200);
    return response.json();
  };
  const recordId = (await submit(item)).imported[0].recordId;
  assert.equal((await read(importer)).workout, null);
  assert.equal((await submit({ ...item, path: [{ lat: 91, lng: 0, t: 0 }, path[1]] })).skipped[0].reason, "INVALID_PATH");
  const requests = await Promise.all([submit({ ...item, path }), submit({ ...item, path })]);
  assert.deepEqual(requests.flatMap((result) => result.imported).map((row) => row.recordId), [recordId]);
  const imported = await read(importer, `?workoutId=${recordId}`);
  assert.deepEqual([imported.workout.id, imported.workout.newMeters, imported.totalMeters], [recordId, 67, 67]);
  assert.equal(imported.discovered.length, 1);
  const detail = await (await fetch(api + "/api/workouts/" + recordId, { headers: auth(importer) })).json();
  assert.deepEqual(detail.path, []);
  assert.equal((await read(otherToken, `?workoutId=${recordId}`)).workout, null);
  assert.equal((await fetch(api + "/api/me", { method: "DELETE", headers: auth(importer) })).status, 204);
  assert.equal((await get(importer)).status, 401);
});

test("records enter the private map, historical workouts and account switches use their own results", {
  skip: !api || !historyToken || !otherToken, timeout: 90_000,
}, async (t) => {
  assert.equal(new URL(api).hostname, "127.0.0.1");
  assert.equal((await fetch(api + endpoint)).status, 401);
  const history = await read(historyToken);
  assert.ok(history.workout.newMeters > 100);
  const latest = history.workout.id;
  const prior = latest - 1;
  assert.equal((await read(historyToken, `?workoutId=${prior}`)).workout.newMeters, 0);
  assert.equal((await read(otherToken, `?workoutId=${latest}`)).workout, null);

  const browser = await chromium.launch({ channel: process.env.RUNRACE_LAYOUT_BROWSER_CHANNEL || "chrome" });
  t.after(() => browser.close());
  const requests = [];
  const { context, page, go } = await fixture(browser, 320, "en", now, {
    uid: "browser-history", token: historyToken, notify: false, meters: requests,
  });
  t.after(() => context.close());
  const latestLink = page.getByRole("button", { name: "Open my latest GPS run on the map" });
  for (const route of ["/", "/records"]) {
    const before = requests.length;
    await go(route);
    await page.waitForLoadState("networkidle");
    assert.equal(requests.slice(before).filter(({ path }) => path === endpoint || /^\/api\/workouts\/\d+$/.test(path)).length, 0);
  }
  await expect(page.getByTestId("running-growth")).toHaveCount(1);
  await latestLink.tap();
  await page.waitForURL((url) => url.pathname === `/workouts/${latest}` && url.searchParams.get("exploration") === "1");
  await expect(page.getByTestId("street-distance")).toHaveText(`${history.workout.newMeters} m`);
  await go(`/workouts/${prior}?exploration=1`);
  await expect(page.getByTestId("street-distance")).toHaveText("0 m");
  await expect(page.getByRole("button", { name: "This run’s discoveries" })).toHaveAttribute("aria-pressed", "true");

  const other = {
    nextProfile: { localId: "browser-other", displayName: "Other Runner", email: "other@example.test", emailVerified: true },
    nextToken: otherToken,
  };
  await page.evaluate((credentials) => window.fixtureSwitchUser(credentials), other);
  await go("/records");
  await latestLink.tap();
  await expect(page.getByText("Record a workout with a usable GPS route to see the streets you’ve run.")).toBeVisible();
  await expect(page.getByTestId("street-map")).toHaveCount(0);
  await page.evaluate((credentials) => window.fixtureRestoreUserOnReentry(credentials), {
    nextProfile: { localId: "browser-history", displayName: "Returning Runner", email: "fixture@example.test", emailVerified: true },
    nextToken: historyToken,
  });
  await go("/records");
  await latestLink.tap();
  await expect(page.getByTestId("street-distance")).toHaveText(`${history.workout.newMeters} m`);
  await go(`/workouts/${latest}/share?exploration=1`);
  await expect(page.getByTestId("street-map")).toHaveCount(0);
  await expect(page.getByRole("heading", { name: titles[1] })).toHaveCount(0);
});

// Synthetic points interpolated along named real streets in the offline OpenStreetMap fixture.
const northWest = [37.773306, -122.468049]; // Fulton St and 10th Ave
const northEast = [37.773404, -122.465898]; // Fulton St and 8th Ave
const southEast = [37.772685, -122.465845]; // 8th Ave and JFK Promenade
const southWest = [37.772526, -122.467998]; // JFK Promenade
const route = [northWest, northEast, southEast, [37.772602, -122.466469], [37.772565, -122.466763],
  southWest, [37.772780, -122.468133], northWest];

function interpolate(waypoints) {
  return waypoints.flatMap(([lat, lng], i) => {
    if (!i) return [{ lat, lng }];
    const [fromLat, fromLng] = waypoints[i - 1];
    const steps = Math.ceil(Math.hypot(lat - fromLat, (lng - fromLng) * .79) * 111_195 / 16);
    return Array.from({ length: steps }, (_, j) => ({
      lat: fromLat + (lat - fromLat) * (j + 1) / steps,
      lng: fromLng + (lng - fromLng) * (j + 1) / steps,
    }));
  });
}

async function seed(waypoints, startedAt, distanceM) {
  const response = await fetch(api + "/api/workouts", {
    method: "POST", headers: auth(runner), body: JSON.stringify({
      clientWorkoutId: crypto.randomUUID(), startedAt,
      endedAt: new Date(Date.parse(startedAt) + 600_000).toISOString(),
      path: interpolate(waypoints).map((p, i) => ({ ...p, t: i * 5000 })),
      durationSec: 600, distanceM,
    }),
  });
  assert.ok(response.ok, await response.clone().text());
  return (await response.json()).id;
}

async function mountOfflineBasemap(page, meters = []) {
  const png = basemap && readFileSync(basemap).toString("base64");
  await page.route("https://api.mapbox.com/styles/v1/mapbox/streets-v12**", (request) => {
    const { hostname, pathname } = new URL(request.request().url());
    meters.push({ kind: "external", host: hostname, path: pathname, method: "GET" });
    return request.fulfill({ json: {
    version: 8,
    sources: png ? { streets: {
      type: "image", url: `data:image/png;base64,${png}`,
      coordinates: [[-122.472, 37.774], [-122.463, 37.774], [-122.463, 37.766], [-122.472, 37.766]],
      attribution: '<a href="https://www.openstreetmap.org/copyright">© OpenStreetMap contributors</a>',
    } } : {},
    layers: [
      { id: "background", type: "background", paint: { "background-color": "#e9e6e0" } },
      ...(png ? [{ id: "streets", type: "raster", source: "streets", paint: { "raster-fade-duration": 0 } }] : []),
    ],
    } });
  });
}

const capture = (locator, filename) => locator.screenshot({
  path: resolve(output, filename),
  style: "header, nav { visibility: hidden !important; }",
  animations: "disabled",
});
const requests = (meters) => ({
  app: meters.filter(({ kind }) => kind === "api").map(({ method, path }) => `${method} ${path}`).sort(),
  maps: meters.filter(({ host }) => host.includes("mapbox.com")).map(({ path }) => path).sort(),
});

async function orangeBounds(page, canvas) {
  const png = (await canvas.screenshot()).toString("base64");
  return page.evaluate(async (imageData) => {
    const image = new Image();
    image.src = `data:image/png;base64,${imageData}`;
    await image.decode();
    const buffer = document.createElement("canvas");
    buffer.width = image.width;
    buffer.height = image.height;
    const context = buffer.getContext("2d");
    context.drawImage(image, 0, 0);
    const { data } = context.getImageData(0, 0, image.width, image.height);
    let left = image.width;
    let top = image.height;
    let right = 0;
    let bottom = 0;
    for (let i = 0; i < data.length; i += 4) {
      if (data[i] !== 255 || data[i + 1] !== 91 || data[i + 2] !== 22) continue;
      const x = (i / 4) % image.width;
      const y = Math.floor(i / 4 / image.width);
      left = Math.min(left, x);
      top = Math.min(top, y);
      right = Math.max(right, x);
      bottom = Math.max(bottom, y);
    }
    return right > left ? [left, top, right, bottom] : null;
  }, png);
}

test("Korean mobile app saves a run, renders the actual street overlay, and reuses the map across modes", {
  skip: !api || !runner, timeout: 120_000,
}, async (t) => {
  mkdirSync(output, { recursive: true });
  const earlier = (days) => new Date(Date.parse(now) - days * 86_400_000).toISOString();
  await seed([northWest, northEast, [37.773637, -122.463766]], earlier(2), 380);
  await seed([[37.773211, -122.470182], northWest, [37.772780, -122.468133], southWest], earlier(1), 290);
  const browser = await chromium.launch({
    channel: process.env.RUNRACE_LAYOUT_BROWSER_CHANNEL || "chrome",
    args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader"],
  });
  t.after(() => browser.close());
  const meters = [];
  const { context, page, go } = await fixture(browser, 390, "ko", now, {
    initial: northWest, notify: false, meters, deviceScaleFactor: 2,
  });
  t.after(() => context.close());
  await mountOfflineBasemap(page, meters);
  const errors = [];
  page.on("pageerror", ({ message }) => errors.push(message));

  await go("/workout");
  await page.getByRole("button", { name: "운동 시작", exact: true }).tap();
  await page.clock.runFor(4500);
  const pause = page.getByRole("button", { name: "일시정지", exact: true });
  await expect(pause).toBeVisible();
  for (const p of interpolate(route)) {
    await page.clock.runFor(5000);
    await page.evaluate(({ lat, lng }) => window.emitRunPoint(lat, lng), p);
  }
  await pause.tap();
  const saved = page.waitForResponse((r) => new URL(r.url()).pathname === "/api/workouts" && r.request().method() === "POST");
  await page.getByRole("button", { name: "종료", exact: true }).tap();
  const response = await saved;
  assert.ok(response.ok(), await response.text());
  const { id } = await response.json();
  const data = await read(runner, `?workoutId=${id}`);
  assert.ok(data.workout.newMeters > 160 && data.workout.newMeters < 410, JSON.stringify(data.workout));
  assert.ok(data.totalMeters > data.workout.newMeters);
  const metersLabel = `${data.workout.newMeters} m`;
  await expect(page.getByTestId("completion-street-distance")).toHaveText(metersLabel);
  if (basemap) await capture(page.getByRole("dialog").filter({ has: page.getByTestId("completion-street-distance") }), "03-completion-ko-mobile.png");
  await page.getByRole("button", { name: "지금은 건너뛰기", exact: true }).tap();
  await page.waitForURL((url) => url.pathname === `/workouts/${id}`);
  const region = page.getByRole("region", { name: titles[0] });
  const canvas = region.locator(".mapboxgl-canvas");
  await expect(canvas).toBeVisible();
  await page.waitForLoadState("networkidle");
  await page.clock.runFor(1500);
  assert.equal(await orangeBounds(page, canvas), null);
  const beforeRequests = meters.length;
  assert.equal(await page.evaluate(() => window.fixtureMapInstances), 1);

  await region.getByRole("button", { name: "탐험 지도 보기" }).tap();
  await expect(region.getByRole("button", { name: "오늘의 발견" })).toHaveAttribute("aria-pressed", "true");
  await expect(region.getByTestId("street-distance")).toHaveText(metersLabel);
  await expect(region.locator(".street-map-bubble")).toBeVisible();
  await expect.poll(async () => Boolean(await orangeBounds(page, canvas))).toBe(true);
  const painted = await orangeBounds(page, canvas);
  if (basemap) await capture(region, "01-discovery-ko-mobile.png");
  const openRequests = meters.length;
  await region.getByRole("button", { name: "지금까지 달린 길" }).tap();
  await expect(region.getByText("같은 길은 한 번만 세었어요")).toBeVisible();
  await expect(region.locator(".street-map-bubble")).toHaveCount(0);
  const cumulative = await orangeBounds(page, canvas);
  assert.ok(cumulative?.every((value, i) => Math.abs(value - painted[i]) <= 2));
  if (basemap) await capture(region, "02-cumulative-ko-mobile.png");
  await region.getByRole("button", { name: "오늘의 발견" }).tap();
  await region.getByRole("button", { name: "운동 경로 보기" }).tap();
  await expect.poll(() => orangeBounds(page, canvas)).toBe(null);
  await page.waitForLoadState("networkidle");
  assert.equal(await page.evaluate(() => window.fixtureMapInstances), 1);
  const openNetwork = requests(meters.slice(beforeRequests, openRequests));
  const toggleNetwork = requests(meters.slice(openRequests));
  assert.deepEqual(openNetwork, { app: [`GET ${endpoint}`], maps: [] });
  assert.deepEqual(toggleNetwork, { app: [], maps: [] });
  assert.deepEqual(errors, []);

  const comparisons = {};
  if (baseline) {
    for (const [name, exportDir] of [["baseline", baseline], ["candidate", resolve("out")]]) {
      const calls = [];
      const device = await fixture(browser, 390, "ko", now, { exportDir, notify: false, meters: calls, initial: northWest });
      try {
        await mountOfflineBasemap(device.page, calls);
        comparisons[name] = {};
        for (const path of ["/", "/records", `/workouts/${id}`]) {
          calls.length = 0;
          await device.go(path);
          await device.page.waitForLoadState("networkidle");
          comparisons[name][path] = { ...requests(calls), instances: await device.page.evaluate(() => window.fixtureMapInstances) };
        }
      } finally {
        await device.context.close();
      }
    }
    assert.deepEqual(comparisons.candidate, comparisons.baseline);
  }
  writeFileSync(resolve(output, "street-map-requests.json"), JSON.stringify({
    comparisons, open: openNetwork, toggles: toggleNetwork, mapInstances: 1,
    workout: data.workout, totalMeters: data.totalMeters, responseBytes: JSON.stringify(data).length,
  }, null, 2));

  for (const [i, locale] of ["ko", "en", "ja", "es", "zh"].entries()) {
    const phone = await fixture(browser, 320, locale, now, { notify: false, unit: "mi", initial: northWest });
    try {
      await mountOfflineBasemap(phone.page);
      await phone.go(`/workouts/${id}?exploration=1`);
      const panel = phone.page.getByRole("region", { name: titles[i] });
      await expect(panel.getByTestId("street-distance")).toContainText("ft");
      assert.ok(await panel.evaluate((element) => element.scrollWidth <= element.clientWidth &&
        document.documentElement.scrollWidth <= document.documentElement.clientWidth), locale);
    } finally {
      await phone.context.close();
    }
  }
});
