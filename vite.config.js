import {defineConfig, loadEnv} from 'vite';
import react from '@vitejs/plugin-react';
import scan from './api/scan.js';
import session from './api/session.js';
import docs from './api/docs.js';
import feedback from './api/feedback.js';

export default defineConfig(({mode}) => {
  // The API handlers read process.env, as they do on Vercel.
  Object.assign(process.env, {...loadEnv(mode, process.cwd(), ''), ...process.env});
  return {
    plugins: [react(), {
      name: 'klardocs-api',
      configureServer(server) {
        server.middlewares.use('/api/scan', scan);
        server.middlewares.use('/api/session', session);
        server.middlewares.use('/api/docs', docs);
        server.middlewares.use('/api/feedback', feedback);
      }
    }]
  };
});
