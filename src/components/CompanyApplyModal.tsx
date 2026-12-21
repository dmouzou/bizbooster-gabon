import React, { useState } from 'react';
import { X, Upload, FileText, ShieldCheck, Loader2, CheckCircle2, AlertTriangle } from 'lucide-react';
import { httpsCallable } from 'firebase/functions';
import { Ad, UserProfile } from '../types';
import { functions } from '../services/firebase';
import { uploadPrivateDocument } from '../utils/privateDocs';

interface CompanyApplyModalProps {
  ad: Ad;
  currentUser: UserProfile | null;
  onClose: () => void;
  onRequireAuth?: () => void;
  onOpenKyc?: () => void;
  onSuccess?: (message: string) => void;
}

export const CompanyApplyModal: React.FC<CompanyApplyModalProps> = ({
  ad,
  currentUser,
  onClose,
  onRequireAuth,
  onOpenKyc,
  onSuccess,
}) => {
  const isKycVerified = Boolean(
    currentUser?.isKycVerified || currentUser?.idVerificationStatus === 'VERIFIED'
  );
  const existingCvUrl = currentUser?.personalizationSignals ? '' : '';
  const [message, setMessage] = useState('');
  const [cvFile, setCvFile] = useState<File | null>(null);
  const [existingCvPath, setExistingCvPath] = useState<string>(existingCvUrl);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const lower = file.name.toLowerCase();
    if (!lower.endsWith('.pdf') && !lower.endsWith('.docx') && !lower.endsWith('.doc')) {
      setError('Formats acceptés : PDF ou DOCX uniquement.');
      return;
    }
    if (file.size > 15 * 1024 * 1024) {
      setError('Taille maximale : 15 Mo.');
      return;
    }
    setError(null);
    setCvFile(file);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!currentUser) {
      onRequireAuth?.();
      return;
    }
    if (!isKycVerified) {
      setError("La candidature en 1 clic est réservée aux comptes dont l'identité KYC est vérifiée.");
      return;
    }
    if (!cvFile && !existingCvPath) {
      setError('Veuillez joindre un CV (PDF ou DOCX).');
      return;
    }
    setSubmitting(true);
    setError(null);
    try {
      let cvPath = existingCvPath;
      let cvFileName = 'Curriculum_Vitae.pdf';
      let cvFileType = 'pdf';
      let cvFileSize = 0;

      if (cvFile) {
        cvPath = await uploadPrivateDocument(cvFile, 'cvs', currentUser.id, cvFile.name);
        cvFileName = cvFile.name;
        cvFileType = cvFile.name.split('.').pop()?.toLowerCase() || 'pdf';
        cvFileSize = cvFile.size;
      }

      const submitFn = httpsCallable<Record<string, unknown>, { success: boolean; applicationId: string }>(
        functions,
        'submitJobApplication'
      );
      await submitFn({
        adId: ad.id,
        cvPath,
        cvFileName,
        cvFileType,
        cvFileSize,
        message: message.trim(),
      });
      setDone(true);
      onSuccess?.('Votre candidature en 1 clic a bien été transmise au recruteur.');
    } catch (err: any) {
      setError(err?.message || "Impossible d'envoyer votre candidature.");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-60 bg-slate-950/75 backdrop-blur-xs flex items-center justify-center p-4"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        className="bg-white w-full max-w-lg rounded-3xl shadow-2xl border border-slate-200 overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="bg-emerald-900 text-white px-5 py-4 flex items-center justify-between">
          <div>
            <h3 className="text-base font-black">Postuler en 1 clic</h3>
            <p className="text-xs text-emerald-200 truncate max-w-sm">{ad.title}</p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Fermer"
            className="text-emerald-200 hover:text-white cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-5 space-y-4">
          {!currentUser ? (
            <div className="space-y-3 text-center py-4">
              <ShieldCheck className="w-10 h-10 text-emerald-700 mx-auto" />
              <p className="text-sm font-bold text-slate-900">
                Connectez-vous pour postuler en 1 clic
              </p>
              <p className="text-xs text-slate-600">
                Les candidatures intégrées sont réservées aux membres disposant d&apos;une identité KYC vérifiée.
              </p>
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onRequireAuth?.();
                }}
                className="px-5 py-2.5 bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-black rounded-xl cursor-pointer"
              >
                Se connecter / S&apos;inscrire
              </button>
            </div>
          ) : !isKycVerified ? (
            <div className="space-y-3 text-center py-4">
              <AlertTriangle className="w-10 h-10 text-amber-500 mx-auto" />
              <p className="text-sm font-bold text-slate-900">
                Vérification d&apos;identité KYC requise
              </p>
              <p className="text-xs text-slate-600">
                Pour protéger les recruteurs et garantir des candidatures authentiques, seuls les comptes KYC vérifiés peuvent utiliser la candidature en 1 clic.
              </p>
              {onOpenKyc && (
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    onOpenKyc();
                  }}
                  className="px-5 py-2.5 bg-amber-500 hover:bg-amber-600 text-slate-950 text-xs font-black rounded-xl cursor-pointer"
                >
                  Vérifier mon identité (KYC)
                </button>
              )}
            </div>
          ) : done ? (
            <div className="space-y-3 text-center py-6">
              <CheckCircle2 className="w-12 h-12 text-emerald-600 mx-auto" />
              <h4 className="text-base font-black text-slate-900">Candidature envoyée !</h4>
              <p className="text-xs text-slate-600">
                Suivez son avancement (Reçue → En cours → Présélectionnée / Non retenue) depuis l&apos;onglet <strong>Notifications</strong> de votre espace personnel.
              </p>
              <button
                type="button"
                onClick={onClose}
                className="px-5 py-2.5 bg-emerald-700 text-white text-xs font-black rounded-xl cursor-pointer"
              >
                Fermer
              </button>
            </div>
          ) : (
            <form onSubmit={handleSubmit} className="space-y-4">
              <div className="bg-emerald-50 border border-emerald-200 rounded-xl p-3 text-xs text-emerald-900 flex items-center gap-2">
                <ShieldCheck className="w-4 h-4 text-emerald-700 shrink-0" />
                <span>
                  Candidat vérifié : <strong>{currentUser.name}</strong> ({currentUser.contactPhone || currentUser.phoneNumber})
                </span>
              </div>

              <div className="space-y-1.5">
                <label className="block text-xs font-bold text-slate-700">
                  Joindre votre CV (PDF ou DOCX, max 15 Mo) *
                </label>
                <label className="flex items-center justify-center gap-2 border-2 border-dashed border-slate-300 hover:border-emerald-500 rounded-2xl p-4 cursor-pointer bg-slate-50 transition-colors">
                  <Upload className="w-4 h-4 text-emerald-700" />
                  <span className="text-xs font-bold text-slate-700 truncate">
                    {cvFile ? cvFile.name : 'Choisir un fichier PDF ou DOCX'}
                  </span>
                  <input
                    type="file"
                    accept=".pdf,.doc,.docx,application/pdf,application/msword,application/vnd.openxmlformats-officedocument.wordprocessingml.document"
                    className="hidden"
                    onChange={handleFileChange}
                  />
                </label>
                {cvFile && (
                  <p className="text-[11px] text-emerald-700 flex items-center gap-1 font-semibold">
                    <FileText className="w-3 h-3" />
                    <span>{cvFile.name} ({Math.max(1, Math.round(cvFile.size / 1024))} Ko) — stockage privé sécurisé</span>
                  </p>
                )}
              </div>

              <div className="space-y-1.5">
                <label className="block text-xs font-bold text-slate-700">
                  Note de motivation (optionnel)
                </label>
                <textarea
                  rows={3}
                  maxLength={1000}
                  value={message}
                  onChange={(e) => setMessage(e.target.value)}
                  placeholder="Présentez brièvement votre profil et vos disponibilités..."
                  className="w-full p-3 bg-slate-50 border border-slate-200 rounded-xl text-xs text-slate-900 focus:bg-white focus:ring-2 focus:ring-emerald-500 focus:outline-hidden"
                />
              </div>

              {error && (
                <p className="text-xs font-bold text-rose-700 bg-rose-50 border border-rose-200 rounded-xl p-2.5">
                  {error}
                </p>
              )}

              <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-100">
                <button
                  type="button"
                  onClick={onClose}
                  className="px-4 py-2 text-xs font-bold text-slate-600 hover:text-slate-900 cursor-pointer"
                >
                  Annuler
                </button>
                <button
                  type="submit"
                  disabled={submitting}
                  className="px-5 py-2.5 bg-emerald-700 hover:bg-emerald-800 disabled:opacity-50 text-white text-xs font-black rounded-xl flex items-center gap-2 cursor-pointer"
                >
                  {submitting && <Loader2 className="w-4 h-4 animate-spin" />}
                  <span>Envoyer ma candidature</span>
                </button>
              </div>
            </form>
          )}
        </div>
      </div>
    </div>
  );
};
