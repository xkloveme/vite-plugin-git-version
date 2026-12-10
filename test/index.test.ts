import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { spawnSyncMock } = vi.hoisted(() => ({ spawnSyncMock: vi.fn() }));

vi.mock('child_process', () => ({ spawnSync: spawnSyncMock }));

import vitePluginGitVersion from '../src/index';

interface EmittedFile {
  fileName: string;
  source: string;
  type: string;
}

describe('vite-plugin-git-version', () => {
  let dir: string;
  let packageJsonPath: string;

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'vite-plugin-git-version-'));
    packageJsonPath = join(dir, 'package.json');
    writeFileSync(packageJsonPath, JSON.stringify({ name: 'demo', version: '1.2.3' }));
    spawnSyncMock.mockReset();
  });

  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
    vi.restoreAllMocks();
  });

  async function emit(options: Parameters<typeof vitePluginGitVersion>[0] = {}): Promise<EmittedFile[]> {
    const plugin = vitePluginGitVersion({ packageJsonPath, ...options });
    const files: EmittedFile[] = [];
    const hook = plugin.buildStart as unknown as (this: {
      emitFile: (file: EmittedFile) => void;
    }) => Promise<void>;
    await hook.call({ emitFile: file => files.push(file) });
    return files;
  }

  it('still emits version.json when Git is not installed', async () => {
    spawnSyncMock.mockReturnValue({
      status: 1,
      error: Object.assign(new Error('spawn git ENOENT'), { code: 'ENOENT' }),
      stdout: '',
    });
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});

    const files = await emit();

    expect(files).toHaveLength(1);
    expect(files[0].fileName).toBe('version.json');
    expect(JSON.parse(files[0].source)).toMatchObject({
      name: 'demo',
      version: '1.2.3',
      branch: 'unknown',
      hash: 'unknown',
      commitUser: 'unknown',
      commitContent: 'unknown',
    });
    expect(JSON.parse(files[0].source).time).toBeTruthy();
    expect(warn).toHaveBeenCalledTimes(1);
  });

  it('falls back when the directory is not a Git repository', async () => {
    spawnSyncMock.mockReturnValue({
      status: 128,
      error: null,
      stdout: '',
      stderr: 'fatal: not a git repository',
    });
    vi.spyOn(console, 'warn').mockImplementation(() => {});

    const files = await emit();

    expect(JSON.parse(files[0].source).hash).toBe('unknown');
  });

  it('uses Git metadata when available', async () => {
    const answers: Record<string, string> = {
      '%d': ' (HEAD -> main)',
      '%H': 'abc123',
      '%cn': 'Alice',
      '%ce': 'alice@example.com',
    };
    spawnSyncMock.mockImplementation((_command: string, args: string[]) => {
      const format = args[args.length - 1];
      const stdout = args.includes('-3')
        ? 'feat: first\nfix: second'
        : answers[format.replace('--pretty=format:', '')] ?? '';
      return { status: 0, error: null, stdout };
    });

    const files = await emit();

    expect(JSON.parse(files[0].source)).toMatchObject({
      branch: '(HEAD -> main)',
      hash: 'abc123',
      commitUser: 'Alice (alice@example.com)',
      commitContent: 'feat: first\nfix: second',
    });
  });

  it('uses defaults only for fields whose Git command failed', async () => {
    spawnSyncMock.mockImplementation((_command: string, args: string[]) => {
      const format = args[args.length - 1].replace('--pretty=format:', '');
      if (format === '%cn')
        return { status: 1, error: new Error('git failed'), stdout: '' };
      const values: Record<string, string> = {
        '%d': ' (HEAD -> main)',
        '%H': 'abc123',
        '%ce': 'alice@example.com',
      };
      return { status: 0, error: null, stdout: args.includes('-3') ? 'fix: something' : values[format] ?? '' };
    });

    const files = await emit();

    expect(JSON.parse(files[0].source)).toMatchObject({
      hash: 'abc123',
      commitUser: 'unknown (alice@example.com)',
      commitContent: 'fix: something',
    });
  });

  it('skips Git entirely when the git option is false', async () => {
    const files = await emit({ git: false });

    expect(spawnSyncMock).not.toHaveBeenCalled();
    expect(JSON.parse(files[0].source).hash).toBe('unknown');
  });
});
