import {fileURLToPath} from 'node:url';
import {join} from 'node:path';
import {defineConfig} from 'vite';

// A separate entry and build: the normal prep/XR runtime never imports WebGPU.
export default defineConfig({root:fileURLToPath(new URL('.',import.meta.url)),base:'/labs/cloth/',publicDir:false,
  build:{outDir:process.env.STAGE_RELEASE_OUT_DIR
    ? join(process.env.STAGE_RELEASE_OUT_DIR, 'labs', 'cloth') : '../../dist/labs/cloth',
    emptyOutDir:true}});
