import { randomBytes } from "node:crypto";
import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import os from "node:os";
import path from "node:path";
import { setTimeout } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

const { values } = parseArgs({
  options: { "pg-bin": { type: "string" }, all: { type: "boolean" } },
});
const backend = fileURLToPath(new URL("../backend/", import.meta.url));
const windows = process.platform === "win32";
const user = "runrace_it";
const password = randomBytes(24).toString("hex");
const dockerEnv = { ...process.env, POSTGRES_PASSWORD: password };
const container = "runrace-postgres-it-" + randomBytes(6).toString("hex");
let cleanup = () => {};

function command(program, args, options = {}) {
  const result = spawnSync(program, args, { encoding: "utf8", windowsHide: true, ...options });
  if (result.error) throw result.error;
  if (result.status !== 0) {
    throw new Error(`${program} exited with status ${result.status}\n${result.stderr || result.stdout || ""}`);
  }
  return result.stdout?.trim() ?? "";
}

async function freeLoopbackPort() {
  const server = createServer();
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  const { port } = server.address();
  await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  return port;
}

async function startLocalPostgres(pgBin) {
  const pg = (name) => path.resolve(pgBin, windows ? name + ".exe" : name);
  const pgCtl = pg("pg_ctl");
  const temporary = path.resolve(os.tmpdir());
  const cluster = mkdtempSync(path.join(temporary, "runrace-postgres-it-"));
  const data = path.join(cluster, "data");
  cleanup = () => {
    if (existsSync(path.join(data, "postmaster.pid"))) {
      command(pgCtl, ["-D", data, "-m", "fast", "-w", "stop"]);
    }
    if (path.dirname(path.resolve(cluster)) === temporary) rmSync(cluster, { recursive: true, force: true });
  };

  const passwordFile = path.join(cluster, "password");
  writeFileSync(passwordFile, password + "\n", { mode: 0o600 });
  command(pg("initdb"), [
    "-D", data, "--auth=scram-sha-256", "--username=" + user,
    "--pwfile=" + passwordFile, "--encoding=UTF8", "--no-locale",
  ]);
  const port = await freeLoopbackPort();
  const log = path.join(cluster, "postgres.log");
  try {
    // In particular on Windows, the server process must not inherit output pipes from spawnSync.
    command(pgCtl, ["-D", data, "-l", log, "-o", `-h 127.0.0.1 -p ${port}`,
      "-t", "30", "-w", "start"], { stdio: "ignore" });
  } catch (error) {
    if (existsSync(log)) console.error(readFileSync(log, "utf8"));
    throw error;
  }
  return port;
}

async function startDockerPostgres() {
  command("docker", [
    "run", "--detach", "--rm", "--name", container,
    "--publish", "127.0.0.1::5432",
    "--env", "POSTGRES_USER=" + user, "--env", "POSTGRES_PASSWORD", "postgres:16",
  ], { env: dockerEnv });
  cleanup = () => command("docker", ["stop", container]);
  const address = command("docker", ["port", container, "5432/tcp"]);
  const port = address.match(/^127\.0\.0\.1:(\d+)$/)?.[1];
  if (!port) throw new Error("Could not locate the temporary PostgreSQL loopback port");
  for (let attempt = 0; attempt < 40; attempt++) {
    const result = spawnSync("docker", ["exec", container, "pg_isready", "-h", "127.0.0.1", "-U", user],
      { stdio: "ignore", windowsHide: true });
    if (result.status === 0) return port;
    await setTimeout(500);
  }
  throw new Error("The temporary PostgreSQL container did not become ready");
}

function mavenTest(port) {
  const args = ["test", ...(values.all ? [] : ["-Dtest=*PostgresTest"])];
  const [program, ...commandArgs] = windows ? ["cmd.exe", "/d", "/c", ".\\mvnw.cmd", ...args]
    : ["bash", "./mvnw", ...args];
  const env = {
    ...process.env,
    RUNRACE_IT_DB_URL: `jdbc:postgresql://127.0.0.1:${port}/postgres`,
    RUNRACE_IT_DB_USER: user,
    RUNRACE_IT_DB_PASSWORD: password,
  };
  return new Promise((resolve, reject) => {
    const maven = spawn(program, commandArgs, { cwd: backend, env, stdio: "inherit", windowsHide: true });
    maven.on("error", reject);
    maven.on("exit", (code, signal) => {
      if (code === 0) resolve();
      else reject(new Error(`Maven tests failed (${signal ?? code})`));
    });
  });
}

try {
  const port = await (values["pg-bin"] ? startLocalPostgres(values["pg-bin"]) : startDockerPostgres());
  await mavenTest(port);
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
} finally {
  try {
    cleanup();
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
