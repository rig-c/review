import assert from 'node:assert/strict';
import {writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {parseWorkspaceRecord, readPrivate} from '../../src/open-workspace-state.ts';

type ForegroundDrain = Promise<{output: string; error?: unknown}>;

function isMissingProcessError(error: unknown): boolean {
  return typeof error === 'object' && error !== null && 'code' in error && (error as {code?: unknown}).code === 'ESRCH';
}

async function terminateChild(
  child: Pick<Bun.Subprocess, 'exitCode' | 'kill' | 'exited'>,
  timeoutMs = 5000,
): Promise<number> {
  if (child.exitCode !== null) return child.exited;
  try {
    child.kill('SIGTERM');
  } catch (error) {
    if (!isMissingProcessError(error)) throw error;
    return child.exited;
  }
  let timer: ReturnType<typeof setTimeout> | undefined;
  const result = await Promise.race([
    child.exited.then(code => ({done: true as const, code})),
    new Promise<{done: false}>(resolve => {
      timer = setTimeout(() => resolve({done: false}), timeoutMs);
    }),
  ]);
  if (timer) clearTimeout(timer);
  if (result.done) return result.code;
  try {
    child.kill('SIGKILL');
  } catch (error) {
    if (!isMissingProcessError(error)) throw error;
  }
  return child.exited;
}

export interface ProcessManagerOptions {
  root: string;
  output: string;
  inputs: string[];
  foreground: boolean;
  record: (name: string, value: unknown) => Promise<void>;
}

export function createOpenWorkspaceProcessManager(options: ProcessManagerOptions) {
  const {root, output, inputs, foreground, record} = options;
  const activeChildren = new Set<Bun.Subprocess>();
  const foregroundDrains: ForegroundDrain[] = [];
  let stateDir = join(root, 'state');
  let ownerURL = '';
  let port = 0;
  let cliCount = 0;
  let foregroundOwner: Bun.Subprocess<'ignore', 'pipe', 'pipe'> | undefined;

  async function allocatePort(): Promise<number> {
    const allocation = Bun.serve({hostname: '127.0.0.1', port: 0, fetch: () => new Response('')});
    port = allocation.port!;
    await allocation.stop(true);
    return port;
  }

  function resetWorkspace(nextStateDir: string) {
    stateDir = nextStateDir;
    ownerURL = '';
    foregroundOwner = undefined;
  }

  async function cli(args: string[], expected = 0) {
    const child = Bun.spawn([process.execPath, 'src/entry.ts', ...args], {
      stdout: 'pipe',
      stderr: 'pipe',
      env: {...process.env, RIG_REVIEW_STATE_DIR: stateDir, RIG_REVIEW_FRONT_PORT: String(port)},
    });
    activeChildren.add(child);
    const id = ++cliCount;
    let settled = false;
    const timeout = setTimeout(() => {
      if (!settled) void terminateChild(child, 3000);
    }, 15_000);
    try {
      const [exit, stdout, stderr] = await Promise.all([
        child.exited,
        new Response(child.stdout).text(),
        new Response(child.stderr).text(),
      ]);
      const publicStdout = args[0] === 'control' && stdout
        ? JSON.stringify(JSON.parse(stdout), (key, value) => key === 'pageToken' ? undefined : value)
        : stdout;
      await writeFile(join(output, 'cli-' + id + '.json'), JSON.stringify({args, exit, stdout: publicStdout, stderr}));
      if (expected === 0) assert.equal(exit, 0, 'normal CLI exit');
      else assert.notEqual(exit, 0, 'declared negative CLI exit');
      return {stdout, stderr, exit};
    } finally {
      settled = true;
      clearTimeout(timeout);
      if (child.exitCode !== null) activeChildren.delete(child);
    }
  }

  async function startForeground(args: string[]) {
    const child = Bun.spawn([process.execPath, 'src/entry.ts', ...args], {
      stdout: 'pipe',
      stderr: 'pipe',
      env: {...process.env, RIG_REVIEW_STATE_DIR: stateDir, RIG_REVIEW_FRONT_PORT: String(port)},
    });
    activeChildren.add(child);
    foregroundOwner = child;
    const reader = child.stdout.getReader();
    const decoder = new TextDecoder();
    let stdout = '';
    let handedOff = false;
    let timedOut = false;
    const stderr = new Response(child.stderr).text().then(
      text => ({text, error: undefined as unknown}),
      error => ({text: '', error}),
    );
    const timer = setTimeout(() => {
      timedOut = true;
      void terminateChild(child, 3000);
    }, 15_000);
    try {
      while (!/Review ready: (\S+)/.test(stdout)) {
        const {value, done} = await reader.read();
        if (done) throw new Error('FOREGROUND_START: ' + (await stderr).text);
        stdout += decoder.decode(value, {stream: true});
      }
      const url = new URL(/Review ready: (\S+)/.exec(stdout)![1]!);
      handedOff = true;
      const drained: ForegroundDrain = (async () => {
        try {
          while (true) {
            const {value, done} = await reader.read();
            if (done) break;
            stdout += decoder.decode(value, {stream: true});
          }
          stdout += decoder.decode();
          const errors = await stderr;
          await writeFile(join(output, 'foreground-cli.json'), JSON.stringify({args, stdout, stderr: errors.text, exit: await child.exited}));
          return {output: stdout, error: errors.error};
        } catch (error) {
          return {output: stdout, error};
        } finally {
          reader.releaseLock();
          if (child.exitCode !== null) activeChildren.delete(child);
        }
      })();
      foregroundDrains.push(drained);
      return url;
    } finally {
      clearTimeout(timer);
      if (!handedOff) {
        reader.releaseLock();
        if (timedOut || child.exitCode === null) await terminateChild(child, 3000);
        activeChildren.delete(child);
        foregroundOwner = undefined;
        await stderr.catch(() => undefined);
      }
    }
  }

  async function foregroundInventory() {
    const value = await readPrivate(join(stateDir, 'owner-workspace/host.json'));
    assert.ok(value);
    const host = parseWorkspaceRecord(value);
    assert.equal(host.pid, foregroundOwner!.pid);
    assert.equal(foregroundOwner!.exitCode, null);
    const processes = Bun.spawnSync(['ps', '-axo', 'pid,ppid,command']);
    assert.equal(processes.exitCode, 0);
    const residents = processes.stdout.toString().split('\n')
      .filter(line => line.includes(root) && /src\/(?:entry|open-workspace-worker)\.ts/.test(line));
    assert.equal(residents.length, 1);
    const sockets = Bun.spawnSync(['lsof', '-nP', '-a', '-p', String(host.pid), '-iTCP', '-sTCP:LISTEN', '-F', 'pn']);
    assert.equal(sockets.exitCode, 0);
    const listeners = sockets.stdout.toString().split('\n').filter(line => line.startsWith('n'));
    assert.deepEqual(listeners, ['n127.0.0.1:' + port]);
    return {creatorPid: host.pid, residentBackendProcesses: residents.length, listeners: 1};
  }

  async function open(indices: number[]) {
    const args = ['open', ...indices.map(index => inputs[index]!), '--animation', 'inspect', '--view-only', '--control'];
    for (const [position, index] of indices.entries()) {
      args.push('--animation-for', String(position + 1), 'synthetic-animation-' + (index + 1));
    }
    const url = foreground && !ownerURL && indices.length === 9
      ? await startForeground(args.slice(1))
      : new URL((await cli(args)).stdout.trim());
    assert.equal(url.pathname, '/');
    if (ownerURL) assert.equal(url.href, ownerURL);
    else ownerURL = url.href;
  }

  async function stopOwner(stopOptions?: {allowAlreadyExited?: boolean}) {
    const allowAlreadyExited = stopOptions?.allowAlreadyExited ?? false;
    const hostPath = join(stateDir, 'owner-workspace/host.json');
    const value = await readPrivate(hostPath);
    if (!value) return;
    const host = parseWorkspaceRecord(value);
    let missing = false;
    try {
      process.kill(host.pid, 'SIGTERM');
    } catch (error) {
      if (allowAlreadyExited && isMissingProcessError(error)) missing = true;
      else throw error;
    }
    if (!missing) {
      const deadline = Date.now() + 5000;
      while (Date.now() < deadline && await readPrivate(hostPath)) await Bun.sleep(25);
    }
    if (!allowAlreadyExited) {
      assert.equal(await readPrivate(hostPath), null);
      if (foregroundOwner?.pid === host.pid) {
        assert.equal(await foregroundOwner.exited, 0);
        const drained = foregroundDrains.at(-1);
        assert.ok(drained, 'foreground stdout drain exists');
        assert.equal((await drained).error, undefined);
      }
      const reachable = await fetch(host.origin, {signal: AbortSignal.timeout(500)}).then(
        async response => {await response.body?.cancel(); return true;},
        () => false,
      );
      assert.equal(reachable, false);
      await record('cleanup-' + host.pid, {descriptorRemoved: true, listenerReachable: false});
      return;
    }
    if (foregroundOwner?.pid === host.pid && foregroundOwner.exitCode === null) {
      await terminateChild(foregroundOwner, 5000);
    } else if (!missing && await readPrivate(hostPath)) {
      try {
        process.kill(host.pid, 'SIGKILL');
      } catch (error) {
        if (!isMissingProcessError(error)) throw error;
      }
    }
  }

  async function cleanup(runStep: (step: () => Promise<void>) => Promise<void>) {
    await runStep(async () => {
      await stopOwner({allowAlreadyExited: true});
    });
    for (const child of [...activeChildren]) {
      await runStep(async () => {
        await terminateChild(child, 5000);
        activeChildren.delete(child);
      });
    }
    for (const drained of foregroundDrains) {
      await runStep(async () => {
        assert.equal((await drained).error, undefined);
      });
    }
  }

  return {
    get ownerURL() { return ownerURL; },
    setOwnerURL(url: string) { ownerURL = url; },
    allocatePort,
    resetWorkspace,
    cli,
    foregroundInventory,
    open,
    stopOwner,
    cleanup,
  };
}
