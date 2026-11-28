/**
 * build.js - Produces the single browser console bundle.
 *
 * esbuild resolves the ES module graph from src/pikax/index.js, inlines
 * styles.css as a text module, and emits an IIFE at dist/pikax-console.js.
 * window.PikaX is installed by the entry module itself, so no esbuild global
 * name is used and duplicate-injection detection stays intact.
 *
 * Run with: npm run build
 * The script validates the output size and required namespace marker, then
 * reports the artifact path. Failures exit non-zero with the esbuild message.
 */

import { build } from 'esbuild';
import { mkdir, readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { PIKAX_VERSION } from '../src/pikax/version.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const ENTRY = path.join(ROOT, 'src', 'pikax', 'index.js');
const DEFAULT_OUTFILE = path.join(ROOT, 'dist', 'pikax-console.js');

/**
 * Bundles PikaX and verifies that a usable artifact was produced.
 */
export async function buildBundle({ outfile = DEFAULT_OUTFILE, silent = false } = {}) {
  const packageJson = JSON.parse(await readFile(path.join(ROOT, 'package.json'), 'utf8'));

  if (packageJson.version !== PIKAX_VERSION) {
    throw new Error(
      `Version mismatch: package.json is ${packageJson.version}, src/pikax/version.js is ${PIKAX_VERSION}.`,
    );
  }

  await mkdir(path.dirname(outfile), { recursive: true });

  await build({
    entryPoints: [ENTRY],
    outfile,
    bundle: true,
    format: 'iife',
    platform: 'browser',
    target: ['es2020'],
    loader: { '.css': 'text' },
    legalComments: 'none',
    logLevel: 'silent',
    banner: {
      js: `/* PikaX v${packageJson.version} - Pikachu Volleyball Enhancement Client */`,
    },
  });

  const stats = await stat(outfile);
  if (stats.size < 1000) {
    throw new Error(`Bundle is unexpectedly small (${stats.size} bytes): ${outfile}`);
  }

  const content = await readFile(outfile, 'utf8');
  if (!content.includes('window.PikaX')) {
    throw new Error('Bundle does not install window.PikaX.');
  }

  if (!silent) {
    console.log(`[PikaX] Built ${path.relative(ROOT, outfile)} (${stats.size} bytes).`);
  }

  return { outfile, bytes: stats.size };
}

const invokedDirectly =
  process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url;

if (invokedDirectly) {
  buildBundle().catch((error) => {
    console.error('[PikaX] Build failed.');
    console.error(error?.message ?? error);
    if (Array.isArray(error?.errors) && error.errors.length > 0) {
      for (const detail of error.errors) {
        console.error(`- ${detail.text}${detail.location ? ` (${detail.location.file})` : ''}`);
      }
    }
    process.exitCode = 1;
  });
}
