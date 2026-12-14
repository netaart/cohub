import { createRequire } from "node:module";
import { resolve } from "node:path";
import { writeFile } from "node:fs/promises";

const root = process.cwd();
const requireWeb = createRequire(resolve(root, 'package.json'));
const { build } = await import(requireWeb.resolve('vite'));
const { svelte } = await import(requireWeb.resolve('@sveltejs/vite-plugin-svelte'));
const { default: tailwind } = await import(requireWeb.resolve('@tailwindcss/vite'));

const built = await build({
  root,
  configFile: false,
  plugins: [
    {
      name: 'storekit-screenshot',
      enforce: 'pre',
      resolveId(id) {
        if (id === 'demo.js') return resolve(root, 'demo.js');
        if (id === '#lib/host-bridge.ts') return '\0storekit';
        if (id.startsWith('#lib/')) return resolve(root, 'src/lib', id.slice(5));
      },
      load(id) {
        if(id === '\0storekit') return 'export async function callHost(method) { if (method === "billing.products") return window.storeKitProducts; throw new Error("This capture only displays StoreKit products") }';
        if(id === resolve(root, 'demo.js')) return `
          import { mount } from 'svelte';
          import Panel from '#lib/features/billing/ApplePurchases.svelte';
          import './src/app.css';
          mount(Panel,{target:document.querySelector('main'),props:{focus:window.purchaseFocus,locale:'en'}});`;
      }
    },
    svelte({configFile:false}), tailwind()
  ],
  resolve: { conditions: ['svelte','browser','production','module'] },
  build: {write:false,cssCodeSplit:false,assetsInlineLimit:1000000,rollupOptions:{input:'demo.js', output:{format:'iife',codeSplitting:false}}}
});
const css = built.output.filter(o=>o.fileName.endsWith('.css')).map(o=>o.source).join('\n');
const js = built.output.find(o=>o.type==='chunk').code;
if(!css || !js)throw new Error('Purchase panel assets are missing');
await writeFile(resolve(root,'../ios/StoreKitSmoke/Panel.html'),`<!doctype html><html lang="en" data-theme="dark"><meta name="viewport" content="width=device-width, initial-scale=1"><style>${css}</style><body><main class="mx-auto max-w-2xl px-6"></main><script>${js.replaceAll('</script','<\\/script')}</script></body></html>`);
