import { useState, useCallback, useEffect, useRef } from 'react';
import { Capacitor } from '@capacitor/core';
import { supabase } from '../supabaseClient';
import { useCurrentUser } from './useCommunity';

// Hachage local (SHA-256). Le numéro/e-mail en clair ne quitte jamais l'appareil.
async function sha256Hex(text) {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return Array.from(new Uint8Array(buf)).map((b) => b.toString(16).padStart(2, '0')).join('');
}

function normalizeEmail(raw) {
  if (!raw) return null;
  const v = raw.trim().toLowerCase();
  return v || null;
}

// Indicatifs courants (Afrique + international). Sert uniquement à retrouver la forme locale d'un numéro déjà international.
const COMMON_CALLING_CODES = [
  225, 221, 223, 226, 227, 228, 229, 224, 237, 243, 234, 233, 255, 254, 256,
  27, 20, 212, 213, 216, 218, 249, 251,
  33, 1, 44, 49, 34, 39, 351, 32, 41, 7, 86, 91, 81, 82, 55, 52, 61,
];

function expandPhoneVariants(raw) {
  let cleaned = (raw || '').replace(/[^\d+]/g, '');
  if (!cleaned) return [];
  if (cleaned.startsWith('00')) cleaned = '+' + cleaned.slice(2);

  const variants = new Set();
  if (cleaned.startsWith('+')) {
    const bare = cleaned.slice(1);
    variants.add(cleaned);
    variants.add(bare);
    for (const cc of COMMON_CALLING_CODES) {
      const ccStr = String(cc);
      if (bare.startsWith(ccStr)) {
        const local = bare.slice(ccStr.length);
        if (local.length >= 6) {
          variants.add('0' + local);
          variants.add(local);
        }
      }
    }
  } else {
    variants.add(cleaned);
    variants.add(cleaned.replace(/^0+/, ''));
  }
  return [...variants].filter((v) => v.length >= 6);
}

function isContactsGranted(status) {
  const s = status?.contacts;
  return s === 'granted' || s === 'limited';
}

export function useContacts() {
  const { id } = useCurrentUser();
  const [syncing, setSyncing] = useState(false);
  const [progressLabel, setProgressLabel] = useState('');
  const [matches, setMatches] = useState([]);
  const [unmatched, setUnmatched] = useState([]);
  const [scanned, setScanned] = useState(null);
  const syncLockRef = useRef(false);
  const syncGenerationRef = useRef(0);

  useEffect(() => {
    syncGenerationRef.current += 1;
    syncLockRef.current = false;
    setSyncing(false);
    setProgressLabel('');
    setMatches([]);
    setUnmatched([]);
    setScanned(null);
  }, [id]);

  const isNative = Capacitor.isNativePlatform();
  const [webSupported] = useState(
    typeof navigator !== 'undefined' && 'contacts' in navigator && typeof window !== 'undefined' && 'ContactsManager' in window
  );
  const supported = isNative || webSupported;

  // Le serveur calcule les empreintes à partir des identifiants vérifiés du compte.
  const registerMyIdentifiers = useCallback(async () => {
    if (!id) throw new Error('Non connecté');
    const { data, error } = await supabase.rpc('register_my_contact_identifiers');
    if (error) throw error;
    const row = Array.isArray(data) ? data[0] : data;
    return { phone: Boolean(row?.has_phone), email: Boolean(row?.has_email) };
  }, [id]);

  const unregisterMyIdentifiers = useCallback(async () => {
    if (!id) throw new Error('Non connecté');
    const { error } = await supabase.from('contact_hashes').delete().eq('profile_id', id);
    if (error) throw error;
  }, [id]);

  const loadMyDiscoverability = useCallback(async () => {
    if (!id) return { phone: false, email: false, verifiedPhone: '' };
    const [{ data: rows, error }, { data: auth, error: authError }] = await Promise.all([
      supabase.from('contact_hashes').select('kind').eq('profile_id', id),
      supabase.auth.getUser(),
    ]);
    if (error) throw error;
    if (authError) throw authError;
    return {
      phone: (rows || []).some((r) => r.kind === 'phone'),
      email: (rows || []).some((r) => r.kind === 'email'),
      verifiedPhone: auth?.user?.phone_confirmed_at ? auth.user.phone || '' : '',
    };
  }, [id]);

  const sendPhoneCode = useCallback(async (phone) => {
    const { error } = await supabase.auth.updateUser({ phone });
    if (error) throw error;
  }, []);

  const confirmPhoneCode = useCallback(async (phone, token) => {
    const { error } = await supabase.auth.verifyOtp({ phone, token, type: 'phone_change' });
    if (error) throw error;
    const { error: privateError } = await supabase.rpc('update_my_private_profile', { p_phone: phone });
    if (privateError) throw privateError;
  }, []);

  const pickNativeContacts = useCallback(async () => {
    const { Contacts } = await import('@capacitor-community/contacts');
    try {
      let perm = await Contacts.checkPermissions();
      if (!isContactsGranted(perm)) {
        perm = await Contacts.requestPermissions();
        if (!isContactsGranted(perm)) throw new Error('CONTACTS_PERMISSION_DENIED');
      }
    } catch (e) {
      if (e.message === 'CONTACTS_PERMISSION_DENIED') throw e;
      console.warn('Permission contacts refusée/indisponible', e);
      return [];
    }
    const { contacts } = await Contacts.getContacts({
      projection: { name: true, phones: true, emails: true },
    });
    return (contacts || []).map((c) => ({
      name: c.name?.display ? [c.name.display] : [],
      tel: (c.phones || []).map((p) => p.number).filter(Boolean),
      email: (c.emails || []).map((e) => e.address).filter(Boolean),
    }));
  }, []);

  const pickWebContacts = useCallback(async () => {
    if (!webSupported) return [];
    try {
      const raw = await navigator.contacts.select(['name', 'tel', 'email'], { multiple: true });
      return raw || [];
    } catch (e) {
      console.warn('Contact Picker refusé ou indisponible', e);
      return [];
    }
  }, [webSupported]);

  const pickDeviceContacts = useCallback(async () => {
    if (isNative) return pickNativeContacts();
    return pickWebContacts();
  }, [isNative, pickNativeContacts, pickWebContacts]);

  const findMatches = useCallback(async (rawContacts, runId = syncGenerationRef.current) => {
    setSyncing(true);
    setProgressLabel(`Analyse de ${rawContacts.length} contact${rawContacts.length > 1 ? 's' : ''}…`);
    try {
      const variantOwners = new Map();
      rawContacts.forEach((c, idx) => {
        for (const t of c.tel || []) {
          for (const v of expandPhoneVariants(t)) {
            if (!variantOwners.has(v)) variantOwners.set(v, new Set());
            variantOwners.get(v).add(idx);
          }
        }
        for (const e of c.email || []) {
          const n = normalizeEmail(e);
          if (!n) continue;
          if (!variantOwners.has(n)) variantOwners.set(n, new Set());
          variantOwners.get(n).add(idx);
        }
      });

      const variants = [...variantOwners.keys()];
      if (!variants.length) {
        setMatches([]);
        setUnmatched([]);
        return [];
      }

      const hashList = await Promise.all(variants.map(sha256Hex));
      if (runId !== syncGenerationRef.current) return [];
      const hashToVariant = new Map(hashList.map((h, i) => [h, variants[i]]));
      const uniqueHashes = [...new Set(hashList)];

      setProgressLabel('Recherche des correspondances…');

      const CHUNK = 400;
      const chunks = [];
      for (let i = 0; i < uniqueHashes.length; i += CHUNK) {
        chunks.push(uniqueHashes.slice(i, i + CHUNK));
      }
      // 5 requêtes à la fois : un gros répertoire ne sature plus le réseau
      const rows = [];
      for (let i = 0; i < chunks.length; i += 5) {
        const parts = await Promise.all(
          chunks.slice(i, i + 5).map(async (chunk) => {
            const { data, error } = await supabase.rpc('find_users_by_contact_hashes', { hashes: chunk });
            if (error) throw error;
            return data || [];
          })
        );
        rows.push(...parts.flat());
        if (runId !== syncGenerationRef.current) return [];
      }
      if (runId !== syncGenerationRef.current) return [];

      const byId = new Map();
      const matchedIdx = new Set();
      for (const row of rows) {
        if (!byId.has(row.id)) byId.set(row.id, row);
        const variant = hashToVariant.get(row.matched_hash);
        const owners = variant ? variantOwners.get(variant) : null;
        owners?.forEach((idx) => matchedIdx.add(idx));
      }

      const merged = [...byId.values()].sort((a, b) =>
        (a.display_name || '').localeCompare(b.display_name || '')
      );
      // Sans doublons (même numéro / e-mail), triés par nom
      const unique = new Map();
      rawContacts.forEach((c, idx) => {
        if (matchedIdx.has(idx)) return;
        const key =
          expandPhoneVariants(c.tel?.[0])[0] || normalizeEmail(c.email?.[0]);
        if (key && !unique.has(key)) unique.set(key, { ...c, key });
      });
      const notYetThere = [...unique.values()].sort((a, b) =>
        (a.name?.[0] || a.key).localeCompare(b.name?.[0] || b.key)
      );

      setMatches(merged);
      setUnmatched(notYetThere);
      setScanned(rawContacts.length);
      return merged;
    } finally {
      if (runId === syncGenerationRef.current) {
        setSyncing(false);
        setProgressLabel('');
      }
    }
  }, []);

  const syncDeviceContacts = useCallback(async () => {
    if (syncLockRef.current) return [];
    syncLockRef.current = true;
    const runId = ++syncGenerationRef.current;
    setSyncing(true);
    setProgressLabel('Sélection des contacts…');
    try {
      const raw = await pickDeviceContacts();
      if (runId !== syncGenerationRef.current) return [];
      if (!raw.length) return []; // sélection annulée : on garde les résultats
      return await findMatches(raw, runId);
    } finally {
      if (runId === syncGenerationRef.current) {
        syncLockRef.current = false;
        setSyncing(false);
        setProgressLabel('');
      }
    }
  }, [pickDeviceContacts, findMatches]);

  const searchByIdentifier = useCallback(async (value) => {
    const v = (value || '').trim();
    if (!v) return null;
    const isEmail = v.includes('@');
    const variants = isEmail ? [normalizeEmail(v)].filter(Boolean) : expandPhoneVariants(v);
    if (!variants.length) return null;
    const hashes = [...new Set(await Promise.all(variants.map(sha256Hex)))];
    const { data, error } = await supabase.rpc('find_users_by_contact_hashes', { hashes });
    if (error) throw error;
    return data?.[0] || null;
  }, []);

  const inviteContact = useCallback((contact) => {
    const name = contact.name?.[0] || '';
    const text = `Salut${name ? ' ' + name.split(' ')[0] : ''} ! Rejoins-moi sur BAARO 🌍 : https://baaro-xi.vercel.app`;
    if (typeof navigator !== 'undefined' && navigator.share) {
      navigator.share({ text }).catch(() => {});
      return;
    }
    if (contact.tel?.[0]) {
      const tel = String(contact.tel[0]).replace(/[^\d+]/g, '');
      window.location.href = `sms:${tel}?body=${encodeURIComponent(text)}`;
    } else if (contact.email?.[0]) {
      window.location.href = `mailto:${contact.email[0]}?subject=${encodeURIComponent('Rejoins-moi sur BAARO')}&body=${encodeURIComponent(text)}`;
    }
  }, []);

  return {
    syncing,
    progressLabel,
    matches,
    unmatched,
    scanned,
    supported,
    isNative,
    registerMyIdentifiers,
    syncDeviceContacts,
    findMatches,
    searchByIdentifier,
    inviteContact,
    unregisterMyIdentifiers,
    loadMyDiscoverability,
    sendPhoneCode,
    confirmPhoneCode,
  };
}
