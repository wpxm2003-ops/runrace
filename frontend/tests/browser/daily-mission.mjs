import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdirSync } from "node:fs";
import { resolve } from "node:path";
import { test } from "node:test";
import { chromium, expect } from "playwright/test";
import { fixture } from "./personal-running-fixture.mjs";

const api = process.env.RUNRACE_BROWSER_API;
const root = resolve("../backend/target/daily-mission-screens");
const kickoff = "2026-12-18T12:00:00Z";
const titles = {
  ko: "오늘의 러닝 미션", en: "Today’s running mission", ja: "今日のランニングミッション",
  zh: "今日跑步任务", es: "Misión de carrera de hoy",
};

async function control(path, body) {
  const response = await fetch(`${api}/__runrace-test/${path}`, {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
  });
  assert.ok(response.ok, await response.clone().text());
  return path === "mission-seed" ? (await response.json()).id : null;
}

const now = (day) => `2026-12-${day}T12:00:00Z`;
const seed = (day, distance, member) =>
  control("mission-seed", { startedAt: `2026-12-${String(day).padStart(2, "0")}T08:00:00+05:30`, distance, member });

async function apiJson(path, { token, method = "GET", body } = {}) {
  const response = await fetch(`${api}${path}`, {
    method, headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  assert.ok(response.ok, await response.clone().text());
  const text = await response.text();
  return text ? JSON.parse(text) : null;
}

function gpsPayload(startedAt, distanceM, startedAtLocal) {
  return {
    clientWorkoutId: randomUUID(), startedAt, startedAtLocal, durationSec: 240, distanceM, calories: 20,
    endedAt: new Date(Date.parse(startedAt) + 240_000).toISOString(),
    path: Array.from({ length: 25 }, (_, index) => ({
      lat: 37.5 + index * (distanceM / 24) * 180 / (6371000 * Math.PI), lng: 127, t: index * 10_000,
    })),
  };
}

test("legacy GPS saves preserve the mission date across midnight and retries without changing workout detail", {
  skip: !api, timeout: 30_000,
}, async () => {
  const { token } = await apiJson("/__runrace-test/first-use-signup", {
    method: "POST", body: { uid: "first-use-fixture-mission-dates" },
  });
  const updateZone = (timeZone) => apiJson("/api/me/preferences", { token, method: "PATCH", body: { timeZone } });
  const home = async () => (await apiJson("/api/personal-running?view=HOME", { token })).dailyMission;
  const save = (body) => apiJson("/api/workouts", { token, method: "POST", body });
  await updateZone("Asia/Kolkata");
  await control("time", { now: "2026-12-10T18:15:00Z" });
  const oldRequest = gpsPayload("2026-12-10T17:45:00Z", 499);
  const first = await save(oldRequest);
  assert.deepEqual((await home()).today, { date: "2026-12-10", distanceM: 499, goalM: 500, complete: false });
  assert.match((await apiJson(`/api/workouts/${first.id}`, { token })).startedAtLocal, /^2026-12-11T02:45/);
  await save(gpsPayload("2026-12-10T23:30:00+05:30", 1));
  assert.deepEqual((await home()).today, { date: "2026-12-10", distanceM: 500, goalM: 500, complete: true });
  await control("time", { now: "2026-12-10T18:45:00Z" });
  assert.deepEqual((await home()).today, { date: "2026-12-11", distanceM: 0, goalM: 1000, complete: false });

  await updateZone("America/Los_Angeles");
  assert.equal((await save(oldRequest)).id, first.id);
  assert.equal((await home()).today.distanceM, 500);
  await control("time", { now: "2026-12-12T07:45:00Z" });
  const negative = await save(gpsPayload("2026-12-11T23:15:00-08:00", 499));
  const explicit = await save(gpsPayload("2026-12-12T07:30:00Z", 1, "2026-12-11T23:30:00"));
  assert.deepEqual((await home()).today, { date: "2026-12-11", distanceM: 500, goalM: 1000, complete: false });
  assert.match((await apiJson(`/api/workouts/${negative.id}`, { token })).startedAtLocal, /^2026-12-12T16:15/);
  assert.match((await apiJson(`/api/workouts/${explicit.id}`, { token })).startedAtLocal, /^2026-12-11T23:30/);
  await control("time", { now: "2026-12-12T08:10:00Z" });
  assert.deepEqual((await home()).today, { date: "2026-12-12", distanceM: 0, goalM: 1000, complete: false });
});

function photoWithTime(jpeg, text) {
  const tiff = Buffer.concat([Buffer.from(
    "49492a0008000000010069870400010000001a00000000000000010003900200140000002c00000000000000", "hex"),
    Buffer.from(`${text}\0`, "ascii")]);
  const exif = Buffer.concat([Buffer.from("Exif\0\0", "ascii"), tiff]);
  const marker = Buffer.from([0xff, 0xe1, 0, exif.length + 2]);
  return Buffer.concat([jpeg.subarray(0, 2), marker, exif, jpeg.subarray(2)]);
}

test("photo-backed indoor runs appear immediately with and without EXIF, including a retry at midnight", {
  skip: !api, timeout: 60_000,
}, async (t) => {
  const browser = await chromium.launch({ channel: "chrome" });
  t.after(() => browser.close());
  const beforeMidnight = "2026-12-13T18:25:00Z";
  const uid = "first-use-fixture-mission-indoor";
  const timeZone = "Asia/Kolkata";
  const { token } = await apiJson("/__runrace-test/first-use-signup", { method: "POST", body: { uid } });
  await apiJson("/api/me/preferences", { token, method: "PATCH", body: { timeZone } });
  const { page, go } = await fixture(browser, 320, "en", beforeMidnight, { notify: false, uid, token, timeZone });
  const mission = page.getByRole("region", { name: titles.en });
  await page.route("**/api/uploads/image", async (route) => {
    const response = await route.fetch({ url: api + "/api/uploads/image",
      headers: { ...route.request().headers(), Authorization: `Bearer ${token}` } });
    await route.fulfill({ response });
  });
  const indoorSave = async (time, photo) => {
    await control("time", { now: time });
    await page.clock.setSystemTime(new Date(time));
    await go("/workout/indoor");
    await page.getByPlaceholder("e.g. 5.0").fill("1.20");
    await page.getByRole("spinbutton").nth(1).fill("8");
    await page.locator('input[type="file"]').setInputFiles(photo);
    const save = page.getByRole("button", { name: "Save", exact: true });
    await expect(save).toBeEnabled();
    const response = page.waitForResponse((result) => new URL(result.url()).pathname === "/api/workouts/indoor");
    await save.click();
    const saved = await response;
    assert.ok(saved.ok(), await saved.text());
    return { id: (await saved.json()).id, payload: saved.request().postDataJSON() };
  };

  const withoutExif = await indoorSave(beforeMidnight, {
    name: "treadmill.png", mimeType: "image/png",
    buffer: Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/jM0AAAAASUVORK5CYII=", "base64"),
  });
  await expect(mission.getByTestId("mission-distance")).toContainText(/1,200\s*m/);
  mkdirSync(root, { recursive: true });
  await page.screenshot({ path: resolve(root, "indoor-no-exif-en-320.png") });
  await go("/");
  await expect(mission.getByTestId("mission-distance")).toContainText(/1,200\s*m/);

  const afterMidnight = "2026-12-13T18:44:00Z";
  await control("time", { now: afterMidnight });
  const duplicate = await apiJson("/api/workouts/indoor", { token, method: "POST", body: withoutExif.payload });
  assert.equal(duplicate.id, withoutExif.id);
  const jpeg = Buffer.from(await page.evaluate(() => document.createElement("canvas").toDataURL("image/jpeg").split(",")[1]), "base64");
  const withExif = await indoorSave(afterMidnight, {
    name: "treadmill-exif.jpg", mimeType: "image/jpeg", buffer: photoWithTime(jpeg, "2026:12:14 00:12:00"),
  });
  assert.match(withExif.payload.startedAtLocal, /^2026-12-14T00:04/);
  await expect(mission.getByTestId("mission-distance")).toHaveText(/1,200\s*m\s*\/\s*1\s*km/);
  await go("/");
  await expect(mission.locator('[data-complete="true"]')).toHaveCount(2);
  await expect(mission.getByTestId("tomorrow-mission")).toContainText("1.5 km");
});

test("daily mission uses saved integer meters, persists across dates, and renders in all five languages", {
  skip: !api, timeout: 95_000,
}, async (t) => {
  const browser = await chromium.launch({ channel: "chrome" });
  t.after(() => browser.close());
  mkdirSync(root, { recursive: true });
  const runner = await fixture(browser, 390, "ko", kickoff, { height: 844, notify: false });
  const { page, go } = runner;
  const mission = page.getByRole("region", { name: titles.ko });
  const refresh = async (day) => {
    const time = now(day);
    await control("time", { now: time });
    await page.clock.setSystemTime(new Date(time));
    await go("/");
    await expect(mission).toBeVisible();
  };
  const distance = mission.getByTestId("mission-distance");
  await seed(18, 300);
  await refresh(18);
  await expect(distance).toHaveText(/300\s*m\s*\/\s*500\s*m/);
  await expect(mission).toContainText(/200\s*m 남음/);
  await expect(mission.getByTestId("tomorrow-mission")).toHaveText(/내일 목표 · 500\s*m/);
  await expect(page.getByTestId("personal-run-card")).toContainText("1/2");
  await page.screenshot({ path: resolve(root, "300-left-200-ko-390.png") });

  await seed(18, 199);
  await refresh(18);
  await expect(distance).toContainText(/499\s*m/);
  const firstGoal = await seed(18, 1);
  await refresh(18);
  await expect(mission).toContainText("오늘 달성");
  await expect(mission.getByTestId("tomorrow-mission")).toHaveText(/내일 목표 · 1\s*km/);
  await seed(18, 1300);
  await refresh(19);
  await expect(distance).toHaveText(/0\s*m\s*\/\s*1\s*km/);
  await seed(20, 999);
  await refresh(20);
  await expect(distance).toContainText(/999\s*m/);
  await expect(mission).toContainText(/1\s*m 남음/);
  await seed(20, 1);
  await refresh(20);
  await expect(mission).toContainText("오늘 달성");
  await expect(mission.getByTestId("tomorrow-mission")).toHaveText(/내일 목표 · 1\.5\s*km/);
  await seed(21, 1499);
  await refresh(21);
  await expect(distance).toContainText(/1,499\s*m/);
  await expect(mission).toContainText(/1\s*m 남음/);
  await seed(21, 1);
  await refresh(21);
  await expect(mission.locator('[data-complete="true"]')).toHaveCount(3);
  await expect(mission).toContainText("오늘 달성");
  await page.screenshot({ path: resolve(root, "week-three-successes-ko-390.png") });

  const beforeMidnight = "2026-12-21T18:29:53Z";
  await control("time", { now: beforeMidnight });
  await page.clock.setSystemTime(new Date(beforeMidnight));
  await go("/");
  await expect(mission).toContainText("오늘 달성");
  await control("time", { now: "2026-12-21T18:30:04Z" });
  await page.clock.runFor(11_000);
  await expect(distance).toHaveText(/0\s*m\s*\/\s*1\.5\s*km/);
  await expect(mission.locator('[data-complete="true"]')).toHaveCount(3);
  await page.screenshot({ path: resolve(root, "next-day-ko-390.png") });

  const deletion = await fetch(`${api}/api/workouts/${firstGoal}/delete`, {
    method: "POST", headers: { Authorization: `Bearer ${process.env.RUNRACE_BROWSER_JWT}` },
  });
  assert.ok(deletion.ok);
  await refresh(22);
  await expect(distance).toHaveText(/0\s*m\s*\/\s*1\.5\s*km/);
  await runner.context.close();

  await control("time", { now: "2026-12-09T04:00:00Z" });
  await seed(9, 1500, "other");
  await control("time", { now: now(22) });
  for (const [locale, title] of Object.entries(titles)) {
    const mobile = await fixture(browser, 320, locale, now(22), {
      uid: "browser-other", token: process.env.RUNRACE_BROWSER_OTHER_JWT, height: 568, notify: false,
    });
    await mobile.go("/");
    const panel = mobile.page.getByRole("region", { name: title });
    await expect(panel).toBeVisible();
    const controlBox = await panel.locator('a[href="/workout"]').boundingBox();
    assert.ok(controlBox.height >= 44 && controlBox.x >= 0 && controlBox.x + controlBox.width <= 320);
    assert.equal(await mobile.page.evaluate(() => document.documentElement.scrollWidth), 320);
    if (locale === "ko") {
      await expect(panel.getByTestId("mission-distance")).toHaveText(/0\s*m\s*\/\s*1\.5\s*km/);
      await mobile.page.screenshot({ path: resolve(root, "existing-member-ko-320.png") });
    }
    await mobile.context.close();
  }
});
