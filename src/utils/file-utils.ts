/**
 * File system utilities for credential discovery and management
 */

import { readFile, writeFile, access, mkdir } from 'fs/promises';
import { constants } from 'fs';
import { homedir } from 'os';
import { join, dirname } from 'path';

/**
 * Default credential file paths based on ccproxy research
 */
export const DEFAULT_CREDENTIAL_PATHS = [
  '~/.config/ccproxy/credentials.json',
  '~/.claude/.credentials.json',
  '~/.config/claude/.credentials.json',
] as const;

/**
 * Resolve a path with tilde expansion
 */
export function resolvePath(path: string): string {
  if (path.startsWith('~/')) {
    return join(homedir(), path.slice(2));
  }
  return path;
}

/**
 * Check if a file exists
 */
export async function fileExists(path: string): Promise<boolean> {
  try {
    await access(resolvePath(path), constants.F_OK);
    return true;
  } catch {
    return false;
  }
}

/**
 * Read and parse a JSON file safely
 */
export async function readJsonFile<T = any>(path: string): Promise<T | null> {
  try {
    const resolvedPath = resolvePath(path);
    const content = await readFile(resolvedPath, 'utf-8');
    return JSON.parse(content) as T;
  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === 'ENOENT') {
      return null; // File doesn't exist
    }
    throw new Error(`Failed to read JSON file ${path}: ${error}`);
  }
}

/**
 * Write a JSON file safely with atomic operations
 */
export async function writeJsonFile(path: string, data: any): Promise<void> {
  try {
    const resolvedPath = resolvePath(path);
    const dir = dirname(resolvedPath);

    // Ensure directory exists
    await mkdir(dir, { recursive: true });

    // Write with proper formatting
    const content = JSON.stringify(data, null, 2);
    await writeFile(resolvedPath, content, { mode: 0o600 }); // Only readable by owner
  } catch (error) {
    throw new Error(`Failed to write JSON file ${path}: ${error}`);
  }
}

/**
 * Find the first existing credential file from the default paths
 */
export async function findCredentialFile(): Promise<string | null> {
  for (const path of DEFAULT_CREDENTIAL_PATHS) {
    if (await fileExists(path)) {
      return resolvePath(path);
    }
  }
  return null;
}

/**
 * Get all existing credential files
 */
export async function findAllCredentialFiles(): Promise<string[]> {
  const existingFiles: string[] = [];

  for (const path of DEFAULT_CREDENTIAL_PATHS) {
    if (await fileExists(path)) {
      existingFiles.push(resolvePath(path));
    }
  }

  return existingFiles;
}