import {defineConfig, loadEnv} from 'vite';
import react from '@vitejs/plugin-react';
import {scanDocument} from './scan.js';

export default defineConfig(({mode}) => {
  const env = loadEnv(mode, process.cwd(), '');
  const apiKey = env.OPENAI_API_KEY || process.env.OPENAI_API_KEY;

  return {
    plugins: [react(), {
      name: 'klardocs-scan-api',
      configureServer(server) {
        server.middlewares.use('/api/scan', async (req, res) => {
          res.setHeader('content-type', 'application/json');
          if (req.method !== 'POST') {
            res.statusCode = 405;
            return res.end(JSON.stringify({error: 'Use POST /api/scan'}));
          }
          if (!apiKey) {
            res.statusCode = 503;
            return res.end(JSON.stringify({error: 'Vision unavailable — add OPENAI_API_KEY to .env and restart the server, or use a sample document or add manually.'}));
          }

          let body = '';
          req.on('data', chunk => {
            body += chunk;
            if (body.length > 12_000_000) {
              res.statusCode = 413;
              res.end(JSON.stringify({error: 'Image is too large. Try a smaller photo.'}));
              req.destroy();
            }
          });
          req.on('end', async () => {
            try {
              const parsed = await scanDocument(JSON.parse(body), apiKey);
              res.end(JSON.stringify(parsed));
            } catch (error) {
              res.statusCode = 422;
              const message = error.name === 'TimeoutError' || error.name === 'APIConnectionTimeoutError' ? 'Document reading timed out. Try again or use a sample document.' : (error.message || 'Could not read document. Try a sample or add it manually.');
              res.end(JSON.stringify({error: message}));
            }
          });
        });
      }
    }]
  };
});
