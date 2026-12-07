import { userError } from "../lib/userError.js";
import { useEffect, useRef, useState } from 'react'
import { useParams, useNavigate } from 'react-router-dom'
import { supabase } from '../supabaseClient'
import { COLORS } from '../theme.js'

export default function InvitePage() {
  const { code } = useParams()
  const navigate = useNavigate()
  const [status, setStatus] = useState('loading')
  const [error, setError] = useState('')
  const [groupName, setGroupName] = useState('')
  const handledRef = useRef(false)

  useEffect(() => {
    async function handleInvite() {
      if (!code || handledRef.current) return
      handledRef.current = true

      try {
        const { data: { session } } = await supabase.auth.getSession()
        
        // PAS DE SESSION -> on laisse App.jsx gérer le pending
        if (!session) {
          try {
            localStorage.setItem('pending_invite_code', code.toUpperCase())
          } catch {}
          // On renvoie vers / qui affichera AuthScreen, pas /login qui n'existe pas
          navigate('/', { replace: true })
          return
        }

        const res = await fetch(`/api/invite/${code.toUpperCase()}`, {
          headers: { Authorization: `Bearer ${session.access_token}` }
        })
        const data = await res.json()
        if (!res.ok) throw new Error(data.error || 'Code invalide ou expiré')

        // Succès -> on nettoie
        try {
          localStorage.removeItem('pending_invite_code')
        } catch {}

        setGroupName(data.group_name || 'le groupe')
        setStatus('success')
        
        setTimeout(() => {
          navigate(`/community?group=${data.group_id}`, { replace: true })
        }, 1500)

      } catch (e) {
        setStatus('error')
        setError(userError(e))
      }
    }
    handleInvite()
  }, [code, navigate])

  return (
    <div className="min-h-screen flex items-center justify-center p-4" style={{ background: COLORS.bg, color: COLORS.ivory }}>
      <div className="border rounded-2xl p-8 w-full max-w-sm text-center" style={{ background: COLORS.panel, borderColor: COLORS.border }}>
        <div className="text-5xl mb-4">👥</div>
        <h1 className="text-xl font-bold mb-2">Invitation Baaro</h1>
        <p className="text-sm mb-6" style={{ color: COLORS.muted }}>
          Code: <span className="font-mono px-2 py-1 rounded" style={{ background: COLORS.surface2 }}>{code?.toUpperCase()}</span>
        </p>

        {status === 'loading' && (
          <div className="flex flex-col items-center gap-3">
            <div className="w-6 h-6 border-2 border-t-transparent rounded-full animate-spin" style={{ borderColor: COLORS.gold, borderTopColor: "transparent" }}></div>
            <p className="text-sm" style={{ color: COLORS.muted }}>Vérification du lien...</p>
          </div>
        )}
        {status === 'success' && (
          <div className="flex flex-col items-center gap-3">
            <div className="w-12 h-12 rounded-full flex items-center justify-center" style={{ background: COLORS.success, color: "var(--baaro-text-on-accent, #0B1220)" }}>✓</div>
            <p className="text-sm">Tu as rejoint <b>{groupName}</b> !</p>
            <p className="text-xs" style={{ color: COLORS.muted }}>Redirection...</p>
          </div>
        )}
        {status === 'error' && (
          <div className="flex flex-col items-center gap-3">
            <div className="w-12 h-12 rounded-full flex items-center justify-center" style={{ background: COLORS.danger, color: "#FFFFFF" }}>✕</div>
            <p className="text-sm" style={{ color: COLORS.danger }}>{error}</p>
            <button onClick={() => navigate('/', { replace: true })} className="mt-2 text-xs px-4 py-2 rounded-full" style={{ background: COLORS.surface2, color: COLORS.ivory }}>
              Accueil
            </button>
          </div>
        )}
      </div>
    </div>
  )
}
