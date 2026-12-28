import { useTranslation } from 'react-i18next';
import { userError } from "../../lib/userError.js";
import { useState, useEffect, useRef } from 'react';
import PhoneInput, { isValidPhoneNumber } from 'react-phone-number-input';
import 'react-phone-number-input/style.css';
import { supabase } from '../../supabaseClient.js';
import { API_BASE } from '../../config.js';
import AccountSuggestions from './AccountSuggestions.jsx';
import { rememberAccount, savePasswordCredential } from '../../lib/knownAccounts.js';
import { waitForSecondKey } from '../../lib/mfa.js';
import {
  isBiometricAvailable,
  hasBiometric,
  enableBiometric,
} from '../../lib/biometric.js';

const RESEND_DELAY = 30;
const LEGAL_VERSION = '2026-10-01';
const OK_KEY = 'baaro_bio_ok';
const FRESH_KEY = 'baaro_bio_fresh';

function guessDefaultCountry() {
  try {
    const locale = navigator.language || navigator.languages?.[0] || '';
    const region = locale.split('-')[1];
    if (region && region.length === 2) return region.toUpperCase();
  } catch (e) {}
  return 'ML';
}

function normalizePhone(value) {
  if (!value) return '';
  const normalized = String(value).replace(/[^\d+]/g, '');
  const digits = normalized.replace(/(?!^)\+/g, '');
  return digits.startsWith('+') ? digits : '+' + digits;
}

// Transforme un numéro de téléphone en e-mail technique pour Supabase
function phoneToEmail(phone) {
  const cleanPhone = phone.replace(/[^\d]/g, '');
  return `phone_${cleanPhone}@baaro.app`;
}

function buildFallbackHandle(user_id) {
  const cleanId = String(user_id).replace(/-/g, '').slice(0, 12);
  return `@user_${cleanId}`;
}

function setFresh() {
  try { sessionStorage.setItem(FRESH_KEY, '1'); } catch {}
}
function clearFresh() {
  try { sessionStorage.removeItem(FRESH_KEY); } catch {}
}

// Enregistre l'acceptation des documents légaux sans jamais bloquer la connexion
async function recordConsents() {
  for (const type of ['terms', 'privacy', 'community']) {
    try {
      await supabase.rpc('record_legal_consent', {
        p_document_type: type,
        p_version: LEGAL_VERSION,
      });
    } catch (e) {
      console.error('[BAARO] Consentement ' + type + ':', e);
    }
  }
}

// Vérifie si un compte existe pour ce numéro, même quand on est déconnecté
// (la fonction SQL "security definer" contourne la RLS de la table profiles)
// Passe par /api/social (limitée par IP) : la fonction SQL n'est plus publique.
async function phoneAccountExists(normalizedPhone) {
  try {
    const origin = String(API_BASE || '').replace(/\/$/, '');
    const response = await fetch(`${origin}/api/social`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'phone_account_exists', phone: normalizedPhone }),
    });

    if (response.status === 429) {
      throw new Error('Trop de tentatives. Réessaie dans quelques minutes.');
    }

    const result = await response.json().catch(() => ({}));
    if (response.ok && typeof result.exists === 'boolean') return result.exists;
    console.warn('[BAARO] phone_account_exists indisponible :', response.status);
  } catch (error) {
    if (String(error?.message || '').startsWith('Trop de tentatives')) throw error;
    console.warn('[BAARO] phone_account_exists indisponible :', error);
  }
  throw new Error('Vérification du numéro indisponible. Réessaie dans un instant.');
}

export default function PhoneAuth({ onAuthSuccess }) {
  const { t } = useTranslation();
  const [legalAccepted, setLegalAccepted] = useState(false);
  // Étapes : 'phone', 'login_password', 'register_password', 'otp_verify'
  const [step, setStep] = useState('phone');
  const [phone, setPhone] = useState('');
  const [password, setPassword] = useState('');
  const [defaultCountry] = useState(guessDefaultCountry);
  const [otp, setOtp] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [resendCooldown, setResendCooldown] = useState(0);
  const [timeLeft, setTimeLeft] = useState(300);
  const [isRecovery, setIsRecovery] = useState(false);
  const [otpVerifiedUserId, setOtpVerifiedUserId] = useState('');

  // Empreinte (web uniquement) : un choix, désactivé par défaut
  const [bioAvailable, setBioAvailable] = useState(false);
  const [wantBio, setWantBio] = useState(false);

  const timerRef = useRef(null);
  const expiryTimerRef = useRef(null);
  const otpInputRef = useRef(null);

  function stopAuthTimers() {
    if (timerRef.current) clearInterval(timerRef.current);
    if (expiryTimerRef.current) clearInterval(expiryTimerRef.current);
    timerRef.current = null;
    expiryTimerRef.current = null;
  }

  useEffect(() => {
    isBiometricAvailable().then(setBioAvailable);
  }, []);

  useEffect(() => {
    return () => {
      stopAuthTimers();
    };
  }, []);

  // Auto-focus sur l'input OTP
  useEffect(() => {
    if (step === 'otp_verify') {
      setTimeout(() => {
        if (otpInputRef.current) otpInputRef.current.focus();
      }, 100);
    }
  }, [step]);

  function startCooldown() {
    if (timerRef.current) clearInterval(timerRef.current);
    setResendCooldown(RESEND_DELAY);
    timerRef.current = setInterval(() => {
      setResendCooldown((seconds) => {
        if (seconds <= 1) {
          clearInterval(timerRef.current);
          timerRef.current = null;
          return 0;
        }
        return seconds - 1;
      });
    }, 1000);
  }

  function startExpiryTimer() {
    if (expiryTimerRef.current) clearInterval(expiryTimerRef.current);
    setTimeLeft(300);
    expiryTimerRef.current = setInterval(() => {
      setTimeLeft((prev) => {
        if (prev === 60) setError('⚠️ Le code expire dans moins d\'une minute');
        if (prev <= 1) {
          clearInterval(expiryTimerRef.current);
          setError(t('phone.e_expired', "Code expiré. Veuillez en demander un nouveau."));
          return 0;
        }
        return prev - 1;
      });
    }, 1000);
  }

  async function ensureProfile(user) {
    if (!user?.id) return;

    const user_id = user.id;
    const normalizedPhone = normalizePhone(phone);

    try {
      const { data: existingProfile, error: selectError } = await supabase
        .from('profiles')
        .select('id, display_name, handle, flag')
        .eq('id', user_id)
        .maybeSingle();

      if (selectError) throw selectError;

      if (existingProfile) {
        const updates = {};

        if (!existingProfile.display_name) {
          updates.display_name = normalizedPhone || 'Membre BAARO';
        }
        if (!existingProfile.handle) {
          updates.handle = buildFallbackHandle(user_id);
        }
        if (!existingProfile.flag) {
          updates.flag = '🌍';
        }

        if (Object.keys(updates).length > 0) {
          updates.updated_at = new Date().toISOString();

          const { error: updateError } = await supabase
            .from('profiles')
            .update(updates)
            .eq('id', user_id);

          if (updateError) throw updateError;
        }

        const { error: privateError } = await supabase.rpc('update_my_private_profile', {
          p_phone: normalizedPhone,
          p_first_name: null,
          p_last_name: null,
          p_birth_date: null,
        });
        if (privateError) throw privateError;
        return;
      }

      const { error: insertError } = await supabase
        .from('profiles')
        .upsert({
          id: user_id,
          display_name: normalizedPhone || 'Membre BAARO',
          handle: buildFallbackHandle(user_id),
          flag: '🌍',
          created_at: new Date().toISOString(),
          updated_at: new Date().toISOString(),
        }, {
          onConflict: 'id',
          ignoreDuplicates: true,
        });

      if (insertError) throw insertError;

      const { error: privateError } = await supabase.rpc('update_my_private_profile', {
        p_phone: normalizedPhone,
        p_first_name: null,
        p_last_name: null,
        p_birth_date: null,
      });
      if (privateError) throw privateError;
    } catch (err) {
      console.error('[BAARO] Erreur de synchronisation du profil:', err);
    }
  }

  // Fin de connexion : mémorise le compte, propose le mot de passe au
  // gestionnaire du navigateur, enregistre l'empreinte si choisie.
  async function finishAuth(user) {
    const cleanPhone = normalizePhone(phone);
    rememberAccount('phone', cleanPhone);
    savePasswordCredential(cleanPhone, password);
    try { sessionStorage.setItem(OK_KEY, user.id); } catch {}
    if (bioAvailable && wantBio && !hasBiometric(user.id)) {
      await enableBiometric(user.id, cleanPhone);
    }
    if (onAuthSuccess) onAuthSuccess(user);
  }

  // ÉTAPE 1 : Vérifier si le numéro existe déjà en base
  async function handleCheckPhone(event) {
    if (event) event.preventDefault();
    stopAuthTimers();
    setError('');

    const normalizedPhone = normalizePhone(phone);
    if (!normalizedPhone || !isValidPhoneNumber(normalizedPhone)) {
      setError(t('phone.e_phone', "Numéro de téléphone invalide."));
      return;
    }

    setLoading(true);
    try {
      const exists = await phoneAccountExists(normalizedPhone);

      setPhone(normalizedPhone);
      setPassword('');

      if (exists) {
        // Compte existant -> mot de passe seul (pas de SMS)
        setStep('login_password');
      } else {
        // Nouveau compte -> création du mot de passe puis SMS d'inscription
        setStep('register_password');
      }
    } catch (err) {
      console.error('Erreur vérification:', err);
      setError(userError(err, 'Vérification du numéro impossible. Réessaie.'));
    } finally {
      setLoading(false);
    }
  }

  // ÉTAPE 2A : Connexion directe avec le mot de passe (Utilisateur existant)
  async function handleLoginWithPassword(event) {
    if (event) event.preventDefault();
    setError('');
    setLoading(true);

    try {
      setFresh();
      const { data, error: loginError } = await supabase.auth.signInWithPassword({
        phone: normalizePhone(phone),
        password: password,
      });

      if (loginError) throw loginError;

      if (!data || !data.user) throw new Error('Utilisateur introuvable.');

      const waited = await waitForSecondKey();
      await ensureProfile(data.user);
      await finishAuth(data.user);
      if (waited) window.location.reload();
    } catch (err) {
      clearFresh();
      console.error('Erreur connexion:', err);
      const msg = (err?.message || '').toLowerCase();
      setError(
        msg.includes('invalid login credentials')
          ? 'Numéro ou mot de passe incorrect.'
          : userError(err, 'Connexion impossible. Vérifie ta connexion puis réessaie.')
      );
    } finally {
      setLoading(false);
    }
  }

  // ÉTAPE 2B : Lancer l'inscription (Envoi du code SMS unique de vérification)
  async function handleStartRegistration(event) {
    if (event) event.preventDefault();
    if (!legalAccepted && !isRecovery) {
      setError(t('phone.e_legal', "Vous devez accepter les conditions d'utilisation et les règles de la communauté."));
      return;
    }
    if (!password || password.length < 6) {
      setError(t('phone.e_pw6', "Le mot de passe doit contenir au moins 6 caractères."));
      return;
    }

    setError('');
    setLoading(true);

    try {
      const { error: otpError } = await supabase.auth.signInWithOtp({ phone });
      if (otpError) throw otpError;

      setOtpVerifiedUserId('');
      setIsRecovery(false);
      setStep('otp_verify');
      setOtp('');
      startCooldown();
      startExpiryTimer();
    } catch (err) {
      console.error('Erreur SMS:', err);
      setError(userError(err, "Impossible d'envoyer le code SMS."));
    } finally {
      setLoading(false);
    }
  }

  // ÉTAPE 3 : Vérification de l'OTP (Inscription finale ou Récupération)
  async function verifyOtpAndProceed(event) {
    if (event) event.preventDefault();
    setError('');
    setNotice('');

    const normalizedOtp = otp.replace(/\D/g, '');
    if (normalizedOtp.length !== 6) {
      setError(t('phone.e_otp6', "Le code doit contenir 6 chiffres."));
      return;
    }
    if (!password || password.length < 6) {
      setError(t('phone.e_pw6', "Le mot de passe doit contenir au moins 6 caractères."));
      return;
    }

    setLoading(true);
    try {
      setFresh();

      let verifiedUser = null;

      if (otpVerifiedUserId) {
        const { data: currentUserData, error: currentUserError } =
          await supabase.auth.getUser();

        if (currentUserError) throw currentUserError;
        if (!currentUserData?.user || currentUserData.user.id !== otpVerifiedUserId) {
          setOtpVerifiedUserId('');
          throw new Error('Session de vérification expirée. Demande un nouveau code SMS.');
        }

        verifiedUser = currentUserData.user;
      } else {
        const { data, error: verifyError } = await supabase.auth.verifyOtp({
          phone: phone,
          token: normalizedOtp,
          type: 'sms',
        });

        if (verifyError) throw verifyError;
        if (!data?.user) throw new Error('Validation échouée.');

        verifiedUser = data.user;
        setOtpVerifiedUserId(verifiedUser.id);
      }

      const waited = await waitForSecondKey();
      const { error: updateError } = await supabase.auth.updateUser({ password });
      if (updateError) {
        throw new Error("Code validé, mais le mot de passe n’a pas pu être enregistré. Réessaie sans demander un nouveau code.");
      }

      await ensureProfile(verifiedUser);
      if (!isRecovery) {
        await recordConsents();
      }
      await finishAuth(verifiedUser);
      setOtpVerifiedUserId('');
      if (waited) window.location.reload();
    } catch (err) {
      clearFresh();
      console.error('Erreur vérification OTP:', err);
      setError(userError(err, 'Code incorrect ou expiré.'));
    } finally {
      setLoading(false);
    }
  }

  // Mot de passe oublié : déclencher un SMS de réinitialisation
  async function handleForgotPassword() {
    if (loading) return;
    setError('');
    setLoading(true);
    try {
      const { error: otpError } = await supabase.auth.signInWithOtp({ phone });
      if (otpError) throw otpError;

      setOtpVerifiedUserId('');
      setIsRecovery(true);
      setStep('otp_verify');
      setOtp('');
      setPassword('');
      startCooldown();
      startExpiryTimer();
    } catch (err) {
      setError(userError(err, "Impossible d'envoyer le code de récupération."));
    } finally {
      setLoading(false);
    }
  }

  async function resendOtp() {
    if (resendCooldown > 0 || loading) return;
    setLoading(true);
    setError('');
    setNotice('');
    try {
      const { error: otpError } = await supabase.auth.signInWithOtp({ phone });
      if (otpError) throw otpError;
      setOtpVerifiedUserId('');
      startCooldown();
      startExpiryTimer();
      setNotice(t('phone.e_resent', "Nouveau code envoyé."));
    } catch (err) {
      setError(userError(err, "Impossible de renvoyer le code."));
    } finally {
      setLoading(false);
    }
  }

  // Champ invisible : relie le mot de passe au numéro pour le gestionnaire du navigateur
  const hiddenUsername = (
    <input
      type="text"
      name="username"
      autoComplete="username"
      value={phone}
      readOnly
      tabIndex={-1}
      aria-hidden="true"
      style={{ position: 'absolute', opacity: 0, height: 0, width: 0, pointerEvents: 'none' }}
    />
  );

  const bioCheckbox = bioAvailable && (
    <label className="flex items-center gap-2 text-base text-slate-400">
      <input
        type="checkbox"
        checked={wantBio}
        onChange={(e) => setWantBio(e.target.checked)}
        className="accent-amber-500"
      />
      <span>{t('phone.bio', "Activer l'empreinte digitale pour la prochaine fois")}</span>
    </label>
  );

  return (
    <div className="w-full max-w-sm mx-auto space-y-4">
      {/* 1. SAISIE DU NUMÉRO */}
      {step === 'phone' && (
        <form onSubmit={handleCheckPhone} className="space-y-4">
          <div>
            <label className="block text-base font-semibold mb-1 text-slate-400">
              {t('phone.label', 'Numéro de téléphone')}
            </label>
            <PhoneInput
              international
              defaultCountry={defaultCountry}
              value={phone}
              onChange={setPhone}
              placeholder={t('phone.ph_num', "Entre ton numéro")}
              autoComplete="username"
              className="w-full border border-slate-700 rounded-xl px-3 py-3.5 text-lg outline-none bg-slate-950/60 text-slate-100"
            />
            <AccountSuggestions
              type="phone"
              query={phone}
              onPick={(v) => setPhone(v)}
            />
          </div>

          {error && <p className="text-rose-400 text-lg font-semibold">{error}</p>}

          <button
            type="submit"
            disabled={loading}
            className="w-full min-h-14 py-3 rounded-2xl font-bold text-base shadow-lg transition disabled:opacity-50 bg-amber-500 text-slate-950 hover:bg-amber-400"
          >
            {loading ? t('phone.checking', "Vérification...") : t('phone.continue', "Continuer")}
          </button>
        </form>
      )}

      {/* 2A. CONNEXION AVEC MOT DE PASSE (Compte existant) */}
      {step === 'login_password' && (
        <form onSubmit={handleLoginWithPassword} className="space-y-4 relative">
          {hiddenUsername}
          <div>
            <p className="text-base text-slate-400 mb-2">
              {t('phone.login_for', 'Connexion pour')} : <span className="text-slate-200 font-semibold">{phone}</span>
            </p>
            <label className="block text-base font-semibold mb-1 text-slate-400">
              {t('phone.password', 'Mot de passe')}
            </label>
            <input
              type="password"
              name="password"
              placeholder={t('phone.ph_pw', "Ton mot de passe")}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              autoComplete="current-password"
              className="w-full border border-slate-700 rounded-xl px-3 py-3.5 text-lg outline-none bg-slate-950/60 text-slate-100"
              required
            />
          </div>

          {bioCheckbox}

          {error && <p className="text-rose-400 text-lg font-semibold">{error}</p>}

          <button
            type="submit"
            disabled={loading}
            className="w-full min-h-14 py-3 rounded-2xl font-bold text-base shadow-lg transition disabled:opacity-50 bg-teal-500 text-slate-950 hover:bg-teal-400"
          >
            {loading ? t('phone.logging', "Connexion...") : t('phone.login', "Se connecter")}
          </button>

          <div className="flex justify-between text-lg font-semibold pt-1 gap-2">
            <button
              type="button"
              onClick={() => { stopAuthTimers(); setStep('phone'); setPassword(''); }}
              className="text-slate-400 hover:text-slate-200 hover:underline"
            >
              {t('phone.change', 'Changer de numéro')}
            </button>
            <button
              type="button"
              onClick={handleForgotPassword}
              disabled={loading}
              className="text-amber-500 hover:underline disabled:opacity-50"
            >
              {t('phone.forgot', 'Mot de passe oublié ?')}
            </button>
          </div>
        </form>
      )}

      {/* 2B. CRÉATION DU MOT DE PASSE (Nouvelle inscription) */}
      {step === 'register_password' && (
        <form onSubmit={handleStartRegistration} className="space-y-4 relative">
          {hiddenUsername}
          <div>
            <p className="text-base text-slate-400 mb-2">
              {t('phone.register_for', 'Première inscription pour')} : <span className="text-slate-200 font-semibold">{phone}</span>
            </p>
            <label className="block text-base font-semibold mb-1 text-slate-400">
              {t('phone.create_pw', 'Crée un mot de passe')}
            </label>
            <input
              type="password"
              name="password"
              placeholder={t('phone.ph_min6', "Minimum 6 caractères")}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              autoComplete="new-password"
              className="w-full border border-slate-700 rounded-xl px-3 py-3.5 text-lg outline-none bg-slate-950/60 text-slate-100"
              required
            />
          </div>

          <label className="flex items-start gap-2 text-base text-slate-400">
            <input
              type="checkbox"
              checked={legalAccepted}
              onChange={(e) => setLegalAccepted(e.target.checked)}
              className="mt-0.5 accent-amber-500"
            />
            <span>
              {t('phone.accept', "J'accepte les")} <a href="/terms" className="underline text-amber-400">{t('phone.terms', "conditions d'utilisation")}</a>, {t('phone.the', 'la')}{' '}
              <a href="/privacy" className="underline text-amber-400">{t('phone.privacy', 'confidentialité')}</a> {t('phone.and_the', 'et les')}{' '}
              <a href="/community-guidelines" className="underline text-amber-400">{t('phone.rules', 'règles de la communauté')}</a>.
            </span>
          </label>

          {bioCheckbox}

          {error && <p className="text-rose-400 text-lg font-semibold">{error}</p>}

          <button
            type="submit"
            disabled={loading || !legalAccepted}
            className="w-full min-h-14 py-3 rounded-2xl font-bold text-base shadow-lg transition disabled:opacity-50 bg-amber-500 text-slate-950 hover:bg-amber-400"
          >
            {loading ? t('phone.sending', "Envoi du code...") : t('phone.signup', "S'inscrire (Recevoir le code SMS)")}
          </button>

          <button
            type="button"
            onClick={() => { stopAuthTimers(); setStep('phone'); }}
            className="w-full text-center text-base text-slate-400 hover:underline"
          >
            {t('phone.change', 'Changer de numéro')}
          </button>
        </form>
      )}

      {/* 3. VÉRIFICATION SMS (Uniquement à l'inscription ou récupération) */}
      {step === 'otp_verify' && (
        <form onSubmit={verifyOtpAndProceed} className="space-y-4">
          <div>
            <label className="block text-base font-semibold mb-1 text-slate-400">
              {isRecovery ? t('phone.code_reset', 'Code de réinitialisation') : t('phone.code_confirm', 'Code de confirmation')} {t('phone.by_sms', 'reçu par SMS')} ({phone})
            </label>

            <div className={`mb-3 text-center text-sm font-semibold ${timeLeft < 60 ? 'text-rose-400' : 'text-emerald-400'}`}>
              ⏱️ {Math.floor(timeLeft / 60)}:{String(timeLeft % 60).padStart(2, '0')}
            </div>

            <input
              ref={otpInputRef}
              type="text"
              inputMode="numeric"
              autoComplete="one-time-code"
              maxLength={6}
              placeholder="123456"
              value={otp}
              onChange={(e) => setOtp(e.target.value.replace(/\D/g, '').slice(0, 6))}
              className="w-full border border-slate-700 rounded-xl px-3 py-3 tracking-widest text-center text-3xl outline-none font-mono bg-slate-950/60 text-slate-100"
              required
            />
          </div>

          {isRecovery && (
            <div>
              <label className="block text-base font-semibold mb-1 text-slate-400">
                {t('phone.new_pw', 'Nouveau mot de passe')}
              </label>
              <input
                type="password"
                name="password"
                placeholder={t('phone.ph_min6', "Minimum 6 caractères")}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                autoComplete="new-password"
                minLength={6}
                className="w-full border border-slate-700 rounded-xl px-3 py-3.5 text-lg outline-none bg-slate-950/60 text-slate-100"
                required
              />
            </div>
          )}

          {notice && <p className="text-emerald-400 text-lg font-semibold">{notice}</p>}
          {error && <p className="text-rose-400 text-lg font-semibold">{error}</p>}

          <button
            type="submit"
            disabled={loading || otp.length !== 6 || (isRecovery && password.length < 6)}
            className="w-full min-h-14 py-3 rounded-2xl font-bold text-base shadow-lg transition disabled:opacity-50 bg-teal-500 text-slate-950 hover:bg-teal-400"
          >
            {loading ? t('phone.validating', "Validation...") : t('phone.validate', "Valider et finaliser")}
          </button>

          <div className="flex justify-between text-lg font-semibold pt-1 gap-2">
            <button
              type="button"
              onClick={() => { stopAuthTimers(); setStep('phone'); }}
              className="text-slate-400 hover:text-slate-200 hover:underline"
            >
              {t('phone.cancel', 'Annuler')}
            </button>
            <button
              type="button"
              onClick={resendOtp}
              disabled={resendCooldown > 0 || loading}
              className={`hover:underline disabled:opacity-50 ${resendCooldown > 0 ? 'text-slate-500' : 'text-amber-500'}`}
            >
              {resendCooldown > 0 ? `${t('phone.resend_wait', 'Renvoyer')} (${resendCooldown}s)` : t('phone.resend', 'Renvoyer le code')}
            </button>
          </div>
        </form>
      )}
    </div>
  );
}
