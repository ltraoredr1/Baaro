import { useState, useEffect, useCallback, useRef } from "react";
import { supabase } from "../supabaseClient.js";
import { handleDbError } from "../lib/dbErrors.js";

// Projection publique. Les données privées restent dans profile_private via RPC.
const PROFILE_SELECT =
  "id, display_name, handle, flag, bio, avatar_url, cover_url, location, country, updated_at, created_at";

function assert_user_id(user_id) {
  if (!user_id || typeof user_id !== "string") return false;
  if (user_id.startsWith("@") || (user_id.includes("@") && user_id.includes("."))) return false;
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(user_id);
}

export function useProfile(user_id, showToast) {
  const [profile, setProfile] = useState(null);
  const [contacts, setContacts] = useState({ phones: [], emails: [] });
  const [links, setLinks] = useState([]);
  const [socials, setSocials] = useState([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const loadVersion = useRef(0);

  const load = useCallback(async () => {
    const version = ++loadVersion.current;
    const isCurrent = () => loadVersion.current === version;
    if (!assert_user_id(user_id)) {
      setProfile(null);
      setContacts({ phones: [], emails: [] });
      setLinks([]);
      setSocials([]);
      setLoading(false);
      return;
    }
    setLoading(true);
    try {
      const [profileRes, contactsRes, linksRes, socialsRes] = await Promise.all([
        supabase.from("profiles").select(PROFILE_SELECT).eq("id", user_id).maybeSingle(),
        supabase.from("profile_contacts").select("id,contact_type,value,label,position,is_primary").eq("user_id", user_id).order("position"),
        supabase.from("profile_links").select("id,link_type,label,url,position").eq("user_id", user_id).order("position"),
        supabase.from("profile_social_links").select("id,platform,username,url,position").eq("user_id", user_id).order("platform"),
      ]);

      if (profileRes.error) throw profileRes.error;
      if (contactsRes.error && contactsRes.error.code !== "42P01") throw contactsRes.error;
      if (linksRes.error && linksRes.error.code !== "42P01") throw linksRes.error;
      if (socialsRes.error && socialsRes.error.code !== "42P01") throw socialsRes.error;

      if (!isCurrent()) return;
      let profileData = profileRes.data;
      if (!profileData) {
        const { data: { user } } = await supabase.auth.getUser();
        if (!isCurrent()) return;
        if (user?.id === user_id) {
          const fallback = {
            id: user_id,
            display_name: "Nouveau membre",
            handle: `membre-${user_id.slice(0, 8)}`,
            flag: "🌍",
            bio: "",
            avatar_url: null,
            cover_url: null,
            updated_at: new Date().toISOString(),
          };
          const { data: created, error: createErr } = await supabase
            .from("profiles")
            .upsert(fallback, { onConflict: "id" })
            .select(PROFILE_SELECT)
            .single();
          if (createErr) {
            console.error("[BAARO] Création profil échouée:", createErr);
          } else {
            profileData = created;
          }
        }
      }

      if (!isCurrent()) return;
      setProfile(profileData || { id: user_id, display_name: "Nouveau membre", handle: null, flag: "🌍", bio: "", avatar_url: null, cover_url: null });

      const allContacts = contactsRes.data || [];
      setContacts({
        phones: allContacts.filter((x) => x.contact_type === "phone"),
        emails: allContacts.filter((x) => x.contact_type === "email"),
      });
      setLinks(linksRes.data || []);
      setSocials(socialsRes.data || []);
    } catch (error) {
      if (isCurrent()) {
        handleDbError(error, showToast, "Erreur chargement profil");
        setProfile(null);
        setContacts({ phones: [], emails: [] });
        setLinks([]);
        setSocials([]);
      }
    } finally {
      if (isCurrent()) setLoading(false);
    }
  }, [user_id, showToast]);

  useEffect(() => {
    void load();
    return () => { loadVersion.current += 1; };
  }, [load]);

  const updateProfile = useCallback(
    async (updates) => {
      if (!assert_user_id(user_id)) return { ok: false };
      setSaving(true);
      try {
        const { data: authData, error: authError } = await supabase.auth.getUser();
        if (authError || authData.user?.id !== user_id) {
          throw new Error("PROFILE_OWNER_REQUIRED");
        }

        const accountId = authData.user.id;
        const assertActiveAccount = async () => {
          const { data, error } = await supabase.auth.getUser();
          if (error || data.user?.id !== accountId) {
            throw new Error("PROFILE_SESSION_CHANGED");
          }
        };

        const payload = { updated_at: new Date().toISOString() };
        const has = (k) => Object.prototype.hasOwnProperty.call(updates, k);

        if (has("birth_date") && updates.birth_date) {
          const value = String(updates.birth_date);
          const parsed = new Date(`${value}T00:00:00`);
          if (
            !/^\\d{4}-\\d{2}-\\d{2}$/.test(value) ||
            Number.isNaN(parsed.getTime()) ||
            parsed.toISOString().slice(0, 10) !== value ||
            parsed.getTime() > Date.now()
          ) {
            throw new Error("INVALID_BIRTH_DATE");
          }

          const minimumDate = new Date();
          minimumDate.setFullYear(minimumDate.getFullYear() - 13);
          if (parsed > minimumDate) throw new Error("BIRTH_DATE_AGE_LIMIT");
        }

        if (has("phone")) {
          const requestedPhone = String(updates.phone ?? "").trim();
          const verifiedPhone = String(authData.user.phone ?? "").trim();
          if (!requestedPhone || requestedPhone !== verifiedPhone) {
            throw new Error("PHONE_NOT_VERIFIED");
          }
        }

        if (has("display_name")) payload.display_name = updates.display_name?.trim() || "Nouveau membre";
        if (has("handle")) {
          const h = updates.handle?.trim();
          if (h && h !== "@membre") payload.handle = h;
        }
        if (has("flag")) payload.flag = updates.flag || "🌍";
        if (has("bio")) payload.bio = updates.bio?.trim() || "";
        if (has("avatar_url")) payload.avatar_url = updates.avatar_url ?? null;
        if (has("cover_url")) payload.cover_url = updates.cover_url ?? null;
        if (has("location")) payload.location = updates.location?.trim() || null;
        if (has("country")) payload.country = updates.country || null;

        const privatePayload = {};
        if (has("phone")) privatePayload.p_phone = String(updates.phone ?? "").trim();
        if (has("first_name")) privatePayload.p_first_name = String(updates.first_name ?? "").trim();
        if (has("last_name")) privatePayload.p_last_name = String(updates.last_name ?? "").trim();
        if (has("birth_date")) privatePayload.p_birth_date = updates.birth_date || null;
        if (Object.keys(privatePayload).length) {
          await assertActiveAccount();
          const { error: privateError } = await supabase.rpc("update_my_private_profile", privatePayload);
          if (privateError) throw privateError;
        }
        if (has("birth_date") && !updates.birth_date) {
          const { error: clearBirthDateError } = await supabase.rpc("clear_my_birth_date");
          if (clearBirthDateError) throw clearBirthDateError;
        }

        await assertActiveAccount();
        const { data, error } = await supabase
          .from("profiles")
          .update(payload)
          .eq("id", user_id)
          .select(PROFILE_SELECT)
          .single();

        if (error) throw error;

        setProfile((prev) => ({ ...prev, ...data }));
        showToast?.("Profil mis à jour", "success");
        return { ok: true, data };
      } catch (error) {
        handleDbError(error, showToast, "Impossible de sauvegarder le profil");
        return { ok: false };
      } finally {
        setSaving(false);
      }
    },
    [user_id, showToast]
  );

  return { profile, contacts, links, socials, loading, saving, updateProfile, reload: load };
}

export function useProfileStats(user_id) {
  const [stats, setStats] = useState({ followers: 0, following: 0, friends: 0, posts: 0, likes: 0 });
  useEffect(() => {
    let active = true;
    setStats({ followers: 0, following: 0, friends: 0, posts: 0, likes: 0 });
    if (!assert_user_id(user_id)) {
      return () => { active = false; };
    }
    (async () => {
      try {
        const { data, error } = await supabase.rpc("get_profile_stats", { p_user_id: user_id });
        if (error) throw error;
        const row = Array.isArray(data) ? data[0] : data;
        if (active) setStats({ followers: Number(row?.followers || 0), following: Number(row?.following || 0), friends: Number(row?.friends || 0), posts: Number(row?.posts || 0), likes: Number(row?.likes || 0) });
      } catch {
        try {
          const [fol, wing, friends, posts, likes] = await Promise.all([
            supabase.from("follows").select("follower_id", { count: "exact", head: true }).eq("followed_id", user_id).eq("status", "accepted"),
            supabase.from("follows").select("followed_id", { count: "exact", head: true }).eq("follower_id", user_id).eq("status", "accepted"),
            supabase.from("follows").select("follower_id", { count: "exact", head: true }).eq("followed_id", user_id).eq("status", "accepted").eq("is_friend", true),
            supabase.from("posts").select("id", { count: "exact", head: true }).eq("author_id", user_id),
            supabase.from("post_likes").select("post_id, posts!inner(author_id)", { count: "exact", head: true }).eq("posts.author_id", user_id),
          ]);
          const failed = [fol, wing, friends, posts, likes].find((result) => result.error);
          if (failed) throw failed.error;
          if (active) setStats({ followers: fol.count || 0, following: wing.count || 0, friends: friends.count || 0, posts: posts.count || 0, likes: likes.count || 0 });
        } catch {}
      }
    })();
    return () => { active = false; };
  }, [user_id]);
  return stats;
}
