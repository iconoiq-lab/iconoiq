// Dev server for the admin-guide screenshots only (docs/client-guide/build-guide.mjs).
// Same as the app's vite.config.ts, but the Firebase emulator ports in
// src/config/firebase.ts are moved to 8280/8281, so the guide's own emulators
// (firebase.guide.json) never clash with another project's on 8080/8081.
// Run from the repo root:
//   VITE_USE_EMULATORS=1 npx vite --config docs/client-guide/vite.guide.config.ts --port 5191 --strictPort --host 127.0.0.1
import { defineConfig, mergeConfig, type Plugin } from 'vite';
import base from '../../vite.config';

const guidePorts: Plugin = {
  name: 'guide-emulator-ports',
  enforce: 'pre',
  transform(code, id) {
    if (!id.split('\\').join('/').endsWith('src/config/firebase.ts')) return null;
    return code
      .replace("'http://127.0.0.1:8081'", "'http://127.0.0.1:8281'")
      .replace("'127.0.0.1', 8080", "'127.0.0.1', 8280");
  },
};

export default defineConfig((env) => {
  const resolved = typeof base === 'function' ? base(env) : base;
  return mergeConfig(resolved, { plugins: [guidePorts] });
});
