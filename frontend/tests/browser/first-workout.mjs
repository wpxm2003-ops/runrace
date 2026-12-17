import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import { resolve } from "node:path";
import { test } from "node:test";
import { chromium, expect } from "playwright/test";
import { fixture } from "./personal-running-fixture.mjs";

const api = process.env.RUNRACE_BROWSER_API;
const now = "2026-10-26T12:00:00Z";
const artifacts = resolve("../backend/target/first-workout-screens");
const copy = {
  en: ["Record a GPS run", "Log an indoor run", "Skip"],
  ko: ["GPS 러닝 기록", "실내 러닝 등록", "건너뛰기"],
  ja: ["GPSランを記録", "室内ランを登録", "スキップ"],
  zh: ["记录 GPS 跑步", "登记室内跑步", "跳过"],
  es: ["Registrar con GPS", "Registrar en interior", "Saltar"],
};

function screenshot(page, name) {
  mkdirSync(artifacts, { recursive: true });
  return page.screenshot({ path: resolve(artifacts, name + ".png") });
}

async function inspectDialog(page) {
  const dialog = page.getByRole("dialog");
  await expect(dialog).toBeVisible();
  const issues = await dialog.evaluate((element) => {
    const width = document.documentElement.clientWidth;
    return [
      document.documentElement.scrollWidth > width && "document overflows",
      !element.contains(document.activeElement) && "focus outside dialog",
      ...[...element.querySelectorAll("button")].map((button) => {
        const box = button.getBoundingClientRect();
        return (box.left < 0 || box.right > width || box.height < 44) && button.textContent;
      }),
    ].filter(Boolean);
  });
  assert.deepEqual(issues, []);
  await page.keyboard.press("Shift+Tab");
  await page.keyboard.press("Tab");
  await expect(dialog.locator(":focus")).toHaveCount(1);
  return dialog;
}

async function runFor(page, durationMs) {
  await page.getByRole("button", { name: "Start", exact: true }).click();
  await page.clock.runFor(durationMs + 2750);
  await page.getByRole("button", { name: "Pause", exact: true }).click();
}

async function finish(page, choice) {
  const serverTime = await page.evaluate(() => new Date(Date.now() + 30_000).toISOString());
  await setServerTime(serverTime);
  const saving = page.waitForResponse((response) =>
    new URL(response.url()).pathname === "/api/workouts" && response.request().method() === "POST");
  if (choice) await choice.click();
  else await page.getByRole("button", { name: "Finish", exact: true }).click();
  const response = await saving;
  assert.ok(response.ok(), await response.text());
  return { request: response.request().postDataJSON(), saved: await response.json() };
}

async function setServerTime(now) {
  const response = await fetch(api + "/__runrace-test/time", {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ now }),
  });
  assert.ok(response.ok);
}

async function runDistance(page, meters) {
  await page.getByRole("button", { name: "Start", exact: true }).click();
  await page.clock.runFor(4000);
  const start = await page.evaluate(() => window.fixtureCurrentLatitude);
  const origin = start ?? 37.5;
  const steps = Math.ceil(meters / 16);
  for (let i = 1; i <= steps; i++) {
    await page.clock.runFor(5000);
    const lat = origin + (meters * i / steps) * 180 / (6371000 * Math.PI);
    await page.evaluate((latitude) => {
      window.fixtureCurrentLatitude = latitude;
      window.emitRunPoint(latitude);
    }, lat);
  }
  await page.getByRole("button", { name: "Pause", exact: true }).click();
  const result = await finish(page);
  assert.equal(result.request.distanceM, meters);
  return result;
}

test("five onboarding languages, compact mobile controls and selected login destinations", { skip: !api }, async (t) => {
  const browser = await chromium.launch({ channel: "chrome" });
  t.after(() => browser.close());
  for (const [locale, [gps, indoor, skip]] of Object.entries(copy)) {
    const widths = locale === "ko" || locale === "en" ? [320, 390] : [320];
    for (const width of widths) {
      const { page, context, go } = await fixture(browser, width, locale, now, {
        guest: true, onboarding: true, notify: false, height: width === 320 ? 568 : 844,
      });
      page.setDefaultTimeout(7000);
      await go("/");
      const dialog = await inspectDialog(page);
      await expect(dialog.getByRole("button", { name: gps, exact: true })).toBeVisible();
      await expect(dialog.getByRole("button", { name: indoor, exact: true })).toBeVisible();
      if (locale === "en" || locale === "ko") await screenshot(page, `onboarding-${locale}-${width}`);
      if (width === 390) {
        await dialog.getByRole("button", { name: indoor, exact: true }).click();
        await expect(page).toHaveURL(/return=%2Fworkout%2Findoor/i);
      } else if (locale === "ko" || locale === "en") {
        await dialog.getByRole("button", { name: gps, exact: true }).click();
        await expect(page).toHaveURL(/return=%2Fworkout(?:&|$)/i);
      } else {
        await dialog.getByRole("button", { name: skip, exact: true }).click();
        await expect(dialog).toHaveCount(0);
        await expect(page.getByRole("link", { name: gps, exact: true }).first()).toBeVisible();
      }
      await context.close();
    }
  }
});

test("Korean 320 and 390 px GPS permission and zero meter controls", { skip: !api, timeout: 35_000 }, async (t) => {
  const browser = await chromium.launch({ channel: "chrome" });
  t.after(() => browser.close());
  for (const width of [320, 390]) {
    const { page, context, go } = await fixture(browser, width, "ko", now, {
      notify: false, location: "denied", height: width === 320 ? 568 : 844,
      uid: "browser-other", token: process.env.RUNRACE_BROWSER_OTHER_JWT,
      userAgent: width === 320
        ? "Mozilla/5.0 (Linux; Android 14; Pixel 7) AppleWebKit/537.36 Chrome/131.0.0.0 Mobile Safari/537.36"
        : "Mozilla/5.0 (iPhone; CPU iPhone OS 17_6 like Mac OS X) AppleWebKit/605.1.15 Version/17.6 Mobile/15E148 Safari/604.1",
    });
    await go("/workout");
    const start = page.getByRole("button", { name: "운동 시작", exact: true });
    await expect(start).toBeDisabled();
    await page.getByText("위치 설정 안내", { exact: true }).click();
    await expect(page.getByText(width === 320 ? /Android 설정/ : /iPhone·iPad 설정/)).toBeVisible();
    await screenshot(page, `permission-denied-ko-${width}`);
    await page.evaluate(() => { window.fixtureLocation = "ready"; });
    await page.getByRole("button", { name: "위치 다시 확인" }).click();
    await start.click();
    await page.clock.runFor(21_750);
    await page.getByRole("button", { name: "일시정지", exact: true }).click();
    await page.getByRole("button", { name: "종료", exact: true }).click();
    const dialog = await inspectDialog(page);
    await screenshot(page, `finish-zero-ko-${width}`);
    if (width === 390) {
      const zero = await finish(page, dialog.getByRole("button", { name: "0m 기록 저장", exact: true }));
      assert.equal(zero.request.distanceM, 0);
      await expect(dialog).toContainText("0m 기록 저장 완료");
      await expect(dialog).toContainText("00:19");
      await expect(dialog.getByRole("button", { name: "저장한 기록 보기", exact: true })).toBeVisible();
      await expect(dialog.getByRole("button", { name: "내일 다시 달리기", exact: true })).toHaveCount(0);
      await expect(dialog).not.toContainText("7일 안에 두 번 달리기");
      await expect(dialog).toContainText("러닝 배지와 성장 리포트에 반영돼요");
      await expect(page.getByText(/7일 도전/)).toHaveCount(0);
      await screenshot(page, "saved-zero-ko-390");
    } else {
      await page.keyboard.press("Escape");
      const resume = page.getByRole("button", { name: "재개", exact: true });
      await expect(resume).toBeVisible();
      await page.getByRole("button", { name: "종료", exact: true }).click();
      await page.mouse.click(2, 2);
      await expect(resume).toBeVisible();
      await resume.click();
      await expect(page.getByRole("button", { name: "일시정지", exact: true })).toBeVisible();
    }
    await context.close();
  }
});

test("GPS permission recovery, protected finish, offline 0 m, 299/300/355 m and next-day return", {
  skip: !api, timeout: 180_000,
}, async (t) => {
  const browser = await chromium.launch({ channel: "chrome" });
  t.after(() => browser.close());
  const { page, go } = await fixture(browser, 390, "en", now, { notify: false, location: "denied", height: 844 });
  page.setDefaultTimeout(12_000);
  await go("/workout");
  const start = page.getByRole("button", { name: "Start", exact: true });
  await expect(start).toBeDisabled();
  await expect(page.getByRole("link", { name: "Log an indoor run", exact: true })).toBeVisible();
  await screenshot(page, "permission-denied-en-390");

  await page.evaluate(() => { window.fixtureLocation = "waiting"; });
  await page.getByRole("button", { name: "Check location again" }).click();
  await expect(start).toBeEnabled();
  await runFor(page, 2000);
  await page.getByRole("button", { name: "Finish", exact: true }).click();
  const dialog = await inspectDialog(page);
  await expect(dialog.getByRole("button", { name: "Save 0 m run" })).toHaveCount(0);
  await dialog.getByRole("button", { name: "Keep recording" }).click();
  const resume = page.getByRole("button", { name: "Resume", exact: true });
  await expect(page.getByRole("button", { name: "Pause", exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Pause", exact: true }).click();
  await page.getByRole("button", { name: "Finish", exact: true }).click();
  await dialog.getByRole("button", { name: "Discard recording" }).click();
  await expect(start).toBeVisible();

  await page.evaluate(() => { window.fixtureLocation = "ready"; });
  await page.getByRole("button", { name: "Check location again" }).click();
  await runFor(page, 19_000);
  await page.getByRole("button", { name: "Finish", exact: true }).click();
  await inspectDialog(page);
  await screenshot(page, "finish-zero-en-390");
  await page.keyboard.press("Escape");
  await expect(resume).toBeVisible();

  const offline = (route) => route.abort("internetdisconnected");
  await page.route("**/api/workouts", offline);
  await page.getByRole("button", { name: "Finish", exact: true }).click();
  await dialog.getByRole("button", { name: "Save 0 m run" }).click();
  for (let i = 0; i < 4; i++) await page.clock.runFor(4000);
  await expect(page.getByText(/Your record is kept safely/)).toBeVisible();
  await page.reload();
  await page.evaluate(() => { window.fixtureLocation = "ready"; });
  await page.unroute("**/api/workouts", offline);
  const retry = page.getByRole("button", { name: /try again|retry/i }).last();
  const zero = await finish(page, retry);
  assert.equal(zero.request.distanceM, 0);
  assert.equal(zero.request.durationSec, 19);
  await expect(dialog).toContainText("0 m run saved");
  await expect(dialog).toContainText("00:19");
  await expect(dialog).not.toContainText("Two runs in seven days");
  await expect(dialog.getByRole("button", { name: "View exploration map" })).toHaveCount(0);
  await expect(page.getByText("Log an indoor run", { exact: true })).toHaveCount(1);
  await screenshot(page, "saved-zero-en-390");
  await expect(dialog.getByRole("button", { name: "Plan a run tomorrow" })).toHaveCount(0);
  await expect(dialog.getByRole("button", { name: "Choose a date" })).toHaveCount(0);
  await expect(dialog.getByRole("button", { name: "View saved run" })).toBeVisible();
  await dialog.getByRole("button", { name: "Run again with GPS now" }).click();

  const short = await runDistance(page, 299);
  assert.ok(!short.saved.achievements.some(({ code }) => code === "FIRST_RUN"));
  await expect(dialog).toContainText("299 m run saved");
  await screenshot(page, "saved-299-en-390");
  await dialog.getByRole("button", { name: "Log an indoor run", exact: true }).click();
  await expect(page).toHaveURL(/\/workout\/indoor(?:\?|$)/);
  await go("/workout");
  await page.evaluate(() => { window.fixtureLocation = "ready"; });
  await page.getByRole("button", { name: "Check location again" }).click();
  const first = await runDistance(page, 300);
  assert.ok(first.saved.achievements.some(({ code }) => code === "FIRST_RUN"));
  await expect(dialog).toContainText("Badge earned · First steps");
  await expect(dialog).not.toContainText("Two runs in seven days");
  await screenshot(page, "saved-300-en-390");
  await dialog.getByRole("button", { name: "View saved run" }).click();
  await expect(page).toHaveURL(/\/workouts\/\d+(?:\?|$)/);

  const tomorrow = "2026-10-27T08:00:00Z";
  await setServerTime(tomorrow);
  await page.clock.setSystemTime(new Date(tomorrow));
  await go("/");
  await expect(page.getByTestId("personal-run-card")).toHaveCount(0);
  await screenshot(page, "return-next-day-en-390");
  await go("/workout");
  await expect(page.getByRole("button", { name: "Start", exact: true })).toBeDisabled();
  await page.evaluate(() => { window.fixtureLocation = "ready"; });
  await page.getByRole("button", { name: "Check location again" }).click();
  const second = await runDistance(page, 355);
  assert.ok(!second.saved.achievements.some(({ code }) => code === "FIRST_RUN"));
  await expect(dialog).toContainText("Badge earned · Second run");
  await expect(dialog.getByRole("button", { name: "View saved run" })).toBeVisible();
  await screenshot(page, "saved-355-en-390");
});

test("Kakao timeout, cancellation and fresh retry keep the indoor destination", { skip: !api, timeout: 90_000 }, async (t) => {
  const browser = await chromium.launch({ channel: "chrome" });
  t.after(() => browser.close());
  const { page, context, go } = await fixture(browser, 320, "en", now, { guest: true, height: 568, notify: false });
  page.setDefaultTimeout(12_000);
  const uid = "browser-runner";
  const idToken = `fixture.${Buffer.from(JSON.stringify({ sub: uid, iat: 1_786_000_000, exp: 2_000_000_000 })).toString("base64")}.fixture`;
  let exchanges = 0;
  let delayed = true;
  const pending = [];
  await context.route("https://kauth.kakao.com/**", (route) => route.fulfill({ body: "Synthetic authorization" }));
  await context.route("**/api/auth/kakao", (route) => {
    exchanges++;
    return route.fulfill({ json: { firebaseCustomToken: "synthetic-custom-token" } });
  });
  await context.route("**/accounts:signInWithCustomToken?*", (route) => route.fulfill({
    json: { localId: uid, idToken, refreshToken: "fixture", expiresIn: "3600", isNewUser: false },
  }));
  await context.route("**/api/auth/login", (route) => {
    if (delayed) { pending.push(route); return; }
    return route.fulfill({ json: { accessToken: process.env.RUNRACE_BROWSER_JWT, firebaseUid: uid } });
  });

  async function callback() {
    const authorize = page.waitForRequest("https://kauth.kakao.com/**");
    await page.getByRole("button", { name: /kakao/i }).click();
    const state = new URL((await authorize).url()).searchParams.get("state");
    assert.ok(state);
    await page.waitForURL("https://kauth.kakao.com/**");
    const path = "/kakao/callback?" + new URLSearchParams({ state, code: `synthetic-${state}` });
    await go(path);
    return path;
  }

  await go("/login?return=%2Fworkout%2Findoor");
  const backend = page.waitForRequest("**/api/auth/login");
  const oldCallback = await callback();
  await backend;
  await page.clock.runFor(21_000);
  await expect(page.getByRole("alert").filter({ hasText: "taking too long" })).toBeVisible();
  await screenshot(page, "kakao-timeout-en-320");
  await go(oldCallback);
  await expect(page.getByRole("button", { name: "Try again" })).toBeVisible();
  assert.equal(exchanges, 1);
  await page.getByRole("button", { name: "Try again" }).click();
  await expect(page).toHaveURL(/return=%2Fworkout%2Findoor/);

  const nextBackend = page.waitForRequest("**/api/auth/login");
  await callback();
  await nextBackend;
  await page.getByRole("button", { name: "Cancel", exact: true }).click();
  await expect(page).toHaveURL(/\.test\/?$/);
  for (const route of pending) await route.abort().catch(() => {});
  delayed = false;
  await go("/login?return=%2Fworkout%2Findoor");
  await callback();
  await expect(page).toHaveURL(/\/workout\/indoor/);
  await expect(page.getByRole("heading", { name: /indoor/i })).toBeVisible();
  assert.equal(exchanges, 3);
});

test("scheduled race join and photo-backed indoor save through the browser", { skip: !api, timeout: 60_000 }, async (t) => {
  const browser = await chromium.launch({ channel: "chrome" });
  t.after(() => browser.close());
  const { page, go } = await fixture(browser, 320, "en", new Date(), { notify: false, height: 568 });
  page.setDefaultTimeout(12_000);
  // The browser uses a synthetic Firebase ID token for multipart uploads, so
  // substitute the same isolated API JWT the fixture uses for authenticated JSON.
  await page.route("**/api/uploads/image", async (route) => {
    const response = await route.fetch({
      url: api + "/api/uploads/image",
      headers: { ...route.request().headers(), Authorization: `Bearer ${process.env.RUNRACE_BROWSER_JWT}` },
    });
    await route.fulfill({ response });
  });
  const race = await fetch(api + "/api/challenges", {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${process.env.RUNRACE_BROWSER_OTHER_JWT}` },
    body: JSON.stringify({
      title: "Synthetic scheduled race", goalKm: 5, maxMembers: 8, langCd: "en",
      startAt: new Date(Date.now() + 3_600_000).toISOString(),
      endAt: new Date(Date.now() + 25 * 3_600_000).toISOString(),
    }),
  });
  assert.ok(race.ok, await race.clone().text());
  const { id } = await race.json();
  await go(`/challenges/${id}`);
  const joining = page.waitForResponse((response) => new URL(response.url()).pathname === `/api/challenges/${id}/join`);
  await page.getByRole("button", { name: "Join Race", exact: true }).click();
  assert.ok((await joining).ok());

  await go("/workout");
  await page.getByRole("link", { name: "Log an indoor run", exact: true }).click();
  await page.getByPlaceholder("e.g. 5.0").fill("1.20");
  await page.getByRole("spinbutton").nth(1).fill("8");
  const save = page.getByRole("button", { name: "Save", exact: true });
  await expect(save).toBeDisabled();
  await page.locator('input[type="file"]').setInputFiles({
    name: "treadmill.png", mimeType: "image/png",
    buffer: Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/jM0AAAAASUVORK5CYII=", "base64"),
  });
  await expect(save).toBeEnabled();
  await screenshot(page, "indoor-with-proof-en-320");
  const posting = page.waitForResponse((response) => new URL(response.url()).pathname === "/api/workouts/indoor");
  await save.click();
  const saved = await posting;
  assert.ok(saved.ok(), await saved.text());
  assert.deepEqual(
    [saved.request().postDataJSON().distanceM, saved.request().postDataJSON().durationSec],
    [1200, 480],
  );
});
