import { existsSync, readFileSync, statSync } from "node:fs";
import { resolve, sep } from "node:path";

const exportedOrigin = process.env.RUNRACE_BROWSER_EXPORT_ORIGIN;
const exportedDir = process.env.RUNRACE_BROWSER_EXPORT_DIR;
const origin = exportedOrigin ? new URL(exportedOrigin).origin : "https://runrace-personal-running.test";
const api = process.env.RUNRACE_BROWSER_API;
if ((exportedOrigin || exportedDir) && (!api || !/^http:\/\/127\.0\.0\.1:\d+$/.test(api))) {
  throw new Error("Replaying the production export requires an isolated loopback API");
}
const output = resolve(exportedDir ?? "out");
const jwt = process.env.RUNRACE_BROWSER_JWT;

export async function completeFixtureRequest(complete) {
  try {
    return await complete();
  } catch (error) {
    // Chromium can cancel a prefetch or API request as its document navigates away.
    if (!/Route is already handled|Target page, context or browser has been closed|Request context disposed|Fetch response has been disposed/.test(error.message)) {
      throw error;
    }
  }
}

export async function fixture(browser, width, locale, now, {
  notify = true, token = jwt, uid = "browser-runner", exportDir = output, initial = [37.5, 127],
  meters = [], unit = "km", deviceScaleFactor = 1, guest = false, onboarding = false, location = "ready", height = 740,
  userAgent, timeZone = uid === "browser-runner" ? "Asia/Kolkata" : "Asia/Seoul",
} = {}) {
  exportDir = resolve(exportDir);
  const firebase = JSON.parse(readFileSync(resolve(exportDir, "firebase/init.json"), "utf8"));
  const context = await browser.newContext({
    viewport: { width, height }, isMobile: true, hasTouch: true, deviceScaleFactor, userAgent,
    locale, timezoneId: timeZone, serviceWorkers: "block",
    permissions: notify ? ["notifications", "geolocation"] : ["geolocation"],
  });
  const profile = { localId: uid, displayName: "Browser Fixture Runner", email: "fixture@example.test", emailVerified: true };
  await context.addInitScript(({ apiKey, profile, token, initial, unit, guest, onboarding, location }) => {
    Object.defineProperty(window, "indexedDB", { get: () => undefined });
    const saveFixtureCredentials = (nextProfile, nextToken) => {
      const fake = btoa(JSON.stringify({ sub: nextProfile.localId, exp: 2_000_000_000, iat: 1_786_000_000 }));
      localStorage.setItem(`firebase:authUser:${apiKey}:[DEFAULT]`, JSON.stringify({
        ...nextProfile, uid: nextProfile.localId, providerData: [], apiKey, appName: "[DEFAULT]", isAnonymous: false,
        stsTokenManager: { accessToken: `fixture.${fake}.fixture`, refreshToken: "fixture", expirationTime: 2_000_000_000_000 },
      }));
      localStorage.setItem("runrace_access_token", nextToken);
      localStorage.setItem("runrace_auth_uid", nextProfile.localId);
    };
    const restore = sessionStorage.getItem("runrace.fixture.restore-user");
    if (restore) {
      const { nextProfile, nextToken } = JSON.parse(restore);
      sessionStorage.removeItem("runrace.fixture.restore-user");
      saveFixtureCredentials(nextProfile, nextToken);
    } else if (!guest && !localStorage.getItem("insights-fixture-switch")) {
      saveFixtureCredentials(profile, token);
    }
    if (!onboarding) localStorage.setItem("runrace_onboarded", "1");
    const watches = new Map();
    let current = { latitude: initial[0], longitude: initial[1], accuracy: 5, speed: 3.2, heading: 0, altitude: null };
    let watchId = 0;
    const fix = () => ({ coords: current, timestamp: Date.now() });
    window.fixtureLocation = location;
    if (location !== "ready") {
      const query = navigator.permissions.query.bind(navigator.permissions);
      navigator.permissions.query = (permission) => permission.name === "geolocation"
        ? Promise.resolve(Object.assign(new EventTarget(), {
          state: window.fixtureLocation === "denied" ? "denied" : "granted",
        }))
        : query(permission);
    }
    const getFix = (success, failure) => {
      if (window.fixtureLocation === "ready") queueMicrotask(() => success(fix()));
      if (window.fixtureLocation === "denied") queueMicrotask(() => failure?.({ code: 1 }));
    };
    Object.defineProperty(navigator, "geolocation", { value: {
      getCurrentPosition: getFix,
      watchPosition(callback, failure) { watches.set(++watchId, callback); getFix(callback, failure); return watchId; },
      clearWatch(id) { watches.delete(id); },
    } });
    window.emitRunPoint = (latitude, longitude = current.longitude) => {
      current = { ...current, latitude, longitude };
      for (const callback of watches.values()) callback(fix());
    };
    localStorage.setItem("runrace_unit", unit);
    window.fixtureMapInstances = 0;
    // Mapbox adds this class in the constructor, before requesting a style.
    const addClass = DOMTokenList.prototype.add;
    DOMTokenList.prototype.add = function (...tokens) {
      if (tokens.includes("mapboxgl-map")) window.fixtureMapInstances++;
      return addClass.apply(this, tokens);
    };
    window.fixtureSwitchUser = ({ nextProfile, nextToken }) => {
      saveFixtureCredentials(nextProfile, nextToken);
      localStorage.setItem("insights-fixture-switch", "yes");
    };
    window.fixtureRestoreUserOnReentry = (account) => {
      sessionStorage.setItem("runrace.fixture.restore-user", JSON.stringify(account));
    };
  }, { apiKey: firebase.apiKey, profile, token, initial, unit, guest, onboarding, location });

  await context.route("**/*", async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    if (url.origin !== origin || url.pathname.startsWith("/api/")) {
      meters.push({ kind: url.origin === origin ? "api" : "external", host: url.hostname, path: url.pathname, method: request.method() });
    }
    if (url.hostname === "identitytoolkit.googleapis.com" && url.pathname.endsWith("accounts:lookup")) {
      const token = request.postDataJSON()?.idToken;
      const uid = token ? JSON.parse(Buffer.from(token.split(".")[1], "base64").toString()).sub : profile.localId;
      return completeFixtureRequest(() => route.fulfill({ json: { users: [{ ...profile, localId: uid }] } }));
    }
    if (url.origin !== origin) return completeFixtureRequest(() => route.abort());
    if (url.pathname.startsWith("/api/")) {
      return completeFixtureRequest(async () => {
        const response = await route.fetch({ url: api + url.pathname + url.search });
        return route.fulfill({ response });
      });
    }
    const pathname = url.pathname.replace(/^\/(workouts|challenges)\/\d+(?=\/share$|\/__next\.[A-Za-z0-9_.$!-]+\.txt$|$)/, "/$1/view");
    for (const candidate of [pathname, pathname + ".html", pathname.replace(/\/$/, "") + "/index.html"]) {
      const path = resolve(exportDir, "." + decodeURIComponent(candidate));
      if (path.startsWith(exportDir + sep) && existsSync(path) && statSync(path).isFile()) {
        return completeFixtureRequest(() => route.fulfill({ path }));
      }
    }
    return completeFixtureRequest(() => route.fulfill({ status: 404, body: "Missing export asset" }));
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
