import fs from 'node:fs';
import path from 'node:path';
import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';

const host = process.env.TAURI_DEV_HOST;

/**
 * foliate-js/view.js dynamically imports ./pdf.js which uses
 * `new URL(\`vendor/pdfjs/\${path}\`, import.meta.url)` — Vite's glob analyzer
 * rejects relative paths without a leading `./`. PDF rendering is handled by
 * our dedicated pdfjs-dist PdfReaderEngine, so stubbing ./pdf.js keeps the
 * foliate-js Git submodule completely untouched.
 */
function stubFoliatePdfPlugin(): Plugin {
  const virtualId = '\0virtual:foliate-pdf-stub';
  return {
    name: 'stub-foliate-pdf',
    enforce: 'pre',
    resolveId(source, importer) {
      if (
        source === './pdf.js' &&
        importer &&
        importer.split('?')[0].replace(/\\/g, '/').endsWith('/vendor/foliate-js/view.js')
      ) {
        return virtualId;
      }
      return null;
    },
    load(id) {
      if (id === virtualId) {
        return `export const makePDF = async () => { throw new Error('PDF is handled by PdfReaderEngine'); };`;
      }
      return null;
    },
  };
}

/**
 * Serve pdfjs-dist offline assets (CJK cmaps, standard_fonts, wasm decoders)
 * at `/pdfjs/...` during `vite dev`, and copy them into `dist/pdfjs/...` during
 * `vite build` so Chinese PDF rendering works 100% offline without committing
 * hundreds of binary asset files into Git.
 */
function pdfjsAssetsPlugin(): Plugin {
  const assetDirs = ['cmaps', 'standard_fonts', 'wasm'] as const;
  const pdfjsRoot = path.resolve(__dirname, 'node_modules/pdfjs-dist');
  let outDir = path.resolve(__dirname, 'dist');

  return {
    name: 'pdfjs-offline-assets',
    configResolved(config) {
      outDir = path.resolve(config.root, config.build.outDir);
    },
    configureServer(server) {
      server.middlewares.use('/pdfjs', (req, res, next) => {
        const cleanUrl = (req.url || '/').split('?')[0];
        const parts = cleanUrl.split('/').filter(Boolean);
        const topDir = parts[0] as (typeof assetDirs)[number] | undefined;
        if (!topDir || !assetDirs.includes(topDir)) {
          return next();
        }
        const relPath = parts.join(path.sep);
        const target = path.resolve(pdfjsRoot, relPath);
        if (!target.startsWith(pdfjsRoot) || !fs.existsSync(target) || !fs.statSync(target).isFile()) {
          return next();
        }
        if (target.endsWith('.wasm')) {
          res.setHeader('Content-Type', 'application/wasm');
        } else if (target.endsWith('.js') || target.endsWith('.mjs')) {
          res.setHeader('Content-Type', 'application/javascript');
        } else {
          res.setHeader('Content-Type', 'application/octet-stream');
        }
        fs.createReadStream(target).pipe(res);
      });
    },
    writeBundle() {
      for (const dir of assetDirs) {
        const src = path.join(pdfjsRoot, dir);
        const dest = path.join(outDir, 'pdfjs', dir);
        if (fs.existsSync(src)) {
          fs.cpSync(src, dest, { recursive: true, force: true });
        }
      }
    },
  };
}

export default defineConfig({
  plugins: [react(), stubFoliatePdfPlugin(), pdfjsAssetsPlugin()],
  clearScreen: false,
  envPrefix: ['VITE_', 'TAURI_ENV_*'],
  build: {
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (id.includes('node_modules/motion') || id.includes('node_modules/framer-motion')) {
            return 'motion-vendor';
          }
          if (id.includes('node_modules/react-dom') || id.includes('node_modules/react/')) {
            return 'react-vendor';
          }
          if (id.includes('node_modules/pdfjs-dist')) {
            return 'pdf-engine';
          }
          if (id.includes('vendor/foliate-js') || id.includes('vendor\\foliate-js')) {
            return 'epub-engine';
          }
          return undefined;
        },
      },
    },
  },
  server: {
    port: 1420,
    strictPort: true,
    host: host || '127.0.0.1',
    hmr: host
      ? {
          protocol: 'ws',
          host,
          port: 1421,
        }
      : undefined,
    watch: {
      ignored: ['**/src-tauri/**'],
    },
  },
});
