import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../fixtures/', import.meta.url));

export function fixtureBytes(relativePath) {
  return readFile(new URL(relativePath, new URL('../fixtures/', import.meta.url)));
}

export function fixtureText(relativePath) {
  return readFile(new URL(relativePath, new URL('../fixtures/', import.meta.url)), 'utf8');
}

export { root as fixtureRoot };

