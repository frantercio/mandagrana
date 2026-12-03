import fs from 'node:fs';
import path from 'node:path';
import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';

function stampServiceWorker(): Plugin {
  return {
    name: 'stamp-service-worker',
    closeBundle() {
      const swPath = path.resolve(process.cwd(), 'dist', 'sw.js');
      if (!fs.existsSync(swPath)) return;
      const content = fs.readFileSync(swPath, 'utf8');
      const buildId = Date.now().toString(36);
      fs.writeFileSync(swPath, content.replace(/__BUILD_ID__/g, buildId), 'utf8');
    },
  };
}

export default defineConfig({
  plugins: [react(), stampServiceWorker()],
  server: {
    host: true,
    port: 5173,
  },
});
