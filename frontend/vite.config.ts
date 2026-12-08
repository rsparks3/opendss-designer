/// <reference types="vitest/config" />
import { createReadStream, existsSync, readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { defineConfig, type Plugin } from 'vite'
import react from '@vitejs/plugin-react'

/** Files two libraries fetch by name at run time, served from this origin.
 *
 *  pdf.js decodes a scanned page's image with a WebAssembly module it looks
 *  for beside itself, and the OCR engine loads its worker, its core and its
 *  language data the same way. Both default to a CDN; the PDF import must
 *  work with no network and must not send anyone's drawings anywhere, so the
 *  files are copied out of node_modules under /vendor/ with their names
 *  intact (a hashed name is one the library cannot find). */
const VENDOR: Record<string, string> = {
  'vendor/pdfjs/jbig2.wasm': 'pdfjs-dist/wasm/jbig2.wasm',
  'vendor/pdfjs/openjpeg.wasm': 'pdfjs-dist/wasm/openjpeg.wasm',
  'vendor/pdfjs/qcms_bg.wasm': 'pdfjs-dist/wasm/qcms_bg.wasm',
  'vendor/ocr/worker.min.js': 'tesseract.js/dist/worker.min.js',
  'vendor/ocr/core/tesseract-core-lstm.wasm.js': 'tesseract.js-core/tesseract-core-lstm.wasm.js',
  'vendor/ocr/core/tesseract-core-simd-lstm.wasm.js': 'tesseract.js-core/tesseract-core-simd-lstm.wasm.js',
  'vendor/ocr/core/tesseract-core-relaxedsimd-lstm.wasm.js':
    'tesseract.js-core/tesseract-core-relaxedsimd-lstm.wasm.js',
  'vendor/ocr/lang/eng.traineddata.gz': '@tesseract.js-data/eng/4.0.0_best_int/eng.traineddata.gz',
}
const MIME: Record<string, string> = { wasm: 'application/wasm', js: 'text/javascript', gz: 'application/gzip' }

function vendorAssets(): Plugin {
  const modules = fileURLToPath(new URL('./node_modules/', import.meta.url))
  return {
    name: 'vendor-assets',
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const key = (req.url ?? '').split('?')[0].replace(/^\//, '')
        const from = VENDOR[key]
        if (!from || !existsSync(modules + from)) return next()
        res.setHeader('Content-Type', MIME[key.split('.').pop() ?? ''] ?? 'application/octet-stream')
        createReadStream(modules + from).pipe(res)
      })
    },
    generateBundle() {
      for (const [fileName, from] of Object.entries(VENDOR)) {
        this.emitFile({ type: 'asset', fileName, source: readFileSync(modules + from) })
      }
    },
  }
}

export default defineConfig({
  plugins: [react(), vendorAssets()],
  test: {
    environment: 'node',
    exclude: ['e2e/**', 'node_modules/**'],
  },
  server: {
    // Bind explicitly to IPv4 — on Windows, plain `localhost` can resolve to
    // ::1 only, which breaks the Playwright webServer health check.
    host: '127.0.0.1',
    // Both ports can be moved for a second checkout or a parallel e2e run:
    // VITE_PORT for this server, OPENDSS_API_PORT for the backend it proxies.
    port: Number(process.env.VITE_PORT ?? 5173),
    proxy: {
      '/api': `http://127.0.0.1:${process.env.OPENDSS_API_PORT ?? 8721}`,
    },
  },
  build: {
    outDir: 'dist',
    emptyOutDir: true,
  },
})
