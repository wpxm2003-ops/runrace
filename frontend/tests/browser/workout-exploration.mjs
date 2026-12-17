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
const beforeContinuity = process.env.RUNRACE_EXPLORATION_CAPTURE_BASELINE === "1";
const beforeMinimum = process.env.RUNRACE_EXPLORATION_CAPTURE_BEFORE_50M === "1";
const output = resolve("../backend/target/workout-exploration-screens");
const endpoint = "/api/workouts/exploration/streets";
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

async function setServerTime(instant) {
  const response = await fetch(api + "/__runrace-test/time", {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ now: instant }),
  });
  assert.ok(response.ok, await response.clone().text());
}

async function progress(token) {
  const response = await fetch(api + "/api/personal-running", { headers: auth(token) });
  assert.ok(response.ok, await response.clone().text());
  const { challenge, runs, distanceM } = await response.json();
  return { phase: challenge.phase, progress: challenge.progress, runs, distanceM };
}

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
  const legacyResponse = await fetch(api + "/api/workouts/exploration", { headers: auth(historyToken) });
  assert.ok(legacyResponse.ok);
  assert.match(legacyResponse.headers.get("cache-control"), /no-store/);
  const legacy = await legacyResponse.json();
  assert.equal(legacy.workouts.length, 133);
  assert.ok(Object.keys(legacy.visits).length > 0 && legacy.latestNew.length > 0);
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

function routeDistanceM(points) {
  const rad = (degrees) => degrees * Math.PI / 180;
  return Math.round(points.slice(1).reduce((sum, b, i) => {
    const a = points[i];
    const h = Math.sin(rad(b.lat - a.lat) / 2) ** 2
      + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(rad(b.lng - a.lng) / 2) ** 2;
    return sum + 12_742_000 * Math.asin(Math.sqrt(h));
  }, 0));
}

async function seed(waypoints, startedAt, token, timeZone) {
  const date = new Date(startedAt);
  const startedAtLocal = date.toLocaleString("sv-SE", { timeZone }).replace(" ", "T");
  const points = interpolate(waypoints);
  const response = await fetch(api + "/api/workouts", {
    method: "POST", headers: auth(token), body: JSON.stringify({
      clientWorkoutId: crypto.randomUUID(), startedAt, startedAtLocal,
      endedAt: new Date(date.getTime() + 600_000).toISOString(),
      path: points.map((p, i) => ({ ...p, t: i * 5000 })),
      durationSec: 600, distanceM: routeDistanceM(points),
    }),
  });
  assert.ok(response.ok, await response.clone().text());
  return (await response.json()).id;
}

async function seedRecentStreetRuns(token, timeZone, synchronize) {
  const runs = [
    { daysAgo: 2, points: [northWest, northEast, [37.773637, -122.463766]] },
    { daysAgo: 1, points: [[37.773211, -122.470182], northWest, [37.772780, -122.468133], southWest] },
  ];
  for (const { daysAgo, points } of runs) {
    const start = Date.parse(now) - daysAgo * 86_400_000;
    if (synchronize) await setServerTime(new Date(start + 601_000).toISOString());
    await seed(points, new Date(start).toISOString(), token, timeZone);
  }
  return routeDistanceM(interpolate(runs[0].points));
}

async function mountOfflineBasemap(page, meters = [], raster = basemap) {
  const png = raster && readFileSync(raster).toString("base64");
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

async function colorBounds(page, canvas, [r, g, b] = [255, 91, 22], tolerance = 0) {
  const png = (await canvas.screenshot()).toString("base64");
  return page.evaluate(async ({ imageData, r, g, b, tolerance }) => {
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
      if (Math.max(Math.abs(data[i] - r), Math.abs(data[i + 1] - g), Math.abs(data[i + 2] - b)) > tolerance) continue;
      const x = (i / 4) % image.width;
      const y = Math.floor(i / 4 / image.width);
      left = Math.min(left, x);
      top = Math.min(top, y);
      right = Math.max(right, x);
      bottom = Math.max(bottom, y);
    }
    return right > left ? [left, top, right, bottom] : null;
  }, { imageData: png, r, g, b, tolerance });
}

const orangeBounds = colorBounds;

async function recordStreetRun(page, synchronize = false) {
  await page.getByRole("button", { name: "운동 시작", exact: true }).tap();
  await page.clock.runFor(4500);
  const pause = page.getByRole("button", { name: "일시정지", exact: true });
  await expect(pause).toBeVisible();
  for (const p of interpolate(route)) {
    await page.clock.runFor(5000);
    await page.evaluate(({ lat, lng }) => window.emitRunPoint(lat, lng), p);
  }
  await pause.tap();
  const clientTime = await page.evaluate(() => Date.now());
  const observedAt = new Date(clientTime + 10_000).toISOString();
  if (synchronize) await setServerTime(observedAt);
  const saved = page.waitForResponse((r) => new URL(r.url()).pathname === "/api/workouts" && r.request().method() === "POST");
  await page.getByRole("button", { name: "종료", exact: true }).tap();
  const response = await saved;
  assert.ok(response.ok(), await response.text());
  const { startedAt, startedAtLocal, endedAt, distanceM, durationSec, path } = response.request().postDataJSON();
  assert.ok(distanceM >= 300 && durationSec > 0 && path.length > 2);
  return {
    status: response.status(), response: await response.json(), observedAt,
    submitted: { startedAt, startedAtLocal, endedAt, distanceM, durationSec, points: path.length },
  };
}

test("the earlier export also reports zero on a successful GPS save observed with an older server clock", {
  skip: !api || !baseline || !otherToken, timeout: 60_000,
}, async (t) => {
  const serverTime = "2026-10-26T12:00:00Z";
  await setServerTime(serverTime);
  const priorDistance = await seedRecentStreetRuns(otherToken, "Asia/Seoul", false);
  const browser = await chromium.launch({ channel: process.env.RUNRACE_LAYOUT_BROWSER_CHANNEL || "chrome" });
  t.after(() => browser.close());
  const { context, page, go } = await fixture(browser, 390, "ko", now, {
    uid: "browser-other", token: otherToken, exportDir: baseline, initial: northWest, notify: false,
  });
  t.after(() => context.close());
  await go("/workout");
  const saved = await recordStreetRun(page);
  assert.ok(saved.response.achievements.some(({ code, value }) => code === "STREAK" && value === 3));
  assert.ok(Date.parse(saved.submitted.endedAt) > Date.parse(serverTime));
  const immediate = await progress(otherToken);
  const card = page.getByRole("dialog").getByTestId("personal-run-card");
  await expect(card.getByTestId("daily-running-mission")).toBeVisible();
  await expect(card).not.toContainText("7일 안에 두 번 달리기");
  await page.waitForLoadState("networkidle");
  const settled = await progress(otherToken);
  assert.deepEqual(immediate, { phase: "FIRST_RUN", progress: 0, runs: 0, distanceM: 0 });
  assert.deepEqual(settled, immediate);
  await setServerTime(saved.observedAt);
  const caughtUp = await progress(otherToken);
  assert.deepEqual(caughtUp, { phase: "COMPLETE", progress: 2, runs: 2, distanceM: priorDistance + saved.submitted.distanceM });
  mkdirSync(output, { recursive: true });
  writeFileSync(resolve(output, "completion-clock-baseline.json"),
    JSON.stringify({ serverTime, ...saved, immediate, settled, caughtUp }, null, 2));
});

test("the mobile map excludes corroborated drift and still credits an independent detour", {
  skip: !api || !otherToken, timeout: 60_000,
}, async (t) => {
  mkdirSync(output, { recursive: true });
  const metersToDegrees = 180 / (Math.PI * 6_371_000);
  const knots = (...xy) => Array.from({ length: xy.length / 2 }, (_, i) =>
    [xy[i * 2 + 1] * metersToDegrees, xy[i * 2] * metersToDegrees]);
  const start = Date.parse(now) - 20 * 86_400_000;
  const paths = [
    knots(0, 0, 400, 0),
    knots(400, 6, 0, 6),
    knots(0, 6, 400, 6),
    knots(0, 0, 100, 0, 125, 12, 145, 12, 170, 0, 240, 0, 274, 34, 308, 0, 400, 0),
  ];
  let id;
  for (const [i, points] of paths.entries()) {
    id = await seed(points, new Date(start + i * 86_400_000).toISOString(), otherToken, "Asia/Seoul");
  }
  const data = await read(otherToken, `?workoutId=${id}`);
  assert.equal(data.workout.distanceMeters, routeDistanceM(interpolate(paths.at(-1))));
  assert.equal(data.discovered.length, beforeContinuity ? 2 : 1);
  if (beforeContinuity) assert.ok(data.workout.newMeters > 130);
  else assert.equal(data.workout.newMeters, 96);
  assert.equal(data.totalMeters, 400 + data.workout.newMeters);
  const browser = await chromium.launch({
    channel: process.env.RUNRACE_LAYOUT_BROWSER_CHANNEL || "chrome",
    args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader"],
  });
  t.after(() => browser.close());
  const meters = [];
  const { context, page, go } = await fixture(browser, 390, "ko", now, {
    uid: "browser-other", token: otherToken, initial: [0, 0], notify: false, meters, deviceScaleFactor: 2,
  });
  t.after(() => context.close());
  await mountOfflineBasemap(page, meters, null);
  await go(`/workouts/${id}?exploration=1`);
  const region = page.getByRole("region", { name: titles[0] });
  const canvas = region.locator(".mapboxgl-canvas");
  const distance = region.getByTestId("street-distance");
  await expect(distance).toHaveText(`${data.workout.newMeters} m`);
  await expect.poll(async () => Boolean(await orangeBounds(page, canvas))).toBe(true);
  await expect.poll(async () => Boolean(await colorBounds(page, canvas, [65, 78, 125]))).toBe(true);
  const variant = beforeContinuity ? "before" : "after";
  await capture(region, `phase2-${variant}-discovery.png`);
  await page.waitForLoadState("networkidle");
  const beforeToggle = meters.length;
  await region.getByRole("button", { name: "지금까지 달린 길" }).tap();
  await expect(distance).toHaveText(`${data.totalMeters} m`);
  await expect.poll(async () => Boolean(await orangeBounds(page, canvas))).toBe(true);
  await expect.poll(async () => Boolean(await colorBounds(page, canvas, [65, 78, 125], 22))).toBe(true);
  await capture(region, `phase2-${variant}-cumulative.png`);
  const toggleRequests = requests(meters.slice(beforeToggle));
  assert.deepEqual(toggleRequests, { app: [], maps: [] });
  assert.equal(await page.evaluate(() => window.fixtureMapInstances), 1);
  writeFileSync(resolve(output, `phase2-${variant}-browser.json`), JSON.stringify({
    discoveryMeters: data.workout.newMeters, totalMeters: data.totalMeters,
    discoveredLines: data.discovered.length, calls: requests(meters), toggleRequests,
  }, null, 2));
});

test("Korean mobile map joins short discoveries in navy and keeps the full 96 m detour orange", {
  skip: !api || !otherToken, timeout: 60_000,
}, async (t) => {
  mkdirSync(output, { recursive: true });
  const degreesPerMeter = 180 / (Math.PI * 6_371_000);
  const knots = (...xy) => Array.from({ length: xy.length / 2 }, (_, i) =>
    [xy[i * 2 + 1] * degreesPerMeter, xy[i * 2] * degreesPerMeter]);
  const start = Date.parse(now) - 30 * 86_400_000;
  const paths = [
    knots(0, 0, 400, 0),
    knots(0, 0, 70, 0, 70, 26, 70, 0, 240, 0, 274, 34, 308, 0, 400, 0),
    knots(0, 0, 350, 0, 350, -26, 350, 0, 400, 0),
  ];
  const ids = [];
  // Shift this synthetic route away from the phase 2 fixture for the same account.
  const shiftedPaths = paths.map((points) => points.map(([lat, lng]) => [lat + .01, lng]));
  for (const [i, points] of shiftedPaths.entries()) {
    ids.push(await seed(points, new Date(start + i * 86_400_000).toISOString(), otherToken, "Asia/Seoul"));
  }
  const query = `?workoutId=${ids[1]}`;
  const prior = await read(otherToken, `?workoutId=${ids[0]}`);
  const data = await read(otherToken, query);
  const summary = await read(otherToken, query + "&summary=true");
  assert.equal(data.workout.distanceMeters, routeDistanceM(interpolate(shiftedPaths[1])));
  assert.equal(data.discovered.length, beforeMinimum ? 2 : 1);
  assert.equal(data.workout.newMeters, beforeMinimum ? 122 : 96);
  assert.equal(prior.totalMeters, 400);
  assert.equal(data.totalMeters, prior.totalMeters + data.workout.newMeters);
  assert.deepEqual(summary.workout, data.workout);
  assert.equal(summary.totalMeters, data.totalMeters);

  const browser = await chromium.launch({
    channel: process.env.RUNRACE_LAYOUT_BROWSER_CHANNEL || "chrome",
    args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader"],
  });
  t.after(() => browser.close());
  const meters = [];
  const { context, page, go } = await fixture(browser, 390, "ko", now, {
    uid: "browser-other", token: otherToken, initial: [.01, 0], notify: false, meters, deviceScaleFactor: 2,
  });
  t.after(() => context.close());
  await mountOfflineBasemap(page, meters, null);
  await go(`/workouts/${ids[1]}?exploration=1`);
  const region = page.getByRole("region", { name: titles[0] });
  const canvas = region.locator(".mapboxgl-canvas");
  const distance = region.getByTestId("street-distance");
  const bubble = region.locator(".street-map-bubble");
  await expect(distance).toHaveText(`${data.workout.newMeters} m`);
  await expect(bubble).toBeVisible();
  await expect.poll(async () => Boolean(await orangeBounds(page, canvas))).toBe(true);
  const [left] = await orangeBounds(page, canvas);
  const midpoint = await canvas.evaluate((element) => element.clientWidth * devicePixelRatio / 2);
  assert.ok(beforeMinimum ? left < midpoint : left > midpoint, "Only the before capture has orange in the left half");
  await expect.poll(async () => Boolean(await colorBounds(page, canvas, [65, 78, 125]))).toBe(true);
  const variant = beforeMinimum ? "before" : "after";
  await capture(region, `minimum-50m-${variant}-discovery.png`);
  await page.waitForLoadState("networkidle");
  const beforeToggle = meters.length;
  await region.getByRole("button", { name: "지금까지 달린 길" }).tap();
  await expect(distance).toHaveText(`${data.totalMeters} m`);
  await expect(bubble).toHaveCount(0);
  await expect.poll(async () => Boolean(await orangeBounds(page, canvas))).toBe(true);
  await capture(region, `minimum-50m-${variant}-cumulative.png`);
  assert.deepEqual(requests(meters.slice(beforeToggle)), { app: [], maps: [] });
  assert.equal(await page.evaluate(() => window.fixtureMapInstances), 1);

  if (!beforeMinimum) {
    await go(`/workouts/${ids[2]}?exploration=1`);
    await expect(distance).toHaveText("0 m");
    await expect(region.getByText("이번 운동에서 새로 달린 길은 없어요")).toBeVisible();
    await expect(bubble).toHaveCount(0);
    await expect.poll(async () => Boolean(await colorBounds(page, canvas, [65, 78, 125]))).toBe(true);
    assert.equal(await orangeBounds(page, canvas), null);
    await capture(region, "minimum-50m-after-zero.png");
  }
});

test("Korean mobile app saves a run, renders the actual street overlay, and reuses the map across modes", {
  skip: !api || !runner, timeout: 120_000,
}, async (t) => {
  mkdirSync(output, { recursive: true });
  const priorDistance = await seedRecentStreetRuns(runner, "Asia/Kolkata", true);
  await setServerTime(now);
  const beforeSave = await progress(runner);
  assert.deepEqual(beforeSave, { phase: "IN_PROGRESS", progress: 1, runs: 1, distanceM: priorDistance });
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
  const saved = await recordStreetRun(page, true);
  const { id } = saved.response;
  const immediate = await progress(runner);
  assert.deepEqual(immediate, {
    phase: "COMPLETE", progress: 2, runs: 2, distanceM: priorDistance + saved.submitted.distanceM,
  });
  const data = await read(runner, `?workoutId=${id}`);
  assert.ok(data.workout.newMeters > 160 && data.workout.newMeters < 410, JSON.stringify(data.workout));
  assert.ok(data.totalMeters > data.workout.newMeters);
  const metersLabel = `${data.workout.newMeters} m`;
  await expect(page.getByTestId("completion-street-distance")).toHaveText(metersLabel);
  const dialog = page.getByRole("dialog").filter({ has: page.getByTestId("completion-street-distance") });
  const card = dialog.getByTestId("personal-run-card");
  await expect(card.getByTestId("daily-running-mission")).toBeVisible();
  await expect(card).not.toContainText("7일 안에 두 번 달리기");
  await page.waitForLoadState("networkidle");
  await page.clock.runFor(3000);
  await expect(card.getByTestId("daily-running-mission")).toBeVisible();
  const settled = await progress(runner);
  assert.deepEqual(settled, immediate);
  assert.ok(saved.response.achievements.some(({ code, value }) => code === "STREAK" && value === 3));
  if (basemap) await capture(dialog, "04-completion-ko-mobile-verified.png");
  writeFileSync(resolve(output, "completion-clock-verified.json"), JSON.stringify({
    ...saved, beforeSave, immediate, settled, discoveredMeters: data.workout.newMeters,
  }, null, 2));
  await page.getByRole("button", { name: "저장한 기록 보기", exact: true }).tap();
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

test("a pending 1,070 m run with a 1,188 m unmarked path saves once and stays out of both exploration APIs", {
  skip: !api || !otherToken, timeout: 60_000,
}, async (t) => {
  const start = Date.parse(now) - 90 * 60_000;
  const offsets = Array.from({ length: 117 }, (_, i) => i > 0 && i <= 90 && i % 10 === 0
    ? i === 90 ? 14 : 13 : i === 0 ? 0 : 10);
  let north = 0;
  const marked = offsets.map((step, i) => {
    north += step;
    return {
      lat: 15 + north * 180 / (Math.PI * 6_371_000), lng: -120, t: i * 5000,
      ...(i > 0 && i <= 90 && i % 10 === 0 ? { breakBefore: true } : {}),
    };
  });
  assert.equal(routeDistanceM(marked), 1188);
  const snapshot = {
    clientWorkoutId: crypto.randomUUID(), startedAt: new Date(start).toISOString(),
    endedAt: new Date(start + 600_000).toISOString(), durationSec: 600, distanceM: 1070,
    calories: 70, avgPaceSecPerKm: 561, path: marked.map(({ breakBefore, ...point }) => point),
  };
  const before = await read(otherToken);
  const legacy = async () => (await fetch(api + "/api/workouts/exploration", { headers: auth(otherToken) })).json();
  const oldBefore = await legacy();
  const browser = await chromium.launch({ channel: process.env.RUNRACE_LAYOUT_BROWSER_CHANNEL || "chrome" });
  t.after(() => browser.close());
  const ownerUid = "browser-other";
  const { context, page, go } = await fixture(browser, 390, "en", now, {
    uid: ownerUid, token: otherToken, notify: false,
  });
  t.after(() => context.close());
  const key = `runrace_workout_pending_save:${ownerUid}:${snapshot.clientWorkoutId}`;
  await go("/workout");
  await page.evaluate(({ key, ownerUid, snapshot }) => {
    localStorage.setItem(key, JSON.stringify({
      ownerUid, snapshot, ghostWorkoutId: null, ghostResult: null, ghostLabel: null,
      showNsmCta: false, nsmLog: null,
    }));
  }, { key, ownerUid, snapshot });
  await go("/workout");
  let attempts = 0;
  let originalId;
  await page.route("**/api/workouts", async (route) => {
    if (route.request().method() !== "POST") return route.fallback();
    attempts++;
    if (attempts === 2 || attempts === 3) return route.abort("internetdisconnected");
    const response = await route.fetch({ url: api + "/api/workouts" });
    assert.equal(response.status(), 200);
    if (attempts === 1) {
      originalId = (await response.json()).id;
      return route.abort("connectionreset"); // Server committed, but the browser lost the response.
    }
    return route.fulfill({ response });
  });
  const retry = page.getByRole("button", { name: /Try again/ });
  await retry.tap();
  for (const expected of [1, 2, 3]) {
    await expect.poll(() => attempts).toBe(expected);
    await page.clock.runFor(3100);
  }
  await expect(retry).toBeEnabled();
  assert.ok(await page.evaluate((key) => localStorage.getItem(key) != null, key));
  const saved = page.waitForResponse((r) => new URL(r.url()).pathname === "/api/workouts" && r.request().method() === "POST");
  await retry.tap();
  assert.equal((await (await saved).json()).id, originalId);
  await expect.poll(() => page.evaluate((key) => localStorage.getItem(key), key)).toBeNull();
  assert.equal(attempts, 4);

  const detail = await (await fetch(api + "/api/workouts/" + originalId, { headers: auth(otherToken) })).json();
  assert.equal(detail.distanceM, 1070);
  assert.equal(detail.path.length, marked.length);
  assert.deepEqual(await read(otherToken), before);
  assert.deepEqual(await legacy(), oldBefore);
  const excluded = await read(otherToken, `?workoutId=${originalId}`);
  assert.equal(excluded.workout, null);
  assert.equal(excluded.routeStatus, "EXCLUDED");
  assert.equal(excluded.totalMeters, before.totalMeters);
  for (const locale of ["ko", "en", "ja", "es", "zh"]) {
    const phone = await fixture(browser, 320, locale, now, { uid: ownerUid, token: otherToken, notify: false });
    try {
      await phone.go(`/workouts/${originalId}?exploration=1`);
      await expect(phone.page.getByTestId("exploration-excluded")).toBeVisible();
      await expect(phone.page.getByTestId("street-distance")).toHaveCount(0);
      assert.ok(await phone.page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), locale);
      if (before.totalMeters > 0) {
        await phone.page.getByRole("group", { name: titles[["ko", "en", "ja", "es", "zh"].indexOf(locale)] })
          .getByRole("button").last().tap();
        await expect(phone.page.getByTestId("street-distance")).toBeVisible();
      }
    } finally {
      await phone.context.close();
    }
  }

  const response = await fetch(api + "/api/workouts", {
    method: "POST", headers: auth(otherToken),
    body: JSON.stringify({
      ...snapshot, clientWorkoutId: crypto.randomUUID(), path: marked,
      startedAt: new Date(start + 900_000).toISOString(), endedAt: new Date(start + 1_500_000).toISOString(),
    }),
  });
  assert.equal(response.status, 200);
  const { id } = await response.json();
  const query = `?workoutId=${id}`;
  const data = await read(otherToken, query);
  assert.equal(data.workout.newMeters, 1070);
  assert.equal(data.totalMeters, before.totalMeters + 1070);
  assert.equal(data.discovered.length, 10);
  assert.deepEqual(await read(otherToken, query), data);
  const summary = await read(otherToken, query + "&summary=true");
  assert.deepEqual(summary.workout, data.workout);
  assert.equal(summary.totalMeters, data.totalMeters);
  assert.equal((await legacy()).workouts[0].id, id);
});

test("a matching 26-point mobile route counts all 507 m in both exploration readers", {
  skip: !api || !historyToken, timeout: 60_000,
}, async (t) => {
  const browser = await chromium.launch({ channel: process.env.RUNRACE_LAYOUT_BROWSER_CHANNEL || "chrome" });
  t.after(() => browser.close());
  const { page, go } = await fixture(browser, 390, "en", now, {
    uid: "browser-history", token: historyToken, initial: [.411111, -151.123456], notify: false,
  });
  const button = (name) => page.getByRole("button", { name, exact: true });
  const emit = (lat) => page.evaluate((lat) => window.emitRunPoint(lat), lat);
  const round6 = (n) => Number(n.toFixed(6));
  await go("/workout");
  await button("Start").tap();
  await page.clock.fastForward(4500);
  await expect(button("Pause")).toBeVisible();
  let lat = .411111;
  for (let i = 1; i <= 24; i++) {
    await page.clock.fastForward(5000);
    lat = round6(.411111 + i * .000145);
    await emit(lat);
  }
  for (let i = 0; i < 2; i++) {
    await page.clock.fastForward(9000);
    await emit(lat);
  }
  await page.clock.fastForward(9000);
  await emit(round6(lat + .001078));
  await button("Pause").tap();
  await setServerTime(new Date(await page.evaluate(() => Date.now() + 10_000)).toISOString());
  const saved = page.waitForResponse((r) => new URL(r.url()).pathname === "/api/workouts" && r.request().method() === "POST");
  await button("Finish").tap();
  const response = await saved;
  assert.equal(response.status(), 200);
  const { id } = await response.json();
  const { path, distanceM } = response.request().postDataJSON();
  assert.deepEqual([path.length, distanceM, path.at(-1).breakBefore], [26, 507, undefined]);
  await expect(page.getByTestId("completion-street-distance")).toHaveText("507 m");
  const focus = await read(historyToken, `?workoutId=${id}`);
  assert.equal(focus.workout.newMeters, 507);
  assert.equal(focus.routeStatus, null);
  assert.equal(focus.discovered.length, 1);
  const legacy = await (await fetch(api + "/api/workouts/exploration", { headers: auth(historyToken) })).json();
  assert.equal(legacy.workouts[0].id, id);
  await go(`/workouts/${id}?exploration=1`);
  await expect(page.getByTestId("street-distance")).toHaveText("507 m");
  assert.deepEqual(await read(historyToken, `?workoutId=${id}`), focus);
});

test("Spring preserves the submitted 120 m decision and holds out unsupported precision claims", {
  skip: !api || !otherToken, timeout: 30_000,
}, async () => {
  let start = Date.parse(now) + 300_000;
  const metersToDegrees = (meters) => meters * 180 / (Math.PI * 6_371_000);
  const round6 = (n) => Number(n.toFixed(6));
  const legacy = async () => (await fetch(api + "/api/workouts/exploration", { headers: auth(otherToken) })).json();
  async function save(path, distanceM) {
    const durationSec = Math.ceil(path.at(-1).t / 1000) + 1;
    start += 1000;
    const response = await fetch(api + "/api/workouts", {
      method: "POST", headers: auth(otherToken),
      body: JSON.stringify({ clientWorkoutId: crypto.randomUUID(), startedAt: new Date(start).toISOString(),
        endedAt: new Date(start + 1000 * durationSec).toISOString(), durationSec, distanceM, path }),
    });
    assert.equal(response.status, 200, await response.clone().text());
    const { id } = await response.json();
    const result = await read(otherToken, `?workoutId=${id}`);
    assert.equal((await legacy()).workouts.some((workout) => workout.id === id), result.workout != null);
    return result;
  }
  for (const [index, edge] of [119.97, 120, 120.03].entries()) {
    const path = [0, 40, 80, 80 + edge, 120 + edge, 160 + edge].map((meters, i) => ({
      lat: metersToDegrees(meters), lng: -145 - index, t: i * 21_000,
    }));
    const full = edge <= 120;
    const result = await save(path, full ? 280 : 160);
    assert.equal(result.workout.newMeters, full ? 280 : 160);
    assert.equal(result.discovered.length, full ? 1 : 2);
    assert.equal(result.routeStatus, null);
  }
  const roundedGap = [0, 80, 199.9, 279.9].map((meters, i) => ({
    lat: round6(metersToDegrees(meters)), lng: -149, t: i * 21_000,
  }));
  const partial = await save(roundedGap, 160);
  assert.equal(partial.workout.newMeters, 160);
  assert.equal(partial.discovered.length, 2);
  assert.equal(partial.routeStatus, "PARTIAL");

  const raw = Array.from({ length: 5001 }, (_, i) => ({
    lat: -15.1 + Math.trunc(i / 2) * .00004 + (i % 2) * .00007949, lng: -150, t: i * 2100,
  }));
  const long = await save(raw, routeDistanceM(raw));
  assert.ok(long.workout.newMeters > 10_000);
  const rounded = raw.map((p) => ({ ...p, lat: round6(p.lat) }));
  assert.notEqual(routeDistanceM(raw), routeDistanceM(rounded));
  const excluded = await save(rounded, routeDistanceM(raw));
  assert.equal(excluded.routeStatus, "EXCLUDED");
  assert.equal(excluded.totalMeters, long.totalMeters);
});
