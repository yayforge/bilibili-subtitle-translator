import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const distDir = path.resolve(__dirname, '../dist');

describe('Built Manifest V3 Extension Bundle', () => {
  it('generates valid dist/manifest.json, offscreen page, and local Tesseract WASM assets', () => {
    const manifestPath = path.join(distDir, 'manifest.json');
    expect(fs.existsSync(manifestPath)).toBe(true);

    const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8')) as {
      manifest_version: number;
      permissions: string[];
      content_security_policy?: { extension_pages?: string };
      background: { service_worker: string };
      action: { default_popup: string };
      options_page: string;
      icons: Record<string, string>;
      content_scripts: Array<{ js: string[]; world?: string; matches: string[] }>;
    };

    expect(manifest.manifest_version).toBe(3);
    expect(manifest.permissions).toContain('tabCapture');
    expect(manifest.permissions).toContain('offscreen');
    expect(manifest.content_security_policy?.extension_pages).toContain("'wasm-unsafe-eval'");

    expect(fs.existsSync(path.join(distDir, manifest.background.service_worker))).toBe(true);
    expect(fs.existsSync(path.join(distDir, manifest.action.default_popup))).toBe(true);
    expect(fs.existsSync(path.join(distDir, manifest.options_page))).toBe(true);
    expect(fs.existsSync(path.join(distDir, 'offscreen/offscreen.html'))).toBe(true);
    expect(fs.existsSync(path.join(distDir, 'tesseract/worker.min.js'))).toBe(true);
    expect(fs.existsSync(path.join(distDir, 'tesseract/tesseract-core-simd-lstm.wasm'))).toBe(true);
    expect(fs.existsSync(path.join(distDir, 'tesseract/tesseract-core-lstm.wasm'))).toBe(true);

    for (const iconPath of Object.values(manifest.icons)) {
      expect(fs.existsSync(path.join(distDir, iconPath))).toBe(true);
    }

    const mainWorldHook = manifest.content_scripts.find((cs) => cs.world === 'MAIN');
    expect(mainWorldHook).toBeDefined();
    expect(mainWorldHook?.js).toContain('network-hook.js');

    for (const cs of manifest.content_scripts) {
      for (const jsFile of cs.js) {
        expect(fs.existsSync(path.join(distDir, jsFile))).toBe(true);
      }
    }
  });
});
