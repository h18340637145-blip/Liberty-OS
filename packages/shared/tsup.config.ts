import { copyFileSync, existsSync, mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'tsup';

const currentDir = dirname(fileURLToPath(import.meta.url));
const mpSharedDir = resolve(currentDir, '../../apps/miniprogram/miniprogram/shared');

export default defineConfig({
  entry: ['src/index.ts'],
  format: ['esm', 'cjs'],
  dts: true,
  clean: true,
  noExternal: ['zod'],
  outExtension({ format }) {
    return {
      js: format === 'cjs' ? '.cjs' : '.js',
    };
  },
  async onSuccess() {
    mkdirSync(mpSharedDir, { recursive: true });
    const cjsFile = resolve(currentDir, 'dist/index.cjs');
    const dtsFile = resolve(currentDir, 'dist/index.d.ts');
    if (existsSync(cjsFile)) {
      copyFileSync(cjsFile, resolve(mpSharedDir, 'index.js'));
    }
    if (existsSync(dtsFile)) {
      copyFileSync(dtsFile, resolve(mpSharedDir, 'index.d.ts'));
    }
  },
});
