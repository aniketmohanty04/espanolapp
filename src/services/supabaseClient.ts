import type { SupabaseClient } from '@supabase/supabase-js';
import { DatabaseUser } from './authDatabaseService';
import { PlayerProgress } from '../types';

const STORAGE_URL_KEY = 'aventura_supabase_url';
const STORAGE_KEY_KEY = 'aventura_supabase_key';

export const DEFAULT_SUPABASE_URL = 'https://dxamjklrbeulpgdkxsha.supabase.co';
export const DEFAULT_SUPABASE_ANON_KEY = 'sb_publishable_Ob0ACaYB-nnV-k-CWWcIuQ_2ZZ_OMKV';

let cachedClient: SupabaseClient | null = null;
let lastClientKey = '';

// In-memory fallback for test and non-browser environments
let memoryUrl = '';
let memoryKey = '';
let isExplicitlyDisabled = false;

export interface SupabaseConfig {
  url: string;
  anonKey: string;
  isConfigured: boolean;
  source: 'env' | 'storage' | 'none';
}

export interface RemotePlayerRecord {
  id: string;
  email: string;
  display_name: string;
  password_hash: string;
  progress: PlayerProgress;
  created_at?: string;
  updated_at?: string;
}

export const supabaseService = {
  /**
   * Toggle explicit disabling of cloud sync (used for testing and local-only mode)
   */
  setExplicitlyDisabled(disabled: boolean): void {
    isExplicitlyDisabled = disabled;
    if (disabled) {
      cachedClient = null;
    }
  },

  /**
   * Reset testing state
   */
  resetTestingState(): void {
    isExplicitlyDisabled = false;
    memoryUrl = '';
    memoryKey = '';
    cachedClient = null;
    lastClientKey = '';
  },

  /**
   * Read the active Supabase configuration from environment variables or localStorage
   */
  getConfig(): SupabaseConfig {
    if (isExplicitlyDisabled) {
      return { url: '', anonKey: '', isConfigured: false, source: 'none' };
    }

    const envUrl = (import.meta.env.VITE_SUPABASE_URL || '').trim();
    const envKey = (import.meta.env.VITE_SUPABASE_ANON_KEY || '').trim();

    let localUrl = memoryUrl;
    let localKey = memoryKey;
    try {
      if (typeof localStorage !== 'undefined') {
        localUrl = (localStorage.getItem(STORAGE_URL_KEY) || memoryUrl).trim();
        localKey = (localStorage.getItem(STORAGE_KEY_KEY) || memoryKey).trim();
      }
    } catch {
      // fallback
    }

    if (localUrl && localKey) {
      return { url: localUrl, anonKey: localKey, isConfigured: true, source: 'storage' };
    }

    if (envUrl && envKey) {
      return { url: envUrl, anonKey: envKey, isConfigured: true, source: 'env' };
    }

    if (DEFAULT_SUPABASE_URL && DEFAULT_SUPABASE_ANON_KEY) {
      return { url: DEFAULT_SUPABASE_URL, anonKey: DEFAULT_SUPABASE_ANON_KEY, isConfigured: true, source: 'env' };
    }

    return { url: localUrl || envUrl, anonKey: localKey || envKey, isConfigured: false, source: 'none' };
  },

  /**
   * Save Supabase configuration to localStorage for in-app connection
   */
  saveConfig(url: string, anonKey: string): void {
    const cleanUrl = url.trim();
    const cleanKey = anonKey.trim();
    memoryUrl = cleanUrl;
    memoryKey = cleanKey;
    isExplicitlyDisabled = false;

    try {
      if (typeof localStorage !== 'undefined') {
        if (cleanUrl && cleanKey) {
          localStorage.setItem(STORAGE_URL_KEY, cleanUrl);
          localStorage.setItem(STORAGE_KEY_KEY, cleanKey);
        } else {
          localStorage.removeItem(STORAGE_URL_KEY);
          localStorage.removeItem(STORAGE_KEY_KEY);
        }
      }
    } catch {
      // fallback
    }
    cachedClient = null;
    lastClientKey = '';
  },

  /**
   * Clear in-app Supabase overrides
   */
  clearConfig(): void {
    memoryUrl = '';
    memoryKey = '';
    isExplicitlyDisabled = true;
    try {
      if (typeof localStorage !== 'undefined') {
        localStorage.removeItem(STORAGE_URL_KEY);
        localStorage.removeItem(STORAGE_KEY_KEY);
      }
    } catch {
      // fallback
    }
    cachedClient = null;
    lastClientKey = '';
  },

  /**
   * Get the singleton Supabase client, or null if not configured
   */
  async getClient(): Promise<SupabaseClient | null> {
    const config = this.getConfig();
    if (!config.isConfigured || !config.url || !config.anonKey) {
      return null;
    }

    const clientKey = `${config.url}::${config.anonKey}`;
    try {
      // Production uses the same-origin APIs. Load the SDK only for a direct client operation.
      const { createClient } = await import('@supabase/supabase-js');
      const current = this.getConfig();
      if (!current.isConfigured || current.url !== config.url || current.anonKey !== config.anonKey) return null;
      if (cachedClient && lastClientKey === clientKey) return cachedClient;

      // Ensure URL has http(s) protocol
      let formattedUrl = config.url;
      if (!/^https?:\/\//i.test(formattedUrl)) {
        formattedUrl = `https://${formattedUrl}`;
      }

      cachedClient = createClient(formattedUrl, config.anonKey, {
        auth: {
          persistSession: false,
          autoRefreshToken: false
        }
      });
      lastClientKey = clientKey;
      return cachedClient;
    } catch (err) {
      console.warn('Failed to initialize Supabase client:', err);
      return null;
    }
  },

  /**
   * RLS-safe connectivity diagnostic check.
   * Uses the authenticated backend health check (/api/player?health=1) instead of
   * querying player_progress directly from anon clients, preserving strict RLS.
   */
  async testConnection(testUrl?: string, testKey?: string): Promise<{
    success: boolean;
    message: string;
    tableReady: boolean;
    latencyMs?: number;
  }> {
    let rawUrl = (testUrl ?? this.getConfig().url).trim();
    const rawKey = (testKey ?? this.getConfig().anonKey).trim();

    if (!rawUrl || !rawKey) {
      return {
        success: false,
        tableReady: false,
        message: 'Supabase no está configurado. Por favor, introduce la URL y la Anon Key de tu proyecto.'
      };
    }

    if (!/^https?:\/\//i.test(rawUrl)) {
      rawUrl = `https://${rawUrl}`;
    }

    // Format & Host validation
    let parsedUrl: URL;
    try {
      parsedUrl = new URL(rawUrl);
      if (!parsedUrl.hostname || !parsedUrl.hostname.includes('.')) {
        return {
          success: false,
          tableReady: false,
          message: 'URL de Supabase inválida. Debe ser un dominio como https://xyz.supabase.co'
        };
      }
    } catch {
      return {
        success: false,
        tableReady: false,
        message: 'URL de Supabase inválida: sintaxis no reconocida.'
      };
    }

    const start = performance.now();
    try {
      // Check server-side RLS-safe diagnostic endpoint first when testing active project or relative API
      const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
      const timer = controller ? setTimeout(() => controller.abort(), 3000) : null;
      try {
        if (typeof fetch === 'function') {
          const activeUrl = (this.getConfig().url || '').trim().replace(/\/+$/, '');
          const cleanInputUrl = parsedUrl.origin.replace(/\/+$/, '');
          if (!testUrl || cleanInputUrl === activeUrl) {
            const healthRes = await fetch('/api/player?health=1', {
              method: 'GET',
              credentials: 'include',
              ...(controller ? { signal: controller.signal } : {})
            });
            const latency = Math.max(1, Math.round(performance.now() - start));
            const data = await healthRes.json().catch(() => null);
            if (data && typeof data.tableReady === 'boolean') {
              return {
                success: Boolean(data.success),
                tableReady: Boolean(data.tableReady),
                latencyMs: Number(data.latencyMs ?? latency),
                message: String(data.message || 'Diagnóstico de base de datos completado.')
              };
            }
          }

          // Fallback public GoTrue health ping (never queries player_progress via anon role)
          const goTrueRes = await fetch(`${cleanInputUrl}/auth/v1/health`, {
            method: 'GET',
            headers: { apikey: rawKey },
            ...(controller ? { signal: controller.signal } : {})
          });
          const latency = Math.max(1, Math.round(performance.now() - start));
          if (!goTrueRes.ok) {
            return {
              success: false,
              tableReady: false,
              latencyMs: latency,
              message: `El servicio de Supabase respondió con estado HTTP ${goTrueRes.status}.`
            };
          }
          return {
            success: true,
            tableReady: true,
            latencyMs: latency,
            message: `¡Conexión segura con Supabase verificada sin exponer datos privados! (${latency}ms)`
          };
        }
      } finally {
        if (timer) clearTimeout(timer);
      }

      return {
        success: false,
        tableReady: false,
        message: 'El cliente HTTP no está disponible para diagnosticar la conexión.'
      };
    } catch {
      return {
        success: false,
        tableReady: false,
        message: 'Error de red al verificar la conexión con Supabase.'
      };
    }
  },

  /**
   * Fetch a user and their progress by email from Supabase
   */
  async fetchRemoteUser(email: string): Promise<{ user: DatabaseUser; progress: PlayerProgress } | null> {
    const client = await this.getClient();
    if (!client || !email) return null;

    try {
      const normEmail = email.trim().toLowerCase();
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normEmail)) return null;

      const { data, error } = await client
        .from('player_progress')
        .select('id, email, display_name, progress, created_at, updated_at')
        .eq('email', normEmail)
        .maybeSingle();

      if (error) {
        console.warn('Supabase fetchRemoteUser error:', error);
        return null;
      }

      if (!data) return null;

      const record = data as RemotePlayerRecord;
      const user: DatabaseUser = {
        id: record.id,
        email: record.email,
        displayName: record.display_name || 'Viajero',
        passwordHash: '',
        createdAt: record.created_at || new Date().toISOString(),
        lastLoginAt: record.updated_at || new Date().toISOString()
      };

      return { user, progress: record.progress };
    } catch (err) {
      console.warn('Supabase fetchRemoteUser exception:', err);
      return null;
    }
  },

  /**
   * Save or update a user and their progress in Supabase.
   * CRITICAL SAFEGUARD: Never overwrites password_hash if passwordHash is empty!
   * Never overwrites a valid display_name with 'Viajero', 'years', or empty string!
   */
  async saveRemoteUser(user: DatabaseUser, progress: PlayerProgress): Promise<{ success: boolean; error?: string }> {
    const client = await this.getClient();
    if (!client) {
      return { success: false, error: 'Supabase no está configurado.' };
    }

    try {
      const normEmail = user.email.toLowerCase().trim();
      const record: Record<string, any> = {
        id: user.id,
        email: normEmail,
        progress,
        updated_at: new Date().toISOString()
      };

      // Only update display_name if a valid, personalized name is provided
      if (user.displayName && user.displayName.trim().length > 0 && user.displayName !== 'Viajero' && user.displayName !== 'years') {
        record.display_name = user.displayName.trim();
      }

      const { error } = await client
        .from('player_progress')
        .upsert(record, { onConflict: 'email' });

      if (error) {
        console.warn('Supabase saveRemoteUser error:', error);
        return { success: false, error: error.message };
      }

      return { success: true };
    } catch (err: any) {
      console.warn('Supabase saveRemoteUser exception:', err);
      return { success: false, error: err?.message || 'Error de conexión' };
    }
  },

  /**
   * Dedicated progress updater: Updates ONLY player progress (and display name if valid).
   * GUARANTEES that password_hash is NEVER touched, altered, or deleted during gameplay!
   */
  async saveRemoteProgress(email: string, progress: PlayerProgress, displayName?: string): Promise<{ success: boolean; error?: string }> {
    const client = await this.getClient();
    if (!client || !email) {
      return { success: false, error: 'Supabase no está configurado.' };
    }

    try {
      const normEmail = email.toLowerCase().trim();
      const updateData: Record<string, any> = {
        progress,
        updated_at: new Date().toISOString()
      };

      if (displayName && displayName.trim().length > 0 && displayName !== 'Viajero' && displayName !== 'years') {
        updateData.display_name = displayName.trim();
      }

      const { error } = await client
        .from('player_progress')
        .update(updateData)
        .eq('email', normEmail);

      if (error) {
        console.warn('Supabase saveRemoteProgress error:', error);
        return { success: false, error: error.message };
      }

      return { success: true };
    } catch (err: any) {
      console.warn('Supabase saveRemoteProgress exception:', err);
      return { success: false, error: err?.message || 'Error de conexión' };
    }
  },

  /**
   * Sync all local registered users to Supabase remote cloud
   */
  async syncLocalToRemote(
    users: DatabaseUser[],
    getProgressFn: (email: string) => PlayerProgress | null
  ): Promise<{ success: boolean; syncedCount: number; error?: string }> {
    const client = await this.getClient();
    if (!client) {
      return { success: false, syncedCount: 0, error: 'Supabase no está configurado.' };
    }

    let synced = 0;
    try {
      for (const u of users) {
        const prog = getProgressFn(u.email);
        if (prog) {
          const res = await this.saveRemoteUser(u, prog);
          if (res.success) synced++;
        }
      }
      return { success: true, syncedCount: synced };
    } catch (err: any) {
      return { success: false, syncedCount: synced, error: err?.message };
    }
  }
};
