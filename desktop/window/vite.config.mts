// The app's page (job 2, desktop/window): built by Vite as the port builds Atlas, into the folder
// the shell embeds (desktop/out/window). One page, its own scripts and styles and the two faces it
// carries; nothing is fetched from anywhere else.
import { defineConfig } from 'vite';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));

export default defineConfig({
  root: here,
  base: '/window/',
  publicDir: false,
  build: {
    outDir: process.env.OW_WINDOW_OUT || resolve(here, '../out/window'),
    emptyOutDir: true,
    assetsInlineLimit: 0,
    modulePreload: false,
    target: 'es2022',
    sourcemap: false,
  },
  server: { fs: { allow: [resolve(here, '../..')] } },
});
