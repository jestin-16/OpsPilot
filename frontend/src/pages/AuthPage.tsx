import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { errorMessage } from '../services/projectApi';
import { isAxiosError } from 'axios';
import { useLocation, useNavigate, Link } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import { api, LoginSchema, SignupSchema } from '../services/api';
import { PASSWORD_REQUIREMENTS, SignupRoleSchema } from '../lib/authValidation';
import {
  ChevronDown,
  Shield,
  CodeXml,
  Workflow,
  ArrowRight,
  AlertCircle,
  ArrowLeft,
  Eye,
  EyeOff,
  ArrowUpRight,
  LoaderCircle,
  Check,
  Sun,
  Moon,
} from 'lucide-react';
import { GoogleLogin, type CredentialResponse } from '@react-oauth/google';
import { OpsPilotMark } from '../components/OpsPilotLogo';
import { LoginWorkstation } from '../components/LoginWorkstation';
import { Strands } from '../components/Strands';
import { useOpsPilotTheme } from '../lib/theme';
import '../styles/auth.css';

// Mapped directly from OpsPilot's landing.css palette roles.
const STRAND_COLORS_LIGHT = [
  '#9e2922', // --negative
  '#943d0b', // --accent
  '#c9822b', // warm amber (--gold lightened for optical glow)
  '#fbf6ea', // warm paper core
  '#006b50', // --positive
  '#15579e', // --info
  '#142e4d', // deep slate blue
];

const STRAND_COLORS_DARK = [
  '#ff917e', // --negative
  '#ffb576', // --accent
  '#ffc65b', // --gold
  '#f6f3eb', // --ink warm core
  '#65d6a5', // --positive
  '#80baff', // --info
  '#1c3f7a', // deep cobalt
];

type Mode = 'login' | 'signup';
type FieldName = 'name' | 'email' | 'password' | 'confirm' | 'role';
type FieldErrors = Partial<Record<FieldName, string>>;

const fieldFromPath = (path: PropertyKey | undefined): FieldName | undefined => {
  if (path === 'confirmPassword') return 'confirm';
  return ['name', 'email', 'password', 'role'].includes(String(path)) ? path as FieldName : undefined;
};

const DEMO_ACCOUNTS = [
  { role: 'Admin', Icon: Shield, email: 'admin@opspilot.io' },
  { role: 'Developer', Icon: CodeXml, email: 'developer@opspilot.io' },
  { role: 'DevOps', Icon: Workflow, email: 'devops@opspilot.io' },
];

interface FieldProps {
  inputId: string;
  label: string;
  error?: string;
  children: React.ReactNode;
}

function Field({ inputId, label, error, children }: FieldProps) {
  return (
    <div className={`auth-field${error ? ' auth-field--invalid' : ''}`}>
      <label htmlFor={inputId} className="auth-field-label">{label}</label>
      <div className="auth-control">{children}</div>
      {error && <p id={`${inputId}-error`} className="auth-field-error" role="status">{error}</p>}
    </div>
  );
}

const RevealButton: React.FC<{ inputId: string; shown: boolean; onToggle: () => void }> = ({ inputId, shown, onToggle }) => (
  <button
    type="button"
    onClick={onToggle}
    aria-controls={inputId}
    aria-label={`${shown ? 'Hide' : 'Show'} ${inputId === 'signup-confirm' ? 'password confirmation' : 'password'}`}
    aria-pressed={shown}
    className="auth-password-toggle"
  >
    {shown ? <EyeOff size={18} /> : <Eye size={18} />}
  </button>
);

export const AuthPage: React.FC = () => {
  const location = useLocation();
  const navigate = useNavigate();
  const { login } = useAuth();
  const mode: Mode = location.pathname.startsWith('/signup') ? 'signup' : 'login';
  const [theme, setTheme] = useOpsPilotTheme();

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [name, setName] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [role, setRole] = useState('Developer');
  const [showPassword, setShowPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);
  const [error, setError] = useState('');
  const [errorTick, setErrorTick] = useState(0);
  const [loading, setLoading] = useState(false);
  const [editedFields, setEditedFields] = useState<Partial<Record<FieldName, boolean>>>({});
  const [serverFieldErrors, setServerFieldErrors] = useState<FieldErrors>({});

  // Google Login State
  const [showRoleSelection, setShowRoleSelection] = useState(false);
  const [pendingGoogleToken, setPendingGoogleToken] = useState<string | null>(null);
  const [selectedRole, setSelectedRole] = useState('Developer');
  const roleDialogRef = useRef<HTMLDialogElement>(null);
  const requestRef = useRef(0);
  const pendingRef = useRef(false);

  // A response from a previous mode or an unmounted page must not redirect the user.
  useEffect(() => () => {
    requestRef.current += 1;
    pendingRef.current = false;
  }, [mode]);

  useEffect(() => {
    const dialog = roleDialogRef.current;
    if (showRoleSelection) dialog?.showModal();
    else dialog?.close();
  }, [showRoleSelection]);

  const prevMode = useRef(mode);
  const loginPanelRef = useRef<HTMLDivElement>(null);
  const signupPanelRef = useRef<HTMLDivElement>(null);

  const panelsRef = useRef<HTMLDivElement>(null);
  const resizeAnimation = useRef<Animation | null>(null);
  useLayoutEffect(() => {
    const panels = panelsRef.current;
    const incoming = mode === 'login' ? loginPanelRef.current : signupPanelRef.current;
    const outgoing = mode === 'login' ? signupPanelRef.current : loginPanelRef.current;
    if (!panels || !incoming || !outgoing || prevMode.current === mode) return;

    // Reverse from the visible height if another switch interrupts this one.
    const from = resizeAnimation.current?.playState === 'running'
      ? panels.getBoundingClientRect().height
      : outgoing.offsetHeight;
    resizeAnimation.current?.cancel();
    const to = incoming.offsetHeight;
    if (from === to || !panels.animate || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    resizeAnimation.current = panels.animate(
      [{ height: `${from}px` }, { height: `${to}px` }],
      { duration: 340, easing: 'cubic-bezier(.22, .8, .25, 1)' },
    );
  }, [mode]);

  useLayoutEffect(() => {
    if (prevMode.current === mode) return;
    prevMode.current = mode;
    setError('');
    setEditedFields({});
    setServerFieldErrors({});
    setShowPassword(false);
    setShowConfirmPassword(false);
    setLoading(false);
    setShowRoleSelection(false);
    setPendingGoogleToken(null);
  }, [mode]);

  const cardRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (errorTick === 0) return;
    const card = cardRef.current;
    const animation = card && !window.matchMedia('(prefers-reduced-motion: reduce)').matches
      ? card.animate([{ transform: 'translateX(0)' }, { transform: 'translateX(-3px)' }, { transform: 'translateX(3px)' }, { transform: 'translateX(0)' }], { duration: 240, easing: 'ease-out' })
      : null;
    return () => { animation?.cancel(); };
  }, [errorTick]);

  const fail = (message: string) => {
    setError(message);
    setErrorTick((n) => n + 1);
  };

  const markFieldEdited = (field: FieldName) => {
    setEditedFields(current => current[field] ? current : { ...current, [field]: true });
  };

  const clearFieldError = (field: FieldName) => {
    setError('');
    setServerFieldErrors(current => {
      if (!current[field] && !(field === 'password' && current.confirm)) return current;
      return { ...current, [field]: undefined, ...(field === 'password' ? { confirm: undefined } : {}) };
    });
  };

  const startRequest = () => {
    if (pendingRef.current) return null;
    pendingRef.current = true;
    setError('');
    setServerFieldErrors({});
    setLoading(true);
    return ++requestRef.current;
  };

  const finishRequest = (request: number) => {
    if (request !== requestRef.current) return;
    pendingRef.current = false;
    setLoading(false);
  };

  const focusInvalid = (form: HTMLFormElement, field: PropertyKey | undefined) => {
    const input = form.elements.namedItem(String(field));
    if (input instanceof HTMLElement) input.focus();
  };

  const failRequest = (err: unknown, fallback: string) => {
    const message = errorMessage(err, fallback);
    const fields: FieldErrors = {};
    if (isAxiosError<{ fieldErrors?: Record<string, unknown> }>(err)) {
      const backendFields = err.response?.data?.fieldErrors;
      if (backendFields && typeof backendFields === 'object') {
        for (const [path, detail] of Object.entries(backendFields)) {
          const field = fieldFromPath(path);
          if (field && (mode === 'signup' || field === 'email' || field === 'password') && typeof detail === 'string') fields[field] = detail;
        }
      }
      if (err.response?.status === 429) {
        fail('Too many attempts. Please wait a moment and try again.');
        return;
      }
      if (!err.response) {
        fail('Unable to reach the server. Check your connection and try again.');
        return;
      }
    }
    if (mode === 'signup' && /email address is already in use/i.test(message)) fields.email = 'An account with this email already exists. Sign in instead.';
    if (Object.keys(fields).length) {
      setServerFieldErrors(fields);
      setEditedFields(current => ({ ...current, ...Object.fromEntries(Object.keys(fields).map(field => [field, true])) }));
      fail('Please check the highlighted fields.');
      const form = (mode === 'login' ? loginPanelRef : signupPanelRef).current?.querySelector('form');
      const field = (['name', 'email', 'password', 'confirm', 'role'] as const).find(key => fields[key]);
      if (form) focusInvalid(form, field === 'confirm' ? 'confirmPassword' : field);
      return;
    }
    fail(message);
  };

  const closeRoleSelection = () => {
    requestRef.current += 1;
    pendingRef.current = false;
    setLoading(false);
    setShowRoleSelection(false);
    setPendingGoogleToken(null);
    setError('');
  };

  const switchMode = (next: Mode) => {
    if (next !== mode) navigate(next === 'login' ? '/login' : '/signup');
  };

  const handleLogin = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (pendingRef.current) return;
    setError('');

    const validation = LoginSchema.safeParse({ email: email.trim(), password });
    if (!validation.success) {
      setEditedFields({ email: true, password: true });
      focusInvalid(e.currentTarget, validation.error.issues[0]?.path[0]);
      setError('');
      return;
    }

    const request = startRequest();
    if (request === null) return;
    try {
      const res = await api.login(validation.data);
      if (request !== requestRef.current) return;
      login(res);
      navigate('/monitoring');
    } catch (err) {
      if (request === requestRef.current) failRequest(err, 'Invalid email or password');
    } finally {
      finishRequest(request);
    }
  };

  const handleSignup = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (pendingRef.current) return;
    setError('');

    const validation = SignupSchema.safeParse({ name: name.trim(), email: email.trim(), password, confirmPassword, role });
    if (!validation.success) {
      setEditedFields({ name: true, email: true, password: true, confirm: true, role: true });
      focusInvalid(e.currentTarget, validation.error.issues[0]?.path[0]);
      setError('');
      return;
    }

    const request = startRequest();
    if (request === null) return;
    try {
      const { name: validName, email: validEmail, role: validRole } = validation.data;
      const res = await api.register({ name: validName, email: validEmail, password, role: validRole });
      if (request !== requestRef.current) return;
      navigate('/login', { state: { registrationComplete: true, email: res.email } });
    } catch (err) {
      if (request === requestRef.current) failRequest(err, 'Registration failed');
    } finally {
      finishRequest(request);
    }
  };

  const handleGoogleSuccess = async (credentialResponse: CredentialResponse) => {
    if (!credentialResponse.credential) return;
    const request = startRequest();
    if (request === null) return;
    try {
      const res = await api.googleLogin({ idToken: credentialResponse.credential });
      if (request !== requestRef.current) return;
      login(res);
      navigate('/monitoring');
    } catch (err) {
      if (request !== requestRef.current) return;
      const status = isAxiosError(err) ? err.response?.status : undefined;
      if (status === 428 || errorMessage(err, '').includes('Role is required')) {
        setPendingGoogleToken(credentialResponse.credential);
        setShowRoleSelection(true);
      } else {
        fail(errorMessage(err, 'Google login failed'));
      }
    } finally {
      finishRequest(request);
    }
  };

  const handleRoleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!pendingGoogleToken) return;
    const validation = SignupRoleSchema.safeParse(selectedRole);
    if (!validation.success) { fail(validation.error.issues[0].message); return; }
    const request = startRequest();
    if (request === null) return;
    try {
      const res = await api.googleLogin({ idToken: pendingGoogleToken, role: validation.data });
      if (request !== requestRef.current) return;
      login(res);
      navigate('/monitoring');
    } catch (err) {
      if (request === requestRef.current) fail(errorMessage(err, 'Registration failed'));
    } finally {
      finishRequest(request);
    }
  };

  const focusProps = (field: FieldName) => ({
    onBlur: () => {
      markFieldEdited(field);
    },
  });

  const fieldErrors: FieldErrors = { ...serverFieldErrors };
  if (Object.keys(editedFields).length) {
    const validation = mode === 'login'
      ? LoginSchema.safeParse({ email, password })
      : SignupSchema.safeParse({ name, email, password, confirmPassword, role });
    if (!validation.success) {
      for (const issue of validation.error.issues) {
        const field = fieldFromPath(issue.path[0]);
        if (field && editedFields[field] && !fieldErrors[field]) fieldErrors[field] = issue.message;
      }
    }
  }
  const emailCheck = editedFields.email && !fieldErrors.email && (
    <Check className="auth-email-check" size={18} aria-hidden="true" />
  );

  return (
    <div className="auth-root" data-theme={theme} data-mode={mode}>
      {/* Top Header Navigation matching LandingPage */}
      <header className="auth-top-nav">
        <div className="auth-nav-container">
          <button
            type="button"
            onClick={() => navigate('/')}
            className="auth-brand-home"
            aria-label="OpsPilot home"
          >
            <OpsPilotMark size={30} />
            <span>OpsPilot</span>
          </button>

          <div className="auth-nav-actions">
            <button
              type="button"
              className="auth-theme-toggle"
              onClick={() => setTheme(theme === 'dark' ? 'light' : 'dark')}
              aria-pressed={theme === 'light'}
              aria-label={`Switch to ${theme === 'dark' ? 'light' : 'dark'} mode`}
              title={`Switch to ${theme === 'dark' ? 'light' : 'dark'} mode`}
            >
              {theme === 'dark' ? <Sun size={15} aria-hidden="true" /> : <Moon size={15} aria-hidden="true" />}
            </button>
            <Link to="/" className="auth-nav-link" aria-label="Back to platform">
              <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
              <span className="hidden sm:inline">Platform</span>
            </Link>
            <button
              type="button"
              onClick={() => switchMode(mode === 'login' ? 'signup' : 'login')}
              className="auth-mode-pill"
            >
              <span>{mode === 'login' ? 'Get Started Free' : 'Sign In'}</span>
              <ArrowUpRight className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          </div>
        </div>
      </header>

      {/* Main Authentication Stage */}
      <main className="auth-stage">
        <div className="auth-stage-container">
          {mode === 'login' ? (
            <div className="auth-brand-visual" aria-hidden="true">
              <LoginWorkstation state={loading ? 'busy' : error ? 'error' : 'idle'} />
            </div>
          ) : (
            <div className="auth-brand-col">
              <div className="auth-brand-top">
                <p className="auth-eyebrow">
                  <span className="auth-badge-dot" aria-hidden="true" />
                  <span>Platform Registration</span>
                </p>
                <h1 className="auth-brand-title">
                  <span>Your team.</span>
                  <span className="auth-brand-title-muted">In sync.</span>
                </h1>
              </div>
              <div className="auth-brand-visual" aria-hidden="true">
                <div className="auth-brand-globe">
                  <Strands
                    className="auth-brand-strands"
                    colors={theme === 'light' ? STRAND_COLORS_LIGHT : STRAND_COLORS_DARK}
                    lightMode={theme === 'light'}
                    speed={0.85}
                    energy={0.65}
                    intensity={theme === 'light' ? 1.06 : 1}
                    saturation={theme === 'light' ? 0.95 : 0.98}
                    glow={theme === 'light' ? 0.82 : 0.92}
                    rim={theme === 'light' ? 0.9 : 1.08}
                    dispersion={theme === 'light' ? 0.65 : 0.9}
                    glassSize={1.06}
                    listening={loading}
                  />
                </div>
              </div>
            </div>
          )}

          <div className="auth-form-col">
            <div ref={cardRef} className="auth-form-stage">
              {mode === 'login' && location.state?.registrationComplete && !error && (
                <div role="status" className="auth-notice auth-notice--success">
                  Account created. Sign in to continue.
                </div>
              )}
              {error && !showRoleSelection && (
                <div
                  role="alert"
                  className="auth-notice auth-notice--error"
                >
                  <AlertCircle className="h-4 w-4 shrink-0" />
                  <span>{error}</span>
                </div>
              )}

              <div ref={panelsRef} className="auth-panels">
                {/* Login Form */}
                <div
                  ref={loginPanelRef}
                  data-active={mode === 'login'}
                  inert={mode !== 'login'}
                  aria-hidden={mode !== 'login'}
                  className="auth-panel auth-panel--login"
                >
                  <p className="auth-eyebrow">
                    <span className="auth-badge-dot" aria-hidden="true" />
                    <span>Platform Access</span>
                  </p>
                  <h1 className="auth-form-title">Sign in to OpsPilot</h1>
                  <p className="auth-form-description">Welcome back. Pick up where you left off.</p>
                  <form onSubmit={handleLogin} noValidate aria-busy={loading} className="auth-fields">
                    <div className="auth-inputs">
                      <Field error={mode === 'login' ? fieldErrors.email : undefined} inputId="email-login" label="Work email">
                        <input
                          id="email-login"
                          name="email"
                          autoComplete="username"
                          autoCapitalize="none"
                          spellCheck={false}
                          inputMode="email"
                          type="email"
                          placeholder="you@company.com"
                          value={email}
                          onChange={(e) => { setEmail(e.target.value); clearFieldError('email'); }}
                          {...focusProps('email')}
                          aria-invalid={Boolean(mode === 'login' && fieldErrors.email)}
                          aria-describedby={mode === 'login' && fieldErrors.email ? 'email-login-error' : undefined}
                          required
                        />
                        {emailCheck}
                      </Field>

                      <Field error={mode === 'login' ? fieldErrors.password : undefined} inputId="password-login" label="Password">
                        <input
                          id="password-login"
                          name="password"
                          autoComplete="current-password"
                          type={showPassword ? 'text' : 'password'}
                          placeholder="Enter password"
                          value={password}
                          onChange={(e) => { setPassword(e.target.value); clearFieldError('password'); }}
                          {...focusProps('password')}
                          aria-invalid={Boolean(mode === 'login' && fieldErrors.password)}
                          aria-describedby={mode === 'login' && fieldErrors.password ? 'password-login-error' : undefined}
                          required
                        />
                        <RevealButton
                          inputId="password-login"
                          shown={showPassword}
                          onToggle={() => setShowPassword(!showPassword)}
                        />
                      </Field>
                    </div>
                    <button
                      type="submit"
                      disabled={loading}
                      className="auth-submit-btn"
                    >
                      <span>{loading ? 'Authenticating...' : 'Sign In'}</span>
                      {loading ? <LoaderCircle className="auth-loading-icon h-4 w-4" aria-hidden="true" /> : <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />}
                    </button>
                  </form>
                </div>

                {/* Signup Form */}
                <div
                  ref={signupPanelRef}
                  data-active={mode === 'signup'}
                  inert={mode !== 'signup'}
                  aria-hidden={mode !== 'signup'}
                  className="auth-panel auth-panel--signup"
                >
                  <h2 className="auth-form-title">Create your account</h2>
                  <p className="auth-form-description">Your workspace starts here.</p>
                  <form onSubmit={handleSignup} noValidate aria-busy={loading} className="auth-fields">
                    <div className="auth-inputs">
                      <Field error={fieldErrors.name} inputId="signup-name" label="Full name">
                        <input
                          id="signup-name"
                          name="name"
                          autoComplete="name"
                          type="text"
                          placeholder="Alex Morgan"
                          value={name}
                          onChange={(e) => { setName(e.target.value); clearFieldError('name'); }}
                          {...focusProps('name')}
                          aria-invalid={Boolean(fieldErrors.name)}
                          aria-describedby={fieldErrors.name ? 'signup-name-error' : undefined}
                          required
                        />
                      </Field>

                      <Field error={mode === 'signup' ? fieldErrors.email : undefined} inputId="email-signup" label="Work email">
                        <input
                          id="email-signup"
                          name="email"
                          autoComplete="email"
                          autoCapitalize="none"
                          spellCheck={false}
                          inputMode="email"
                          type="email"
                          placeholder="you@company.com"
                          value={email}
                          onChange={(e) => { setEmail(e.target.value); clearFieldError('email'); }}
                          {...focusProps('email')}
                          aria-invalid={Boolean(mode === 'signup' && fieldErrors.email)}
                          aria-describedby={mode === 'signup' && fieldErrors.email ? 'email-signup-error' : undefined}
                          required
                        />
                        {emailCheck}
                      </Field>

                      <div className="auth-password-pair">
                        <Field error={mode === 'signup' ? fieldErrors.password : undefined} inputId="password-signup" label="Password">
                          <input
                            id="password-signup"
                            name="password"
                            autoComplete="new-password"
                            type={showPassword ? 'text' : 'password'}
                            placeholder="8+ characters"
                            value={password}
                            onChange={(e) => { setPassword(e.target.value); clearFieldError('password'); }}
                            {...focusProps('password')}
                            aria-invalid={Boolean(mode === 'signup' && fieldErrors.password)}
                            aria-describedby={fieldErrors.password ? 'signup-password-hint password-signup-error' : 'signup-password-hint'}
                            required
                          />
                          <RevealButton
                            inputId="password-signup"
                            shown={showPassword}
                            onToggle={() => setShowPassword(!showPassword)}
                          />
                        </Field>
                        <ul id="signup-password-hint" className="auth-password-requirements" aria-label="Password requirements">
                          {PASSWORD_REQUIREMENTS.map(({ label, test }) => {
                            const met = test(password);
                            return <li key={label} data-met={met}><Check className="h-3.5 w-3.5" aria-hidden="true" /><span className="sr-only">{met ? 'Met: ' : 'Needed: '}</span>{label}</li>;
                          })}
                        </ul>
                        <Field error={fieldErrors.confirm} inputId="signup-confirm" label="Confirm password">
                          <input
                            id="signup-confirm"
                            name="confirmPassword"
                            autoComplete="new-password"
                            type={showConfirmPassword ? 'text' : 'password'}
                            placeholder="Repeat password"
                            aria-label="Confirm password"
                            value={confirmPassword}
                            onChange={(e) => { setConfirmPassword(e.target.value); clearFieldError('confirm'); }}
                            {...focusProps('confirm')}
                            aria-invalid={Boolean(fieldErrors.confirm)}
                            aria-describedby={fieldErrors.confirm ? 'signup-confirm-error' : undefined}
                            required
                          />
                          <RevealButton
                            inputId="signup-confirm"
                            shown={showConfirmPassword}
                            onToggle={() => setShowConfirmPassword(!showConfirmPassword)}
                          />
                        </Field>
                      </div>

                      <Field inputId="signup-role" label="Workspace role" error={fieldErrors.role}>
                        <select
                          id="signup-role"
                          name="role"
                          aria-label="Workspace role"
                          value={role}
                          onChange={(e) => { setRole(e.target.value); clearFieldError('role'); }}
                          {...focusProps('role')}
                          aria-invalid={Boolean(fieldErrors.role)}
                          aria-describedby={fieldErrors.role ? 'signup-role-error' : undefined}
                        >
                          <option value="Developer">Developer</option>
                          <option value="DevOps">DevOps</option>
                        </select>
                        <ChevronDown className="auth-field-chevron" size={18} aria-hidden="true" />
                      </Field>
                    </div>
                    <button
                      type="submit"
                      disabled={loading}
                      className="auth-submit-btn"
                    >
                      <span>{loading ? 'Creating...' : 'Create Account'}</span>
                      {loading ? <LoaderCircle className="auth-loading-icon h-4 w-4" aria-hidden="true" /> : <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />}
                    </button>
                  </form>
                </div>
              </div>

              <div className="auth-divider">or</div>
              <div data-testid="google-login" className="auth-google-login" inert={loading}>
                <GoogleLogin
                  onSuccess={handleGoogleSuccess}
                  onError={() => fail('Google Authentication failed')}
                  theme={theme === 'dark' ? 'filled_black' : 'outline'}
                  shape="pill"
                  size="large"
                  logo_alignment="center"
                  text="continue_with"
                />
              </div>
              <p className="auth-inline-switch">
                {mode === 'login'
                  ? <>New to OpsPilot? <Link to="/signup">Register</Link></>
                  : <>Already registered? <Link to="/login">Sign in</Link></>}
              </p>
            </div>
          </div>

          {mode === 'login' && (
            <div className="auth-demo-access" role="group" aria-labelledby="demo-label">
              <span id="demo-label" className="auth-demo-label">Try a demo</span>
              <div className="auth-demo-options">
                {DEMO_ACCOUNTS.map((acc) => (
                  <button
                    key={acc.role}
                    type="button"
                    disabled={loading}
                    onClick={() => {
                      setEmail(acc.email);
                      setPassword('Password123!');
                      setError('');
                      setEditedFields({});
                      setServerFieldErrors({});
                      loginPanelRef.current?.querySelector<HTMLButtonElement>('button[type="submit"]')?.focus();
                    }}
                    className="auth-demo-pill"
                  >
                    <acc.Icon size={14} aria-hidden="true" />
                    {acc.role}
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>
      </main>

      <footer className="auth-bottom-band">
        <div className="auth-bottom-inner">
          <span className="auth-footer-signature">
            <OpsPilotMark size={20} />
            One workspace. Your entire workflow.
          </span>
          <nav className="auth-bottom-links" aria-label="Explore OpsPilot">
            <Link to="/#architecture">How it works</Link>
            <Link to="/#platform">Platform</Link>
            <Link to="/#observability">Observability</Link>
          </nav>
        </div>
      </footer>

      {/* Role Selection Modal for Google Login */}
      {createPortal(
        <dialog ref={roleDialogRef} className="auth-role-dialog" data-theme={theme} aria-labelledby="role-selection-title" onCancel={closeRoleSelection}>
          <h3 id="role-selection-title" className="text-base font-medium tracking-tight">
            Select your role
          </h3>
          <p className="mt-1.5 text-sm auth-form-description">
            Please choose a workspace role to finalize your Google registration.
          </p>
          {error && showRoleSelection && <p role="alert" className="auth-field-error mt-3">{error}</p>}
          <form onSubmit={handleRoleSubmit} className="mt-4 space-y-4">
            <div className="auth-inputs">
              <Field inputId="google-role" label="Workspace role">
                <select
                  id="google-role"
                  value={selectedRole}
                  onChange={(e) => setSelectedRole(e.target.value)}
                >
                  <option value="Developer">Developer</option>
                  <option value="DevOps">DevOps</option>
                </select>
                <ChevronDown className="auth-field-chevron" size={18} aria-hidden="true" />
              </Field>
            </div>
            <button type="submit" disabled={loading} className="auth-submit-btn cursor-pointer">
              <span>{loading ? 'Saving...' : 'Complete Sign Up'}</span>
            </button>
            <button type="button" onClick={closeRoleSelection} className="auth-dialog-cancel">Cancel</button>
          </form>
        </dialog>,
        document.body
      )}
    </div>
  );
};
