import React, { useState } from 'react';
import { ShieldCheck, Sparkles, CheckCircle2 } from 'lucide-react';

interface OnboardingModalProps {
  termsNotice?: string;
  termsUrl?: string | null;
  privacyUrl?: string | null;
  onAccept: () => Promise<void>;
}

export const OnboardingModal: React.FC<OnboardingModalProps> = ({
  termsNotice,
  termsUrl,
  privacyUrl,
  onAccept,
}) => {
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleAccept = async () => {
    try {
      setLoading(true);
      setError(null);
      await onAccept();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to accept terms');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="fixed inset-0 bg-black/85 backdrop-blur-md z-50 flex items-center justify-center p-4">
      <div className="bg-slate-900 border border-purple-500/30 rounded-3xl p-6 w-full max-w-md space-y-5 shadow-2xl">
        <div className="w-12 h-12 rounded-2xl bg-gradient-to-tr from-purple-600 to-indigo-500 flex items-center justify-center shadow-lg shadow-purple-600/30 mx-auto">
          <ShieldCheck className="w-6 h-6 text-white" />
        </div>

        <div className="text-center space-y-1.5">
          <h2 className="text-xl font-bold text-white tracking-tight">Welcome to Moxy Play!</h2>
          <p className="text-xs text-slate-300">Play. Challenge. Win. — 100% Free Multiplayer</p>
        </div>

        <div className="space-y-3 bg-slate-950/70 rounded-2xl p-4 border border-slate-800 text-xs text-slate-300">
          <div className="flex items-start gap-2.5">
            <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
            <span>
              <strong>Zero Stakes:</strong> All matches are free-to-play with zero financial risk or
              cash wagers.
            </span>
          </div>
          <div className="flex items-start gap-2.5">
            <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
            <span>
              <strong>Fair Play:</strong> Cheating, abuse, and automated bots are strictly
              prohibited.
            </span>
          </div>
          <div className="flex items-start gap-2.5">
            <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
            <span>
              <strong>Privacy Protection:</strong> Your Telegram ID and display name are used solely
              to establish game sessions.
            </span>
          </div>
        </div>

        {/* Legal Notice & Policy Links */}
        <div className="p-3 rounded-xl bg-purple-950/50 border border-purple-500/20 text-[11px] text-purple-200/90 leading-relaxed space-y-1.5">
          <p className="font-semibold text-purple-300 flex items-center gap-1.5">
            <Sparkles className="w-3.5 h-3.5 text-purple-400" />
            Terms of Service & Privacy Notice
          </p>
          <p className="text-slate-300">
            {termsNotice ||
              'By proceeding to play free games on Moxy Play, you agree to our fair play guidelines and community rules.'}
          </p>
          {(termsUrl || privacyUrl) && (
            <div className="flex items-center gap-3 pt-0.5 text-purple-300 underline">
              {termsUrl && (
                <a href={termsUrl} target="_blank" rel="noreferrer">
                  Terms of Service
                </a>
              )}
              {privacyUrl && (
                <a href={privacyUrl} target="_blank" rel="noreferrer">
                  Privacy Policy
                </a>
              )}
            </div>
          )}
        </div>

        {error && (
          <div className="p-3 rounded-xl bg-rose-950/60 border border-rose-500/30 text-rose-300 text-xs">
            {error}
          </div>
        )}

        <button
          onClick={handleAccept}
          disabled={loading}
          className="w-full py-3.5 px-4 rounded-xl bg-purple-600 hover:bg-purple-500 active:scale-[0.98] disabled:opacity-50 transition font-semibold text-sm text-white shadow-lg shadow-purple-600/30 flex items-center justify-center gap-2"
        >
          {loading ? 'Activating Account...' : 'Agree & Enter Arena'}
        </button>
      </div>
    </div>
  );
};
