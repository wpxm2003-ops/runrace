import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import { resolve } from "node:path";
import { test } from "node:test";
import { chromium, expect } from "playwright/test";
import { fixture } from "./personal-running-fixture.mjs";

const api = process.env.RUNRACE_BROWSER_API;
const runner = process.env.RUNRACE_BROWSER_JWT;
const other = process.env.RUNRACE_BROWSER_OTHER_JWT;
const planPath = "/api/training-plan";
const workoutPath = "/api/workouts";
const artifacts = resolve("../backend/target/nsm-workout-screens");

function request(path, { token = runner, method = "GET", data } = {}) {
  return fetch(api + path, {
    method,
    headers: { ...(token && { Authorization: `Bearer ${token}` }), "Content-Type": "application/json" },
    body: data === undefined ? undefined : JSON.stringify(data),
  });
}

test("JSON null, coached reps, lost save response, and deduplicated weekly and growth stats", {
  skip: !api || !runner || !other, timeout: 200_000,
}, async (t) => {
  assert.match(api, /^http:\/\/127\.0\.0\.1:\d+$/);
  assert.equal((await request(planPath, { token: null })).status, 401);
  const absent = await request(planPath, { token: other });
  assert.equal(absent.status, 200);
  assert.match(absent.headers.get("content-type"), /^application\/json\b/);
  assert.equal(await absent.text(), "null");
  const now = Date.now();
  const timezone = "Asia/Kolkata";
  const localHour = Number(new Intl.DateTimeFormat("en", {
    timeZone: timezone, hour: "numeric", hourCycle: "h23",
  }).format(now));
  // Keep the accelerated workout within the same local day, including deployments near midnight.
  const workoutStart = new Date(localHour === 23 ? now - 30 * 60_000 : now);
  const weekday = new Intl.DateTimeFormat("en", { timeZone: timezone, weekday: "short" }).format(workoutStart);
  const day = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].indexOf(weekday);
  const plan = { vdot: 48, thresholdPaceSec: 255, subTDays: [day], sourceDistanceM: 5000,
    sourceTimeSec: 1200, weeklyBand: 0 };
  const savedPlan = await request(planPath, { method: "PUT", data: plan });
  assert.equal(savedPlan.status, 200);
  assert.deepEqual((await savedPlan.json()).subTDays, [day]);
  assert.deepEqual((await (await request(planPath)).json()).subTDays, [day]);
  assert.deepEqual(await (await request(planPath + "/sessions/weekly")).json(), { completed: 0, planned: 1 });

  mkdirSync(artifacts, { recursive: true });
  const browser = await chromium.launch({ channel: process.env.RUNRACE_LAYOUT_BROWSER_CHANNEL || "chrome" });
  t.after(() => browser.close());
  if (process.env.RUNRACE_NSM_LEGACY_EXPORT) {
    const legacy = await fixture(browser, 390, "ko", new Date().toISOString(), {
      uid: "browser-other", token: other, notify: false, exportDir: process.env.RUNRACE_NSM_LEGACY_EXPORT,
    });
    t.after(() => legacy.context.close());
    const result = legacy.page.waitForResponse((response) => new URL(response.url()).pathname === planPath);
    await legacy.go("/workout");
    assert.equal(await (await result).text(), "null");
    await expect(legacy.page.getByRole("button", { name: "운동 시작", exact: true })).toBeEnabled();
    await expect(legacy.page.getByText(/NSM 플랜을 불러오는 중/)).toHaveCount(0);
  }
  const { page, context, go } = await fixture(browser, 360, "ko", workoutStart.toISOString(), { notify: false });
  t.after(() => context.close());
  let saveAttempts = 0;
  await context.route("**/api/workouts", async (route) => {
    if (route.request().method() !== "POST" || ++saveAttempts > 3) return route.fallback();
    if (saveAttempts === 1) {
      const response = await route.fetch({ url: api + workoutPath });
      assert.ok(response.ok(), await response.text());
    }
    await route.abort("failed");
  });
  await go("/training");
  await page.getByRole("button", { name: "세션 시작", exact: true }).click();
  await page.waitForURL(/\/workout/);
  await expect(page.getByText(/오늘은 NSM 세션이에요/)).toBeVisible();
  await page.getByRole("button", { name: "운동 시작", exact: true }).click();
  await page.clock.runFor(4500);
  const pause = page.getByRole("button", { name: "일시정지", exact: true });
  await expect(pause).toBeVisible();
  await page.getByRole("button", { name: /1번째 렙 시작/ }).click();
  // Advance each work and rest interval while simulating a steady 3 m/s GPS route.
  for (let index = 1; index <= 139; index++) {
    await page.clock.runFor(10_000);
    await page.evaluate((step) => window.emitRunPoint(37.5 + step * 0.00027), index);
  }
  await expect(page.getByText(/세션 완료!/)).toBeVisible();
  await page.screenshot({ path: resolve(artifacts, "01-nsm-reps-ko.png") });
  await pause.click();
  const failedSave = () => page.waitForEvent("requestfailed", {
    predicate: (request) => new URL(request.url()).pathname === workoutPath && request.method() === "POST",
  });
  const firstFailure = failedSave();
  await page.getByRole("button", { name: "종료", exact: true }).click();
  await firstFailure;
  for (let count = 0; count < 2; count++) {
    const nextFailure = failedSave();
    await page.clock.runFor(4000);
    await nextFailure;
  }
  const retry = page.getByRole("button", { name: /다시 시도/ }).first();
  await expect(retry).toBeVisible();
  const logResponse = page.waitForResponse((response) => new URL(response.url()).pathname === planPath + "/sessions"
    && response.request().method() === "POST");
  await retry.click();
  const log = await logResponse;
  assert.equal(log.status(), 204);
  assert.equal(saveAttempts, 4);
  const session = log.request().postDataJSON();
  assert.equal(session.repsDone, 6);
  assert.equal(session.completed, true);
  const duplicate = await Promise.all(Array.from({ length: 2 }, () =>
    request(planPath + "/sessions", { method: "POST", data: session })));
  assert.deepEqual(duplicate.map((response) => response.status), [204, 204]);
  assert.equal((await request(planPath + "/sessions", { token: other, method: "POST", data: session })).status, 404);
  assert.deepEqual(await (await request(planPath + "/sessions/weekly")).json(), { completed: 1, planned: 1 });
  const report = await (await request(planPath + "/report")).json();
  assert.equal(report.totalSubTCompleted, 1);
  assert.equal(report.totalSubTMinutes, 18);
  assert.equal(report.retests.length, 1);
  await go("/training/report");
  await expect(page.getByText("완주한 sub-T", { exact: true })).toBeVisible();
  await expect(page.getByText("18분", { exact: true })).toBeVisible();
  await page.screenshot({ path: resolve(artifacts, "02-nsm-growth-ko.png") });
});
