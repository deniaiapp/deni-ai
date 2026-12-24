import type { Sandbox } from "e2b";

import type { SandboxHandle, SandboxProvider } from "./computer";

/**
 * E2B asks for a lifetime up front. If our process dies, the sandbox pauses itself after
 * this long (its disk is kept); while we use it, the lifetime is pushed out again.
 */
export const E2B_TIMEOUT_MS = 15 * 60_000;
const EXTEND_AFTER_MS = 5 * 60_000;

/** E2B: one sandbox per account, paused (never killed) when idle so its files survive. */
export function e2bProvider(apiKey: string): SandboxProvider {
  // Loaded on first use: the SDK is large and most requests never touch the computer.
  const load = () => import("e2b");

  const wrap = (sandbox: Sandbox): SandboxHandle => {
    let extendedAt = Date.now();
    const keepAlive = async () => {
      if (Date.now() - extendedAt < EXTEND_AFTER_MS) return;
      extendedAt = Date.now();
      await sandbox.setTimeout(E2B_TIMEOUT_MS);
    };
    return {
      id: sandbox.sandboxId,
      run: async (command, options) => {
        await keepAlive();
        const { CommandExitError, TimeoutError } = await load();
        try {
          const result = await sandbox.commands.run(command, options);
          return { exitCode: result.exitCode, stdout: result.stdout, stderr: result.stderr };
        } catch (error) {
          // A non-zero exit and a timeout are results of the command, not failures of the tool.
          if (error instanceof CommandExitError) {
            return { exitCode: error.exitCode, stdout: error.stdout, stderr: error.stderr };
          }
          if (error instanceof TimeoutError) {
            const seconds = Math.round(options.timeoutMs / 1000);
            return {
              exitCode: null,
              stdout: "",
              stderr: `The command did not finish within ${seconds} seconds and was stopped.`,
            };
          }
          throw error;
        }
      },
      list: async (path, options) => {
        await keepAlive();
        const entries = await sandbox.files.list(path, options);
        return entries.map((entry) => ({
          path: entry.path,
          type: entry.type === "dir" ? "dir" : "file",
          size: entry.type === "dir" ? null : entry.size,
        }));
      },
      exists: async (path) => {
        await keepAlive();
        return sandbox.files.exists(path);
      },
      readFile: async (path) => {
        await keepAlive();
        return sandbox.files.read(path, { format: "bytes" });
      },
      writeFile: async (path, data) => {
        await keepAlive();
        await sandbox.files.write(path, data);
      },
      makeDir: async (path) => {
        await sandbox.files.makeDir(path);
      },
    };
  };

  return {
    create: async () => {
      const { Sandbox } = await load();
      return wrap(
        await Sandbox.create({
          apiKey,
          timeoutMs: E2B_TIMEOUT_MS,
          lifecycle: { onTimeout: "pause", autoResume: false },
        }),
      );
    },
    connect: async (sandboxId) => {
      const { Sandbox } = await load();
      return wrap(await Sandbox.connect(sandboxId, { apiKey, timeoutMs: E2B_TIMEOUT_MS }));
    },
    pause: async (sandboxId) => {
      const { Sandbox } = await load();
      // Files are what has to survive; running processes are not kept.
      await Sandbox.pause(sandboxId, { apiKey, mode: "filesystem" });
    },
    kill: async (sandboxId) => {
      const { Sandbox } = await load();
      await Sandbox.kill(sandboxId, { apiKey });
    },
  };
}
