import childProcess from 'node:child_process';
import {
  closeSync, constants, fstatSync, lstatSync, mkdtempSync, openSync,
  readdirSync, readSync, rmSync,
} from 'node:fs';
import { isUtf8 } from 'node:buffer';
import { devNull, tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const fileLimit = 256 * 1024;
const totalLimit = 32 * 1024 * 1024;
const sha = /^[0-9a-f]{40}$/i;
const ignored = new Set([
  'node_modules', 'bower_components', 'vendor', 'coverage', 'dist', 'build',
  'target', 'out', 'venv', 'site-packages', '__pycache__',
]);
const validPart = part => part && !part.startsWith('.') &&
  !ignored.has(part) && !/[\\:\x00-\x1f\x7f\uFFFD]/.test(part);
const validPath = path => path.length <= 4096 && path.split('/').every(validPart);
const sourceFile = path => /\.(?:[cm]?[jt]s|py)$/.test(path) && !/\.d\.[cm]?ts$/.test(path);
const tooLarge = () => new Error('Project exceeds scan limits. Select a smaller --subdir.');

function collector(origin, revision, wide) {
  const result = { origin, revision, files: new Map(), skipped: 0 };
  let count = 0;
  let total = 0;
  return {
    result,
    reserve(size) {
      if (size > fileLimit) {
        result.skipped++;
        return false;
      }
      total += size;
      if (++count > (wide ? 24000 : 4000) || total > totalLimit * (wide ? 6 : 1)) throw tooLarge();
      return true;
    },
    add(path, buf) {
      if (buf.includes(0) || !isUtf8(buf)) result.skipped++;
      else result.files.set(path, buf.toString('utf8'));
    },
  };
}

function local(target, subdir, wide, ruby) {
  const root = resolve(target);
  const { result, reserve, add } = collector('local', 'working-tree', wide);
  let remaining = 100000;
  const scratch = Buffer.alloc(fileLimit + 1);

  function walk(dir, prefix, depth) {
    if (depth > 64) throw tooLarge();
    const entries = readdirSync(dir, { withFileTypes: true });
    // Do not feed the generated server back into a later local scan.
    if (prefix && ['manifest.json','manifest.sha256','server.mjs','verify.mjs'].every(
      name => entries.some(item=>item.isFile() && item.name === name))) {
      result.skipped++;
      return;
    }
    remaining -= entries.length;
    if (remaining < 0) throw tooLarge();
    entries.sort((a, b) => a.name < b.name ? -1 : a.name > b.name ? 1 : 0);
    for (const entry of entries) {
      const key = prefix + entry.name;
      const full = join(dir, entry.name);
      if (!validPart(entry.name) || key.length > 4096) {
        result.skipped++;
      } else if (entry.isDirectory()) {
        walk(full, key + '/', depth + 1);
      } else if (entry.isFile() && (sourceFile(key) || (ruby && key.endsWith('.rb')))) {
        // No symlink following, no source execution, no unbounded reads.
        const fd = openSync(full, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0));
        try {
          const stat = fstatSync(fd);
          if (!stat.isFile()) { result.skipped++; continue; }
          if (!reserve(stat.size)) continue;
          let n = 0;
          while (n < scratch.length) {
            const read = readSync(fd, scratch, n, scratch.length - n);
            if (!read) break;
            n += read;
          }
          if (n !== stat.size) throw new Error('A source file changed during the scan. Retry the scan.');
          add(key, scratch.subarray(0, n));
        } finally {
          closeSync(fd);
        }
      } else {
        result.skipped++;
      }
    }
  }

  try {
    let dir = root;
    for (const part of ['', ...subdir.split('/').filter(Boolean)]) {
      dir = join(dir, part);
      if (!lstatSync(dir).isDirectory()) throw new Error('Expected a directory without symbolic links.');
    }
    walk(dir, subdir ? subdir + '/' : '', 0);
    return result;
  } catch (error) {
    if (error.code) throw new Error('Cannot read the local project or its selected subdirectory.');
    throw error;
  }
}

// Inspect a temporary object database. Never check out files, initialize
// submodules, interpret repository scripts or inherit user Git configuration.
function remote(origin, ref, subdir, wide) {
  const tmp = mkdtempSync(join(tmpdir(), 'rsprout-'));
  const repo = join(tmp, 'repo');
  function git(args, input, cwd = repo) {
    const run = childProcess.spawnSync('git', [
      '--literal-pathspecs', '-c', 'credential.helper=', '-c', 'core.hooksPath=' + join(tmp, 'no-hooks'),
      '-c', 'http.followRedirects=false', ...args,
    ], {
      cwd, shell: false, windowsHide: true, input, timeout: 90000, maxBuffer: totalLimit * (wide ? 6 : 1) + 4 * 1024 * 1024,
      env: {
        PATH: process.env.PATH, HOME: tmp, XDG_CONFIG_HOME: tmp, GIT_CONFIG_GLOBAL: devNull,
        GIT_CONFIG_NOSYSTEM: '1', GIT_TERMINAL_PROMPT: '0', GIT_ALLOW_PROTOCOL: 'https',
        GIT_NO_REPLACE_OBJECTS: '1', GIT_LFS_SKIP_SMUDGE: '1',
      },
    });
    if (run.error?.code === 'ENOBUFS') throw tooLarge();
    if (run.error?.code === 'ENOENT') throw new Error('Git is required to read a public GitHub project.');
    if (run.error || run.status !== 0) {
      throw new Error('Git ' + args[0] + ' failed. Check public repository access, network and ref.');
    }
    return run.stdout;
  }

  try {
    const pinned = ref && sha.test(ref);
    const branch = ref && !pinned ? ['--branch', ref] : [];
    git(['clone', '--no-checkout', '--depth', '1', '--single-branch', '--no-tags',
      '--no-recurse-submodules', '--template=', ...branch, '--', origin, 'repo'], undefined, tmp);
    let revision = git(['rev-parse', '--verify', 'HEAD^{commit}']).toString().trim();
    if (pinned && revision !== ref.toLowerCase()) {
      git(['fetch', '--depth=1', '--no-tags', '--no-recurse-submodules', 'origin', ref]);
      revision = git(['rev-parse', '--verify', 'FETCH_HEAD^{commit}']).toString().trim();
    }
    if (!sha.test(revision) || (pinned && revision !== ref.toLowerCase())) {
      throw new Error('Git did not resolve the requested commit.');
    }

    const { result, reserve, add } = collector(origin, revision, wide);
    const prefix = subdir ? subdir + '/' : '';
    const listing = git(['ls-tree', '-rlz', '--full-tree', revision, '--', ...(prefix ? [prefix] : [])]);
    if (prefix && !listing.length) throw new Error('No files found in the selected subdirectory.');
    const blobs = [];
    for (const line of listing.toString('utf8').split('\0')) {
      if (!line) continue;
      const row = /^100(?:644|755) blob ([0-9a-f]{40}) +(\d+)\t(.+)$/.exec(line);
      if (!row || !row[3].startsWith(prefix) || !validPath(row[3]) || !sourceFile(row[3])) {
        result.skipped++;
      } else if (reserve(Number(row[2]))) {
        blobs.push({ oid: row[1], size: Number(row[2]), key: row[3] });
      }
    }
    if (!blobs.length) return result;
    // Read every selected blob in one process. Sizes refer to bytes, not characters.
    const data = git(['cat-file', '--batch'], blobs.map(b => b.oid).join('\n') + '\n');
    let offset = 0;
    for (const { oid, size, key } of blobs) {
      const header = oid + ' blob ' + size + '\n';
      const start = offset + header.length;
      if (data.toString('ascii', offset, start) !== header || data[start + size] !== 10) {
        throw new Error('Incomplete or invalid Git object data.');
      }
      add(key, data.subarray(start, start + size));
      offset = start + size + 1;
    }
    return result;
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
}

export function readProject(target, { ref, subdir = '', wide = false, ruby = false } = {}) {
  if (typeof target !== 'string' || !target.trim() || /[\x00-\x1f\x7f]/.test(target)) {
    throw new Error('Expected a local directory or public GitHub HTTPS URL.');
  }
  if (subdir === '.') subdir = '';
  if (typeof subdir !== 'string' || (subdir && !validPath(subdir))) {
    throw new Error('Expected a relative --subdir with no hidden, ignored or traversal components.');
  }
  const url = /^https:\/\/github\.com\/([a-zA-Z0-9][a-zA-Z0-9-]{0,38})\/([\w.-]{1,104})\/?$/.exec(target);
  if (!url) {
    if (/^(?:[a-z][\w+.-]*:\/\/|git@|file:|ssh:)/i.test(target)) {
      throw new Error('Only public https://github.com/owner/repo URLs are accepted.');
    }
    if (ref !== undefined) throw new Error('--ref is only available for GitHub projects.');
    return local(target, subdir, wide, ruby);
  }
  const name = url[2].replace(/\.git$/, '');
  if (!name || name === '.' || name === '..') throw new Error('Invalid GitHub repository name.');
  if (ref !== undefined && (typeof ref !== 'string' || !/^[\w][\w./-]{0,254}$/.test(ref) ||
      ref.includes('..') || ref.split('/').some(p => !p || p.startsWith('.') || p.endsWith('.lock') || p.endsWith('.')))) {
    throw new Error('Expected a simple branch, tag, or full 40-digit commit SHA for --ref.');
  }
  return remote('https://github.com/' + url[1] + '/' + name, ref, subdir, wide);
}
