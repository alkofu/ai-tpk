import * as fs from 'node:fs';
import * as path from 'node:path';
import * as os from 'node:os';
import { c } from './colors.js';

/** Matches test-script basenames (e.g. test-permission-learn.sh) that must never be installed. */
const TEST_FILE_PATTERN = /^test-.*\.sh$/;

const pad = (n: number, len = 2) => String(n).padStart(len, '0');

function timestamp(): string {
  const now = new Date();
  const YYYY = now.getFullYear();
  const MM = pad(now.getMonth() + 1);
  const DD = pad(now.getDate());
  const HH = pad(now.getHours());
  const mm = pad(now.getMinutes());
  const SS = pad(now.getSeconds());
  return `${YYYY}${MM}${DD}_${HH}${mm}${SS}`;
}

export function backupIfExists(targetPath: string): void {
  try {
    fs.statSync(targetPath);
  } catch (err: unknown) {
    if (
      err instanceof Error &&
      (err as NodeJS.ErrnoException).code === 'ENOENT'
    ) {
      return;
    }
    throw err;
  }
  const backupPath = `${targetPath}.backup.${timestamp()}`;
  console.log(c.yellow(`Backing up existing ${targetPath} to ${backupPath}`));
  fs.renameSync(targetPath, backupPath);
}

/**
 * Copies src to dest after backing up an existing dest. `skip` receives each
 * source path relative to src (forward slashes, '' for src itself) and leaves
 * out the entries it returns true for, together with everything beneath them.
 */
export function installPath(
  src: string,
  dest: string,
  skip?: (relativePath: string) => boolean,
): void {
  backupIfExists(dest);

  console.log(c.green(`Copying: ${src} -> ${dest}`));
  fs.cpSync(src, dest, {
    recursive: true,
    filter: (source) => {
      if (TEST_FILE_PATTERN.test(path.basename(source))) return false;
      if (skip === undefined) return true;
      const relative = path.relative(src, source).split(path.sep).join('/');
      return !skip(relative);
    },
  });
}

export function installDir(
  scriptDir: string,
  srcName: string,
  destName: string,
  destRoot: string = os.homedir(),
): void {
  const srcPath = path.join(scriptDir, srcName);
  const destPath = path.join(destRoot, destName);

  try {
    const srcStat = fs.statSync(srcPath);
    if (!srcStat.isDirectory()) {
      console.log(c.yellow(`Skipping ${srcName} (not found in repository)`));
      return;
    }
  } catch (err: unknown) {
    if (
      err instanceof Error &&
      (err as NodeJS.ErrnoException).code === 'ENOENT'
    ) {
      console.log(c.yellow(`Skipping ${srcName} (not found in repository)`));
      return;
    }
    throw err;
  }

  installPath(srcPath, destPath);
}
