import { useState } from 'react';
import { supabase } from '../lib/supabase';
import { Icon } from '../ui/Icon';
import { Btn, Field, IBtn } from '../ui/kit';
import { isNative } from '../lib/native';

type Mode = 'in' | 'up' | 'forgot' | 'confirm' | 'reset-sent';


/** Sign in, create an account, or reset a password. Email + password only. */
export function SignIn({ signedOut }: { signedOut?: boolean }) {
  // a shared invite link (…/signup or ?signup) opens straight on "Create your account"
  const [mode, setMode] = useState<Mode>(() => (/^\/(signup|join|invite)\b/.test(location.pathname) || new URLSearchParams(location.search).has('signup') ? 'up' : 'in'));
  const [resent, setResent] = useState(false);
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [show, setShow] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const go = (m: Mode) => {
    setMode(m); setErr(''); setResent(false);
    // keep the address bar honest, so a refresh (or a copied link) lands on the same screen
    try { history.replaceState(null, '', m === 'up' ? '/signup' : '/'); } catch { /* ignore */ }
  };
  const resend = async () => {
    setBusy(true);
    const { error } = await supabase.auth.resend({ type: 'signup', email: email.trim(), options: { emailRedirectTo: location.origin + '/my-day' } });
    setBusy(false);
    if (error) setErr(friendly(error.message)); else setResent(true);
  };
  const friendly = (m: string) => {
    const s = m.toLowerCase();
    if (s.includes('invalid login') || s.includes('invalid credentials')) return 'That email and password don’t match. Check them and try again.';
    if (s.includes('already registered') || s.includes('already been registered')) return 'There’s already an account with this email. Sign in instead.';
    if (s.includes('email not confirmed')) return 'Confirm your email first: open the link we sent you, then sign in.';
    if (s.includes('signups not allowed') || s.includes('signup is disabled')) return 'New accounts are switched off right now. Ask the person who invited you.';
    if (s.includes('password should be')) return 'Use at least 8 characters for your password.';
    if (s.includes('rate limit')) return 'Too many tries. Wait a minute and try again.';
    return m;
  };
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy) return;
    setBusy(true); setErr('');
    try {
      if (mode === 'in') {
        const { error } = await supabase.auth.signInWithPassword({ email: email.trim(), password });
        if (error) setErr(friendly(error.message));
      } else if (mode === 'up') {
        if (password.length < 8) { setErr('Use at least 8 characters for your password.'); return; }
        const { data, error } = await supabase.auth.signUp({ email: email.trim(), password, options: { data: { name: name.trim() }, emailRedirectTo: location.origin + '/my-day' } });
        if (error) setErr(friendly(error.message));
        else if (!data.session) go('confirm'); // email confirmation is on: the app opens after they click the link
      } else if (mode === 'forgot') {
        const { error } = await supabase.auth.resetPasswordForEmail(email.trim(), { redirectTo: location.origin + '/my-day' });
        if (error) setErr(friendly(error.message)); else go('reset-sent');
      }
    } finally { setBusy(false); }
  };
  const canSubmit = mode === 'forgot' ? !!email.trim() : mode === 'up' ? !!(name.trim() && email.trim() && password) : !!(email.trim() && password);
  const title = { in: 'Welcome back', up: 'Create your account', forgot: 'Reset your password', confirm: 'Check your email', 'reset-sent': 'Check your email' }[mode];
  const sub = {
    in: 'Get better at knowing how long work takes.',
    up: 'Free, and it takes a minute. Your tasks stay private to you.',
    forgot: 'We’ll email you a link to set a new one.',
    confirm: `We sent a link to ${email || 'your email'}. Open it on this device to finish signing up.`,
    'reset-sent': `If there’s an account for ${email || 'that email'}, a reset link is on its way. Open it on this device.`,
  }[mode];

  return (
    <div className="signin">
      <main className="signin-col">
        <header className="signin-head">
          <span className="brand-logo signin-logo"><Icon name="timer" size={30} /></span>
          <span className="t-tl signin-name">Ontrack</span>
        </header>
        <form className="signin-card" onSubmit={submit} noValidate>
          <div className="signin-titles"><h1 className="t-hm">{title}</h1><p className="t-bm c-muted">{sub}</p></div>
          {signedOut && mode === 'in' && <div className="signin-note t-bm"><Icon name="checkCircle" size={20} />You signed out. Your data stays saved.</div>}

          {(mode === 'confirm' || mode === 'reset-sent') ? (
            <>
              <div className="signin-mail"><Icon name="mail" size={40} /></div>
              {mode === 'confirm' && <span className="t-bs c-muted" style={{ textAlign: 'center' }}>Nothing after a few minutes? Check spam, or send it again.</span>}
              {err && <div className="signin-err t-bs" role="alert"><Icon name="warn" size={18} />{err}</div>}
              {mode === 'confirm' && <Btn kind="outlined" disabled={busy || resent} onClick={resend}>{resent ? 'Sent again' : busy ? 'Sending…' : 'Send the link again'}</Btn>}
              <Btn big kind="tonal" onClick={() => go('in')}>Back to sign in</Btn>
            </>
          ) : (
            <>
              <div className="signin-fields">
                {mode === 'up' && <Field label="Your name" name="name" autoComplete="name" value={name} onChange={setName} placeholder="What should we call you?" autoFocus bg="var(--signin-card)" />}
                <Field label="Email" type="email" name="email" autoComplete={mode === 'up' ? 'email' : 'username'} value={email} onChange={setEmail} placeholder="you@example.com" autoFocus={mode !== 'up'} bg="var(--signin-card)" error={!!err} />
                {mode !== 'forgot' && (
                  <Field label="Password" type={show ? 'text' : 'password'} name="password" autoComplete={mode === 'up' ? 'new-password' : 'current-password'} value={password} onChange={setPassword} bg="var(--signin-card)" error={!!err}
                    placeholder={mode === 'up' ? 'At least 8 characters' : undefined}
                    trail={<IBtn sm icon={show ? 'eyeOff' : 'eye'} label={show ? 'Hide password' : 'Show password'} onClick={() => setShow(!show)} />} />
                )}
                {mode === 'in' && <button type="button" className="link-btn signin-forgot" onClick={() => go('forgot')}>Forgot password?</button>}
                {mode === 'up' && password && <PasswordMeter pw={password} />}
              </div>
              {err && <div className="signin-err t-bs" role="alert"><Icon name="warn" size={18} />{err}</div>}
              <Btn type="submit" big className="signin-go" disabled={busy || !canSubmit}>
                {busy ? 'One moment…' : mode === 'in' ? 'Sign in' : mode === 'up' ? 'Create account' : 'Send reset link'}
              </Btn>
              {mode === 'forgot' && <button type="button" className="link-btn" style={{ alignSelf: 'center' }} onClick={() => go('in')}>Back to sign in</button>}
            </>
          )}
        </form>
        <div className="signin-switch t-bm">
          {mode === 'up' ? <>Already have an account? <button type="button" className="link-btn" onClick={() => go('in')}>Sign in</button></>
            : <>New to Ontrack? <button type="button" className="link-btn" onClick={() => go('up')}>Create an account</button></>}
        </div>
        {!isNative && !/OntrackDesktop/.test(navigator.userAgent) && <GetTheApp />}
      </main>
    </div>
  );
}

/** the apps, always the newest build (GitHub "latest" for Android; the desktop release is replaced in place) */
const APK = 'https://github.com/igobyharshy/Daylio-for-Work/releases/latest/download/Ontrack.apk';
const DESKTOP = 'https://github.com/igobyharshy/Daylio-for-Work/releases/download/desktop/';
function GetTheApp() {
  return (
    <section className="signin-apps" aria-label="Get the app">
      <span className="t-ls c-muted signin-apps-t">Get the app</span>
      <div className="signin-apps-row">
        <a className="signin-app state" href={APK} rel="noopener">
          <Icon name="android" size={24} /><span className="col"><span className="t-ls">Android</span><span className="t-bs c-muted">Latest APK</span></span><Icon name="download" size={20} className="c-muted" />
        </a>
        <a className="signin-app state" href={DESKTOP + 'Ontrack-Setup.exe'} rel="noopener">
          <Icon name="windows" size={24} /><span className="col"><span className="t-ls">Windows</span><span className="t-bs c-muted">Latest installer</span></span><Icon name="download" size={20} className="c-muted" />
        </a>
      </div>
      <span className="t-bs c-muted">Also for <a className="link-btn" href={DESKTOP + 'Ontrack.dmg'} rel="noopener">Mac</a> and <a className="link-btn" href={DESKTOP + 'Ontrack.AppImage'} rel="noopener">Linux</a>. Same account, always in sync.</span>
    </section>
  );
}

/** a quick, honest strength hint while choosing a password */
function PasswordMeter({ pw }: { pw: string }) {
  const kinds = [/[a-z]/, /[A-Z]/, /\d/, /[^\w\s]/].filter(r => r.test(pw)).length;
  const score = pw.length < 8 ? 0 : pw.length >= 14 || (pw.length >= 10 && kinds >= 3) ? 3 : kinds >= 2 ? 2 : 1;
  const label = ['Too short (8+ characters)', 'Okay', 'Good', 'Strong'][score];
  return (
    <div className="pw-meter" aria-live="polite">
      <div className="pw-bars">{[1, 2, 3].map(i => <i key={i} className={i <= score ? `on s${score}` : ''} />)}</div>
      <span className="t-bs c-muted">{label}</span>
    </div>
  );
}
