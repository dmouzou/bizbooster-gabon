import React, { useEffect, useState } from 'react';
import { Building2, Upload, Plus, Trash2, Save, Loader2, ExternalLink } from 'lucide-react';
import { doc, getDoc } from 'firebase/firestore';
import { ref, uploadBytes, getDownloadURL } from 'firebase/storage';
import { httpsCallable } from 'firebase/functions';
import { db, functions, storage } from '../services/firebase';
import { CompanyContactPreset, CompanyProfile, UserProfile } from '../types';
import { GABON_PROVINCES } from '../data/gabonLocations';

interface CompanyShowcaseEditorProps {
  currentUser: UserProfile;
  onOpenCompanyPage?: (slugOrId: string) => void;
  onShowAlert?: (msg: string, type?: 'success' | 'error' | 'info') => void;
}

export const CompanyShowcaseEditor: React.FC<CompanyShowcaseEditorProps> = ({
  currentUser,
  onOpenCompanyPage,
  onShowAlert,
}) => {
  const [name, setName] = useState(currentUser.name || '');
  const [sector, setSector] = useState('');
  const [bio, setBio] = useState('');
  const [websiteUrl, setWebsiteUrl] = useState('');
  const [companyPhone, setCompanyPhone] = useState(currentUser.companyPhone || currentUser.contactPhone || '');
  const [businessAddress, setBusinessAddress] = useState(currentUser.businessAddress || '');
  const [province, setProvince] = useState(currentUser.location?.province || '');
  const [city, setCity] = useState(currentUser.location?.city || '');
  const [logoUrl, setLogoUrl] = useState('');
  const [slug, setSlug] = useState(currentUser.companySlug || '');
  const [presets, setPresets] = useState<CompanyContactPreset[]>([]);
  const [saving, setSaving] = useState(false);
  const [uploadingLogo, setUploadingLogo] = useState(false);

  const selectedProv = GABON_PROVINCES.find((p) => p.name === province);

  useEffect(() => {
    let cancelled = false;
    getDoc(doc(db, 'companies', currentUser.id))
      .then((snap) => {
        if (cancelled || !snap.exists()) return;
        const d = snap.data() as CompanyProfile;
        setName(d.name || currentUser.name || '');
        setSector(d.sector || '');
        setBio(d.bio || '');
        setWebsiteUrl(d.websiteUrl || '');
        setCompanyPhone(d.companyPhone || currentUser.companyPhone || '');
        setBusinessAddress(d.businessAddress || currentUser.businessAddress || '');
        setProvince(d.province || '');
        setCity(d.city || '');
        setLogoUrl(d.logoUrl || '');
        setSlug(d.slug || '');
        setPresets(Array.isArray(d.contactPresets) ? d.contactPresets : []);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [currentUser.id]);

  const handleLogoUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type) || file.size > 3 * 1024 * 1024) {
      onShowAlert?.('Logo accepté : JPG, PNG ou WebP (max 3 Mo).', 'error');
      return;
    }
    setUploadingLogo(true);
    try {
      const cleanName = file.name.replace(/[^a-zA-Z0-9._-]/g, '_');
      const path = `company_logos/${currentUser.id}/${Date.now()}_${cleanName}`;
      const r = ref(storage, path);
      await uploadBytes(r, file, { contentType: file.type });
      const url = await getDownloadURL(r);
      setLogoUrl(url);
      onShowAlert?.('Logo téléversé — cliquez sur Enregistrer la vitrine.', 'success');
    } catch (err: any) {
      onShowAlert?.(err?.message || 'Échec du téléversement du logo.', 'error');
    } finally {
      setUploadingLogo(false);
    }
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      const fn = httpsCallable<Record<string, unknown>, { success: boolean; slug: string }>(
        functions,
        'upsertCompanyProfile'
      );
      const res = await fn({
        name: name.trim(),
        sector: sector.trim(),
        bio: bio.trim(),
        websiteUrl: websiteUrl.trim(),
        companyPhone: companyPhone.trim(),
        businessAddress: businessAddress.trim(),
        province,
        city,
        logoUrl,
        contactPresets: presets,
      });
      if (res.data?.slug) setSlug(res.data.slug);
      onShowAlert?.('Page vitrine entreprise enregistrée !', 'success');
    } catch (err: any) {
      onShowAlert?.(err?.message || "Impossible d'enregistrer la vitrine.", 'error');
    } finally {
      setSaving(false);
    }
  };

  return (
    <form onSubmit={handleSave} className="mt-4 pt-4 border-t border-blue-200/80 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h5 className="text-xs font-black text-blue-950 uppercase tracking-wider flex items-center gap-1.5">
          <Building2 className="w-4 h-4 text-blue-700" />
          <span>Page Vitrine Publique & Modèles de Contacts</span>
        </h5>
        {slug && onOpenCompanyPage && (
          <button
            type="button"
            onClick={() => onOpenCompanyPage(slug)}
            className="text-xs font-bold text-blue-700 hover:underline inline-flex items-center gap-1 cursor-pointer"
          >
            <ExternalLink className="w-3.5 h-3.5" />
            <span>Voir ma page publique (/entreprise/{slug})</span>
          </button>
        )}
      </div>

      <div className="flex flex-wrap items-center gap-4">
        <div className="w-16 h-16 rounded-2xl bg-slate-100 border border-slate-200 overflow-hidden flex items-center justify-center shrink-0">
          {logoUrl ? (
            <img src={logoUrl} alt="Logo" className="w-full h-full object-cover" referrerPolicy="no-referrer" />
          ) : (
            <Building2 className="w-7 h-7 text-slate-400" />
          )}
        </div>
        <label className="px-3.5 py-2 bg-white hover:bg-slate-50 border border-slate-200 rounded-xl text-xs font-bold text-slate-700 inline-flex items-center gap-1.5 cursor-pointer">
          {uploadingLogo ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Upload className="w-3.5 h-3.5" />}
          <span>{uploadingLogo ? 'Envoi...' : 'Importer un logo'}</span>
          <input type="file" accept="image/jpeg,image/png,image/webp" className="hidden" onChange={handleLogoUpload} />
        </label>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
        <input
          type="text"
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder="Nom officiel de l'entreprise *"
          className="px-3 py-2 text-xs bg-white border border-slate-200 rounded-xl"
          required
        />
        <input
          type="text"
          value={sector}
          onChange={(e) => setSector(e.target.value)}
          placeholder="Secteur d'activité (ex: BTP, Immobilier, IT)"
          className="px-3 py-2 text-xs bg-white border border-slate-200 rounded-xl"
        />
        <input
          type="tel"
          value={companyPhone}
          onChange={(e) => setCompanyPhone(e.target.value)}
          placeholder="Téléphone public entreprise *"
          className="px-3 py-2 text-xs bg-white border border-slate-200 rounded-xl"
          required
        />
        <input
          type="url"
          value={websiteUrl}
          onChange={(e) => setWebsiteUrl(e.target.value)}
          placeholder="Site web / Portail RH (https://...)"
          className="px-3 py-2 text-xs bg-white border border-slate-200 rounded-xl"
        />
        <input
          type="text"
          value={businessAddress}
          onChange={(e) => setBusinessAddress(e.target.value)}
          placeholder="Adresse publique complète *"
          className="px-3 py-2 text-xs bg-white border border-slate-200 rounded-xl md:col-span-2"
          required
        />
        <select
          value={province}
          onChange={(e) => {
            setProvince(e.target.value);
            setCity('');
          }}
          className="px-3 py-2 text-xs bg-white border border-slate-200 rounded-xl"
        >
          <option value="">Province (optionnel)</option>
          {GABON_PROVINCES.map((p) => (
            <option key={p.code} value={p.name}>{p.name}</option>
          ))}
        </select>
        <select
          value={city}
          onChange={(e) => setCity(e.target.value)}
          disabled={!selectedProv}
          className="px-3 py-2 text-xs bg-white border border-slate-200 rounded-xl disabled:opacity-50"
        >
          <option value="">Ville (optionnel)</option>
          {(selectedProv?.cities || []).map((c) => (
            <option key={c.name} value={c.name}>{c.name}</option>
          ))}
        </select>
      </div>

      <textarea
        rows={3}
        maxLength={1500}
        value={bio}
        onChange={(e) => setBio(e.target.value)}
        placeholder="Présentation de votre entreprise, vos activités, vos recrutements..."
        className="w-full px-3 py-2 text-xs bg-white border border-slate-200 rounded-xl"
      />

      {/* Modèles de contacts sauvegardés */}
      <div className="space-y-2">
        <div className="flex items-center justify-between">
          <span className="text-[11px] font-bold text-slate-700 uppercase">
            Modèles de contacts rapides ({presets.length}/5)
          </span>
          {presets.length < 5 && (
            <button
              type="button"
              onClick={() =>
                setPresets((prev) => [
                  ...prev,
                  { id: `preset_${Date.now()}`, label: '', phones: [''], portalUrl: '' },
                ])
              }
              className="text-[11px] font-bold text-emerald-700 hover:underline inline-flex items-center gap-1 cursor-pointer"
            >
              <Plus className="w-3 h-3" />
              <span>Ajouter un modèle</span>
            </button>
          )}
        </div>
        {presets.map((pr, idx) => (
          <div key={pr.id} className="grid grid-cols-1 sm:grid-cols-4 gap-2 bg-slate-50 p-2.5 rounded-xl border border-slate-200 items-center">
            <input
              type="text"
              value={pr.label}
              onChange={(e) => {
                const next = [...presets];
                next[idx] = { ...pr, label: e.target.value };
                setPresets(next);
              }}
              placeholder="Ex: Service RH"
              className="px-2.5 py-1.5 text-xs bg-white border border-slate-200 rounded-lg"
            />
            <input
              type="text"
              value={(pr.phones || []).join(', ')}
              onChange={(e) => {
                const next = [...presets];
                next[idx] = {
                  ...pr,
                  phones: e.target.value.split(',').map((s) => s.trim()).filter(Boolean).slice(0, 3),
                };
                setPresets(next);
              }}
              placeholder="Numéros séparés par ,"
              className="px-2.5 py-1.5 text-xs bg-white border border-slate-200 rounded-lg"
            />
            <input
              type="url"
              value={pr.portalUrl || ''}
              onChange={(e) => {
                const next = [...presets];
                next[idx] = { ...pr, portalUrl: e.target.value };
                setPresets(next);
              }}
              placeholder="https://portail..."
              className="px-2.5 py-1.5 text-xs bg-white border border-slate-200 rounded-lg"
            />
            <button
              type="button"
              onClick={() => setPresets(presets.filter((_, i) => i !== idx))}
              className="p-1.5 text-rose-600 hover:bg-rose-50 rounded-lg justify-self-end cursor-pointer"
            >
              <Trash2 className="w-4 h-4" />
            </button>
          </div>
        ))}
      </div>

      <div className="flex justify-end">
        <button
          type="submit"
          disabled={saving}
          className="px-4 py-2 bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white text-xs font-black rounded-xl inline-flex items-center gap-1.5 cursor-pointer"
        >
          {saving ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Save className="w-3.5 h-3.5" />}
          <span>Enregistrer ma vitrine</span>
        </button>
      </div>
    </form>
  );
};
