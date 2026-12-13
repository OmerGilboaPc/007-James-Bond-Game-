import { defineConfig } from 'vite';
import { readFileSync } from 'node:fs';

// Alternative build that loads Three.js, postprocessing and N8AO from jsDelivr
// through an import map, so the output holds only the game's own code.
// Used for hosts that serve small self-contained pages: `npm run build:cdn`.
const ver = (p) => JSON.parse(readFileSync(`./node_modules/${p}/package.json`, 'utf8')).version;
const three = `https://cdn.jsdelivr.net/npm/three@${ver('three')}`;
const importMap = {
  imports: {
    three: `${three}/build/three.module.js`,
    'three/addons/': `${three}/examples/jsm/`,
    'three/examples/jsm/': `${three}/examples/jsm/`,
    postprocessing: `https://cdn.jsdelivr.net/npm/postprocessing@${ver('postprocessing')}/build/index.js`,
    n8ao: `https://cdn.jsdelivr.net/npm/n8ao@${ver('n8ao')}/dist/N8AO.js`,
  },
};

export default defineConfig({
  base: './',
  build: {
    target: 'es2022',
    outDir: 'dist-cdn',
    assetsInlineLimit: 0,
    rollupOptions: { external: [/^three(\/.*)?$/, 'postprocessing', 'n8ao'] },
  },
  plugins: [{
    name: 'cdn-import-map',
    transformIndexHtml: (html) => html.replace('<head>', `<head>\n<script type="importmap">${JSON.stringify(importMap)}</script>`),
  }],
});
