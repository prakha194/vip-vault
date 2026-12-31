import { useState } from 'react';
import type { FormEvent } from 'react';
import { signInWithPopup } from 'firebase/auth';
import { ArrowLeft, Check, Eye, EyeOff, KeyRound, Lock, ShieldCheck, UserPlus } from 'lucide-react';
import { api } from '../lib/api';
import { auth, googleProvider, syncAdminLockToFirestore } from '../lib/firebase';
import type { PublicVaultConfig } from '../types';

const BACKDROP_URL = '/src/assets/images/vault_backdrop_1798656200376.jpg';

interface AccessGateProps {
  config: PublicVaultConfig;
  onAuthenticated: () => Promise<void>;
}

export function AccessGate({ config, onAuthenticated }: AccessGateProps) {
  const [mode, setMode] = useState<'passcode' | 'signup'>('passcode');
  const [passcode, setPasscode] = useState('');
  const [showPasscode, setShowPasscode] = useState(false);

  const [realName, setRealName] = useState('');
  const [contact, setContact] = useState('');
  const [note, setNote] = useState('');
  const [signupSent, setSignupSent] = useState(false);

  const [loading, setLoading] = useState(false);
  const [googleLoading, setGoogleLoading] = useState(false);
  const [error, setError] = useState('');

  async function handlePasscodeSubmit(e: FormEvent) {
    e.preventDefault();
    setError('');
    setLoading(true);
    try {
      await api.passcodeLogin(passcode.trim());
      setPasscode('');
      await onAuthenticated();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to verify passcode.');
    } finally {
      setLoading(false);
    }
  }

  async function handleSignupSubmit(e: FormEvent) {
    e.preventDefault();
    setError('');
    setLoading(true);
    try {
      await api.submitSignupRequest({
        realName: realName.trim(),
        contact: contact.trim(),
        note: note.trim(),
      });
      setSignupSent(true);
      setRealName('');
      setContact('');
      setNote('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not send request.');
    } finally {
      setLoading(false);
    }
  }

  async function handleAdminGoogleLogin() {
    setError('');
    setGoogleLoading(true);
    try {
      const cred = await signInWithPopup(auth, googleProvider);
      const idToken = await cred.user.getIdToken();
      const result = await api.adminGoogleLogin(idToken);
      // Mirror the immutable lock record to Firestore (non-blocking if rules/network hiccup)
      try {
        await syncAdminLockToFirestore({
          uid: result.admin.uid,
          email: result.admin.email,
          name: result.admin.name,
        });
      } catch (syncErr) {
        console.warn('Firestore lock sync notice:', syncErr);
      }
      await onAuthenticated();
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Google sign-in failed.';
      if (!msg.includes('popup-closed-by-user')) {
        setError(msg);
      }
    } finally {
      setGoogleLoading(false);
    }
  }

  return (
    <div className="min-h-screen bg-[#0B0D11] text-[#F2F4F7] grid lg:grid-cols-12 items-stretch">
      {/* Left Architectural Visual Panel */}
      <div className="hidden lg:flex lg:col-span-6 xl:col-span-7 relative overflow-hidden bg-[#0E1117] border-r border-white/8 flex-col justify-between p-12">
        <img
          src={BACKDROP_URL}
          alt="Keystone Vault brushed obsidian architecture"
          referrerPolicy="no-referrer"
          className="absolute inset-0 w-full h-full object-cover opacity-75"
        />
        <div
          className="absolute inset-0 bg-gradient-to-t from-[#0B0D11] via-[#0B0D11]/55 to-[#0B0D11]/30"
          aria-hidden="true"
        />

        <div className="relative z-10 flex items-center gap-3">
          <div className="w-9 h-9 rounded-lg bg-[#CFA35B]/15 border border-[#CFA35B]/35 flex items-center justify-center">
            <ShieldCheck className="w-4 h-4 text-[#CFA35B]" />
          </div>
          <span className="font-display text-lg font-semibold tracking-tight text-[#F2F4F7]">
            {config.vaultName}
          </span>
        </div>

        <div className="relative z-10 max-w-xl">
          <h1
            className="font-display font-semibold text-[#F2F4F7] leading-[1.1] tracking-tight mb-4"
            style={{ fontSize: 'clamp(2.25rem, 3.6vw, 3.35rem)', textWrap: 'balance' }}
          >
            Private releases, reserved for verified members.
          </h1>
          <p className="text-base text-[#CBD2DC] leading-relaxed max-w-md">
            {config.welcomeSubtitle}
          </p>
          <div className="mt-8 flex items-center gap-3 text-xs text-[#9CA3AF]">
            <span>7-day member sessions</span>
            <span aria-hidden="true">·</span>
            <span>Per-file access control</span>
            <span aria-hidden="true">·</span>
            <span>Owner-locked administration</span>
          </div>
        </div>
      </div>

      {/* Right Passcode / Signup Surface */}
      <div className="lg:col-span-6 xl:col-span-5 flex flex-col justify-center px-6 py-12 sm:px-12 lg:px-14 relative">
        <div className="w-full max-w-md mx-auto">
          {/* Mobile Brand Header */}
          <div className="flex lg:hidden items-center gap-2.5 mb-8">
            <div className="w-8 h-8 rounded-lg bg-[#CFA35B]/15 border border-[#CFA35B]/35 flex items-center justify-center">
              <ShieldCheck className="w-4 h-4 text-[#CFA35B]" />
            </div>
            <span className="font-display text-lg font-semibold text-[#F2F4F7]">
              {config.vaultName}
            </span>
          </div>

          {mode === 'passcode' ? (
            <>
              <div className="mb-8">
                <h2 className="font-display text-2xl sm:text-3xl font-semibold text-[#F2F4F7] tracking-tight mb-2">
                  Enter VIP Passcode
                </h2>
                <p className="text-sm text-[#9CA3AF] leading-relaxed">
                  Unlock your private release library. Sessions stay signed in for 7 days.
                </p>
              </div>

              {error && (
                <div className="mb-5 px-4 py-3 rounded-lg bg-red-500/10 border border-red-500/25 text-sm text-red-200">
                  {error}
                </div>
              )}

              <form onSubmit={handlePasscodeSubmit} className="space-y-4">
                <div>
                  <label htmlFor="passcode-input" className="block text-xs font-medium text-[#CBD2DC] mb-2">
                    Access Passcode
                  </label>
                  <div className="relative">
                    <KeyRound className="w-4 h-4 text-[#6B7280] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                    <input
                      id="passcode-input"
                      type={showPasscode ? 'text' : 'password'}
                      required
                      autoComplete="current-password"
                      value={passcode}
                      onChange={(e) => setPasscode(e.target.value)}
                      placeholder="Enter your passcode"
                      className="w-full pl-10 pr-11 py-3.5 rounded-xl bg-[#12151C] border border-white/10 text-base text-[#F2F4F7] placeholder:text-[#4B5563] focus:outline-none focus:border-[#CFA35B] focus:ring-1 focus:ring-[#CFA35B]/40 transition-colors"
                    />
                    <button
                      type="button"
                      onClick={() => setShowPasscode((v) => !v)}
                      aria-label={showPasscode ? 'Hide passcode' : 'Show passcode'}
                      className="absolute right-3 top-1/2 -translate-y-1/2 p-1.5 text-[#9CA3AF] hover:text-[#F2F4F7] transition-colors"
                    >
                      {showPasscode ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                    </button>
                  </div>
                </div>

                <button
                  type="submit"
                  disabled={loading || !passcode.trim()}
                  className="w-full py-3.5 px-5 rounded-xl bg-[#CFA35B] text-[#0B0D11] text-sm font-semibold hover:bg-[#DFB772] disabled:opacity-50 transition-colors"
                >
                  {loading ? 'Unlocking...' : 'Enter Vault'}
                </button>
              </form>

              {config.allowSignups && (
                <div className="mt-8 pt-6 border-t border-white/8 text-center">
                  <button
                    type="button"
                    onClick={() => {
                      setMode('signup');
                      setError('');
                      setSignupSent(false);
                    }}
                    className="w-full inline-flex items-center justify-center gap-2 py-3 px-4 rounded-xl bg-[#12151C] border border-white/10 text-sm font-medium text-[#E5E7EB] hover:border-[#CFA35B]/50 hover:text-[#F2F4F7] transition-colors"
                  >
                    <UserPlus className="w-4 h-4 text-[#CFA35B]" />
                    <span>Not VIP? Sign up</span>
                  </button>
                  <p className="mt-3 text-xs text-[#9CA3AF] leading-relaxed">
                    {config.signupNotice}
                  </p>
                </div>
              )}

              <div className="mt-8 pt-5 border-t border-white/6 flex flex-col items-center gap-2">
                <button
                  type="button"
                  onClick={handleAdminGoogleLogin}
                  disabled={googleLoading}
                  className="inline-flex items-center gap-2 px-4 py-2 rounded-lg text-xs font-medium text-[#9CA3AF] hover:text-[#F2F4F7] hover:bg-white/5 transition-colors disabled:opacity-50"
                >
                  <Lock className="w-3.5 h-3.5 text-[#CFA35B]" />
                  <span>
                    {googleLoading
                      ? 'Verifying Google account...'
                      : config.adminLocked
                        ? 'Admin sign in with Google'
                        : 'Claim owner admin with Google'}
                  </span>
                </button>
                {!config.adminLocked && (
                  <p className="text-[11px] text-[#6B7280] text-center max-w-xs">
                    The first verified Google account to sign in is permanently locked as the vault admin.
                  </p>
                )}
              </div>
            </>
          ) : (
            <>
              <button
                type="button"
                onClick={() => {
                  setMode('passcode');
                  setError('');
                }}
                className="inline-flex items-center gap-1.5 text-xs font-medium text-[#9CA3AF] hover:text-[#F2F4F7] mb-6 transition-colors"
              >
                <ArrowLeft className="w-3.5 h-3.5" />
                Back to passcode login
              </button>

              <h2 className="font-display text-2xl sm:text-3xl font-semibold text-[#F2F4F7] tracking-tight mb-2">
                Request VIP Access
              </h2>

              <div className="mb-6 px-4 py-3.5 rounded-xl bg-[#CFA35B]/10 border border-[#CFA35B]/25 text-sm text-[#F3E2C2] leading-relaxed">
                {config.signupNotice}
              </div>

              {signupSent ? (
                <div className="p-6 rounded-xl bg-[#12151C] border border-white/10 text-center space-y-3">
                  <div className="w-11 h-11 rounded-full bg-emerald-500/15 border border-emerald-500/30 flex items-center justify-center mx-auto">
                    <Check className="w-5 h-5 text-emerald-300" />
                  </div>
                  <h3 className="text-base font-semibold text-[#F2F4F7]">Request received</h3>
                  <p className="text-sm text-[#9CA3AF] leading-relaxed">
                    The admin will verify your identity and reach out with your personal VIP passcode once approved.
                  </p>
                  <button
                    type="button"
                    onClick={() => setMode('passcode')}
                    className="mt-2 px-5 py-2.5 rounded-lg bg-[#CFA35B] text-[#0B0D11] text-sm font-semibold hover:bg-[#DFB772] transition-colors"
                  >
                    Return to login
                  </button>
                </div>
              ) : (
                <form onSubmit={handleSignupSubmit} className="space-y-4">
                  {error && (
                    <div className="px-4 py-3 rounded-lg bg-red-500/10 border border-red-500/25 text-sm text-red-200">
                      {error}
                    </div>
                  )}

                  <div>
                    <label htmlFor="real-name" className="block text-xs font-medium text-[#CBD2DC] mb-1.5">
                      Real Full Name
                    </label>
                    <input
                      id="real-name"
                      type="text"
                      required
                      minLength={2}
                      maxLength={100}
                      value={realName}
                      onChange={(e) => setRealName(e.target.value)}
                      placeholder="Your real name"
                      className="w-full px-3.5 py-3 rounded-xl bg-[#12151C] border border-white/10 text-sm text-[#F2F4F7] placeholder:text-[#4B5563] focus:outline-none focus:border-[#CFA35B]"
                    />
                  </div>

                  <div>
                    <label htmlFor="contact-info" className="block text-xs font-medium text-[#CBD2DC] mb-1.5">
                      Real Identity Contact (Email, Phone, or Handle)
                    </label>
                    <input
                      id="contact-info"
                      type="text"
                      required
                      minLength={3}
                      maxLength={120}
                      value={contact}
                      onChange={(e) => setContact(e.target.value)}
                      placeholder="you@example.com or @handle"
                      className="w-full px-3.5 py-3 rounded-xl bg-[#12151C] border border-white/10 text-sm text-[#F2F4F7] placeholder:text-[#4B5563] focus:outline-none focus:border-[#CFA35B]"
                    />
                  </div>

                  <div>
                    <label htmlFor="signup-note" className="block text-xs font-medium text-[#CBD2DC] mb-1.5">
                      Short Note <span className="text-[#6B7280]">(optional)</span>
                    </label>
                    <textarea
                      id="signup-note"
                      rows={3}
                      maxLength={400}
                      value={note}
                      onChange={(e) => setNote(e.target.value)}
                      placeholder="How do you know the owner or why do you need access?"
                      className="w-full px-3.5 py-3 rounded-xl bg-[#12151C] border border-white/10 text-sm text-[#F2F4F7] placeholder:text-[#4B5563] focus:outline-none focus:border-[#CFA35B] resize-none"
                    />
                  </div>

                  <button
                    type="submit"
                    disabled={loading}
                    className="w-full py-3.5 px-5 rounded-xl bg-[#CFA35B] text-[#0B0D11] text-sm font-semibold hover:bg-[#DFB772] disabled:opacity-50 transition-colors"
                  >
                    {loading ? 'Sending request...' : 'Submit VIP Request'}
                  </button>
                </form>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
}
