import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const frontend = fileURLToPath(new URL("../frontend/", import.meta.url));
const webName = "runrace-release.txt";
const generatedBridge = new Set(["cordova.js", "cordova_plugins.js"]);
const capabilities = "personal-running exploration private-imported-routes badge-receipts";
const shaPattern = /^[0-9a-f]{40}$/;

export function exportDigest(root, relative = "", hash = createHash("sha256")) {
  for (const name of readdirSync(path.join(root, relative), { withFileTypes: true })
    .sort((a, b) => a.name < b.name ? -1 : a.name > b.name ? 1 : 0)) {
    const next = relative + name.name;
    if (name.isDirectory()) exportDigest(root, next + "/", hash);
    else if (next !== webName && !generatedBridge.has(next)) {
      const content = readFileSync(path.join(root, next));
      hash.update(`${next}\0${content.length}\0`).update(content);
    }
  }
  if (!relative) return hash.digest("hex");
}

export function webContract(value) {
  const [type, sha, required, hash, ...features] = value.trim().split(/\s+/);
  if (type !== "web" || !shaPattern.test(sha) || !["2", "3"].includes(required) ||
      !/^[0-9a-f]{64}$/.test(hash) || features.join(" ") !== capabilities) {
    throw new Error("Invalid web release contract");
  }
  return { sha, required: Number(required), hash };
}

export function verifyEmbeddedWeb(dir, expectedSha) {
  const contract = webContract(readFileSync(path.join(dir, webName), "utf8"));
  if (expectedSha !== contract.sha || contract.hash !== exportDigest(dir)) {
    throw new Error("Android embedded web export is stale or its contents changed");
  }
  return contract;
}

export function verifyApiContract(api, web, expectedApiSha) {
  const [type, sha, min, max, ...features] = api.trim().split(/\s+/);
  const lower = Number(min);
  const upper = Number(max);
  if (type !== "api" || !shaPattern.test(sha) || (expectedApiSha && sha !== expectedApiSha) ||
      !Number.isSafeInteger(lower) || !Number.isSafeInteger(upper) ||
      web.required < lower || web.required > upper || features.join(" ") !== capabilities) {
    throw new Error("Web and Spring API release contracts are incompatible");
  }
}

async function deploymentContract(file, url, endpoint) {
  if (file) return readFileSync(file, "utf8");
  if (!url) throw new Error("Provide RUNRACE_REMOTE_API_CONTRACT for the target API");
  const response = await fetch(new URL(endpoint, url), {
    redirect: "error", signal: AbortSignal.timeout(10_000),
  });
  if (!response.ok) throw new Error(`Cannot read ${endpoint} from the configured remote web origin`);
  return response.text();
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const sha = execFileSync("git", ["rev-parse", "HEAD"], { cwd: frontend, encoding: "utf8" }).trim();
  const dir = path.join(frontend, "out");
  const args = process.argv.slice(2);
  if (args[0] === "stamp-web") {
    writeFileSync(path.join(dir, webName), `web ${sha} 3 ${exportDigest(dir)} ${capabilities}\n`);
  } else if (args[0] === "sync-android" || args[0] === "verify-android") {
    const assets = path.join(frontend, "android/app/src/main/assets");
    const stampPath = path.join(assets, "runrace-shell-release.json");
    const url = JSON.parse(readFileSync(path.join(assets, "capacitor.config.json"), "utf8")).server?.url ?? null;
    const embedded = url == null;
    const apiPath = process.env.RUNRACE_REMOTE_API_CONTRACT;
    const remoteWeb = () => deploymentContract(process.env.RUNRACE_REMOTE_WEB_CONTRACT, url, "/runrace-release.txt");
    const apiContract = () => deploymentContract(apiPath, url, "/api/public/release-contract");
    if (args[0] === "sync-android") {
      const release = embedded ? verifyEmbeddedWeb(path.join(assets, "public"), sha)
        : webContract(await remoteWeb());
      if (apiPath || !embedded) verifyApiContract(await apiContract(), release);
      writeFileSync(stampPath, JSON.stringify({ shellSha: sha, url, release }));
    } else {
      const stamp = JSON.parse(readFileSync(stampPath, "utf8"));
      if (stamp.shellSha !== sha || stamp.url !== url) throw new Error("Run cap:sync:android for this commit and shell mode");
      const current = embedded ? verifyEmbeddedWeb(path.join(assets, "public"), sha)
        : webContract(await remoteWeb());
      if (current.hash !== stamp.release.hash || current.sha !== stamp.release.sha) {
        throw new Error("Android web release changed after sync");
      }
      verifyApiContract(await apiContract(), current);
    }
  } else throw new Error("Specify a release contract check");
}
