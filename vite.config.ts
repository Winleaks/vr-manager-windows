import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import electron from 'vite-plugin-electron'
import renderer from 'vite-plugin-electron-renderer'
import path from 'path'

// https://vitejs.dev/config/
export default defineConfig(({ command }) => ({
  build: {
    target: 'chrome140',
    rolldownOptions: {
      output: {
        codeSplitting: {
          groups: [
            { name: 'react', test: /node_modules[\\/](react|react-dom|scheduler|react-router|react-router-dom)[\\/]/ },
            { name: 'calendar', test: /node_modules[\\/](date-fns|react-datepicker|@floating-ui)[\\/]/ },
            { name: 'pdf', test: /node_modules[\\/](jspdf|jspdf-autotable)[\\/]/ },
          ],
        },
      },
    },
  },
  plugins: [
    react({}),
    electron([
      {
        entry: 'electron/main.ts',
        vite: {
          define: {
            __VR_HUB_GOOGLE_CLIENT_ID__: process.env.VR_COMPONENT_BUILD ? 'globalThis.__VR_HUB_GOOGLE_CLIENT_ID__' : JSON.stringify(process.env.VR_HUB_GOOGLE_CLIENT_ID || ''),
            __VR_HUB_GOOGLE_CLIENT_SECRET__: process.env.VR_COMPONENT_BUILD ? 'globalThis.__VR_HUB_GOOGLE_CLIENT_SECRET__' : JSON.stringify(process.env.VR_HUB_GOOGLE_CLIENT_SECRET || ''),
          },
          build: {
            // Main and preload share dist-electron. Clean only before the first production entry.
            emptyOutDir: command === 'build',
            rollupOptions: {
              external: ['better-sqlite3']
            }
          }
        }
      },
      {
        entry: 'electron/preload.ts',
        onstart(options) {
          options.reload()
        },
      },
    ]),
    renderer(),
  ],
  server: {
    fs: {
      strict: false,
    },
  },
  resolve: {
    alias: [
      { find: /^exceljs$/, replacement: path.resolve(__dirname, 'src/utils/browserExcel.ts') },
      { find: /^\.\/fontData\.mts$/, replacement: path.resolve(__dirname, 'src/utils/fonts/rendererFontData.ts') },
      { find: '@', replacement: path.resolve(__dirname, './src') },
    ],
  },
}))
