import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHmac, randomUUID } from "node:crypto";
import { test } from "node:test";
import { chromium, devices } from "playwright";

const {
  NSM_WEB_PORT, NSM_API_PORT, NSM_PG_PORT, NSM_PG_DATABASE, NSM_PSQL, NSM_AUDIT_SQL, NSM_POSTGRES_JDBC,
  NSM_BROWSER_FIREBASE_KEY, NSM_TEST_JWT_SECRET,
} = process.env;
const web = `http://127.0.0.1:${NSM_WEB_PORT}`;
const backend = `http://127.0.0.1:${NSM_API_PORT}`;
const reportPath = "/api/training-plan/report";
const summary = { paceChangeSec: -20, vdotChangeTenths: 30 };

function fixtureIdentity() {
  const id = randomUUID();
  const uid = `nsm-privacy-${id}`;
  const body = Buffer.from(JSON.stringify({
    iss: "runrace", sub: id, fuid: uid, exp: Math.floor(Date.now() / 1000) + 3600,
  })).toString("base64url");
  const header = Buffer.from(JSON.stringify({ alg: "HS256" })).toString("base64url");
  const signature = createHmac("sha256", NSM_TEST_JWT_SECRET).update(`${header}.${body}`).digest("base64url");
  return { id, uid, token: `${header}.${body}.${signature}` };
}

function sql(command) {
  if (!NSM_PSQL) {
    const output = execFileSync("java", ["-cp", NSM_POSTGRES_JDBC, NSM_AUDIT_SQL, command], {
      encoding: "utf8",
      env: {
        ...process.env,
        NSM_LOCAL_PG_URL: `jdbc:postgresql://127.0.0.1:${NSM_PG_PORT}/${NSM_PG_DATABASE}`,
        NSM_LOCAL_PG_PASSWORD: process.env.PGPASSWORD,
      },
    });
    return output.trim().split(/\r?\n/).slice(1).join("\n");
  }
  return execFileSync(NSM_PSQL, [
    "-X", "-h", "127.0.0.1", "-p", NSM_PG_PORT, "-U", "runrace_it", "-d", NSM_PG_DATABASE,
    "-v", "ON_ERROR_STOP=1", "-qAt", "-c", command,
  ], { encoding: "utf8" }).trim();
}

async function api(path, { identity, method = "GET", body } = {}) {
  const headers = { "Content-Type": "application/json" };
  if (identity) headers.Authorization = `Bearer ${identity.token}`;
  const response = await fetch(backend + path, {
    method, headers, redirect: "error", body: body && JSON.stringify(body),
  });
  if (path.startsWith(reportPath)) {
    assert.match(response.headers.get("cache-control") ?? "", /no-store/);
    assert.equal(response.headers.get("referrer-policy"), "no-referrer");
  }
  return response;
}

async function browserPage(browser, identity) {
  const ctx = await browser.newContext({ ...devices["Pixel 7"], locale: "ko-KR", serviceWorkers: "block" });
  const profile = identity && {
    localId: identity.uid, displayName: "Synthetic NSM Runner", email: "fixture@example.test", emailVerified: true,
  };
  if (identity) {
    await ctx.addInitScript(({ key, user, jwt }) => {
      Object.defineProperty(window, "indexedDB", { get: () => undefined });
      const exp = Math.floor(Date.now() / 1000) + 3600;
      const fb = btoa(JSON.stringify({ sub: user.localId, exp, iat: exp - 3600 }));
      localStorage.setItem(`firebase:authUser:${key}:[DEFAULT]`, JSON.stringify({
        ...user, uid: user.localId, providerData: [], apiKey: key, appName: "[DEFAULT]", isAnonymous: false,
        stsTokenManager: { accessToken: `fixture.${fb}.fixture`, refreshToken: "fixture", expirationTime: exp * 1000 },
      }));
      localStorage.setItem("runrace_access_token", jwt);
      localStorage.setItem("runrace_auth_uid", user.localId);
      localStorage.setItem("runrace_onboarded", "1");
    }, { key: NSM_BROWSER_FIREBASE_KEY, user: profile, jwt: identity.token });
  }
  await ctx.route("**/*", async (route) => {
    const url = new URL(route.request().url());
    if (profile && url.hostname === "identitytoolkit.googleapis.com" && url.pathname.endsWith("accounts:lookup")) {
      return route.fulfill({ json: { users: [profile] } });
    }
    if (url.origin !== web) return route.abort();
    if (url.pathname === "/api/auth/login" && identity) {
      return route.fulfill({ json: { accessToken: identity.token } });
    }
    if (!url.pathname.startsWith("/api/")) return route.continue();
    const response = await route.fetch({
      url: backend + url.pathname + url.search, maxRedirects: 0, maxRetries: 0,
    });
    return route.fulfill({ response });
  });
  return ctx.newPage();
}

test("private reports require ownership and only explicitly shared changes survive public lookup", { timeout: 120_000 }, async () => {
  assert.ok([NSM_WEB_PORT, NSM_API_PORT, NSM_PG_PORT].every((port) => /^\d+$/.test(port ?? "")));
  assert.ok((NSM_PSQL || (NSM_AUDIT_SQL && NSM_POSTGRES_JDBC))
    && NSM_PG_DATABASE?.startsWith("runrace_browser") && NSM_BROWSER_FIREBASE_KEY && NSM_TEST_JWT_SECRET);
  const owner = fixtureIdentity();
  const other = fixtureIdentity();
  for (const identity of [owner, other]) {
    sql(`insert into users (id, firebase_uid, display_name, created_at, row_version)
      values ('${identity.id}','${identity.uid}','Synthetic NSM Runner', now(), 0)`);
  }
  const block = Number(sql(`insert into nsm_retest_log
    (user_id, vdot, threshold_pace_sec, source_distance_m, source_time_sec, created_at)
    values ('${owner.id}',42,300,5000,1400,now()-interval '7 days'),
           ('${owner.id}',45,280,5000,1320,now()) returning id`).split(/\s+/).at(-1));
  assert.ok(block > 0);
  const query = `?id=${block}`;
  const ownerBlock = `${reportPath}/block${query}`;
  assert.equal((await api(reportPath)).status, 401);
  assert.equal((await api(`${reportPath}/${block}`)).status, 401);
  assert.equal((await api(`${reportPath}/${block}`, { identity: owner })).status, 404);
  assert.equal((await api(ownerBlock)).status, 401);
  assert.equal((await api(ownerBlock, { identity: other })).status, 404);
  assert.equal((await (await api(ownerBlock, { identity: owner })).json()).shared, false);
  for (const action of ["share", "revoke"]) {
    const path = `${reportPath}/${action}${query}`;
    assert.equal((await api(path, { method: "POST", body: summary })).status, 401);
    assert.equal((await api(path, { identity: other, method: "POST", body: summary })).status, 404);
  }
  const lookup = (token) => api(`${reportPath}/shared`, { method: "POST", body: { token } });
  assert.equal((await lookup(String(block))).status, 404);
  const browser = await chromium.launch({ channel: process.env.NSM_CHROME_CHANNEL || "chrome" });
  try {
    const ownerPage = await browserPage(browser, owner);
    const visitor = await browserPage(browser);
    const foreignOwner = await browserPage(browser, other);
    const preview = `${web}/training/report/preview${query}`;
    await ownerPage.goto(preview);
    await ownerPage.getByText("비공개", { exact: true }).waitFor();
    await foreignOwner.goto(preview);
    await foreignOwner.getByText("리포트를 찾을 수 없어요", { exact: true }).waitFor();
    assert.equal(await foreignOwner.getByRole("button", { name: "공개 링크 만들기" }).count(), 0);
    await visitor.goto(preview);
    await visitor.waitForURL(/\/login/);
    assert.equal((await visitor.goto(`${web}/training/report/${block}`)).status(), 404);
    await ownerPage.getByRole("button", { name: "공개 링크 만들기" }).click();
    const link = ownerPage.getByRole("textbox", { name: "공유 링크" });
    await link.waitFor();
    const firstUrl = new URL(await link.inputValue());
    assert.equal(firstUrl.origin, web);
    assert.equal(firstUrl.pathname, "/training/report/shared");
    assert.equal(firstUrl.search, "");
    const firstToken = firstUrl.hash.slice(1);
    assert.equal(firstToken.length, 43);
    assert.deepEqual(await (await lookup(firstToken)).json(), summary);
    await visitor.goto(firstUrl.href);
    await visitor.getByText(/[-−]20.*초\/km/).waitFor();
    await visitor.getByText("+3", { exact: true }).waitFor();
    const html = await visitor.content();
    assert.ok(!html.includes(firstToken));
    assert.equal(await visitor.locator('meta[name="referrer"]').getAttribute("content"), "no-referrer");
    assert.match(await visitor.locator('meta[name="robots"]').getAttribute("content"), /noindex/);
    assert.equal(await visitor.getByText(/22:00|5\.00 km|Synthetic NSM Runner/).count(), 0);
    await ownerPage.getByRole("button", { name: "링크 재발급" }).click();
    await link.waitFor();
    const rotatedToken = new URL(await link.inputValue()).hash.slice(1);
    assert.notEqual(rotatedToken, firstToken);
    assert.equal((await lookup(firstToken)).status, 404);
    await visitor.reload();
    await visitor.getByText("리포트를 찾을 수 없어요", { exact: true }).waitFor();
    await ownerPage.getByRole("button", { name: "공유 취소" }).click();
    await ownerPage.getByText("비공개", { exact: true }).waitFor();
    assert.equal((await lookup(rotatedToken)).status, 404);
    await ownerPage.getByRole("button", { name: "공개 링크 만들기" }).click();
    await link.waitFor();
    const lastToken = new URL(await link.inputValue()).hash.slice(1);
    assert.deepEqual(await (await lookup(lastToken)).json(), summary);
    assert.equal((await api("/api/me", { identity: owner, method: "DELETE" })).status, 204);
    assert.equal((await lookup(lastToken)).status, 404);
    assert.equal((await api(reportPath, { identity: owner })).status, 401);
    assert.equal((await api(reportPath, { identity: other })).status, 200);
    assert.equal(sql(`select count(*) from nsm_retest_log where user_id = '${owner.id}'`), "0");
  } finally {
    await browser.close();
  }
});
