import { execFileSync, spawn, type ChildProcess } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync } from "node:fs";
import { rm } from "node:fs/promises";
import { createServer, type AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { expect, test as base, type Page } from "@playwright/test";

import { textsFor, type Texts } from "./texts";

const HERE = dirname(fileURLToPath(import.meta.url));
const GUI = resolve(HERE, "..", "..");

/** The app as built by ``npm run e2e`` (``vite build --outDir e2e/.app``). */
export const APP = process.env.DATABROOM_E2E_APP ?? join(HERE, ".app");
/** The files the journeys import, written once by ``data.py``. */
export const DATA = join(HERE, ".data");
/** The interpreter with Databroom GUI and Core installed: the repo's .venv unless DATABROOM_E2E_PYTHON says another. */
export const PYTHON =
  process.env.DATABROOM_E2E_PYTHON ??
  [join(GUI, ".venv", "Scripts", "python.exe"), join(GUI, ".venv", "bin", "python")].find((path) => existsSync(path)) ??
  "python";

function freePort(): Promise<number> {
  return new Promise((done, fail) => {
    const probe = createServer();
    probe.on("error", fail);
    probe.listen(0, "127.0.0.1", () => {
      const { port } = probe.address() as AddressInfo;
      probe.close(() => done(port));
    });
  });
}

/** A Databroom GUI server of its own, with its own configuration, projects and temporary folders. */
export class Server {
  readonly url: string;
  private child: ChildProcess | null = null;
  private output = "";

  constructor(
    readonly dir: string,
    readonly port: number,
  ) {
    this.url = `http://127.0.0.1:${port}`;
  }

  /** What the server wrote since it started (stdout and stderr). */
  get log(): string {
    return this.output;
  }

  /** The process id of the running server (for its memory in the measurements), if it runs. */
  get pid(): number | undefined {
    return this.child?.pid;
  }

  get projects(): string {
    return join(this.dir, "projects");
  }

  get config(): string {
    return join(this.dir, "config");
  }

  async start(): Promise<void> {
    const temp = join(this.dir, "temp");
    for (const folder of [this.projects, this.config, temp]) mkdirSync(folder, { recursive: true });
    this.output = "";
    const child = spawn(PYTHON, [join(HERE, "server.py"), APP, String(this.port)], {
      cwd: this.dir,
      env: {
        ...process.env,
        DATABROOM_GUI_CONFIG_DIR: this.config,
        DATABROOM_GUI_PROJECTS_DIR: this.projects,
        TMP: temp,
        TEMP: temp,
        TMPDIR: temp,
        PYTHONUTF8: "1",
      },
      stdio: ["ignore", "pipe", "pipe"],
      detached: process.platform !== "win32", // its own process group, to end it with what it started
    });
    child.stdout?.on("data", (chunk) => (this.output += chunk));
    child.stderr?.on("data", (chunk) => (this.output += chunk));
    this.child = child;
    const deadline = Date.now() + 90_000;
    while (Date.now() < deadline && child.exitCode === null) {
      try {
        if ((await fetch(`${this.url}/api/health`)).ok) return;
      } catch {
        // not listening yet
      }
      await new Promise((wait) => setTimeout(wait, 250));
    }
    await this.kill();
    throw new Error(`The GUI server did not start (${PYTHON}):\n${this.output.slice(-3000)}`);
  }

  /** Ends the server at once, as a crash would, with the processes it started. */
  async kill(): Promise<void> {
    const child = this.child;
    this.child = null;
    if (!child || child.pid === undefined || child.exitCode !== null) return;
    const exited = new Promise((done) => child.once("exit", done));
    try {
      if (process.platform === "win32") execFileSync("taskkill", ["/PID", String(child.pid), "/T", "/F"], { stdio: "ignore" });
      else process.kill(-child.pid, "SIGKILL");
    } catch {
      // it had already ended
    }
    await exited;
  }
}

export type Api = <T = any>(method: string, path: string, body?: unknown) => Promise<T>; // eslint-disable-line @typescript-eslint/no-explicit-any

function apiOf(server: Server): Api {
  return async (method, path, body) => {
    const response = await fetch(`${server.url}/api${path}`, {
      method,
      headers: { "Content-Type": "application/json", "X-Databroom-Client": "1" },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await response.text();
    if (!response.ok) throw new Error(`${method} ${path}: ${response.status} ${text.slice(0, 500)}`);
    return text ? JSON.parse(text) : undefined;
  };
}

interface WorkerFixtures {
  server: Server;
}

interface TestFixtures {
  /** The app's texts in the test's language. */
  t: Texts;
  /** Requests to the test's server, for what a journey sets up or checks rather than does. */
  api: Api;
  /** The title of a Core operation in the test's language, as the menus show it. */
  operation: (name: string) => Promise<string>;
  /** Errors thrown in the page and server errors (5xx) it got: any fails the test. */
  pageErrors: string[];
  /** Each test starts with no project open in its worker's server (an earlier test may have left one). */
  closed: void;
}

export const test = base.extend<TestFixtures, WorkerFixtures>({
  server: [
    async ({}, use, workerInfo) => {
      const dir = mkdtempSync(join(tmpdir(), `databroom-e2e-${workerInfo.workerIndex}-`));
      const server = new Server(dir, await freePort());
      await server.start();
      await use(server);
      await server.kill();
      // Windows may keep the files of the killed server a while (its lock): a folder left behind is not a failed journey
      await rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 }).catch((error) => console.warn(String(error)));
    },
    { scope: "worker", timeout: 120_000 },
  ],
  baseURL: async ({ server }, use) => use(server.url),
  t: async ({ locale }, use) => use(textsFor(locale ?? "en-US")),
  api: async ({ server }, use) => use(apiOf(server)),
  operation: async ({ api, t }, use) => {
    let titles: Map<string, string> | null = null;
    await use(async (name) => {
      titles ??= new Map(
        (await api<{ name: string; title: string }[]>("GET", `/operations?lang=${t.language}`)).map((item) => [item.name, item.title]),
      );
      const title = titles.get(name);
      if (!title) throw new Error(`There is no operation ${name}`);
      return title;
    });
  },
  closed: [
    async ({ api }, use) => {
      await api("POST", "/project/close", { discard: true }).catch(() => undefined); // nothing open
      await use();
    },
    { auto: true },
  ],
  pageErrors: [
    async ({ page, server }, use, testInfo) => {
      const errors: string[] = [];
      page.on("pageerror", (error) => errors.push(String(error)));
      // a 4xx can be part of a journey (a script not trusted yet); a 5xx is a server error
      page.on("response", (response) => {
        if (response.status() >= 500) errors.push(`${response.status()} ${response.request().method()} ${response.url()}`);
      });
      // requests with no answer (the recovery journey stops the server on purpose): told when a test fails
      const unanswered: string[] = [];
      page.on("requestfailed", (request) => {
        const reason = request.failure()?.errorText ?? "";
        if (!reason.includes("ERR_ABORTED")) unanswered.push(`${new Date().toISOString()} ${request.method()} ${request.url()} ${reason}`);
      });
      await use(errors);
      if (testInfo.status !== testInfo.expectedStatus) {
        if (unanswered.length > 0) {
          await testInfo.attach("requests with no answer", { body: unanswered.join("\n"), contentType: "text/plain" });
        }
        await testInfo.attach("server log (end)", { body: server.log.slice(-20_000) || "(empty)", contentType: "text/plain" });
      }
      expect(errors, "errors thrown in the page, and server errors").toEqual([]);
    },
    { auto: true },
  ],
});

export { expect };

/** A new project of the test's own, made through the API, with the module open. */
export async function newProject(page: Page, api: Api, server: Server, name: string, module = "data-cleaning"): Promise<string> {
  const state = await api<{ path: string }>("POST", "/projects", { parent: server.projects, name, discard: true });
  await page.goto(`/m/${module}`);
  return state.path;
}
