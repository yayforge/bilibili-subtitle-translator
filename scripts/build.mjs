import { build } from 'vite';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const distDir = path.join(rootDir, 'dist');
const publicDir = path.join(rootDir, 'public');
const isWatch = process.argv.includes('--watch');

function copyDirRecursive(src, dest) {
  if (!fs.existsSync(src)) return;
  fs.mkdirSync(dest, { recursive: true });
  for (const entry of fs.readdirSync(src, { withFileTypes: true })) {
    const srcPath = path.join(src, entry.name);
    const destPath = path.join(dest, entry.name);
    if (entry.isDirectory()) {
      copyDirRecursive(srcPath, destPath);
    } else {
      fs.copyFileSync(srcPath, destPath);
    }
  }
}

function copyTesseractAssets() {
  const targetDir = path.join(distDir, 'tesseract');
  fs.mkdirSync(targetDir, { recursive: true });

  const workerSrc = path.join(rootDir, 'node_modules/tesseract.js/dist/worker.min.js');
  if (fs.existsSync(workerSrc)) {
    fs.copyFileSync(workerSrc, path.join(targetDir, 'worker.min.js'));
  }

  const coreDir = path.join(rootDir, 'node_modules/tesseract.js-core');
  const coreFiles = [
    'tesseract-core-simd-lstm.wasm',
    'tesseract-core-simd-lstm.wasm.js',
    'tesseract-core-lstm.wasm',
    'tesseract-core-lstm.wasm.js',
  ];
  for (const file of coreFiles) {
    const src = path.join(coreDir, file);
    if (fs.existsSync(src)) {
      fs.copyFileSync(src, path.join(targetDir, file));
    }
  }
}

async function runBuild() {
  if (!isWatch) {
    fs.rmSync(distDir, { recursive: true, force: true });
  }
  fs.mkdirSync(distDir, { recursive: true });

  // 1. Build UI & Offscreen HTML pages (popup, options, offscreen)
  await build({
    configFile: false,
    root: path.join(rootDir, 'src'),
    base: './',
    build: {
      outDir: distDir,
      emptyOutDir: false,
      sourcemap: false,
      watch: isWatch ? {} : null,
      rollupOptions: {
        input: {
          popup: path.join(rootDir, 'src/popup/popup.html'),
          options: path.join(rootDir, 'src/options/options.html'),
          offscreen: path.join(rootDir, 'src/offscreen/offscreen.html'),
        },
        output: {
          entryFileNames: '[name]/[name].js',
          chunkFileNames: 'chunks/[name]-[hash].js',
          assetFileNames: 'assets/[name]-[hash][extname]',
        },
      },
    },
    logLevel: 'warn',
  });

  // 2. Build Background Service Worker (self-contained ES module)
  await build({
    configFile: false,
    root: rootDir,
    build: {
      outDir: distDir,
      emptyOutDir: false,
      sourcemap: false,
      watch: isWatch ? {} : null,
      lib: {
        entry: path.join(rootDir, 'src/background/service-worker.ts'),
        formats: ['es'],
        fileName: () => 'background.js',
      },
      rollupOptions: {
        output: {
          inlineDynamicImports: true,
        },
      },
    },
    logLevel: 'warn',
  });

  // 3. Build Content Script (self-contained IIFE for MV3 compatibility)
  await build({
    configFile: false,
    root: rootDir,
    build: {
      outDir: distDir,
      emptyOutDir: false,
      sourcemap: false,
      watch: isWatch ? {} : null,
      lib: {
        entry: path.join(rootDir, 'src/content/index.ts'),
        name: 'BiliSubTranslatorContent',
        formats: ['iife'],
        fileName: () => 'content.js',
      },
      rollupOptions: {
        output: {
          inlineDynamicImports: true,
        },
      },
    },
    logLevel: 'warn',
  });

  // 4. Build Network Hook for MAIN world (self-contained IIFE)
  await build({
    configFile: false,
    root: rootDir,
    build: {
      outDir: distDir,
      emptyOutDir: false,
      sourcemap: false,
      watch: isWatch ? {} : null,
      lib: {
        entry: path.join(rootDir, 'src/injected/network-hook.ts'),
        name: 'BiliSubTranslatorHook',
        formats: ['iife'],
        fileName: () => 'network-hook.js',
      },
      rollupOptions: {
        output: {
          inlineDynamicImports: true,
        },
      },
    },
    logLevel: 'warn',
  });

  // 5. Copy public/ (manifest.json + icons) & local Tesseract WASM assets
  copyDirRecursive(publicDir, distDir);
  copyTesseractAssets();

  console.log(`Build concluído em ${distDir}`);
}

runBuild().catch((err) => {
  console.error('Erro durante o build:', err);
  process.exit(1);
});
