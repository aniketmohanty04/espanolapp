import React, { useState } from 'react';
import { Mail, Lock, Eye, EyeOff, User, ArrowRight, AlertCircle, CheckCircle2, ChevronDown, Globe2, LoaderCircle } from 'lucide-react';
import { useGame } from '../context/GameContext';
import { sanitizeEmail, sanitizePassword, sanitizeUsername } from '../utils/securitySanitizer';

import './auth.css';

interface AuthScreenProps {
  mode: 'login' | 'register';
  onSwitchMode: (newMode: 'login' | 'register') => void;
}

export const AuthScreen: React.FC<AuthScreenProps> = ({
  mode,
  onSwitchMode
}) => {
  const { loginUser, registerUser } = useGame();

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [name, setName] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (loading) return;
    setError(null);
    setSuccessMsg(null);
    setLoading(true);

    try {
      // 1. Strict Input Sanitization & Format Validation
      const emailRes = sanitizeEmail(email);
      if (!emailRes.isValid) {
        setError(emailRes.error || 'Correo electrónico no válido.');
        setLoading(false);
        return;
      }

      const passRes = sanitizePassword(password, mode === 'login' ? 1 : 6, 128);
      if (!passRes.isValid) {
        setError(passRes.error || 'Contraseña no válida.');
        setLoading(false);
        return;
      }

      if (mode === 'login') {
        const res = await loginUser(emailRes.value, passRes.value);
        if (!res.success) {
          setError(res.error || 'Credenciales no válidas. Por favor, revisa tus datos.');
        } else {
          setSuccessMsg('¡Bienvenido de vuelta! Cargando tu progreso guardado...');
        }
      } else {
        const nameRes = sanitizeUsername(name, 50);
        if (!nameRes.isValid) {
          setError(nameRes.error || 'Nombre de usuario no válido.');
          setLoading(false);
          return;
        }

        const res = await registerUser(emailRes.value, passRes.value, nameRes.value);
        if (!res.success) {
          setError(res.error || 'No se pudo crear la cuenta.');
        } else {
          setSuccessMsg('¡Cuenta creada con éxito! Iniciando tu aventura...');
        }
      }
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Error en la autenticación.';
      setError(msg);
    } finally {
      setLoading(false);
    }
  };

  const [spanish, setSpanish] = useState(false);
  const login = mode === 'login';
  const t = (en: string, es: string) => spanish ? es : en;

  return (
    <main className="entry" lang={spanish ? 'es' : 'en'}>
      <picture className="entry-scene">
        <source media="(max-width: 840px) and (max-height: 720px)" srcSet="data:image/gif;base64,R0lGODlhAQABAAD/ACwAAAAAAQABAAACADs=" />
        <source media="(max-width: 840px)" srcSet="/game-art/entry-sevilla-wide.webp" />
        <img src="/game-art/entry-sevilla.webp" alt="" fetchPriority="high" width={800} height={1000} />
      </picture>
      <header className="entry-header">
        <div className="aventura-brand" translate="no">
          <img src="/favicon.svg" width="44" height="41" alt="" />
          Aventura Española
        </div>
        <label className="entry-language">
          <Globe2 size={17} />
          <span>{t('English', 'Español')}</span>
          <ChevronDown size={15} />
          <select aria-label={t('Form language', 'Idioma del formulario')}
            value={spanish ? 'es' : 'en'} onChange={e => setSpanish(e.target.value === 'es')}>
            <option value="en">English</option>
            <option value="es">Español</option>
          </select>
        </label>
      </header>

      <section className="entry-panel" aria-labelledby="entry-title">
        <h1 id="entry-title">
          {login ? t('Welcome back', '¡Hola de nuevo!') : t('Create account', 'Crea tu cuenta')}
        </h1>
        {error && <p role="alert" className="entry-message"><AlertCircle size={18} />{error}</p>}
        {successMsg && <p role="status" className="entry-message success"><CheckCircle2 size={18} />{successMsg}</p>}

        <form onSubmit={handleSubmit}>
          {!login && (
            <div>
              <label htmlFor="auth-register-name">{t('Display name', 'Nombre de usuario')}</label>
              <div className="entry-field">
                <User />
                <input id="auth-register-name" name="name" type="text" required autoComplete="name"
                  autoCorrect="off" spellCheck="false" value={name} onChange={e => setName(e.target.value)}
                  placeholder={t('Your name', 'Tu nombre')} />
              </div>
            </div>
          )}
          <div>
            <label htmlFor="auth-email">{t('Email address', 'Correo electrónico')}</label>
            <div className="entry-field">
              <Mail />
              <input id="auth-email" name="email" type="email" required autoComplete="email"
                value={email} onChange={e => setEmail(e.target.value)} placeholder={t('you@example.com', 'nombre@ejemplo.com')} />
            </div>
          </div>
          <div>
            <div className="entry-password">
              <label htmlFor="auth-password">{t('Password', 'Contraseña')}</label>
              {login && (
                <details onKeyDown={e => {
                  if (e.key === 'Escape') e.currentTarget.open = false;
                }} onBlur={e => { e.currentTarget.open = false; }}>
                  <summary>{t('Forgot password?', '¿Olvidaste tu contraseña?')}</summary>
                  <p>{t('Forgot password? Contact your administrator for assistance.', 'Si olvidaste tu contraseña, pide ayuda a tu administrador.')}</p>
                </details>
              )}
            </div>
            <div className="entry-field">
              <Lock />
              <input id="auth-password" name="password" type={showPassword ? 'text' : 'password'}
                required autoComplete={login ? 'current-password' : 'new-password'}
                value={password} onChange={e => setPassword(e.target.value)}
                placeholder={login ? t('Enter your password', 'Introduce tu contraseña') : t('At least 6 characters', 'Mínimo 6 caracteres')} />
              <button type="button" onClick={() => setShowPassword(!showPassword)}
                aria-label={showPassword ? t('Hide password', 'Ocultar contraseña') : t('Show password', 'Mostrar contraseña')}>
                {showPassword ? <EyeOff size={19} /> : <Eye size={19} />}
              </button>
            </div>
          </div>
          <button type="submit" disabled={loading} className="aventura-primary">
            {loading ? <><LoaderCircle size={20} className="animate-spin" />{t('Checking details…', 'Verificando datos…')}</>
              : <>{login ? t('Sign in', 'Iniciar sesión') : t('Create account', 'Crear cuenta')} <ArrowRight size={20} /></>}
          </button>
        </form>
        <p className="entry-switch">
          {login ? t('New here?', '¿Es tu primera vez?') : t('Already have an account?', '¿Ya tienes una cuenta?')}{' '}
          <button type="button" disabled={loading} onClick={() => {
            setPassword('');
            setShowPassword(false);
            setError(null);
            setSuccessMsg(null);
            onSwitchMode(login ? 'register' : 'login');
          }}>
            {login ? t('Create an account', 'Crea una cuenta') : t('Sign in', 'Inicia sesión')}
          </button>
        </p>
      </section>

      <nav className="entry-links" aria-label={t('Help and policies', 'Ayuda y políticas')}>
        <a href="/faq">{t('Help', 'Ayuda')}</a>
        <a href="/privacy">{t('Privacy', 'Privacidad')}</a>
        <a href="/terms">{t('Terms', 'Condiciones')}</a>
        <a href="/cookies">Cookies</a>
      </nav>
    </main>
  );
};
