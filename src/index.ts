import { existsSync, promises as fs } from 'fs';
import { spawnSync } from 'child_process';
import { dirname, join } from 'path';
import type { Plugin } from 'vite';

export interface Options {
  packageJsonPath?: string;
  field?: string;
  fileName?: string;
  /** Set to false to skip all Git commands. Default: true */
  git?: boolean;
}

interface GitInfo {
  branch: string;
  hash: string;
  commitUser: string;
  commitContent: string;
}

const UNKNOWN = 'unknown';

const DEFAULT_GIT_INFO: GitInfo = {
  branch: UNKNOWN,
  hash: UNKNOWN,
  commitUser: UNKNOWN,
  commitContent: UNKNOWN,
};

/**
 * Runs a Git command without a shell. Returns null on any failure
 * (Git not installed, not a repository, missing commit, etc.).
 */
function runGit(args: string[], cwd: string): string | null {
  try {
    const result = spawnSync('git', args, { cwd, encoding: 'utf-8' });
    if (result.error || result.status !== 0)
      return null;
    return (result.stdout ?? '').trim();
  }
  catch {
    return null;
  }
}

function getGitInfo(cwd: string): GitInfo | null {
  const branch = runGit(['log', '-1', '--pretty=format:%d'], cwd);
  if (branch === null)
    return null;

  const hash = runGit(['log', '-1', '--pretty=format:%H'], cwd) ?? UNKNOWN;
  const author = runGit(['log', '-1', '--pretty=format:%cn'], cwd) ?? UNKNOWN;
  const email = runGit(['log', '-1', '--pretty=format:%ce'], cwd) ?? UNKNOWN;
  const content = runGit(['log', '-3', '--pretty=format:%s'], cwd) ?? UNKNOWN;
  const commitUser = author === UNKNOWN && email === UNKNOWN
    ? UNKNOWN
    : `${author} (${email})`;

  return { branch, hash, commitUser, commitContent: content };
}

function getNowTime(): string {
  const date = new Date();
  const pad = (value: number) => String(value).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
}

function vitePluginGitVersion(options: Options = {}): Plugin {
  const {
    packageJsonPath = join(process.cwd(), 'package.json'),
    field = 'version',
    fileName = 'version.json',
    git: useGit = true,
  } = options;

  return {
    name: 'vite-plugin-git-version',
    apply: 'build',
    async buildStart() {
      if (!existsSync(packageJsonPath)) {
        console.error(`package.json not found at ${packageJsonPath}`);
        return;
      }

      try {
        const packageJson: Record<string, any> = JSON.parse(
          await fs.readFile(packageJsonPath, 'utf-8'),
        );
        const version = packageJson[field];
        const name = packageJson.name;
        if (!version) {
          console.error(`No ${field} field found in package.json`);
          return;
        }

        let gitInfo = DEFAULT_GIT_INFO;
        if (useGit) {
          const cwd = dirname(packageJsonPath);
          const info = getGitInfo(cwd);
          if (info)
            gitInfo = info;
          else
            console.warn('[vite-plugin-git-version] Git info unavailable (Git not installed, not a repository, or no commits). Generating version.json without Git fields.');
        }

        const jsonStr = {
          name,
          version,
          branch: gitInfo.branch,
          hash: gitInfo.hash,
          commitUser: gitInfo.commitUser,
          commitContent: gitInfo.commitContent,
          time: getNowTime(),
        };

        this.emitFile({
          fileName,
          source: JSON.stringify(jsonStr, null, 2),
          type: 'asset',
        });
      }
      catch (e) {
        console.error('Error:', e);
        console.error(`Error on loading package.json at ${packageJsonPath}`);
      }
    },
  };
}

export default vitePluginGitVersion;
