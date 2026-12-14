import { existsSync, readFileSync, statSync } from "node:fs";
import { resolve, sep } from "node:path";

const origin = "https://runrace-personal-running.test";
const api = process.env.RUNRACE_BROWSER_API;
const output = resolve("out");
const jwt = process.env.RUNRACE_BROWSER_JWT;

export async function fixture(browser, width, locale, now, { notify = true, token = jwt, uid = "browser-runner", exportDir = output, initial = [37.5, 127], meters = [], unit = "km", mockTokenExchange = false } = {}) {
  exportDir = resolve(exportDir);
  const firebase = JSON.parse(readFileSync(resolve(exportDir, "firebase/init.json"), "utf8"));
  const context = await browser.newContext({
    viewport: { width, height: 740 }, isMobile: true, hasTouch: true,
    locale, timezoneId: uid === "browser-runner" ? "Asia/Kolkata" : "Asia/Seoul", serviceWorkers: "block",
    permissions: notify ? ["notifications", "geolocation"] : ["geolocation"],
  });
  const profile = { localId: uid, displayName: "Browser Fixture Runner", email: "fixture@example.test", emailVerified: true };
  const tokens = new Map([[uid, token], ["browser-other", process.env.RUNRACE_BROWSER_OTHER_JWT]]);
  await context.addInitScript(({ apiKey, profile, token, initial, unit }) => {
    Object.defineProperty(window, "indexedDB", { get: () => undefined });
    const fake = btoa(JSON.stringify({ sub: profile.localId, exp: 2_000_000_000, iat: 1_786_000_000 }));
    if (!localStorage.getItem("insights-fixture-switch")) {
      localStorage.setItem(`firebase:authUser:${apiKey}:[DEFAULT]`, JSON.stringify({
        ...profile, uid: profile.localId, providerData: [], apiKey, appName: "[DEFAULT]", isAnonymous: false,
        stsTokenManager: { accessToken: `fixture.${fake}.fixture`, refreshToken: "fixture:" + profile.localId, expirationTime: 2_000_000_000_000 },
      }));
      localStorage.setItem("runrace_access_token", token);
      localStorage.setItem("runrace_auth_uid", profile.localId);
    }
    localStorage.setItem("runrace_onboarded", "1");
    const watches = new Map();
    let current = { latitude: initial[0], longitude: initial[1], accuracy: 5, speed: 3.2, heading: 0, altitude: null };
    let watchId = 0;
    const fix = () => ({ coords: current, timestamp: Date.now() });
    Object.defineProperty(navigator, "geolocation", { value: {
      getCurrentPosition(callback) { queueMicrotask(() => callback(fix())); },
      watchPosition(callback) { watches.set(++watchId, callback); queueMicrotask(() => callback(fix())); return watchId; },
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
      localStorage.setItem(`firebase:authUser:${apiKey}:[DEFAULT]`, JSON.stringify({
        ...nextProfile, uid: nextProfile.localId, providerData: [], apiKey, appName: "[DEFAULT]", isAnonymous: false,
        stsTokenManager: { accessToken: "fixture." + btoa(JSON.stringify({
          sub: nextProfile.localId, exp: 2_000_000_000, iat: 1_786_000_000,
        })) + ".fixture", refreshToken: "fixture:" + nextProfile.localId, expirationTime: 2_000_000_000_000 },
      }));
      localStorage.setItem("runrace_access_token", nextToken);
      localStorage.setItem("runrace_auth_uid", nextProfile.localId);
      localStorage.setItem("insights-fixture-switch", "yes");
    };
  }, { apiKey: firebase.apiKey, profile, token, initial, unit });

  await context.route("**/*", async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    if (url.origin !== origin || url.pathname.startsWith("/api/")) {
      meters.push({ kind: url.origin === origin ? "api" : "external", host: url.hostname, path: url.pathname, method: request.method() });
    }
    if (url.hostname === "identitytoolkit.googleapis.com" && url.pathname.endsWith("accounts:lookup")) {
      const token = request.postDataJSON()?.idToken;
      const uid = token ? JSON.parse(Buffer.from(token.split(".")[1], "base64").toString()).sub : profile.localId;
      return route.fulfill({ json: { users: [{ ...profile, localId: uid }] } });
    }
    if (mockTokenExchange && url.hostname === "securetoken.googleapis.com") {
      const refresh = new URLSearchParams(request.postData() ?? "").get("refresh_token");
      const id = refresh?.startsWith("fixture:") ? refresh.slice("fixture:".length) : null;
      if (id && tokens.has(id)) {
        const claims = Buffer.from(JSON.stringify({ sub: id, exp: 2_000_000_000, iat: 1_786_000_000 })).toString("base64url");
        return route.fulfill({ json: { id_token: "fixture." + claims + ".fixture",
          refresh_token: refresh, expires_in: "3600", user_id: id } });
      }
    }
    if (url.origin !== origin) return route.abort();
    if (mockTokenExchange && url.pathname === "/api/auth/login") {
      const bearer = request.headers().authorization?.split(".")[1];
      const id = bearer ? JSON.parse(Buffer.from(bearer, "base64url").toString()).sub : null;
      if (tokens.get(id)) return route.fulfill({ json: { accessToken: tokens.get(id), firebaseUid: id } });
    }
    if (url.pathname.startsWith("/api/")) {
      try {
        const response = await route.fetch({ url: api + url.pathname + url.search });
        return await route.fulfill({ response });
      } catch (error) {
        if (!/Route is already handled|Target page, context or browser has been closed|Request context disposed/.test(error.message)) throw error;
        return;
      }
    }
    const pathname = url.pathname.replace(/^\/workouts\/\d+(?=\/share$|$)/, "/workouts/view");
    for (const candidate of [pathname, pathname + ".html", pathname.replace(/\/$/, "") + "/index.html"]) {
      const path = resolve(exportDir, "." + decodeURIComponent(candidate));
      if (path.startsWith(exportDir + sep) && existsSync(path) && statSync(path).isFile()) return route.fulfill({ path });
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
