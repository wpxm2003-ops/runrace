import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, statSync } from "node:fs";
import { resolve, sep } from "node:path";
import { test } from "node:test";
import { chromium, expect } from "playwright/test";

const origin = "https://runrace-personal-running.test";
const api = process.env.RUNRACE_BROWSER_API;
const output = resolve("out");
const artifacts = resolve("../backend/target/personal-running-screens");
const jwt = process.env.RUNRACE_BROWSER_JWT;
const otherJwt = process.env.RUNRACE_BROWSER_OTHER_JWT;
const start = "2026-10-26T12:00:00Z";
const nextDay = "2026-10-27T12:46:00Z";
const copy = {
  en: ["Two runs in seven days", "Save plan", "Your GPS running progress", "Try again"],
  ko: ["7일 안에 두 번 달리기", "예약 저장", "내 GPS 러닝 성장 리포트", "다시 시도"],
  ja: ["7日以内に2回走ろう", "予定を保存", "GPSランの成長レポート", "再試行"],
  zh: ["7 天内跑两次", "保存计划", "我的 GPS 跑步进展", "重试"],
  es: ["Dos carreras en siete días", "Guardar plan", "Tu progreso con GPS", "Reintentar"],
};

async function control(action, body) {
  const response = await fetch(`${api}/__runrace-test/${action}`, {
    method: action === "pushes" ? "GET" : "POST",
    headers: { "Content-Type": "application/json" }, body: body && JSON.stringify(body),
  });
  assert.ok(response.ok, `${action}: ${await response.clone().text()}`);
  return action === "pushes" ? response.json() : null;
}

async function apiGet(path, token = jwt) {
  return fetch(`${api}/api${path}`, { headers: token ? { Authorization: `Bearer ${token}` } : {} });
}

async function apiWrite(path, method, data, token = jwt) {
  return fetch(`${api}/api${path}`, {
    method, headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: data && JSON.stringify(data),
  });
}

async function fixture(browser, width, locale, now, { notify = true, token = jwt, uid = "browser-runner" } = {}) {
  const firebase = JSON.parse(readFileSync(resolve(output, "firebase/init.json"), "utf8"));
  const context = await browser.newContext({
    viewport: { width, height: 740 }, isMobile: true, hasTouch: true,
    locale, timezoneId: uid === "browser-runner" ? "Asia/Kolkata" : "Asia/Seoul", serviceWorkers: "block",
    permissions: notify ? ["notifications", "geolocation"] : ["geolocation"],
  });
  const profile = { localId: uid, displayName: "Browser Fixture Runner", email: "fixture@example.test", emailVerified: true };
  await context.addInitScript(({ apiKey, profile, token }) => {
    Object.defineProperty(window, "indexedDB", { get: () => undefined });
    const fake = btoa(JSON.stringify({ sub: profile.localId, exp: 2_000_000_000, iat: 1_786_000_000 }));
    localStorage.setItem(`firebase:authUser:${apiKey}:[DEFAULT]`, JSON.stringify({
      ...profile, uid: profile.localId, providerData: [], apiKey, appName: "[DEFAULT]", isAnonymous: false,
      stsTokenManager: { accessToken: `fixture.${fake}.fixture`, refreshToken: "fixture", expirationTime: 2_000_000_000_000 },
    }));
    localStorage.setItem("runrace_access_token", token);
    localStorage.setItem("runrace_auth_uid", profile.localId);
    localStorage.setItem("runrace_onboarded", "1");
    const watches = new Map();
    let current = { latitude: 37.5, longitude: 127, accuracy: 5, speed: 3.2, heading: 0, altitude: null };
    let watchId = 0;
    const fix = () => ({ coords: current, timestamp: Date.now() });
    Object.defineProperty(navigator, "geolocation", { value: {
      getCurrentPosition(callback) { queueMicrotask(() => callback(fix())); },
      watchPosition(callback) { watches.set(++watchId, callback); queueMicrotask(() => callback(fix())); return watchId; },
      clearWatch(id) { watches.delete(id); },
    } });
    window.emitRunPoint = (latitude) => {
      current = { ...current, latitude };
      for (const callback of watches.values()) callback(fix());
    };
  }, { apiKey: firebase.apiKey, profile, token });

  await context.route("**/*", async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    if (url.hostname === "identitytoolkit.googleapis.com" && url.pathname.endsWith("accounts:lookup")) {
      return route.fulfill({ json: { users: [profile] } });
    }
    if (url.origin !== origin) return route.abort();
    if (url.pathname.startsWith("/api/")) {
      const response = await route.fetch({ url: api + url.pathname + url.search });
      return route.fulfill({ response });
    }
    const pathname = /^\/workouts\/\d+$/.test(url.pathname) ? "/workouts/view.html" : url.pathname;
    for (const candidate of [pathname, pathname + ".html", pathname.replace(/\/$/, "") + "/index.html"]) {
      const path = resolve(output, "." + decodeURIComponent(candidate));
      if (path.startsWith(output + sep) && existsSync(path) && statSync(path).isFile()) return route.fulfill({ path });
    }
    return route.fulfill({ status: 404, body: "Missing export asset" });
  });
  const page = await context.newPage();
  await page.clock.install({ time: new Date(now) });
  const go = async (path) => {
    const url = new URL(path, origin);
    url.searchParams.set("lang", locale);
    await page.goto(url.href);
    await page.locator(`html[lang="${locale}"]`).waitFor();
  };
  return { page, context, go };
}

async function record(page, isGhost) {
  await page.getByRole("button", { name: "Start", exact: true }).click();
  await page.clock.runFor(4500);
  await page.getByRole("button", { name: "Pause", exact: true }).waitFor();
  for (let i = 1; i <= 44; i++) {
    await page.clock.runFor(5000);
    await page.evaluate((lat) => window.emitRunPoint(lat), 37.5 + i * 0.000145);
  }
  if (isGhost) await expect(page.getByText(/ahead of the ghost|behind the ghost|Ghost finished/).first()).toBeVisible();
  await page.getByRole("button", { name: "Pause", exact: true }).click();
  const saved = page.waitForResponse((r) => new URL(r.url()).pathname === "/api/workouts" && r.request().method() === "POST");
  await page.getByRole("button", { name: "Finish", exact: true }).click();
  const result = await saved;
  assert.ok(result.ok(), await result.text());
  return { saved: await result.json(), submitted: result.request().postDataJSON() };
}

async function checkControls(page, root, description) {
  await expect(root).toBeVisible();
  const issues = await root.evaluate((region) => {
    const width = document.documentElement.clientWidth;
    const controls = [...region.querySelectorAll("button, input, a")];
    const problems = controls.filter((el) => {
      const box = el.getBoundingClientRect();
      return box.width > 0 && (box.left < -1 || box.right > width + 1 || el.scrollWidth > el.clientWidth + 2);
    }).map((el) => el.textContent || el.outerHTML);
    if (document.documentElement.scrollWidth > width + 1) problems.push("document horizontal overflow");
    return problems;
  });
  assert.deepEqual(issues, [], description);
  for (const action of await root.getByRole("button").all()) {
    if (await action.isEnabled()) await action.click({ trial: true });
  }
}

test("GPS save, reservation, timed push, ghost return and mobile layout", { skip: !api, timeout: 225_000 }, async (t) => {
  mkdirSync(artifacts, { recursive: true });
  const browser = await chromium.launch({ channel: process.env.RUNRACE_LAYOUT_BROWSER_CHANNEL || "chrome" });
  t.after(() => browser.close());
  await control("time", { now: start });
  const { page, context, go } = await fixture(browser, 360, "en", start);
  const pageErrors = [];
  page.on("pageerror", (error) => pageErrors.push(error.message));
  await go("/");
  let card = page.getByTestId("personal-run-card");
  await expect(card).toContainText("0/2");
  await card.getByRole("button", { name: "Start a run", exact: true }).click();
  await control("time", { now: "2026-10-26T12:12:00Z" });
  const first = await record(page, false);
  card = page.getByRole("dialog").getByTestId("personal-run-card");
  await expect(card).toContainText("1/2");
  await expect(card).toContainText("Nov 2, 2026");
  await expect(card).toContainText("First steps");
  await page.screenshot({ path: resolve(artifacts, "01-first-save-360.png") });
  assert.equal((await apiGet("/personal-running", "")).status, 401);
  assert.equal((await apiGet(`/workouts/${first.saved.id}`, otherJwt)).status, 404);
  assert.equal((await (await apiGet("/personal-running", otherJwt)).json()).challenge.progress, 0);

  await card.getByRole("button", { name: "Plan a run tomorrow" }).click();
  await card.getByText("Send me a reminder at this time").click();
  await card.getByRole("button", { name: "Save plan" }).click();
  await expect(card).toContainText("18:00");
  await card.getByRole("button", { name: "Change plan" }).click();
  await card.locator('input[type="time"]').fill("18:10");
  await card.getByText("Send me a reminder at this time").click();
  await card.getByRole("button", { name: "Save plan" }).click();
  await expect(card).toContainText("18:10");
  await card.getByRole("button", { name: "Cancel plan" }).click();
  await expect(card.getByRole("button", { name: "Cancel plan" })).toHaveCount(0);
  await card.getByRole("button", { name: "Plan a run tomorrow" }).click();
  await card.locator('input[type="time"]').fill("18:15");
  await card.getByText("Send me a reminder at this time").click();
  await card.getByRole("button", { name: "Save plan" }).click();
  await expect(card).toContainText("18:15");
  await page.screenshot({ path: resolve(artifacts, "02-plan-360.png") });
  await control("time", { now: "2026-10-27T12:44:59Z" });
  await control("tick");
  assert.deepEqual(await control("pushes"), []);
  await control("time", { now: "2026-10-27T12:45:00Z" });
  await Promise.all([control("tick"), control("tick"), control("tick")]);
  assert.deepEqual(await control("pushes"), [{
    token: "isolated-fcm-token",
    data: { link: "/workout", type: "personal_run_plan", title: "Time for your planned run",
      body: "Open RunRace when you’re ready to run." },
  }]);

  await page.clock.setSystemTime(new Date(nextDay));
  await control("time", { now: "2026-10-27T12:55:00Z" });
  await go("/");
  card = page.getByTestId("personal-run-card");
  await expect(card).toContainText("1/2");
  await card.getByRole("button", { name: "Race your previous run" }).click();
  await expect(page.getByText(/Racing/)).toBeVisible();
  const second = await record(page, true);
  await expect(page.getByRole("dialog")).toContainText("2/2");
  await expect(page.getByRole("dialog")).toContainText("Second run");
  assert.ok(second.submitted.ghostResult, "The saved GPS payload should include the ghost comparison");
  await expect(page.getByText(/Vs [0-9]/)).toBeVisible();
  await page.screenshot({ path: resolve(artifacts, "03-ghost-complete-360.png") });

  await control("time", { now: "2026-11-02T12:00:00Z" });
  await page.clock.setSystemTime(new Date("2026-11-02T12:00:00Z"));
  await go("/records");
  await expect(page.getByTestId("running-growth")).toContainText("Second run");
  await expect(page.getByTestId("running-growth")).toContainText("Next 7-day goal");
  await page.getByTestId("running-growth").screenshot({ path: resolve(artifacts, "04-growth-360.png") });
  await context.close();
  assert.deepEqual(pageErrors, []);

  const noPushPlan = { revision: crypto.randomUUID(), previousRevision: null, date: "2026-11-02",
    time: "22:00", timeZone: "Asia/Seoul", offset: "+09:00", reminderRequested: true };
  const otherPlan = await apiWrite("/personal-running/plan", "PUT", noPushPlan, otherJwt);
  assert.equal(otherPlan.status, 200);
  assert.equal((await otherPlan.json()).plan.reminderRequested, false);
  const cancel = await apiWrite(`/personal-running/plan/${noPushPlan.revision}/cancel`, "POST", undefined, otherJwt);
  assert.equal(cancel.status, 200);
  assert.equal((await cancel.json()).plan, null);
  assert.equal((await apiWrite("/personal-running/plan", "PUT", noPushPlan, otherJwt)).status, 409);
  assert.equal((await apiWrite(`/personal-running/plan/${noPushPlan.revision}/cancel`, "POST")).status, 409);

  for (const [locale, [title, save, report, retry]] of Object.entries(copy)) {
    for (const width of [320, 360, 412]) {
      const mobile = await fixture(browser, width, locale, "2026-11-02T12:00:00Z", { notify: false });
      try {
        await mobile.go("/");
        const home = mobile.page.getByRole("region", { name: title, exact: true });
        await expect(home).toContainText("2/2");
        await checkControls(mobile.page, home, `${locale}/${width} home`);
        await home.getByRole("button").last().click();
        await expect(home.getByRole("button", { name: save, exact: true })).toBeVisible();
        await checkControls(mobile.page, home, `${locale}/${width} reservation`);
        if (width === 320) await mobile.page.screenshot({ path: resolve(artifacts, `plan-${locale}-320.png`) });
        await mobile.go("/records");
        await expect(mobile.page.getByTestId("running-growth")).toContainText(report);
        await checkControls(mobile.page, mobile.page.getByTestId("running-growth"), `${locale}/${width} records`);
        await mobile.page.evaluate((submitted) => {
          const { ghostWorkoutId, ghostResult, ...snapshot } = submitted;
          localStorage.setItem(`runrace_workout_pending_save:browser-runner:${snapshot.clientWorkoutId}`, JSON.stringify({
            ownerUid: "browser-runner", snapshot, ghostWorkoutId, ghostResult,
            ghostLabel: "0.7 km", nsmLog: null, showNsmCta: false,
          }));
        }, second.submitted);
        await mobile.go("/workout");
        await mobile.page.getByRole("button", { name: new RegExp(retry) }).click();
        const completion = mobile.page.getByRole("dialog");
        await expect(completion.getByTestId("personal-run-card")).toContainText("2/2");
        await checkControls(mobile.page, completion, `${locale}/${width} completion`);
        if (width === 320) await mobile.page.screenshot({ path: resolve(artifacts, `completion-${locale}-320.png`) });
      } finally {
        await mobile.context.close();
      }
    }
  }
});
