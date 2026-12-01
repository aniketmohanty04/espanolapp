import { defineConfig, loadEnv } from 'vite';
import { resolve } from 'node:path';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import ttsHandler from './api/spanish-tts.ts';
import caminoChatHandler from './api/camino-chat.ts';
import adminLoginHandler from './api/admin/login.ts';
import adminSessionHandler from './api/admin/session.ts';
import adminLogoutHandler from './api/admin/logout.ts';
import playerHandler from './api/player.ts';
import assignmentsHandler from './api/admin/assignments.ts';
import curriculumHandler from './api/admin/curriculum.ts';
import superAdminHandler from './api/admin/superadmin.ts';

// https://vite.dev/config/
export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), '');
  if (env.AZURE_SPEECH_KEY) process.env.AZURE_SPEECH_KEY = env.AZURE_SPEECH_KEY;
  if (env.AZURE_SPEECH_REGION) process.env.AZURE_SPEECH_REGION = env.AZURE_SPEECH_REGION;
  if (env.GEMINI_API_KEY) process.env.GEMINI_API_KEY = env.GEMINI_API_KEY;
  if (env.ADMIN_ACCESS_KEY) process.env.ADMIN_ACCESS_KEY = env.ADMIN_ACCESS_KEY;
  if (env.ADMIN_SECRET_KEY) process.env.ADMIN_SECRET_KEY = env.ADMIN_SECRET_KEY;
  if (env.ADMIN_JWT_SECRET) process.env.ADMIN_JWT_SECRET = env.ADMIN_JWT_SECRET;
  if (env.SUPER_ADMIN_PATH) process.env.SUPER_ADMIN_PATH = env.SUPER_ADMIN_PATH;
  if (env.SUPER_ADMIN_USERNAME) process.env.SUPER_ADMIN_USERNAME = env.SUPER_ADMIN_USERNAME;
  if (env.SUPER_ADMIN_PASSWORD) process.env.SUPER_ADMIN_PASSWORD = env.SUPER_ADMIN_PASSWORD;
  if (env.SUPER_ADMIN_JWT_SECRET) process.env.SUPER_ADMIN_JWT_SECRET = env.SUPER_ADMIN_JWT_SECRET;
  if (env.PLAYER_SESSION_SECRET) process.env.PLAYER_SESSION_SECRET = env.PLAYER_SESSION_SECRET;
  if (env.SUPABASE_URL) process.env.SUPABASE_URL = env.SUPABASE_URL;
  if (env.VITE_SUPABASE_URL && !process.env.SUPABASE_URL) process.env.SUPABASE_URL = env.VITE_SUPABASE_URL;
  if (env.SUPABASE_SERVICE_ROLE_KEY) process.env.SUPABASE_SERVICE_ROLE_KEY = env.SUPABASE_SERVICE_ROLE_KEY;

  return {
    build: {
      sourcemap: false,
      rollupOptions: {
        input: {
          main: resolve(__dirname, 'index.html'),
          learn: resolve(__dirname, 'learn/index.html'),
          map: resolve(__dirname, 'map/index.html'),
          verbs: resolve(__dirname, 'verbs/index.html'),
          vocabulary: resolve(__dirname, 'vocabulary/index.html'),
          quiz: resolve(__dirname, 'quiz/index.html'),
          settings: resolve(__dirname, 'settings/index.html'),
          admin: resolve(__dirname, 'admin/index.html'),
          adminLogin: resolve(__dirname, 'admin/login/index.html'),
          adminDashboard: resolve(__dirname, 'admin/dashboard/index.html'),
          notFound: resolve(__dirname, '404.html')
        }
      }
    },
    plugins: [
      tailwindcss(),
      react(),
      {
        name: 'backend-api-dev-server',
        configureServer(server) {
          server.middlewares.use('/api/spanish-tts', async (req, res) => {
            try {
              await ttsHandler(req, res);
            } catch (err: unknown) {
              res.statusCode = 500;
              res.setHeader('Content-Type', 'application/json');
              const message = err instanceof Error ? err.message : String(err);
              res.end(JSON.stringify({ success: false, error: message }));
            }
          });

          server.middlewares.use('/api/camino-chat', async (req, res) => {
            try {
              await caminoChatHandler(req, res);
            } catch (err: unknown) {
              res.statusCode = 500;
              res.setHeader('Content-Type', 'application/json');
              const message = err instanceof Error ? err.message : String(err);
              res.end(JSON.stringify({ success: false, error: message }));
            }
          });

          server.middlewares.use('/api/admin/login', async (req, res) => {
            try {
              await adminLoginHandler(req, res);
            } catch (err: unknown) {
              res.statusCode = 500;
              res.setHeader('Content-Type', 'application/json');
              const message = err instanceof Error ? err.message : String(err);
              res.end(JSON.stringify({ success: false, error: message }));
            }
          });

          server.middlewares.use('/api/admin/session', async (req, res) => {
            try {
              await adminSessionHandler(req, res);
            } catch (err: unknown) {
              res.statusCode = 500;
              res.setHeader('Content-Type', 'application/json');
              const message = err instanceof Error ? err.message : String(err);
              res.end(JSON.stringify({ success: false, error: message }));
            }
          });

          server.middlewares.use('/api/admin/logout', async (req, res) => {
            try {
              await adminLogoutHandler(req, res);
            } catch (err: unknown) {
              res.statusCode = 500;
              res.setHeader('Content-Type', 'application/json');
              const message = err instanceof Error ? err.message : String(err);
              res.end(JSON.stringify({ success: false, error: message }));
            }
          });

          server.middlewares.use('/api/player', async (req, res) => {
            try {
              await playerHandler(req, res);
            } catch (err: unknown) {
              res.statusCode = 500;
              res.setHeader('Content-Type', 'application/json');
              const message = err instanceof Error ? err.message : String(err);
              res.end(JSON.stringify({ success: false, error: message }));
            }
          });

          server.middlewares.use('/api/admin/assignments', async (req, res) => {
            try {
              await assignmentsHandler(req, res);
            } catch (err: unknown) {
              res.statusCode = 500;
              res.setHeader('Content-Type', 'application/json');
              const message = err instanceof Error ? err.message : String(err);
              res.end(JSON.stringify({ success: false, error: message }));
            }
          });

          server.middlewares.use('/api/admin/curriculum', async (req, res) => {
            try {
              await curriculumHandler(req, res);
            } catch (err: unknown) {
              res.statusCode = 500;
              res.setHeader('Content-Type', 'application/json');
              const message = err instanceof Error ? err.message : String(err);
              res.end(JSON.stringify({ success: false, error: message }));
            }
          });

          server.middlewares.use('/api/admin/superadmin', async (req, res) => {
            try {
              await superAdminHandler(req, res);
            } catch (err: unknown) {
              res.statusCode = 500;
              res.setHeader('Content-Type', 'application/json');
              const message = err instanceof Error ? err.message : String(err);
              res.end(JSON.stringify({ success: false, error: message }));
            }
          });
        }
      }
    ]
  };
});
