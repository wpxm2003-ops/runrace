import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdirSync } from "node:fs";
import { resolve } from "node:path";
import { test } from "node:test";
import { chromium, expect } from "playwright/test";
import { fixture } from "./personal-running-fixture.mjs";

const api = process.env.RUNRACE_BROWSER_API;
const baseline = process.env.RUNRACE_HOME_BASELINE;
const token = process.env.RUNRACE_BROWSER_JWT;
const accountOffsetMs = 330 * 60_000; // Asia/Kolkata, the fixture runner's zone.
const accountDate = (time) => new Date(time + accountOffsetMs).toISOString().slice(0, 10);
const reference = Date.now();
const today = accountDate(reference);
const now = new Date(Math.max(reference, Date.parse(`${today}T00:05:00+05:30`))).toISOString();
const artifacts = resolve("../backend/target/home-mission-screens");
const title = {
  ko: "오늘의 러닝 미션", en: "Today’s running mission", ja: "今日のランニングミッション",
  zh: "今日跑步任务", es: "Misión de carrera de hoy",
};

async function request(path, method = "GET", body) {
  const response = await fetch(api + path, {
    method, headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  assert.ok(response.ok, await response.clone().text());
  const value = await response.text();
  return value ? JSON.parse(value) : null;
}

function capture(page, name, fullPage = false) {
  mkdirSync(artifacts, { recursive: true });
  return page.screenshot({ path: resolve(artifacts, `${name}.png`), fullPage });
}

function indoorLinks(page) {
  return page.locator('a[href="/workout/indoor"]');
}

function distance(page) {
  return page.getByTestId("mission-distance");
}

async function checkFirstFold(page, width, locale) {
  const mission = page.getByRole("region", { name: title[locale] });
  await expect(mission.getByRole("heading", { level: 1 })).toBeInViewport();
  await expect(indoorLinks(page)).toHaveCount(1);
  await expect(mission.locator('a[href="/workout"]')).toHaveCount(1);
  for (const link of await mission.getByRole("link").all()) {
    await expect(link).toBeInViewport({ ratio: 1 });
    assert.ok((await link.boundingBox()).height >= 44);
  }
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width);
}

test("home mission above one action pair, with isolated goal states and the prior layout", { skip: !api, timeout: 120_000 }, async (t) => {
  const browser = await chromium.launch({ channel: "chrome" });
  t.after(() => browser.close());
  await request("/__runrace-test/time", "POST", { now });
  for (const daysAgo of [10, 9, 8]) {
    await request("/__runrace-test/mission-seed", "POST", {
      startedAt: `${accountDate(reference - daysAgo * 86_400_000)}T08:00:00+05:30`, distance: "4000",
    });
  }
  const longTerm = await request("/api/personal-running?view=HOME");
  assert.equal(longTerm.challenge.progress, 2);
  assert.equal(longTerm.dailyMission.today.goalM, 1500);
  assert.equal(longTerm.weeklyGoal.goal, null);

  for (const width of [320, 390]) {
    const height = width === 320 ? 568 : 844;
    if (baseline) {
      const before = await fixture(browser, width, "ko", now, { exportDir: baseline, height });
      await before.go("/");
      const page = before.page;
      await expect(distance(page)).toHaveText(/0\s*m\s*\/\s*1\.5\s*km/);
      await expect(page.getByTestId("personal-run-card")).toContainText("2/2");
      await expect(page.getByTestId("weekly-goal-card")).toHaveAttribute("data-state", "none");
      await expect(indoorLinks(page)).toHaveCount(2);
      await expect(indoorLinks(page).first()).toBeInViewport();
      await expect(indoorLinks(page).last()).not.toBeInViewport();
      await capture(page, `before-ko-${width}`);
      await indoorLinks(page).last().scrollIntoViewIfNeeded();
      await expect(indoorLinks(page).last()).toBeInViewport();
      await capture(page, `before-scroll-ko-${width}`);
      await capture(page, `before-full-ko-${width}`, true);
      await before.context.close();
    }
    const after = await fixture(browser, width, "ko", now, { height });
    await after.go("/");
    const page = after.page;
    await expect(distance(page)).toHaveText(/0\s*m\s*\/\s*1\.5\s*km/);
    await checkFirstFold(page, width, "ko");
    const weekly = page.getByRole("region", { name: "주간 러닝" });
    await expect(weekly.getByTestId("weekly-goal-card")).toHaveAttribute("data-state", "none");
    const details = weekly.locator("summary").filter({ hasText: "도전 완료 · 2/2" });
    await expect(details.locator("..")).not.toHaveAttribute("open", "");
    await expect(weekly).toContainText("주간 목표 2주 연속 달성");
    await capture(page, `after-ko-${width}`);
    await capture(page, `after-full-ko-${width}`, true);
    await details.focus();
    await page.keyboard.press("Enter");
    await expect(weekly.getByText("서로 다른 날에 GPS로 300m 이상씩 2회")).toBeVisible();
    await weekly.getByRole("button", { name: "날짜 선택", exact: true }).click();
    await expect(weekly.locator('input[type="date"]')).toBeVisible();
    await weekly.getByRole("button", { name: "닫기", exact: true }).click();
    await page.getByRole("region", { name: title.ko }).locator('a[href="/workout"]').focus();
    await page.keyboard.press("Tab");
    await expect(indoorLinks(page)).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(page).toHaveURL(/\/workout\/indoor(?:\?|$)/);
    await after.context.close();
  }

  if (baseline) {
    const before = await fixture(browser, 768, "ko", now, { exportDir: baseline, height: 1200 });
    await before.go("/");
    await expect(distance(before.page)).toBeVisible();
    await expect(indoorLinks(before.page)).toHaveCount(2);
    for (const link of await indoorLinks(before.page).all()) await expect(link).toBeInViewport();
    await capture(before.page, "before-ko-768-tall");
    await before.context.close();
  }

  for (const locale of Object.keys(title)) {
    for (const uid of ["browser-runner", "browser-other"]) {
      const device = await fixture(browser, 320, locale, now, {
        uid, token: uid === "browser-runner" ? token : process.env.RUNRACE_BROWSER_OTHER_JWT, height: 568,
      });
      await device.go("/");
      await expect(device.page.getByRole("progressbar", { name: title[locale] }))
        .toHaveAttribute("max", uid === "browser-runner" ? "1500" : "500");
      await checkFirstFold(device.page, 320, locale);
      await device.context.close();
    }
  }

  const guest = await fixture(browser, 320, "en", now, { guest: true, height: 568, onboarding: true });
  await guest.go("/");
  const dialog = guest.page.getByRole("dialog", { name: title.en });
  await expect(dialog.getByRole("heading", { name: title.en })).toBeInViewport();
  await expect(dialog.getByRole("button", { name: "Log an indoor run", exact: true })).toHaveCount(1);
  await expect(indoorLinks(guest.page)).toHaveCount(0);
  await dialog.getByRole("button", { name: "Skip", exact: true }).click();
  await checkFirstFold(guest.page, 320, "en");
  await expect(distance(guest.page)).toHaveCount(0);
  await guest.page.locator('a[href="/records"]').first().click();
  await expect(guest.page).toHaveURL(/\/login\?return=%2Frecords(?:&|$)/i);
  await guest.go("/");
  await checkFirstFold(guest.page, 320, "en");
  await indoorLinks(guest.page).click();
  await expect(guest.page).toHaveURL(/\/login\?return=%2Fworkout%2Findoor(?:&|$)/i);
  await guest.context.close();

  const runner = await fixture(browser, 320, "en", now);
  const { page } = runner;
  await runner.go("/");
  const weeklyGoal = page.getByTestId("weekly-goal-card");
  const setGoal = async (type, amount) => {
    await weeklyGoal.click();
    const sheet = page.getByRole("dialog");
    await sheet.getByRole("radio", { name: type, exact: true }).click();
    await sheet.getByRole("textbox").fill(String(amount));
    await sheet.getByRole("button", { name: "Save goal", exact: true }).click();
    await expect(sheet).toHaveCount(0);
  };
  await setGoal("Runs", 2);
  await expect(weeklyGoal).toHaveAttribute("data-state", "in_progress");
  await request("/__runrace-test/mission-seed", "POST", { startedAt: `${today}T00:00:00+05:30`, distance: "0" });
  const workout = {
    clientWorkoutId: randomUUID(),
    startedAt: `${today}T00:00:00+05:30`,
    startedAtLocal: `${today}T00:00:00`,
    endedAt: `${today}T00:04:00+05:30`,
    durationSec: 240, distanceM: 300, calories: 20,
    path: Array.from({ length: 25 }, (_, i) => ({
      lat: 37.5 + i * (300 / 24) * 180 / (6371000 * Math.PI), lng: 127, t: i * 10_000,
    })),
  };
  const reachedGoal = ({ achievements = [] }) => achievements.filter(({ code }) => code === "WEEKLY_GOAL_REACHED").length;
  const save = await request("/api/workouts", "POST", workout);
  assert.equal(reachedGoal(save), 1);
  const replay = await request("/api/workouts", "POST", workout);
  assert.equal(replay.id, save.id);
  assert.equal(reachedGoal(replay), 0);
  // Two saved workouts on the same day count twice for the weekly goal.
  await runner.go("/");
  await expect(weeklyGoal).toHaveAttribute("data-state", "achieved");
  await expect(distance(page)).toHaveText(/300\s*m\s*\/\s*1\.5\s*km/);
  await setGoal("Distance", 2);
  await expect(weeklyGoal).toHaveAttribute("data-state", "in_progress");
  await runner.go("/");
  await expect(weeklyGoal).toHaveAttribute("data-state", "in_progress");
  const status = (await request("/api/personal-running?view=HOME")).weeklyGoal;
  assert.deepEqual(status.goal, { type: "DISTANCE", target: 2000 });
  assert.equal(status.runs, 2);
  assert.equal(status.distanceM, 300);
});
