import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, statSync } from "node:fs";
import { resolve, sep } from "node:path";
import { after, before, test } from "node:test";
import { chromium } from "playwright";

// Run npm run build first. Playwright serves only the export and fixtures below.
const output = resolve("out");
const origin = "https://runrace-layout.test";
const fixedDate = new Date("2026-09-22T03:00:00Z");
const userId = "layout-fixture-user";
const raceTitle = "September endurance challenge";
const runner = "Runner September Endurance";
const copy = {
  ko: ["레이스 목록", "통계", "이전 달", "다음 달", "계산하기", "이번 주 스케줄", "더 보기"],
  en: ["Race List", "Stats", "Previous month", "Next month", "Calculate", "This week's schedule", "Show more"],
  es: ["Lista de carreras", "Estadísticas", "Mes anterior", "Mes siguiente", "Calcular", "Horario de esta semana", "Ver más"],
  ja: ["レース一覧", "統計", "前の月", "次の月", "計算する", "今週のスケジュール", "もっと見る"],
  zh: ["比赛列表", "统计", "上个月", "下个月", "开始计算", "本周计划", "查看更多"],
};
const trainingCopy = {
  ko: ["3시간 미만", "sub-T 요일 (1개)", "이 플랜으로 시작", "기록 다시 입력하기"],
  en: ["<3h", "sub-T days (1)", "Start with this plan", "Re-enter your time"],
  es: ["<3h", "Días sub-T (1)", "Empezar con este plan", "Reingresar tu marca"],
  ja: ["3時間未満", "sub-Tの曜日（1日）", "このプランで始める", "記録を再入力する"],
  zh: ["少于3小时", "sub-T 日（1 天）", "以此计划开始", "重新输入成绩"],
};
const reportCopy = {
  ko: ["공유용 요약", "공개 링크 만들기"],
  en: ["Shareable summary", "Create public link"],
  es: ["Resumen para compartir", "Crear enlace público"],
  ja: ["共有用の概要", "公開リンクを作成"],
  zh: ["分享摘要", "创建公开链接"],
};
const workout = {
  id: 21, startedAt: "2026-09-22T01:00:00Z", startedAtLocal: "2026-09-22T10:00:00",
  endedAt: "2026-09-22T02:30:00Z", durationSec: 5400, distanceM: 12345,
  calories: 912, avgPaceSecPerKm: 437, workoutType: "GPS",
};
const race = {
  id: 7, title: raceTitle, goalKm: 120, phase: "in_progress",
  startAt: "2026-09-01T00:00:00Z", endAt: "2026-10-01T00:00:00Z",
  memberCount: 2, hasPrize: true, hasStake: true, isMember: true, isOwner: false, crewOnly: false,
};
const member = {
  userId, nickname: runner, totalKm: "32.81", progressPercent: 27, finished: false,
  finishedAt: null, finalRank: null, isRival: false, liveActive: false,
};
const profile = { localId: userId, displayName: runner, email: "fixture@example.test", emailVerified: true };
let browser;
let apiKey;

before(async () => {
  assert.ok(existsSync(resolve(output, "index.html")), "Run npm run build first");
  apiKey = JSON.parse(readFileSync(resolve(output, "firebase/init.json"), "utf8")).apiKey;
  browser = await chromium.launch(
    process.env.RUNRACE_LAYOUT_BROWSER_CHANNEL ? { channel: process.env.RUNRACE_LAYOUT_BROWSER_CHANNEL } : {},
  );
});

after(async () => browser?.close());

function fixture(url, locale) {
  switch (url.pathname) {
    case "/api/training-plan/report/block":
      return {
        days: 21, startVdot: 42, endVdot: 45, startThresholdPaceSec: 300, endThresholdPaceSec: 280,
        startSourceDistanceM: 5000, endSourceDistanceM: 5000, startSourceTimeSec: 1400, endSourceTimeSec: 1320,
        subTCompleted: 6, subTMinutes: 126, shared: false,
      };
    case "/api/me":
      return { id: userId, firebaseUid: userId, nickname: runner, langCd: locale, distanceUnit: "km", timeZone: "Asia/Seoul" };
    case "/api/workouts/summary":
      return { workoutCount: 0 };
    case "/api/weekly-goal":
      return { goal: { type: "DISTANCE", target: 35000 }, weekStart: "2026-09-21", distanceM: 12345, runs: 1, currentStreakDays: 1, suggestion: { distanceM: 35000, runs: 2 } };
    case "/api/personal-running":
      return {
        challenge: { phase: "IN_PROGRESS", progress: 1, deadline: "2026-09-29" },
        badges: ["FIRST_RUN"], runs: 1, distanceM: 12345, ghostId: 21, pushAvailable: false, plan: null, planRevision: null,
        growth: {
          current: { from: "2026-09-16", to: "2026-09-22", days: 1, distanceM: 12345, paceSecPerKm: null },
          previous: { from: "2026-09-09", to: "2026-09-15", days: 0, distanceM: 0, paceSecPerKm: null },
          compare: false, nextDays: 2, nextDistanceM: 12345,
        },
      };
    case "/api/challenges":
    case "/api/challenges/mine":
      return { items: [race], hasNext: false };
    case "/api/challenges/active-count":
      return { activeCount: 2, maxActive: 3 };
    case "/api/challenges/7":
      return { ...race, stake: "A post-run coffee", maxMembers: 12, crewName: null, currentUserId: userId,
        hasStarted: true, hasEnded: false, showManage: false, canJoin: false, canLeave: true,
        liveRunnerCount: 0, members: [member, { ...member, userId: "other", nickname: "Another Endurance Runner", totalKm: "19.50" }] };
    case "/api/challenges/7/workouts": {
      const items = Array.from({ length: 5 }, (_, i) => ({ ...workout, id: i + 1, userId, nickname: runner }));
      const last = { ...workout, id: 6, userId, nickname: "Next Page Runner" };
      if (!url.searchParams.has("size")) return [...items, last];
      return url.searchParams.has("cursor")
        ? { items: [last], nextCursor: null }
        : { items, nextCursor: "next-page" };
    }
    case "/api/workouts":
    case "/api/workouts/range":
      return [workout, { ...workout, id: 22, distanceM: 1200 }];
    case "/api/training-plan":
      return { vdot: 45, thresholdPaceSec: 292, subTDays: [1, 3], sourceDistanceM: 5000, sourceTimeSec: 1320,
        weeklyBand: 2, updatedAt: fixedDate.toISOString(), lastAssessmentAt: "2026-08-23T03:00:00Z" };
    case "/api/training-plan/sessions/weekly":
      return { completed: 1, planned: 2 };
    default:
      return [];
  }
}

function writeFixtureUser({ apiKey, profile, unit }) {
  if (unit) {
    // Prefer the same local persistence as the app. All outbound requests are intercepted.
    Object.defineProperty(window, "indexedDB", { get: () => undefined });
    localStorage.setItem("runrace_unit", unit);
    if (sessionStorage.getItem("layout-auth-seeded")) return;
    sessionStorage.setItem("layout-auth-seeded", "1");
  }
  const key = `firebase:authUser:${apiKey}:[DEFAULT]`;
  if (profile) {
    const jwt = btoa(JSON.stringify({ sub: profile.localId, exp: 2_000_000_000, iat: 1_786_000_000 }));
    localStorage.setItem(key, JSON.stringify({
      ...profile, uid: profile.localId, providerData: [], apiKey, appName: "[DEFAULT]", isAnonymous: false,
      stsTokenManager: { accessToken: `fixture.${jwt}.fixture`, refreshToken: "fixture", expirationTime: 2_000_000_000_000 },
    }));
    localStorage.setItem("runrace_access_token", profile.localId);
    localStorage.setItem("runrace_auth_uid", profile.localId);
    localStorage.setItem("runrace_onboarded", "1");
  } else {
    localStorage.removeItem(key);
  }
}

async function installFixtures(context, locale, unit, initialUser = profile, override = () => null) {
  await context.addInitScript(writeFixtureUser, { apiKey, profile: initialUser, unit });

  await context.route("**/*", async (route) => {
    const url = new URL(route.request().url());
    if (url.hostname === "identitytoolkit.googleapis.com" && url.pathname.endsWith("accounts:lookup")) {
      return route.fulfill({ json: { users: [initialUser] } });
    }
    if (url.origin !== origin) return route.abort();
    const custom = override(url.pathname);
    if (custom) return route.fulfill(custom);
    if (url.pathname === "/api/training-plan/report/shared" && route.request().method() === "POST") {
      return route.fulfill({ json: { paceChangeSec: -20, vdotChangeTenths: 30 } });
    }
    if (url.pathname.startsWith("/api/")) {
      return route.fulfill(route.request().method() === "GET" ? { json: fixture(url, locale) } : { status: 204 });
    }
    const pathname = /^\/challenges\/7\/?$/.test(url.pathname) ? "/challenges/view.html" : url.pathname;
    for (const candidate of [pathname, pathname + ".html", pathname.replace(/\/$/, "") + "/index.html"]) {
      const path = resolve(output, "." + decodeURIComponent(candidate));
      if (path.startsWith(output + sep) && existsSync(path) && statSync(path).isFile()) {
        return route.fulfill({ path });
      }
    }
    return route.fulfill({ status: 404, body: "Missing export fixture" });
  });
}

const emptyRate = { observed: 0, eligible: 0, waiting: 0, uncovered: 0 };
const emptyTime = { within20Seconds: 0, within2Minutes: 0, within10Minutes: 0, over10Minutes: 0 };
const emptyFirstUsePeriod = {
  days: 1, from: "2026-12-17", signups: 0, clientWindowSignups: 0, clientObservedSignups: 0,
  stages: {}, lastObserved: {}, buttons: {}, screenToButton: emptyTime, signupToButton: emptyTime,
  signupToAction: emptyTime, nextDayVisit: emptyRate, secondGpsInWeek: emptyRate, zeroRetry24h: emptyRate,
  zeroToValid24h: emptyRate,
};
const staffedFirstUsePeriod = {
  ...emptyFirstUsePeriod, days: 7, from: "2026-12-11", signups: 4, clientWindowSignups: 4, clientObservedSignups: 2,
  stages: { SIGNED_UP: 4, GPS_STARTED: 3, WORKOUT_SAVED: 3, GPS_VALID: 2, GPS_ZERO_SAVED: 1, INDOOR_VALID: 1,
    NEXT_DAY_VISIT: 1, SECOND_GPS_VALID: 1, HOME_VIEW: 2, LOCATION_DENIED: 1, RESERVATION_SAVED: 1 },
  lastObserved: { SIGNED_UP: 2, SECOND_GPS_VALID: 1, RESERVATION_SAVED: 1 },
  buttons: { GPS_START_TAP: { selections: 3, members: 2 }, ZERO_RETRY_TAP: { selections: 1, members: 1 } },
  screenToButton: { ...emptyTime, within20Seconds: 2 },
  signupToButton: { ...emptyTime, within2Minutes: 1 },
  signupToAction: { ...emptyTime, within10Minutes: 3 },
  nextDayVisit: { observed: 1, eligible: 2, waiting: 1, uncovered: 1 },
  secondGpsInWeek: { ...emptyRate, waiting: 4 },
  zeroRetry24h: { ...emptyRate, observed: 1, eligible: 1 },
  zeroToValid24h: { ...emptyRate, observed: 1, eligible: 1 },
};

for (const width of [320, 390]) {
  test(`신규 이용 /sb · 합성 관리자 ${width}px`, async () => {
    const context = await browser.newContext({
      viewport: { width, height: width === 320 ? 568 : 844 }, isMobile: true, hasTouch: true, locale: "ko-KR",
    });
    try {
      await installFixtures(context, "ko", "km", profile, (path) => {
        if (path === "/api/admin/dashboard") return { json: { members: [], workouts: [], feedback: [], activities: [] } };
        if (path === "/api/admin/first-use") return { json: {
          asOf: "2026-12-16T16:00:00Z",
          clientCollectionFrom: "2026-12-11T00:00:00Z",
          visitFirstObservedAt: "2026-12-08T11:00:00Z",
          periods: [emptyFirstUsePeriod, staffedFirstUsePeriod, {
            ...staffedFirstUsePeriod, days: 30, from: "2026-11-18", signups: 12,
            nextDayVisit: { observed: 3, eligible: 6, waiting: 1, uncovered: 3 },
          }],
        } };
        if (path === "/api/admin/access") return { status: 204 };
        if (path.startsWith("/api/admin/")) return { status: 503, json: { error: "fixture_unavailable" } };
        return null;
      });
      const page = await context.newPage();
      await page.goto(`${origin}/sb`, { waitUntil: "domcontentloaded" });
      const report = page.getByRole("region", { name: "신규 이용 전환" });
      await visible(report.getByText("2026-12-11부터 가입 4명"));
      await visible(report.getByText("소표본"));
      await visible(report.getByText("관측 기간 진행 중"));
      await visible(report.getByText("3회 · 2명"));
      assert.equal(await report.getByText("0%", { exact: true }).count(), 0);
      const widths = await page.evaluate(() => [document.documentElement.scrollWidth, document.documentElement.clientWidth]);
      assert.deepEqual(widths, [width, width]);

      const screenshots = process.env.RUNRACE_FIRST_USE_SCREENSHOTS;
      if (screenshots) {
        mkdirSync(screenshots, { recursive: true });
        await page.screenshot({ path: resolve(screenshots, `sb-first-use-ko-${width}-viewport.png`) });
        await report.screenshot({
          path: resolve(screenshots, `sb-first-use-ko-${width}.png`),
          style: "nav.fixed { visibility: hidden !important; }",
        });
      }

      await report.getByRole("button", { name: "오늘" }).click();
      await visible(report.getByText("선택한 기간에 집계할 신규 가입자가 없습니다."));
      await visible(report.getByText("이 기간의 화면·버튼 수집 범위 없음"));
      await report.getByRole("button", { name: "30일" }).click();
      await visible(report.getByText("2026-11-18부터 가입 12명"));
      await visible(report.getByText("50%", { exact: true }));
    } finally {
      await context.close();
    }
  });
}

test("신규 이용 /sb · 관리자 권한 없는 계정", async () => {
  const context = await browser.newContext({ viewport: { width: 320, height: 568 }, locale: "ko-KR" });
  let aggregateRequests = 0;
  try {
    await installFixtures(context, "ko", "km", profile, (path) => {
      if (path === "/api/admin/first-use") aggregateRequests++;
      if (path.startsWith("/api/admin/")) return { status: 403, json: { error: "admin_access_required" } };
      return null;
    });
    const page = await context.newPage();
    await page.goto(`${origin}/sb`);
    await visible(page.getByText("관리자 권한이 필요합니다."));
    assert.equal(aggregateRequests, 0);
    assert.equal(await page.getByRole("region", { name: "신규 이용 전환" }).count(), 0);
  } finally {
    await context.close();
  }
});

async function visible(locator) {
  await locator.first().waitFor({ state: "visible" });
}

async function tapTarget(locator) {
  await locator.click({ trial: true });
}

async function checkLayout(page, label, region = "main") {
  const issues = await page.locator(region).evaluate((root) => {
    const issues = [];
    const viewportWidth = document.documentElement.clientWidth;
    if (document.documentElement.scrollWidth > viewportWidth + 1) {
      issues.push(`page scrollWidth ${document.documentElement.scrollWidth} > ${viewportWidth}`);
    }
    const describe = (element) =>
      (element.getAttribute("aria-label") || element.textContent?.trim() || element.tagName).slice(0, 75);
    const controls = [...root.querySelectorAll('a[href], button, input:not([type="hidden"]), select, summary, [role="button"]')]
      .filter((element) => !element.closest("[inert]") && getComputedStyle(element).visibility === "visible")
      .map((element) => [element, element.getBoundingClientRect()])
      .filter(([, rect]) => rect.width > 1 && rect.height > 1);
    for (const [element, rect] of controls) {
      if (rect.left < -1 || rect.right > viewportWidth + 1) {
        issues.push(`control beyond viewport: ${describe(element)} [${Math.round(rect.left)}, ${Math.round(rect.right)}]`);
      }
    }
    for (let i = 0; i < controls.length; i += 1) {
      const [element, rect] = controls[i];
      for (const [other, box] of controls.slice(i + 1)) {
        if (element.contains(other) || other.contains(element)) continue;
        if (Math.min(rect.right, box.right) - Math.max(rect.left, box.left) > 3 &&
            Math.min(rect.bottom, box.bottom) - Math.max(rect.top, box.top) > 3) {
          issues.push(`overlapping controls: ${describe(element)} / ${describe(other)}`);
        }
      }
    }
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    const range = document.createRange();
    while (walker.nextNode()) {
      const node = walker.currentNode;
      const parent = node.parentElement;
      if (!node.textContent?.trim() || !parent || parent.closest("script, style, .sr-only, [aria-hidden=true]")) continue;
      const closedDetails = parent.closest("details:not([open])");
      if (closedDetails && !closedDetails.querySelector(":scope > summary")?.contains(parent)) continue;
      if (getComputedStyle(parent).visibility !== "visible") continue;
      let left = 0;
      let right = viewportWidth;
      let truncated = false;
      for (let ancestor = parent; ancestor && ancestor !== root; ancestor = ancestor.parentElement) {
        const style = getComputedStyle(ancestor);
        // Explicit ellipsis and deliberately scrollable carousels convey overflow in the UI.
        if (style.textOverflow === "ellipsis" || ["auto", "scroll"].includes(style.overflowX)) {
          truncated = true;
          break;
        }
        if (["hidden", "clip"].includes(style.overflowX)) {
          const bounds = ancestor.getBoundingClientRect();
          left = Math.max(left, bounds.left);
          right = Math.min(right, bounds.right);
        }
      }
      if (truncated) continue;
      range.selectNodeContents(node);
      const text = node.textContent.trim().slice(0, 75);
      for (const rect of range.getClientRects()) {
        if (rect.width <= 1) continue;
        if (rect.left < left - 2 || rect.right > right + 2) issues.push(`clipped text: ${text}`);
        for (const [control, box] of controls) {
          if (control.contains(parent) || parent.contains(control)) continue;
          if (Math.min(rect.right, box.right) - Math.max(rect.left, box.left) > 3 &&
              Math.min(rect.bottom, box.bottom) - Math.max(rect.top, box.top) > 3) {
            issues.push(`text over control: ${text} / ${describe(control)}`);
          }
        }
      }
    }
    return [...new Set(issues)];
  });
  assert.deepEqual(issues, [], label);
}

for (const locale of Object.keys(copy)) {
  for (const width of [320, 360, 412]) {
    test(`${locale} ${width}px authenticated mobile pages`, { timeout: 60_000 }, async () => {
      const context = await browser.newContext({
        viewport: { width, height: 800 }, isMobile: true, hasTouch: true,
        deviceScaleFactor: 1, locale, timezoneId: "Asia/Seoul", serviceWorkers: "block",
      });
      try {
        await installFixtures(context, locale, width === 360 ? "mi" : "km");
        const page = await context.newPage();
        await page.clock.setFixedTime(fixedDate);
        const go = async (path) => {
          const url = new URL(path, origin);
          url.searchParams.set("lang", locale);
          const response = await page.goto(url.toString());
          assert.equal(response?.status(), 200, path);
          await page.locator(`html[lang="${locale}"]`).waitFor();
          assert.equal(await page.evaluate(() => document.documentElement.clientWidth), width);
          await page.evaluate(() => document.fonts.ready);
        };
        const [races, stats, previous, next, calculate, week, more] = copy[locale];

        await go("/");
        await visible(page.getByText(raceTitle, { exact: true }));
        await tapTarget(page.locator('main a[href="/workout"]'));
        await checkLayout(page, "home");

        await go("/challenges");
        await visible(page.getByRole("heading", { name: races }));
        await visible(page.getByText(raceTitle, { exact: true }));
        await tapTarget(page.locator('main a[href="/challenges/7"]').first());
        await checkLayout(page, "race list");

        await go("/challenges/7");
        await visible(page.getByText(raceTitle, { exact: true }));
        await visible(page.locator("main").getByText(runner, { exact: true }));
        assert.equal(await page.getByText("Next Page Runner", { exact: true }).count(), 0);
        await page.getByRole("button", { name: more, exact: true }).click();
        await visible(page.getByText("Next Page Runner", { exact: true }));
        await checkLayout(page, "race detail");

        await go("/records");
        await tapTarget(page.getByRole("button", { name: previous }));
        await tapTarget(page.getByRole("button", { name: next }));
        await checkLayout(page, "records calendar");
        const statsButton = page.getByRole("button", { name: stats, exact: true });
        await statsButton.click();
        await checkLayout(page, "records stats", "main .fixed.inset-x-0");

        await go("/records/day?date=2026-09-22");
        await visible(page.locator("main").getByText(width === 360 ? /7\.67/ : /12[.,]35/).first());
        await checkLayout(page, "records day");
        await go("/training");
        const [lowVolume, oneDay, savePlan, retest] = trainingCopy[locale];
        await visible(page.getByRole("button", { name: retest, exact: true }));
        await page.locator("main details > summary").first().click();
        await page.getByRole("button", { name: calculate, exact: true }).click();
        await visible(page.getByText(week, { exact: true }));
        await page.getByRole("button", { name: lowVolume, exact: true }).click();
        await visible(page.getByText(oneDay, { exact: true }));
        await visible(page.getByRole("button", { name: savePlan, exact: true }));
        const time = page.getByPlaceholder("22:00");
        await time.fill("24:00");
        await page.getByRole("button", { name: savePlan, exact: true }).waitFor({ state: "hidden" });
        await page.getByRole("button", { name: "Half", exact: true }).click();
        await time.fill("1:45:30");
        await page.getByRole("button", { name: calculate, exact: true }).click();
        await visible(page.getByRole("button", { name: savePlan, exact: true }));
        assert.equal(await time.inputValue(), "1:45:30");
        await visible(page.getByText(width === 360 ? /7'50"\/?mi/ : /4'52"\/?km/));
        await checkLayout(page, "NSM plan");
        if (locale === "es") assert.doesNotMatch(await page.locator("main").innerText(), /\bRest \d+s\b|\bShort intervals\b/);

        const [shareTitle, createLink] = reportCopy[locale];
        await go("/training/report/preview?id=7");
        await visible(page.getByRole("heading", { name: shareTitle, exact: true }));
        await tapTarget(page.getByRole("button", { name: createLink, exact: true }));
        await checkLayout(page, "private NSM preview");

        await go(`/training/report/shared#${"a".repeat(43)}`);
        await visible(page.getByRole("heading", { name: shareTitle, exact: true }));
        await visible(page.locator("main dd").first());
        assert.equal(await page.getByRole("button", { name: createLink, exact: true }).count(), 0);
        await checkLayout(page, "shared NSM summary");
      } finally {
        await context.close();
      }
    });
  }
}

const dashboardCopy = {
  ko: ["대시보드", "내정보 설정"],
  en: ["Dashboard", "Profile settings"],
  es: ["Panel", "Ajustes del perfil"],
  ja: ["ダッシュボード", "マイページ設定"],
  zh: ["仪表板", "个人设置"],
};

for (const [locale, [dashboardLabel, settingsLabel]] of Object.entries(dashboardCopy)) {
  test(`${locale} 320px profile dashboard access`, { timeout: 60_000 }, async () => {
    const admin = { ...profile, localId: "layout-admin", email: "admin@example.test" };
    const context = await browser.newContext({
      viewport: { width: 320, height: 800 }, isMobile: true, hasTouch: true,
      deviceScaleFactor: 1, locale, timezoneId: "Asia/Seoul", serviceWorkers: "block",
    });
    const access = Promise.withResolvers();
    try {
      let activeUser = admin;
      let adminAccessStatus = 204;
      let permissionRequests = 0;
      await installFixtures(context, locale, "km", admin);
      await context.route("**/accounts:lookup?*", (route) => route.fulfill({ json: { users: [activeUser] } }));
      await context.route(`${origin}/fixture-auth`, (route) =>
        route.fulfill({ contentType: "text/html", body: "<!doctype html><title>Fixture account switch</title>" }));
      await context.route(`${origin}/api/admin/**`, async (route) => {
        const { pathname } = new URL(route.request().url());
        const authorized = route.request().headers().authorization === `Bearer ${admin.localId}`;
        if (pathname === "/api/admin/access") {
          permissionRequests += 1;
          if (authorized) await access.promise;
          return route.fulfill({ status: authorized ? adminAccessStatus : 403 });
        }
        if (!authorized) return route.fulfill({ status: 403 });
        if (pathname === "/api/admin/dashboard") {
          return route.fulfill({ json: { members: [], workouts: [], activities: [], feedback: [] } });
        }
        if (pathname === "/api/admin/first-use") return route.fulfill({ json: {
          asOf: fixedDate.toISOString(), clientCollectionFrom: null, visitFirstObservedAt: null,
          periods: [emptyFirstUsePeriod, { ...emptyFirstUsePeriod, days: 7 }, { ...emptyFirstUsePeriod, days: 30 }],
        } });
        if (pathname === "/api/admin/acquisition") return route.fulfill({ json: { totalSignups: 0, rows: [] } });
        if (pathname === "/api/admin/invites") return route.fulfill({ json: { invited: 0, inviters: 0, joined: 0 } });
        const activity = { dau: 0, avgDau7d: 0, avgDauDays: 0, wau: 0, mau: 0 };
        return route.fulfill({ json: {
          referenceDate: "2026-09-22", referenceTimeZone: "Asia/Seoul", newSignups7d: 0,
          visits: activity, runs: activity, cohorts: [],
        } });
      });

      const page = await context.newPage();
      const dashboard = page.getByRole("button", { name: dashboardLabel, exact: true });
      const settings = page.getByRole("button", { name: settingsLabel, exact: true });
      await page.goto(`${origin}/my?lang=${locale}`);
      await visible(settings);
      assert.equal(await dashboard.count(), 0, "pending permission stays hidden");
      access.resolve();
      await visible(dashboard);
      assert.equal(permissionRequests, 1, "first profile entry shares the permission check with analytics");
      await checkLayout(page, "profile dashboard");
      const [buttonBox, gearBox] = await Promise.all([dashboard.boundingBox(), settings.boundingBox()]);
      assert.ok(buttonBox && gearBox);
      assert.equal(buttonBox.y, gearBox.y);
      assert.equal(buttonBox.x + buttonBox.width + 8, gearBox.x);
      assert.ok(buttonBox.height >= 44 && gearBox.height >= 44);

      if (locale !== "ko") return;
      if (process.env.RUNRACE_DASHBOARD_CAPTURE) {
        await page.screenshot({ path: resolve(process.env.RUNRACE_DASHBOARD_CAPTURE, "내정보-관리자.png") });
      }
      await dashboard.click();
      await page.waitForURL(`${origin}/sb`);
      await visible(page.getByRole("heading", { name: "운영 대시보드", exact: true }));
      await page.goBack();
      await page.waitForURL(`${origin}/my?lang=ko`);
      await visible(dashboard);

      await settings.click();
      await page.waitForURL(`${origin}/my/settings`);
      await visible(page.getByRole("heading", { name: settingsLabel }));
      await page.goBack();
      await visible(dashboard);

      for (const status of [403, 503, 204]) {
        adminAccessStatus = status;
        const decision = page.waitForResponse((res) => res.url().endsWith("/api/admin/access") && res.status() === status);
        await page.evaluate(() => window.dispatchEvent(new PageTransitionEvent("pageshow", { persisted: true })));
        await decision;
        await dashboard.waitFor({ state: status === 204 ? "visible" : "hidden" });
      }

      const accountDriver = await context.newPage();
      await accountDriver.goto(`${origin}/fixture-auth`);
      activeUser = profile;
      const denied = page.waitForResponse((res) => res.url().endsWith("/api/admin/access") && res.status() === 403);
      await accountDriver.evaluate(writeFixtureUser, { apiKey, profile });
      await denied;
      await visible(page.getByText(profile.email, { exact: true }));
      assert.equal(await dashboard.count(), 0, "previous administrator approval is gone after account switch");
      await visible(settings);
      if (process.env.RUNRACE_DASHBOARD_CAPTURE) {
        await page.screenshot({ path: resolve(process.env.RUNRACE_DASHBOARD_CAPTURE, "내정보-일반.png") });
      }

      await page.goto(`${origin}/sb`);
      await visible(page.getByText("관리자 권한이 필요합니다.", { exact: true }));
      await page.goto(`${origin}/my?lang=ko`);
      await visible(settings);
      await accountDriver.evaluate(writeFixtureUser, { apiKey, profile: null });
      await page.waitForURL((url) => url.pathname === "/login");
      assert.equal(await dashboard.count(), 0, "signed-out users cannot see the shortcut");
    } finally {
      access.resolve();
      await context.close();
    }
  });
}
