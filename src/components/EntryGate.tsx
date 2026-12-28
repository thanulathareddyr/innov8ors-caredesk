import React, { useEffect, useState } from 'react';
import { onAuthStateChanged, type User } from 'firebase/auth';
import { parseApiJson } from '../lib/safeJson';
import {
  auth,
  getGoogleRedirectResult,
  signInWithGoogle,
  signInWithGoogleRedirect,
} from '../lib/firebase';
import {
  ArrowLeft,
  Headphones,
  Lock,
  PhoneCall,
  ShieldAlert,
  ShieldCheck,
  Stethoscope,
} from 'lucide-react';

interface EntryGateProps {
  onSelectPatient: () => void;
  onStaffAuthenticated: (token: string, provider?: 'passcode' | 'google') => void;
}

interface AuthStatus {
  configured: boolean;
  mode: 'env' | 'claimed' | 'unconfigured';
}

export const EntryGate: React.FC<EntryGateProps> = ({
  onSelectPatient,
  onStaffAuthenticated,
}) => {
  const [step, setStep] = useState<'choose' | 'staff_auth'>('choose');
  const [authStatus, setAuthStatus] = useState<AuthStatus | null>(null);
  const [loadingStatus, setLoadingStatus] = useState(false);
  const [passcode, setPasscode] = useState('');
  const [confirmPasscode, setConfirmPasscode] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [googleSubmitting, setGoogleSubmitting] = useState(false);
  const [popupBlocked, setPopupBlocked] = useState(false);
  const [firebaseUser, setFirebaseUser] = useState<User | null>(() => auth.currentUser);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const verifyFirebaseStaffSession = async (idToken: string) => {
    const res = await fetch('/api/auth/firebase/session', {
      method: 'POST',
      headers: { Authorization: `Bearer ${idToken}` },
    });
    const data = await parseApiJson<{ ok?: boolean; error?: string }>(
      res,
      'Google staff verification failed. Please try again.'
    );
    if (!res.ok || !data.ok) {
      setStep('staff_auth');
      setErrorMsg(data.error || 'Could not verify Google account with CareDesk.');
      return;
    }
    onStaffAuthenticated(idToken, 'google');
  };

  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, (user) => {
      setFirebaseUser(user);
    });
    return () => unsubscribe();
  }, []);

  useEffect(() => {
    let active = true;
    getGoogleRedirectResult()
      .then(async (cred) => {
        if (!active || !cred?.user) return;
        setStep('staff_auth');
        setGoogleSubmitting(true);
        const idToken = await cred.user.getIdToken();
        if (active) {
          await verifyFirebaseStaffSession(idToken);
        }
      })
      .catch((err) => {
        if (!active) return;
        const code = (err as { code?: string } | null)?.code;
        if (code && code !== 'auth/no-auth-event') {
          setStep('staff_auth');
          setErrorMsg(err instanceof Error ? err.message : 'Google redirect sign-in failed.');
        }
      })
      .finally(() => {
        if (active) setGoogleSubmitting(false);
      });
    return () => {
      active = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (step !== 'staff_auth') return;
    let active = true;
    setLoadingStatus(true);
    setErrorMsg(null);
    fetch('/api/auth/status')
      .then((res) => parseApiJson<AuthStatus>(res, 'Could not verify authentication status'))
      .then((data: AuthStatus) => {
        if (active) setAuthStatus(data);
      })
      .catch((err) => {
        if (active) {
          setErrorMsg(err instanceof Error ? err.message : 'Could not reach server authentication check.');
        }
      })
      .finally(() => {
        if (active) setLoadingStatus(false);
      });
    return () => {
      active = false;
    };
  }, [step]);

  const isFirstRunSetup = authStatus !== null && !authStatus.configured;

  const handleGoogleSignIn = async () => {
    if (googleSubmitting || submitting) return;
    setErrorMsg(null);
    setPopupBlocked(false);
    setGoogleSubmitting(true);
    try {
      let idToken: string;
      if (firebaseUser) {
        idToken = await firebaseUser.getIdToken();
      } else {
        const cred = await signInWithGoogle();
        idToken = await cred.user.getIdToken();
      }
      await verifyFirebaseStaffSession(idToken);
    } catch (err) {
      const code = (err as { code?: string } | null)?.code;
      if (code === 'auth/popup-closed-by-user' || code === 'auth/cancelled-popup-request') {
        setErrorMsg('Google sign-in was cancelled. You can retry or use the hospital passcode.');
      } else if (code === 'auth/popup-blocked') {
        setPopupBlocked(true);
        setErrorMsg(
          'Your browser blocked the Google sign-in popup. Use "Continue in this tab" below, allow popups for this site, or sign in with passcode.'
        );
      } else {
        setErrorMsg(err instanceof Error ? err.message : 'Google sign-in failed.');
      }
    } finally {
      setGoogleSubmitting(false);
    }
  };

  const handleGoogleRedirectSignIn = async () => {
    if (googleSubmitting || submitting) return;
    setErrorMsg(null);
    setGoogleSubmitting(true);
    try {
      await signInWithGoogleRedirect();
    } catch (err) {
      setGoogleSubmitting(false);
      setErrorMsg(err instanceof Error ? err.message : 'Could not start Google sign-in redirect.');
    }
  };

  const handleStaffSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting || googleSubmitting) return;
    setErrorMsg(null);

    if (isFirstRunSetup) {
      if (passcode.trim().length < 6) {
        setErrorMsg('Choose a staff passcode with at least 6 characters.');
        return;
      }
      if (passcode.trim() !== confirmPasscode.trim()) {
        setErrorMsg('Passcodes do not match.');
        return;
      }
    }

    setSubmitting(true);
    try {
      const endpoint = isFirstRunSetup ? '/api/auth/staff/setup' : '/api/auth/staff/login';
      const res = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ passcode: passcode.trim() }),
      });
      const data = await parseApiJson<{ token?: string; error?: string }>(
        res,
        'Authentication failed. Please try again.'
      );
      if (!res.ok || !data.token) {
        setErrorMsg(data.error || 'Authentication failed. Please try again.');
        return;
      }
      setPasscode('');
      setConfirmPasscode('');
      onStaffAuthenticated(data.token, 'passcode');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Network error while verifying passcode.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen w-screen bg-[#0B0F14] text-[#E6EDF3] flex flex-col items-center justify-center p-5">
      <div className="w-full max-w-2xl space-y-6">
        {/* Brand Header */}
        <div className="text-center space-y-2">
          <div className="inline-flex items-center justify-center w-12 h-12 rounded-2xl bg-[#0D2E30] border border-[#14B8A6]/40 text-[#2DD4BF] mx-auto">
            <Stethoscope className="w-6 h-6" />
          </div>
          <h1 className="font-display text-2xl font-semibold text-[#F1F5F9] tracking-tight">
            CareDesk Live
          </h1>
          <p className="text-sm text-[#94A3B8]">
            Voice-first hospital receptionist &amp; triage operations platform
          </p>
        </div>

        {step === 'choose' ? (
          <div className="space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              {/* Patient Door */}
              <button
                type="button"
                onClick={onSelectPatient}
                className="group text-left rounded-2xl bg-[#111720] hover:bg-[#141E2B] border border-[#1E293B] hover:border-[#14B8A6]/60 p-6 transition-colors cursor-pointer space-y-4"
              >
                <div className="w-10 h-10 rounded-xl bg-[#0D2E30] border border-[#14B8A6]/40 flex items-center justify-center text-[#2DD4BF]">
                  <PhoneCall className="w-5 h-5" />
                </div>
                <div className="space-y-1.5">
                  <div className="font-display text-base font-semibold text-[#F1F5F9] group-hover:text-[#5EEAD4]">
                    I am a Patient
                  </div>
                  <p className="text-xs text-[#94A3B8] leading-relaxed">
                    Start a private AI voice call in English, Kannada, Hindi, or Hinglish to book, reschedule, or request urgent help — no login required.
                  </p>
                </div>
                <div className="text-xs font-semibold text-[#5EEAD4]">
                  Start Private Call &rarr;
                </div>
              </button>

              {/* Hospital Staff Door */}
              <button
                type="button"
                onClick={() => setStep('staff_auth')}
                className="group text-left rounded-2xl bg-[#111720] hover:bg-[#141E2B] border border-[#1E293B] hover:border-[#F59E0B]/60 p-6 transition-colors cursor-pointer space-y-4"
              >
                <div className="w-10 h-10 rounded-xl bg-[#281E10] border border-[#F59E0B]/40 flex items-center justify-center text-[#FBBF24]">
                  <Headphones className="w-5 h-5" />
                </div>
                <div className="space-y-1.5">
                  <div className="font-display text-base font-semibold text-[#F1F5F9] group-hover:text-[#FDE68A]">
                    Hospital Staff &amp; Nurse
                  </div>
                  <p className="text-xs text-[#94A3B8] leading-relaxed">
                    Protected console with Google or passcode sign-in to monitor live calls, accept emergency triage handoffs, review masked audit trails, and run safety evaluations.
                  </p>
                </div>
                <div className="text-xs font-semibold text-[#FBBF24]">
                  Staff Sign In &rarr;
                </div>
              </button>
            </div>

            <div className="rounded-xl bg-[#1A1012] border border-[#EF4444]/35 px-4 py-3 flex items-center gap-3 text-xs text-[#FCA5A5]">
              <ShieldAlert className="w-4 h-4 shrink-0 text-[#EF4444]" />
              <span>
                Experiencing chest pain, breathing trouble, fainting, or severe bleeding? Choose <strong>I am a Patient</strong> and our triage system escalates immediately to a live nurse.
              </span>
            </div>
          </div>
        ) : (
          <div className="w-full max-w-md mx-auto rounded-2xl bg-[#111720] border border-[#1E293B] p-6 space-y-5">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2.5">
                <div className="w-9 h-9 rounded-lg bg-[#281E10] border border-[#F59E0B]/40 flex items-center justify-center text-[#FBBF24]">
                  <Lock className="w-4 h-4" />
                </div>
                <div>
                  <h2 className="font-display text-sm font-semibold text-[#F1F5F9]">
                    {isFirstRunSetup ? 'Set Initial Staff Passcode' : 'Hospital Staff Sign In'}
                  </h2>
                  <p className="text-[11px] text-[#94A3B8]">
                    {isFirstRunSetup
                      ? 'First-time admin setup (stored hashed in Cloud SQL)'
                      : 'Authorized receptionists, triage nurses & admins'}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => {
                  setStep('choose');
                  setPasscode('');
                  setConfirmPasscode('');
                  setErrorMsg(null);
                }}
                className="inline-flex items-center gap-1 text-[11px] text-[#94A3B8] hover:text-[#F1F5F9] cursor-pointer"
              >
                <ArrowLeft className="w-3.5 h-3.5" />
                <span>Back</span>
              </button>
            </div>

            {loadingStatus ? (
              <div className="py-6 text-center text-xs text-[#94A3B8]">
                Checking staff access configuration...
              </div>
            ) : (
              <div className="space-y-4">
                {errorMsg && (
                  <div className="rounded-lg bg-[#2A1215] border border-[#EF4444]/40 px-3 py-2 text-xs text-[#FCA5A5] space-y-2">
                    <div>{errorMsg}</div>
                    {popupBlocked && (
                      <button
                        type="button"
                        onClick={() => void handleGoogleRedirectSignIn()}
                        disabled={googleSubmitting}
                        className="w-full py-1.5 px-3 rounded-md bg-[#162030] hover:bg-[#1D2A3F] border border-[#334155] text-[#F1F5F9] text-xs font-medium transition-colors cursor-pointer"
                      >
                        Continue with Google in this tab
                      </button>
                    )}
                  </div>
                )}

                <button
                  type="button"
                  onClick={() => void handleGoogleSignIn()}
                  disabled={googleSubmitting || submitting}
                  className="w-full py-2.5 px-4 rounded-lg bg-[#162030] hover:bg-[#1D2A3F] border border-[#334155] disabled:opacity-50 text-[#F1F5F9] text-sm font-medium transition-colors flex items-center justify-center gap-2.5 cursor-pointer"
                >
                  <svg className="w-4 h-4 shrink-0" viewBox="0 0 24 24" aria-hidden="true">
                    <path
                      fill="#4285F4"
                      d="M23.745 12.27c0-.7-.06-1.4-.19-2.07H12v4.51h6.6c-.29 1.52-1.14 2.82-2.4 3.68v3.05h3.88c2.27-2.09 3.665-5.17 3.665-9.17Z"
                    />
                    <path
                      fill="#34A853"
                      d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.88-3.05c-1.08.72-2.45 1.16-4.05 1.16-3.12 0-5.77-2.11-6.72-4.96H1.29v3.14C3.26 21.3 7.31 24 12 24Z"
                    />
                    <path
                      fill="#FBBC05"
                      d="M5.28 14.24c-.24-.72-.38-1.49-.38-2.24s.14-1.52.38-2.24V6.62H1.29C.47 8.24 0 10.06 0 12s.47 3.76 1.29 5.38l3.99-3.14Z"
                    />
                    <path
                      fill="#EA4335"
                      d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.31 0 3.26 2.7 1.29 6.62l3.99 3.14c.95-2.85 3.6-4.96 6.72-4.96Z"
                    />
                  </svg>
                  <span>
                    {googleSubmitting
                      ? 'Verifying Google account...'
                      : firebaseUser?.email
                      ? `Continue as ${firebaseUser.email}`
                      : 'Sign in with Google'}
                  </span>
                </button>

                <div className="flex items-center gap-3 text-[11px] text-[#64748B]">
                  <div className="h-px flex-1 bg-[#1E293B]" />
                  <span>or use staff passcode</span>
                  <div className="h-px flex-1 bg-[#1E293B]" />
                </div>

                <form onSubmit={(e) => void handleStaffSubmit(e)} className="space-y-4">
                  {isFirstRunSetup && (
                    <div className="rounded-lg bg-[#0C2019] border border-[#10B981]/30 px-3 py-2 text-[11px] text-[#A7F3D0] leading-relaxed">
                      No <code className="font-mono-tabular">STAFF_PASSCODE</code> secret is set yet. Choose your staff passcode once below to lock the dashboard (setting <code className="font-mono-tabular">STAFF_PASSCODE</code> in Secrets overrides it anytime).
                    </div>
                  )}

                  <div className="space-y-1.5">
                    <label className="block text-xs text-[#94A3B8]">
                      {isFirstRunSetup ? 'Create Staff Passcode (min 6 chars)' : 'Staff Passcode'}
                    </label>
                    <input
                      type="password"
                      required
                      minLength={isFirstRunSetup ? 6 : 1}
                      value={passcode}
                      onChange={(e) => setPasscode(e.target.value)}
                      placeholder="Enter hospital staff passcode"
                      className="w-full bg-[#0D1219] border border-[#1E293B] focus:border-[#F59E0B] rounded-lg px-3.5 py-2.5 text-sm text-[#F1F5F9] outline-none"
                    />
                  </div>

                  {isFirstRunSetup && (
                    <div className="space-y-1.5">
                      <label className="block text-xs text-[#94A3B8]">Confirm Passcode</label>
                      <input
                        type="password"
                        required
                        minLength={6}
                        value={confirmPasscode}
                        onChange={(e) => setConfirmPasscode(e.target.value)}
                        placeholder="Re-enter staff passcode"
                        className="w-full bg-[#0D1219] border border-[#1E293B] focus:border-[#F59E0B] rounded-lg px-3.5 py-2.5 text-sm text-[#F1F5F9] outline-none"
                      />
                    </div>
                  )}

                  <button
                    type="submit"
                    disabled={submitting || googleSubmitting || !passcode.trim()}
                    className="w-full py-2.5 rounded-lg bg-[#D97706] hover:bg-[#B45309] disabled:opacity-50 text-white text-sm font-semibold transition-colors cursor-pointer"
                  >
                    {submitting
                      ? 'Verifying...'
                      : isFirstRunSetup
                      ? 'Lock Console & Sign In'
                      : 'Sign In to Staff Console'}
                  </button>
                </form>
              </div>
            )}

            <div className="pt-2 border-t border-[#1E293B] flex items-center gap-2 text-[11px] text-[#64748B]">
              <ShieldCheck className="w-3.5 h-3.5 text-[#5EEAD4] shrink-0" />
              <span>Verified strictly on the server with Firebase Auth &amp; expiring session tokens.</span>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
