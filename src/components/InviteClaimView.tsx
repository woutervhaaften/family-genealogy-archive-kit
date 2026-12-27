import { useArchiveConfig } from '../utils/archiveConfig';
import React, { useEffect, useState } from 'react';
import {
  AlertCircle,
  ArrowLeft,
  ArrowRight,
  Check,
  KeyRound,
  Loader2,
  Mail,
  ShieldCheck,
  Sparkles,
} from 'lucide-react';
import { useLanguage } from '../utils/i18n';

interface InvitePreviewResponse {
  valid: boolean;
  googleEnabled?: boolean;
  reason?: string;
  error?: string;
}

interface InviteClaimViewProps {
  token: string;
}

export const InviteClaimView: React.FC<InviteClaimViewProps> = ({ token }) => {
  const { lang, setLang, t } = useLanguage();
  const { site } = useArchiveConfig();
  const [loading, setLoading] = useState(true);
  const [invite, setInvite] = useState<InvitePreviewResponse | null>(null);

  const [step, setStep] = useState<'email' | 'code'>('email');
  const [email, setEmail] = useState('');
  const [code, setCode] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [resending, setResending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    async function loadInvite() {
      setLoading(true);
      setError(null);
      try {
        const res = await fetch(`/api/invite/${encodeURIComponent(token)}`, {
          credentials: 'same-origin',
        });
        const json = (await res.json().catch(() => ({ valid: false }))) as InvitePreviewResponse;
        if (!cancelled) {
          setInvite(json);
        }
      } catch {
        if (!cancelled) {
          setInvite({ valid: false, reason: 'network' });
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    }
    loadInvite();
    return () => {
      cancelled = true;
    };
  }, [token]);

  const handleStartEmail = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = email.trim().toLowerCase();
    if (!cleaned || !cleaned.includes('@')) {
      setError(t('Vul een geldig e-mailadres in.', 'Please enter a valid email address.'));
      return;
    }
    setSubmitting(true);
    setError(null);
    setNotice(null);
    try {
      const res = await fetch(`/api/invite/${encodeURIComponent(token)}/start-email`, {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: cleaned }),
      });
      const json = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string };
      if (!res.ok || json.ok === false) {
        throw new Error(
          json.error ||
            t(
              'De inlogcode kon niet worden verstuurd. Controleer je e-mailadres of probeer het opnieuw.',
              'Could not send the sign-in code. Please check your email address and try again.',
            ),
        );
      }
      setEmail(cleaned);
      setStep('code');
      setNotice(
        t(
          `We hebben een 6-cijferige inlogcode gestuurd naar ${cleaned}.`,
          `We sent a 6-digit login code to ${cleaned}.`,
        ),
      );
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : t('Versturen mislukt.', 'Sending failed.'));
    } finally {
      setSubmitting(false);
    }
  };

  const handleResend = async () => {
    const cleaned = email.trim().toLowerCase();
    if (!cleaned) return;
    setResending(true);
    setError(null);
    setNotice(null);
    try {
      const res = await fetch(`/api/invite/${encodeURIComponent(token)}/start-email`, {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: cleaned }),
      });
      const json = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string };
      if (!res.ok || json.ok === false) {
        throw new Error(json.error || t('Opnieuw versturen mislukt.', 'Could not resend code.'));
      }
      setNotice(t('Nieuwe inlogcode verstuurd.', 'A new sign-in code has been sent.'));
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : t('Opnieuw versturen mislukt.', 'Resend failed.'));
    } finally {
      setResending(false);
    }
  };

  const handleVerifyCode = async (e: React.FormEvent) => {
    e.preventDefault();
    const digits = code.replace(/\s+/g, '');
    if (digits.length < 6) {
      setError(t('Vul de 6-cijferige code uit je e-mail in.', 'Enter the 6-digit code from your email.'));
      return;
    }
    setSubmitting(true);
    setError(null);
    try {
      const res = await fetch(`/api/invite/${encodeURIComponent(token)}/verify-email`, {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: email.trim().toLowerCase(), code: digits }),
      });
      const json = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string };
      if (!res.ok || !json.ok) {
        throw new Error(
          json.error ||
            t(
              'Deze code is ongeldig of verlopen. Controleer je e-mail of vraag een nieuwe code aan.',
              'That code is invalid or expired. Check your email or request a new code.',
            ),
        );
      }
      window.location.href = '/';
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : t('Verificatie mislukt.', 'Verification failed.'));
      setSubmitting(false);
    }
  };

  const invalidMessage = (reason?: string): { title: string; body: string } => {
    switch ((reason || '').toLowerCase()) {
      case 'claimed':
      case 'already_claimed':
        return {
          title: t('Uitnodiging al gebruikt', 'Invitation already used'),
          body: t(
            'Deze persoonlijke uitnodigingslink is al geactiveerd. Je kunt voortaan direct inloggen met je e-mailadres of Google-account.',
            'This personal invitation link has already been claimed. You can now sign in directly with your email address or Google account.',
          ),
        };
      case 'expired':
        return {
          title: t('Uitnodiging verlopen', 'Invitation expired'),
          body: t(
            'Deze persoonlijke uitnodigingslink is helaas verlopen. Vraag de beheerder om even een nieuwe link via WhatsApp te sturen.',
            'This personal invitation link has expired. Please ask the archive administrator for a fresh WhatsApp link.',
          ),
        };
      case 'revoked':
        return {
          title: t('Uitnodiging ingetrokken', 'Invitation revoked'),
          body: t(
            'Deze uitnodigingslink is niet meer actief. Neem contact op met de beheerder als je toegang wilt.',
            'This invitation link is no longer active. Please contact the archive administrator if you need access.',
          ),
        };
      default:
        return {
          title: t('Ongeldige uitnodigingslink', 'Invalid invitation link'),
          body: t(
            'We konden deze uitnodiging niet vinden. Controleer of je de volledige link hebt geopend, of vraag om een nieuwe uitnodiging.',
            'We could not find this invitation. Please check that you opened the full link, or ask for a new invitation.',
          ),
        };
    }
  };

  return (
    <div className="pedigree-dot-grid relative flex min-h-screen w-full flex-col items-center justify-center bg-[#F9F8F4] px-4 py-10 text-[#1C1A17]">
      {/* Subtle NL / EN Switcher */}
      <div className="fixed top-4 right-4 z-20">
        <div
          role="group"
          aria-label={t('Taalkeuze', 'Language')}
          className="pill-shadow inline-flex items-center rounded-full bg-white/95 p-0.5 text-[11px] font-semibold backdrop-blur-md"
        >
          <button
            type="button"
            onClick={() => setLang('nl')}
            aria-pressed={lang === 'nl'}
            className={`rounded-full px-2.5 py-1 transition ${
              lang === 'nl' ? 'bg-[#1C1A17] text-[#FAF9F5]' : 'text-[#6B665D] hover:text-[#1C1A17]'
            }`}
          >
            NL
          </button>
          <button
            type="button"
            onClick={() => setLang('en')}
            aria-pressed={lang === 'en'}
            className={`rounded-full px-2.5 py-1 transition ${
              lang === 'en' ? 'bg-[#1C1A17] text-[#FAF9F5]' : 'text-[#6B665D] hover:text-[#1C1A17]'
            }`}
          >
            EN
          </button>
        </div>
      </div>

      <div className="w-full max-w-md overflow-hidden rounded-3xl border border-[#E6E1D6] bg-white shadow-[0_24px_70px_rgba(28,25,20,0.09)]">
        {/* Top heritage band */}
        <div className="border-b border-[#EFEBE2] bg-gradient-to-b from-[#F5F1E8] to-white px-7 pt-8 pb-6 text-center">
          <div className="mx-auto mb-3.5 flex h-12 w-12 items-center justify-center rounded-full border border-[#DFD8CA] bg-white text-[#265D5A] shadow-xs">
            <Sparkles className="h-5 w-5" />
          </div>
          <p className="text-[11px] font-semibold tracking-[0.14em] text-[#7B7468] uppercase">
            {t('Privé-familiearchief', 'Private Family Archive')}
          </p>
          <p className="mt-0.5 font-serif-editorial text-sm text-[#5C5850] italic">
            {t(site.titleNl, site.titleEn)}
          </p>
        </div>

        <div className="px-7 py-7">
          {loading ? (
            <div className="flex flex-col items-center justify-center py-10 text-center text-xs text-[#7B756A]">
              <Loader2 className="mb-3 h-5 w-5 animate-spin text-[#265D5A]" />
              <span>{t('Persoonlijke uitnodiging controleren…', 'Verifying personal invitation…')}</span>
            </div>
          ) : !invite?.valid ? (
            <div className="space-y-4 py-2 text-center">
              <div className="mx-auto flex h-11 w-11 items-center justify-center rounded-full bg-[#FDF3F1] text-[#8A3A2B]">
                <AlertCircle className="h-5 w-5" />
              </div>
              <div>
                <h1 className="font-serif-editorial text-2xl text-[#1C1A17]">
                  {invalidMessage(invite?.reason).title}
                </h1>
                <p className="mt-2 text-xs leading-relaxed text-[#5C5850]">
                  {invalidMessage(invite?.reason).body}
                </p>
              </div>
              <a
                href="/login"
                className="inline-flex w-full items-center justify-center gap-2 rounded-full bg-[#1C1A17] px-5 py-3 text-xs font-medium text-[#FAF9F5] transition hover:bg-[#332F2A]"
              >
                {t('Naar inlogpagina', 'Go to sign-in page')}
                <ArrowRight className="h-3.5 w-3.5" />
              </a>
            </div>
          ) : (
            <div className="space-y-5">
              {/* Neutral Pre-Auth Welcome (zero PII revealed prior to sign-in) */}
              <div className="text-center">
                <h1 className="font-serif-editorial text-[28px] leading-tight text-[#1C1A17]">
                  {t('Welkom', 'Welcome')}
                </h1>
                <p className="mt-2 text-xs leading-relaxed text-[#5C5850]">
                  {t(
                    'Je bent persoonlijk uitgenodigd voor het familiearchief. Kies hieronder hoe je wilt inloggen — je toegang wordt automatisch geactiveerd.',
                    'You have been personally invited to the family archive. Choose how you would like to sign in below — your access will activate automatically.',
                  )}
                </p>
              </div>

              {error && (
                <div className="flex items-start gap-2 rounded-xl border border-[#F0D2CB] bg-[#FDF3F1] px-3.5 py-2.5 text-xs text-[#8A3A2B]">
                  <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
                  <span>{error}</span>
                </div>
              )}

              {notice && (
                <div className="flex items-start gap-2 rounded-xl border border-[#CFE2DC] bg-[#EFF7F4] px-3.5 py-2.5 text-xs text-[#245748]">
                  <Check className="mt-0.5 h-4 w-4 shrink-0" />
                  <span>{notice}</span>
                </div>
              )}

              {step === 'email' ? (
                <div className="space-y-4">
                  {invite.googleEnabled !== false && (
                    <>
                      <a
                        href={`/api/invite/${encodeURIComponent(token)}/google`}
                        className="flex w-full items-center justify-center gap-2.5 rounded-full border border-[#DDD8CE] bg-white px-4 py-3 text-xs font-semibold text-[#1C1A17] shadow-2xs transition hover:border-[#1C1A17] hover:bg-[#FAF9F5]"
                      >
                        <svg className="h-4 w-4 shrink-0" viewBox="0 0 24 24" aria-hidden="true">
                          <path
                            fill="#4285F4"
                            d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z"
                          />
                          <path
                            fill="#34A853"
                            d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z"
                          />
                          <path
                            fill="#FBBC05"
                            d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l2.85-2.22.81-.62z"
                          />
                          <path
                            fill="#EA4335"
                            d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z"
                          />
                        </svg>
                        <span>{t('Doorgaan met Google', 'Continue with Google')}</span>
                      </a>

                      <div className="relative flex items-center py-0.5">
                        <div className="flex-1 border-t border-[#ECE8DF]" />
                        <span className="px-3 text-[11px] text-[#8C867B]">
                          {t('of met e-mailcode', 'or with an email code')}
                        </span>
                        <div className="flex-1 border-t border-[#ECE8DF]" />
                      </div>
                    </>
                  )}

                  <form onSubmit={handleStartEmail} className="space-y-3">
                    <div>
                      <label
                        htmlFor="invite-email"
                        className="mb-1.5 block text-[11px] font-medium text-[#5C5850]"
                      >
                        {t('Jouw e-mailadres', 'Your email address')}
                      </label>
                      <div className="relative">
                        <Mail className="pointer-events-none absolute top-1/2 left-3.5 h-4 w-4 -translate-y-1/2 text-[#9A9488]" />
                        <input
                          id="invite-email"
                          type="email"
                          required
                          autoComplete="email"
                          value={email}
                          onChange={(e) => setEmail(e.target.value)}
                          placeholder={t('naam@voorbeeld.nl', 'name@example.com')}
                          className="w-full rounded-xl border border-[#DDD8CE] bg-[#FAF9F5] py-2.5 pr-3.5 pl-10 text-base text-[#1C1A17] transition placeholder:text-[#A39D91] focus:border-[#265D5A] focus:bg-white focus:outline-none sm:text-sm"
                        />
                      </div>
                    </div>
                    <button
                      type="submit"
                      disabled={submitting}
                      className="flex w-full items-center justify-center gap-2 rounded-full bg-[#265D5A] px-5 py-3 text-xs font-semibold text-white shadow-xs transition hover:bg-[#1E4C49] disabled:opacity-50"
                    >
                      {submitting ? (
                        <Loader2 className="h-4 w-4 animate-spin" />
                      ) : (
                        <Mail className="h-3.5 w-3.5" />
                      )}
                      <span>{t('Inloggen met e-mailcode', 'Sign in with email code')}</span>
                    </button>
                  </form>
                </div>
              ) : (
                <form onSubmit={handleVerifyCode} className="space-y-4">
                  <div>
                    <label
                      htmlFor="invite-code"
                      className="mb-1.5 block text-[11px] font-medium text-[#5C5850]"
                    >
                      {t('6-cijferige code uit je e-mail', '6-digit code from your email')}
                    </label>
                    <div className="relative">
                      <KeyRound className="pointer-events-none absolute top-1/2 left-3.5 h-4 w-4 -translate-y-1/2 text-[#9A9488]" />
                      <input
                        id="invite-code"
                        type="text"
                        inputMode="numeric"
                        autoComplete="one-time-code"
                        maxLength={8}
                        required
                        autoFocus
                        value={code}
                        onChange={(e) => setCode(e.target.value.replace(/[^\d\s]/g, ''))}
                        placeholder="123456"
                        className="w-full rounded-xl border border-[#DDD8CE] bg-[#FAF9F5] py-3 pr-4 pl-10 text-center font-mono text-lg tracking-[0.35em] text-[#1C1A17] transition placeholder:tracking-[0.2em] placeholder:text-[#B9B3A7] focus:border-[#265D5A] focus:bg-white focus:outline-none"
                      />
                    </div>
                  </div>

                  <button
                    type="submit"
                    disabled={submitting}
                    className="flex w-full items-center justify-center gap-2 rounded-full bg-[#1C1A17] px-5 py-3 text-xs font-semibold text-[#FAF9F5] transition hover:bg-[#332F2A] disabled:opacity-50"
                  >
                    {submitting ? (
                      <Loader2 className="h-4 w-4 animate-spin" />
                    ) : (
                      <ShieldCheck className="h-4 w-4" />
                    )}
                    <span>{t('Bevestigen & stamboom openen', 'Confirm & open family tree')}</span>
                  </button>

                  <div className="flex items-center justify-between pt-1 text-[11px]">
                    <button
                      type="button"
                      onClick={() => {
                        setStep('email');
                        setCode('');
                        setError(null);
                        setNotice(null);
                      }}
                      className="inline-flex items-center gap-1 text-[#6B665D] hover:text-[#1C1A17]"
                    >
                      <ArrowLeft className="h-3 w-3" />
                      {t('Ander e-mailadres', 'Different email')}
                    </button>
                    <button
                      type="button"
                      disabled={resending}
                      onClick={handleResend}
                      className="font-medium text-[#265D5A] hover:underline disabled:opacity-50"
                    >
                      {resending
                        ? t('Versturen…', 'Sending…')
                        : t('Code opnieuw sturen', 'Resend code')}
                    </button>
                  </div>
                </form>
              )}

              <p className="border-t border-[#F0ECE3] pt-4 text-center text-[11px] leading-relaxed text-[#8C867B]">
                {t(
                  'Persoonlijke eenmalige toegang — alleen gedeeld binnen de familie.',
                  'Personal single-use access — shared strictly within the family.',
                )}
              </p>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
