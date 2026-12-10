import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import Logo from '@/components/Logo';
import { AuthPasswordField, AuthPortalCard, AuthRememberField } from '@/components/AuthControls';
import { authErrorIsClosed, rejectClosedSession } from '@/lib/accountAccess';
import { authRemembered, readRememberedEmail, setAuthRemember, setRememberedEmail, storeLoginCredential, supabase } from '@/lib/supabase';
import { toast } from 'sonner';

const Login = () => {
  const navigate = useNavigate();
  const savedEmail = readRememberedEmail();
  const [email, setEmail] = useState(savedEmail);
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [rememberMe, setRememberMe] = useState(() => (savedEmail ? true : authRemembered()));
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState('');

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    setError('');
    setIsLoading(true);
    const previousRemember = authRemembered();

    try {
      setAuthRemember(rememberMe);
      const { data, error: signInError } = await supabase.auth.signInWithPassword({
        email: email.trim(),
        password,
      });

      if (signInError) {
        setAuthRemember(previousRemember);
        const closed = authErrorIsClosed(signInError.message);
        setError(closed ? 'Tento účet bol zrušený. Prihlásenie nie je možné.' : (signInError.message || 'Prihlasovanie zlyhalo. Skontrolujte svoje údaje.'));
        toast.error(closed ? 'Účet je zrušený' : 'Prihlasovanie zlyhalo');
        return;
      }

      setRememberedEmail(rememberMe ? email.trim() : null);
      if (data.user && await rejectClosedSession(data.user)) {
        setError('Tento účet bol zrušený. Prihlásenie nie je možné.');
        toast.error('Účet je zrušený');
        return;
      }
      if (data.user) {
        await storeLoginCredential(email, password);
        toast.success('Úspešne prihlásený');
        navigate('/sprava-29-vk');
      }
    } catch (err: unknown) {
      setAuthRemember(previousRemember);
      const message = err instanceof Error ? err.message : 'Nastala neočakávaná chyba';
      setError(message);
      toast.error('Chyba pri prihlasovaní');
    } finally {
      setIsLoading(false);
    }
  };

  return (
    <div className="auth-portal-screen">
      <div className="relative w-full max-w-md">
        <div className="mb-8 text-center">
          <Logo size="lg" />
          <h1 className="mb-2 mt-4 text-2xl font-bold">Admin Portal</h1>
          <p className="text-muted-foreground">Prihláste sa do systému</p>
        </div>

        <AuthPortalCard>
          <form method="post" autoComplete="on" onSubmit={handleSubmit} className="space-y-5 p-7 pt-8">
            {error && (
              <div className="rounded-xl border border-red-500/40 bg-red-500/10 p-4">
                <p className="text-sm text-red-300">{error}</p>
              </div>
            )}

            <label htmlFor="admin-email" className="block">
              <span className="mb-1.5 block text-[11px] font-medium uppercase tracking-wide text-muted-foreground">E-mail</span>
              <input
                id="admin-email"
                name="email"
                type="email"
                value={email}
                onChange={(event) => setEmail(event.target.value)}
                placeholder="vas@email.sk"
                autoComplete="username"
                required
                disabled={isLoading}
                className="auth-portal-input"
              />
            </label>

            <AuthPasswordField
              id="admin-password"
              label="Heslo"
              value={password}
              shown={showPassword}
              disabled={isLoading}
              autoComplete="current-password"
              showLabel="Zobraziť heslo"
              hideLabel="Skryť heslo"
              onChange={setPassword}
              onToggle={() => setShowPassword((current) => !current)}
            />

            <AuthRememberField
              checked={rememberMe}
              disabled={isLoading}
              label="Zapamätať si ma"
              onChange={setRememberMe}
            />

            <button type="submit" disabled={isLoading} className="auth-portal-submit">
              {isLoading ? 'Prihlasujem...' : 'Prihlásiť sa'}
            </button>
          </form>
        </AuthPortalCard>

        <p className="mt-6 text-center text-sm text-muted-foreground">
          Prístup len pre autorizovaných používateľov
        </p>
      </div>
    </div>
  );
};

export default Login;
