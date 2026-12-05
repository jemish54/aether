import { readFile, rename, writeFile } from 'node:fs/promises';

/** Reads JSON, or returns `fallback` when the file is missing or corrupt. */
export async function readJson<T>(path: string, fallback: T): Promise<T> {
  try {
    return JSON.parse(await readFile(path, 'utf8')) as T;
  } catch {
    return fallback;
  }
}

/** Atomic write: a crash mid-write never leaves a truncated file behind. */
export async function writeJsonAtomic(path: string, value: unknown, mode = 0o600): Promise<void> {
  const tmp = `${path}.${process.pid}.tmp`;
  await writeFile(tmp, JSON.stringify(value), { mode });
  await rename(tmp, path);
}
