import { defineConfig, loadEnv, type Connect } from 'vite';
import { resolve } from 'node:path';
import { apiMiddleware } from './dev/apiMiddleware.ts';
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

// Local Vite uses an SPA fallback for clean URLs in public/ directories.
// Serve the same static resource pages that Vercel selects in production.
export const publicPages: Connect.NextHandleFunction = (req, _res, next) => {
  const path = req.url?.split('?')[0];
  if (path && /^\/(?:about|guide|faq|syllabus|privacy|terms|cookies)\/?$/.test(path)) {
    req.url = path.replace(/\/$/, '') + '/index.html' + req.url!.slice(path.length);
  }
  next();
};

// https://vite.dev/config/
export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), '');
  if (env.ADMIN_EMAIL) process.env.ADMIN_EMAIL = env.ADMIN_EMAIL;
  if (env.SUPERADMIN_EMAIL) process.env.SUPERADMIN_EMAIL = env.SUPERADMIN_EMAIL;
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
    // Only expose public configuration used by the browser. Exclude legacy VITE_ secrets.
    envPrefix: ['VITE_SUPABASE_URL', 'VITE_SUPABASE_ANON_KEY', 'VITE_ADMIN_EMAIL'],
    build: {
      sourcemap: false,
      rollupOptions: {
        output: {
          codeSplitting: {
            groups: [
              {
                name: 'vendor-react',
                test: /node_modules[\\/](react|react-dom|scheduler)[\\/]/,
                priority: 30
              },
              {
                name: 'spanish-bank',
                test: /src[\\/]data[\\/]spanishPractice[\\/](bank\.ts|questions\.json|bossQuestions\.json|cityQuestions\.json|lessonDirections\.json)/,
                includeDependenciesRecursively: false,
                priority: 25
              }
            ]
          }
        },
        input: {
          main: resolve(import.meta.dirname, 'index.html'),
          learn: resolve(import.meta.dirname, 'learn/index.html'),
          map: resolve(import.meta.dirname, 'map/index.html'),
          verbs: resolve(import.meta.dirname, 'verbs/index.html'),
          vocabulary: resolve(import.meta.dirname, 'vocabulary/index.html'),
          quiz: resolve(import.meta.dirname, 'quiz/index.html'),
          settings: resolve(import.meta.dirname, 'settings/index.html'),
          admin: resolve(import.meta.dirname, 'admin/index.html'),
          adminLogin: resolve(import.meta.dirname, 'admin/login/index.html'),
          adminDashboard: resolve(import.meta.dirname, 'admin/dashboard/index.html'),
          notFound: resolve(import.meta.dirname, '404.html')
        }
      }
    },
    plugins: [
      tailwindcss(),
      {
        name: 'public-page-urls',
        configureServer(server) { server.middlewares.use(publicPages); },
        configurePreviewServer(server) { server.middlewares.use(publicPages); }
      },
      react(),
      {
        name: 'backend-api-dev-server',
        configureServer(server) {
          server.middlewares.use('/api', apiMiddleware({
            '/api/spanish-tts': ttsHandler,
            '/api/camino-chat': caminoChatHandler,
            '/api/admin/login': adminLoginHandler,
            '/api/admin/session': adminSessionHandler,
            '/api/admin/logout': adminLogoutHandler,
            '/api/player': playerHandler,
            '/api/admin/assignments': assignmentsHandler,
            '/api/admin/curriculum': curriculumHandler,
            '/api/admin/superadmin': superAdminHandler
          }));
        }
      }
    ]
  };
});
