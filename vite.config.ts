/// <reference types="vitest/config" />
import { defineConfig, type Plugin } from "vite";
import react from "@vitejs/plugin-react";

const modulePath = (id: string) => id.replaceAll('\\', '/').split('?')[0];
const floorHostPath = '/src/mmdVrShowcase/xr/webgpu/stage-host.tsx';

function stageEntryGraph(): Plugin {
  return {
    name: "stage-entry-graph",
    apply: "build",
    generateBundle(_, bundle) {
      const entries = [...this.getModuleIds()].map(modulePath).filter(id => /\/three\/build\/three\.(module\.js|cjs)$/.test(id));
      if (entries.length !== 1) this.error(`Expected one Three.js runtime, found ${entries.length}: ${entries.join(", ")}`);

      const chunks = Object.values(bundle).filter(chunk => chunk.type === 'chunk');
      const prep = chunks.find(chunk => chunk.isEntry && chunk.facadeModuleId && modulePath(chunk.facadeModuleId).endsWith('/index.html'));
      if (!prep) return this.error('Missing the product prep entry');
      const prepTree = new Map<string, (typeof chunks)[number]>();
      function visit(file: string) {
        const chunk = bundle[file];
        if (chunk?.type !== 'chunk' || prepTree.has(file)) return;
        prepTree.set(file, chunk);
        chunk.imports.forEach(visit);
      }
      visit(prep.fileName);
      const prepChunks = [...prepTree.values()];
      const eager = prepChunks.flatMap(chunk => chunk.moduleIds.map(modulePath));
      // An old tab must still be able to start default XR after a release.
      if (!eager.some(id => id.endsWith('/mmdVrShowcase/xr/MmdVrScene.tsx'))) {
        this.error('VR scene must be available before the prep page accepts files');
      }
      const optional = eager.find(id => id.includes('/xr/webgpu/') || id.includes('/scripts/webgpu-actor/') ||
        id.includes('/mmdRuntime/gpuCloth/') || /\/three\/build\/three\.(?:webgpu(?:\.nodes)?|tsl)\.js$/.test(id) ||
        id.includes('/@dimforge/rapier3d-compat/') || /\/[^/]*pcss[^/]*(?:\/|$)/i.test(id));
      if (optional) this.error(`Optional renderer, physics or shadow code loaded by prep: ${optional}`);

      const deferred = new Set(prepChunks.flatMap(chunk => chunk.dynamicImports));
      const floor = chunks.find(chunk => deferred.has(chunk.fileName) && chunk.moduleIds.some(id => modulePath(id).endsWith(floorHostPath)));
      // Release tooling and the old-tab bridge recognize this hashed entry by name.
      if (!floor || !/(?:^|\/)stage-host-[\w-]+\.js$/.test(floor.fileName)) {
        this.error('The optional WebGPU floor must load on demand as stage-host-*.js');
      }
      const labModule = chunks.flatMap(chunk => chunk.moduleIds.map(modulePath)).find(id => id.includes('/experiments/'));
      if (labModule) this.error(`Product build imports an experiment: ${labModule}`);
    },
  };
}

export default defineConfig(({mode}) => ({
  plugins: [react(), stageEntryGraph()],
  // experiments/ has standalone apps with their own React and Fiber. Scanning
  // their HTML into the product dev cache splits the Rapier/Fiber contexts.
  optimizeDeps:{entries:['index.html']},
  // Review artifacts are local files, not a second asset tree for the dev server.
  server:{watch:{ignored:['**/local-review/**','**/.openchamber/**']},fs:{deny:['.env','.env.*','*.{crt,pem}','**/.git/**','**/local-review/**','**/.openchamber/**']}},
  resolve: { dedupe: ['react','react-dom','three','@react-three/fiber','@react-three/rapier'], ...(mode === 'test' && {mainFields:['module','main']}) },
  ...(mode === 'test' && {ssr: {resolve: {mainFields:['module','main']}}}),
  test: {
    maxWorkers:1,
    // Use these packages' published ESM entries in Node/jsdom too. Native
    // external resolution selects meshline/fiber's CJS main and a second Three.
    server: {deps:{inline:['@react-three/xr','@pmndrs/xr','@react-three/fiber','meshline']}},
    environment: "node",
    include: ["src/**/*.{test,spec}.{ts,tsx}"],
  },
  build: {
    // Keep the optional real-device artifact separate from the production Pages upload.
    outDir: mode === 'webgpu-qualification' ? 'dist-qualification' : process.env.STAGE_RELEASE_OUT_DIR ?? 'dist',
    // Split by usage as on the qualified build. Grouping by vendor would
    // make WebGL players download the WebGPU renderer with the prep page.
  },
}));
