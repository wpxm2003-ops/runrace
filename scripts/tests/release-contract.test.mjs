import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { exportDigest, verifyApiContract, verifyEmbeddedWeb, webContract } from "../release-contract.mjs";

const webSha = "a".repeat(40);
const apiSha = "b".repeat(40);
const features = "personal-running exploration private-imported-routes badge-receipts";
const stamp = (hash) => `web ${webSha} 2 ${hash} ${features}`;

test("remote web and API can have different commits when contracts match", () => {
  const web = webContract(stamp("c".repeat(64)));
  verifyApiContract(`api ${apiSha} 1 2 ${features}`, web, apiSha);
  assert.throws(() => verifyApiContract(`api ${apiSha} 1 1 ${features}`, web), /incompatible/);
  assert.throws(() => verifyApiContract(`api ${apiSha} 1 2 personal-running exploration`, web), /incompatible/);
  assert.throws(() => verifyApiContract(`api ${apiSha} 1 2 ${features}`, web, webSha), /incompatible/);
});

test("street discovery requires API v3 while the API keeps v2 web clients working", () => {
  const previous = webContract(stamp("c".repeat(64)));
  const current = webContract(`web ${webSha} 3 ${"c".repeat(64)} ${features}`);
  verifyApiContract(`api ${apiSha} 1 3 ${features}`, previous);
  verifyApiContract(`api ${apiSha} 1 3 ${features}`, current);
  assert.throws(() => verifyApiContract(`api ${apiSha} 1 2 ${features}`, current), /incompatible/);
});

test("embedded web requires the source commit and exact asset digest", (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "runrace-contract-test-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const html = path.join(dir, "records.html");
  fs.writeFileSync(html, "<h1>Fixture</h1>");
  fs.writeFileSync(path.join(dir, "runrace-release.txt"), stamp(exportDigest(dir)));
  assert.equal(verifyEmbeddedWeb(dir, webSha).sha, webSha);
  assert.throws(() => verifyEmbeddedWeb(dir, apiSha), /stale/);
  fs.writeFileSync(html, "<h1>Modified fixture</h1>");
  assert.throws(() => verifyEmbeddedWeb(dir, webSha), /stale/);
});
