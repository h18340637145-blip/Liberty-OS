import { copyFileSync, existsSync, mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const rootDir = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const cjsSrc = resolve(rootDir, 'dist/index.cjs');
const dtsSrc = resolve(rootDir, 'dist/index.d.ts');
const mpSharedDir = resolve(rootDir, '../../apps/miniprogram/miniprogram/shared');

if (existsSync(cjsSrc) && existsSync(dtsSrc) && existsSync(resolve(mpSharedDir, '..'))) {
  mkdirSync(mpSharedDir, { recursive: true });
  copyFileSync(cjsSrc, resolve(mpSharedDir, 'index.js'));
  copyFileSync(dtsSrc, resolve(mpSharedDir, 'index.d.ts'));
}
