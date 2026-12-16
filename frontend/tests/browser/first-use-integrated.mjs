import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import { resolve } from "node:path";
import { test } from "node:test";
import { chromium, expect } from "playwright/test";
import { completeFixtureRequest, fixture } from "./personal-running-fixture.mjs";

const api = process.env.RUNRACE_BROWSER_API;
const admin = process.env.RUNRACE_BROWSER_JWT;
const existing = process.env.RUNRACE_BROWSER_OTHER_JWT;
const uid = "first-use-fixture-runner";
const artifacts = resolve("../backend/target/first-use-integrated-screens");

async function apiRequest(path, { token, method = "GET", body } = {}) {
  const response = await fetch(api + path, {
    method, headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return response;
}

async function read(path, token) {
  const response = await apiRequest(path, { token });
  assert.ok(response.ok, await response.clone().text());
  return response.json();
}

async function serverTime(time) {
  const response = await apiRequest("/__runrace-test/time", { method: "POST", body: { now: time.toISOString() } });
  assert.ok(response.ok);
}

async function screenshot(page, name) {
  mkdirSync(artifacts, { recursive: true });
  await page.screenshot({ path: resolve(artifacts, name + ".png"), fullPage: name.startsWith("sb-") });
}

async function signIn(context, page, go, firebaseUid, knownToken, onSignup) {
  let token = knownToken;
  const idToken = `fixture.${Buffer.from(JSON.stringify({
    sub: firebaseUid, iat: 1_786_000_000, exp: 2_000_000_000, firebase: { sign_in_provider: "custom" },
  })).toString("base64")}.fixture`;
  await context.route("https://kauth.kakao.com/**", (route) => route.fulfill({ body: "Synthetic OAuth provider" }));
  await context.route("**/api/auth/kakao", async (route) => {
    if (!token) {
      const response = await apiRequest("/__runrace-test/first-use-signup", { method: "POST", body: { uid: firebaseUid } });
      assert.ok(response.ok, await response.clone().text());
      token = (await response.json()).token;
      onSignup(token);
    }
    await route.fulfill({ json: { firebaseCustomToken: "synthetic-custom-token" } });
  });
  await context.route("**/accounts:signInWithCustomToken?*", (route) => route.fulfill({
    json: { localId: firebaseUid, providerId: "custom", idToken, refreshToken: "fixture", expiresIn: "3600", isNewUser: !knownToken },
  }));
  await context.route("**/api/auth/login", async (route) => {
    await completeFixtureRequest(async () => {
      const response = await route.fetch({
        url: api + "/api/auth/login",
        headers: { ...route.request().headers(), Authorization: `Bearer ${token}` },
      });
      if (!knownToken) {
        const data = await response.json();
        const began = await page.evaluate(() => sessionStorage.getItem("runrace_first_use_login_start"));
        assert.ok(Date.parse(data.createdAt) >= Number(began),
          `signup time ${data.createdAt}; browser attempt ${began}`);
      }
      await route.fulfill({ response });
    });
  });
  const authorize = page.waitForRequest("https://kauth.kakao.com/**");
  await page.getByRole("button", { name: /Kakao/i }).click();
  const state = new URL((await authorize).url()).searchParams.get("state");
  await page.waitForURL("https://kauth.kakao.com/**");
  await go("/kakao/callback?" + new URLSearchParams({ state, code: `fixture-${state}` }));
  await expect(page).toHaveURL(/\/workout(?:\?|$)/);
  return token;
}

const dialog = (page) => page.getByRole("dialog");
async function start(page) {
  await page.getByRole("button", { name: "Start", exact: true }).click();
  await page.clock.runFor(2800);
  await expect(page.getByRole("button", { name: "Pause", exact: true })).toBeVisible();
}
async function finish(page, distance) {
  await page.getByRole("button", { name: "Pause", exact: true }).click();
  const saved = page.waitForResponse((response) =>
    new URL(response.url()).pathname === "/api/workouts" && response.request().method() === "POST");
  await page.getByRole("button", { name: "Finish", exact: true }).click();
  if (distance === 0) await dialog(page).getByRole("button", { name: "Save 0 m run" }).click();
  const response = await saved;
  assert.ok(response.ok(), await response.text());
  const workout = response.request().postDataJSON();
  assert.equal(workout.distanceM, distance);
  return workout;
}

async function move(page, origin, meters) {
  const steps = Math.ceil(meters / 16);
  for (let i = 1; i <= steps; i++) {
    await page.clock.runFor(5000);
    await page.evaluate((lat) => window.emitRunPoint(lat), origin + (meters * i / steps) * 180 / (6371000 * Math.PI));
  }
  return origin + meters * 180 / (6371000 * Math.PI);
}

test("Optional analytics, real UI taps and signup-to-return funnel agree with isolated admin and PostgreSQL", {
  skip: !api, timeout: 150_000,
}, async (t) => {
  const browser = await chromium.launch({ channel: "chrome" });
  t.after(() => browser.close());
  const now = new Date();
  await serverTime(now);
  const compact = await fixture(browser, 320, "ko", now, { guest: true, onboarding: true, height: 568, notify: false });
  await compact.go("/");
  const consent = dialog(compact.page);
  await consent.getByText("첫 이용 분석 · 선택", { exact: true }).click();
  const refuse = consent.getByRole("button", { name: "동의 안 함", exact: true });
  assert.ok((await refuse.boundingBox()).height >= 44);
  assert.equal(await compact.page.evaluate(() => document.documentElement.scrollWidth), 320);
  await screenshot(compact.page, "consent-ko-320");
  await refuse.click();
  await consent.getByRole("button", { name: "건너뛰기", exact: true }).click();
  assert.equal(await compact.page.evaluate(() => sessionStorage.getItem("runrace_first_use_pre_signup_v1")), null);
  await compact.context.close();

  const { page, context, go } = await fixture(browser, 390, "en", new Date(), {
    uid, guest: true, onboarding: true, notify: false, height: 844,
  });
  page.setDefaultTimeout(12_000);
  let token;
  let eventRequests = 0;
  let previousBatch;
  let replayedBatch = false;
  let backdated = false;
  const audit = () => read("/__runrace-test/first-use-audit");
  // Only the test fixture clock follows browser time. All measured requests still hit the real controllers.
  await page.route(/\/api\/(activity\/(first-use\/(?:consent|events)|ping)|workouts(?:\/start)?|personal-running(?:\/plan|\/badges\/\d+)?)\b/, async (route) => {
    await completeFixtureRequest(async () => {
      const request = route.request();
      const path = new URL(request.url()).pathname;
      if (path.endsWith("/events")) {
        eventRequests++;
        const events = request.postDataJSON().events;
        for (const event of events) assert.deepEqual(Object.keys(event).sort(), ["at", "id", "kind"]);
        if (!previousBatch) previousBatch = events.map(({ id }) => id);
        else if (!replayedBatch && events[0].id === previousBatch[0]) replayedBatch = true;
      }
      // Provisioning writes the true test-JVM wall clock before the route clock moves.
      const browserNow = await page.evaluate(() => Date.now());
      const simulatedNow = backdated ? browserNow : Math.max(Date.now(), browserNow);
      await serverTime(new Date(simulatedNow));
      const response = await route.fetch({ url: api + path + new URL(request.url()).search });
      if (path.endsWith("/consent") && request.method() === "PUT") {
        assert.ok(response.ok(), `consent PUT ${response.status()} at ${new Date(simulatedNow).toISOString()}: ${await response.text()}`);
      }
      if (path.endsWith("/events") && eventRequests === 1) await route.abort("failed");
      else await route.fulfill({ response });
    });
  });
  await go("/");
  await expect(dialog(page)).toBeVisible();
  assert.equal(eventRequests, 0);
  assert.equal(await page.evaluate(() => sessionStorage.getItem("runrace_first_use_pre_signup_v1")), null);
  await dialog(page).getByText("First-use analytics · optional", { exact: true }).click();
  await screenshot(page, "consent-en-390");
  await dialog(page).getByRole("button", { name: "Allow", exact: true }).click();
  await expect.poll(async () => page.evaluate(() =>
    JSON.parse(sessionStorage.getItem("runrace_first_use_pre_signup_v1") ?? "[]").length)).toBeGreaterThan(0);
  assert.equal(eventRequests, 0);
  await dialog(page).getByRole("button", { name: "Record a GPS run" }).click();
  await expect(page).toHaveURL(/\/login\?/);
  await signIn(context, page, go, uid, null, (value) => { token = value; });
  await expect.poll(async () => (await read("/api/activity/first-use/consent", token)).granted).toBe(true);
  await page.evaluate(() => window.dispatchEvent(new Event("online")));
  await expect.poll(() => replayedBatch).toBe(true);
  await screenshot(page, "first-workout-en-390");
  await go("/");
    await page.getByRole("link", { name: "Start mission with GPS", exact: true }).click();
  await expect(page).toHaveURL(/\/workout(?:\?|$)/);

  await start(page);
  await page.clock.runFor(19_000);
  assert.equal((await finish(page, 0)).durationSec, 19);
  await expect(dialog(page)).toContainText("0 m run saved");
  await expect(dialog(page)).toContainText("0/2");
  await screenshot(page, "zero-retry-en-390");
  await dialog(page).getByRole("button", { name: "Try the GPS challenge now" }).click();
  await start(page);
  let origin = await move(page, 37.5, 299);
  await finish(page, 299);
  await expect(dialog(page)).toContainText("299 m run saved");
  await expect(dialog(page)).toContainText("0/2");
  await dialog(page).getByRole("button", { name: "Try the GPS challenge now" }).click();
  await start(page);
  origin = await move(page, origin, 300);
  const threeHundred = await finish(page, 300);
  await expect(dialog(page)).toContainText("1/2");
  await expect(dialog(page)).toContainText("First steps");
  await expect(dialog(page).getByTestId("daily-running-mission")).toContainText("599 m / 500 m");
  assert.ok(threeHundred.clientWorkoutId);
  assert.ok((await apiRequest("/api/workouts", { method: "POST", body: threeHundred, token })).ok);
  assert.deepEqual((await audit()).workouts.map(({ distance_m }) => distance_m), [0, 299, 300]);
  await screenshot(page, "valid-300-en-390");
  await dialog(page).getByRole("button", { name: "Plan a run tomorrow" }).click();
  await dialog(page).getByRole("button", { name: "Save plan" }).click();
  await expect(dialog(page)).toContainText("No push reminder");

  const report = () => read("/api/admin/first-use", admin);
  await expect.poll(async () => (await report()).periods[0].stages.RESERVATION_SAVED).toBe(1);
  const before = await report();
  const today = before.periods[0];
  assert.equal(today.signups, 1);
  assert.equal(today.stages.WORKOUT_SAVED, 1);
  assert.equal(today.stages.GPS_VALID, 1);
  assert.equal(today.zeroRetry24h.waiting, 1);
  assert.equal(today.nextDayVisit.waiting, 1);
  assert.equal(today.secondGpsInWeek.waiting, 1);
  assert.equal((await audit()).starts, 1);
  assert.ok((await apiRequest("/__runrace-test/first-use-backdate", { method: "POST" })).ok);
  // Shift all day-zero fixture timestamps together so the production GPS future-time guard
  // still sees a valid past workout. Distance, durations and events remain the actual UI results.
  backdated = true;

  const tomorrowMs = await page.evaluate(() => {
    const date = new Date();
    date.setDate(date.getDate() - 1);
    date.setHours(12, 0, 0, 0);
    return date.getTime();
  });
  const tomorrow = new Date(tomorrowMs);
  await page.clock.setSystemTime(tomorrow);
  await serverTime(tomorrow);
  await go("/");
  await expect(page.getByTestId("personal-run-card")).toContainText("Next run");
  await screenshot(page, "next-day-en-390");
  await go("/workout");
  await start(page);
  await move(page, 37.5, 355);
  await finish(page, 355);
  await expect(dialog(page)).toContainText("2/2");

  await expect.poll(async () => (await audit()).events.find((row) => row.kind === "RESERVATION_SAVED")?.selections).toBe(1);
  const stored = await audit();
  assert.deepEqual(stored.workouts.map(({ distance_m }) => distance_m), [0, 299, 300, 355]);
  assert.equal(stored.visits.length, 2);
  const counts = new Map(stored.events.map(({ kind, selections }) => [kind, selections]));
  for (const [kind, total] of Object.entries({
    HOME_VIEW: 1, ONBOARDING_VIEW: 1, ONBOARDING_GPS_TAP: 1, LOGIN_KAKAO_TAP: 1,
    GPS_START_TAP: 4, ZERO_SAVE_TAP: 1, ZERO_RETRY_TAP: 1, ZERO_RETRY_STARTED: 1,
    SHORT_SAVE_TAP: 1, SHORT_RETRY_TAP: 1, RESERVATION_OPEN_TAP: 1, RESERVATION_SAVE_TAP: 1, RESERVATION_SAVED: 1,
    MISSION_START_TAP: 1,
  })) {
    // Home can also be viewed by the signed-in runner on the next day.
    if (kind === "HOME_VIEW") assert.ok(counts.get(kind) >= total);
    else assert.equal(counts.get(kind), total, kind);
  }
  assert.equal(counts.has("HOME_GPS_TAP"), false);
  assert.equal((await apiRequest("/api/admin/first-use", { token })).status, 403);

  // Advance the isolated clock to show both mature and waiting denominators on the actual /sb page.
  const interim = new Date(tomorrowMs + 2 * 86_400_000);
  await serverTime(interim);
  const week = (await report()).periods[1];
  assert.deepEqual(week.zeroRetry24h, { observed: 1, eligible: 1, waiting: 0, uncovered: 0 });
  assert.deepEqual(week.zeroToValid24h, week.zeroRetry24h);
  assert.deepEqual(week.nextDayVisit, week.zeroRetry24h);
  assert.equal(week.secondGpsInWeek.waiting, 1);
  assert.equal(week.stages.MISSION_GPS_STARTED, 1);
  assert.equal(week.stages.MISSION_WORKOUT_SAVED, 1);
  assert.equal(week.stages.MISSION_NEXT_DAY_WORKOUT, 1);
  assert.equal(week.buttons.GPS_START_TAP.selections, counts.get("GPS_START_TAP"));
  for (const width of [320, 390]) {
    const sb = await fixture(browser, width, "ko", interim, { height: width === 320 ? 568 : 844 });
    // Admin navigation uses the same loopback API, without moving the fixture clock.
    await sb.go("/sb");
    const section = sb.page.getByRole("region", { name: "신규 이용 전환" });
    await expect(section).toContainText(/GPS 실제 시작\s*1\/1명/);
    for (const period of ["오늘", "7일", "30일"]) {
      const selected = section.getByRole("button", { name: period, exact: true });
      await selected.click();
      await expect(selected).toHaveAttribute("aria-pressed", "true");
      assert.equal(await sb.page.evaluate(() => document.documentElement.scrollWidth), width);
      if (period === "7일") await screenshot(sb.page, `sb-isolated-ko-${width}`);
    }
    await sb.context.close();
  }
  await serverTime(new Date(tomorrowMs + 8 * 86_400_000));
  const month = (await report()).periods[2];
  assert.deepEqual(month.secondGpsInWeek, { observed: 1, eligible: 2, waiting: 0, uncovered: 0 });

  await go("/my/settings");
  const withdraw = page.getByRole("button", { name: "Withdraw consent" });
  await expect(withdraw).toBeVisible();
  await context.setOffline(true);
  await withdraw.click();
  await expect(page.getByText("We’ll check your choice again when connected.")).toBeVisible();
  await context.setOffline(false);
  await page.evaluate(() => window.dispatchEvent(new Event("online")));
  await expect.poll(async () => (await read("/api/activity/first-use/consent", token)).granted).toBe(false);
  assert.deepEqual((await audit()).events, []);

  const old = await fixture(browser, 320, "en", new Date(), { uid: "browser-other", guest: true, notify: false });
  await old.go("/login?return=%2Fworkout");
  await old.page.getByText("First-use analytics · optional", { exact: true }).click();
  await old.page.getByRole("button", { name: "Allow", exact: true }).click();
  await signIn(old.context, old.page, old.go, "browser-other", existing);
  assert.equal((await read("/api/activity/first-use/consent", existing)).granted, null);
  await old.context.close();
});
