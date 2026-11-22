import React, { useState } from 'react';
import { User, Trophy, Globe, Trash2, X, Check } from 'lucide-react';
import type { PlayerProfileResponse } from '../api/client.js';

interface ProfileModalProps {
  profile: PlayerProfileResponse;
  onClose: () => void;
  onUpdate: (data: { displayName?: string; locale?: string }) => Promise<void>;
  onRequestDeletion: () => Promise<void>;
}

export const ProfileModal: React.FC<ProfileModalProps> = ({
  profile,
  onClose,
  onUpdate,
  onRequestDeletion,
}) => {
  const [displayName, setDisplayName] = useState(profile.displayName);
  const [locale, setLocale] = useState(profile.locale);
  const [isUpdating, setIsUpdating] = useState(false);
  const [updateSuccess, setUpdateSuccess] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [confirmDelete, setConfirmDelete] = useState(false);
  const [isDeleting, setIsDeleting] = useState(false);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      setIsUpdating(true);
      setError(null);
      await onUpdate({ displayName, locale });
      setUpdateSuccess(true);
      setTimeout(() => setUpdateSuccess(false), 2000);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Update failed');
    } finally {
      setIsUpdating(false);
    }
  };

  const handleDelete = async () => {
    try {
      setIsDeleting(true);
      setError(null);
      await onRequestDeletion();
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Deletion request failed');
    } finally {
      setIsDeleting(false);
    }
  };

  return (
    <div className="fixed inset-0 bg-black/80 backdrop-blur-sm z-50 flex items-end sm:items-center justify-center p-4">
      <div className="bg-slate-900 border border-slate-800 rounded-3xl p-6 w-full max-w-md space-y-5 shadow-2xl max-h-[90vh] overflow-y-auto">
        {/* Header */}
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-3">
            <div className="w-12 h-12 rounded-full bg-purple-900/80 border border-purple-500/30 flex items-center justify-center text-purple-300">
              {profile.avatarUrl ? (
                <img
                  src={profile.avatarUrl}
                  alt={profile.displayName}
                  className="w-full h-full rounded-full object-cover"
                />
              ) : (
                <User className="w-6 h-6" />
              )}
            </div>
            <div>
              <h3 className="font-bold text-lg text-white leading-tight">{profile.displayName}</h3>
              <p className="text-xs text-slate-400">
                {profile.telegramUsername ? `@${profile.telegramUsername}` : 'Player Profile'}
              </p>
            </div>
          </div>
          <button
            onClick={onClose}
            className="w-8 h-8 rounded-full bg-slate-800 text-slate-400 hover:text-white flex items-center justify-center text-sm"
            aria-label="Close"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Status Badge */}
        <div className="flex items-center justify-between px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-xs">
          <span className="text-slate-400">Account Status</span>
          <span
            className={`font-semibold px-2.5 py-0.5 rounded-full text-[11px] ${
              profile.status === 'ACTIVE'
                ? 'bg-emerald-500/20 text-emerald-400 border border-emerald-500/30'
                : 'bg-amber-500/20 text-amber-400 border border-amber-500/30'
            }`}
          >
            {profile.status}
          </span>
        </div>

        {/* Stats Grid */}
        <div className="space-y-2">
          <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-300 uppercase tracking-wider">
            <Trophy className="w-3.5 h-3.5 text-purple-400" />
            <span>Match Statistics</span>
          </div>
          <div className="grid grid-cols-4 gap-2">
            <div className="bg-slate-950 p-2.5 rounded-xl border border-slate-800 text-center">
              <span className="block text-xs text-slate-500">Played</span>
              <span className="font-bold text-base text-white">
                {profile.stats?.gamesPlayed ?? 0}
              </span>
            </div>
            <div className="bg-slate-950 p-2.5 rounded-xl border border-slate-800 text-center">
              <span className="block text-xs text-emerald-500">Wins</span>
              <span className="font-bold text-base text-emerald-400">
                {profile.stats?.wins ?? 0}
              </span>
            </div>
            <div className="bg-slate-950 p-2.5 rounded-xl border border-slate-800 text-center">
              <span className="block text-xs text-rose-500">Losses</span>
              <span className="font-bold text-base text-rose-400">
                {profile.stats?.losses ?? 0}
              </span>
            </div>
            <div className="bg-slate-950 p-2.5 rounded-xl border border-slate-800 text-center">
              <span className="block text-xs text-amber-500">Draws</span>
              <span className="font-bold text-base text-amber-400">
                {profile.stats?.draws ?? 0}
              </span>
            </div>
          </div>
        </div>

        {/* Profile Settings Form */}
        <form onSubmit={handleSave} className="space-y-3.5 pt-2 border-t border-slate-800">
          <div className="space-y-1">
            <label className="text-xs text-slate-300 font-medium">Display Name</label>
            <input
              type="text"
              value={displayName}
              onChange={(e) => setDisplayName(e.target.value)}
              className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-sm text-white focus:outline-none focus:border-purple-500"
              maxLength={64}
              required
            />
          </div>

          <div className="space-y-1">
            <label className="text-xs text-slate-300 font-medium flex items-center gap-1.5">
              <Globe className="w-3.5 h-3.5 text-purple-400" />
              Language / Locale
            </label>
            <select
              value={locale}
              onChange={(e) => setLocale(e.target.value)}
              className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-sm text-white focus:outline-none focus:border-purple-500"
            >
              <option value="en">English (Default)</option>
              <option value="am">Amharic (አማርኛ)</option>
              <option value="om">Oromo (Afaan Oromoo)</option>
              <option value="ti">Tigrinya (ትግርኛ)</option>
            </select>
          </div>

          {error && (
            <div className="p-2.5 rounded-xl bg-rose-950/60 border border-rose-500/30 text-rose-300 text-xs">
              {error}
            </div>
          )}

          <button
            type="submit"
            disabled={isUpdating}
            className="w-full py-2.5 px-4 rounded-xl bg-purple-600 hover:bg-purple-500 active:scale-[0.98] disabled:opacity-50 transition font-semibold text-xs text-white shadow-md shadow-purple-600/30 flex items-center justify-center gap-1.5"
          >
            {updateSuccess ? (
              <>
                <Check className="w-4 h-4 text-emerald-300" />
                <span>Saved Successfully</span>
              </>
            ) : isUpdating ? (
              'Saving Changes...'
            ) : (
              'Save Profile'
            )}
          </button>
        </form>

        {/* Danger Zone: Account Deletion */}
        <div className="pt-3 border-t border-slate-800 space-y-2">
          {!confirmDelete ? (
            <button
              onClick={() => setConfirmDelete(true)}
              className="w-full py-2 px-3 rounded-xl bg-slate-950 hover:bg-rose-950/40 text-slate-400 hover:text-rose-400 border border-slate-800 text-xs transition flex items-center justify-center gap-1.5"
            >
              <Trash2 className="w-3.5 h-3.5" />
              <span>Request Account Deletion</span>
            </button>
          ) : (
            <div className="p-3 bg-rose-950/30 border border-rose-500/30 rounded-xl space-y-2 text-xs">
              <p className="text-rose-300 font-medium">
                Confirm account deletion? A 30-day grace period will apply.
              </p>
              <div className="flex gap-2">
                <button
                  onClick={handleDelete}
                  disabled={isDeleting}
                  className="flex-1 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-500 text-white font-semibold text-xs"
                >
                  {isDeleting ? 'Requesting...' : 'Yes, Delete'}
                </button>
                <button
                  onClick={() => setConfirmDelete(false)}
                  className="flex-1 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 text-xs"
                >
                  Cancel
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
