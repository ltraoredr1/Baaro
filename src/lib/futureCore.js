import { supabase } from '../supabaseClient.js';

export const FUTURE_CORE_MODULES = Object.freeze([
  'ai_agent',
  'trust',
  'anti_scam',
  'translator',
  'offline',
  'commerce',
  'creator',
  'observability',
]);

async function requireSupabaseSuccess(request) {
  const result = await request;
  if (result.error) throw result.error;
  return result;
}

export async function createAgentTask(user_id, goal) {
  const clean = String(goal || '').trim().slice(0, 2000);

  if (!user_id || !clean) {
    throw new Error('goal_required');
  }

  return requireSupabaseSuccess(
    supabase
      .from('ai_agent_tasks')
      .insert({
        user_id,
        goal: clean,
        status: 'awaiting_confirmation',
        requires_confirmation: true,
        plan: [{ step: 'analyze_goal', status: 'pending', attempts: 0 }],
      })
      .select('*')
      .single()
  );
}

export async function recordSafetySignal({
  targetType,
  targetId,
  riskLevel,
  reasons = [],
  action = 'review',
} = {}) {
  const allowedTypes = [
    'account', 'message', 'link', 'post', 'transaction', 'seller',
  ];
  const allowedRisks = ['low', 'medium', 'high', 'critical'];

  if (
    !allowedTypes.includes(targetType)
    || targetId == null
    || !String(targetId).trim()
    || String(targetId).length > 500
    || !allowedRisks.includes(riskLevel)
  ) {
    throw new Error('invalid_safety_signal');
  }

  if (action !== 'review') {
    throw new Error('client_cannot_set_safety_action');
  }

  if (!Array.isArray(reasons) || reasons.length > 20) {
    throw new Error('invalid_safety_reasons');
  }

  const cleanReasons = reasons.map((reason) => {
    if (typeof reason !== 'string' || !reason.trim() || reason.length > 300) {
      throw new Error('invalid_safety_reason');
    }
    return reason.trim();
  });

  return requireSupabaseSuccess(
    supabase.rpc('record_safety_signal', {
      p_target_type: targetType,
      p_target_id: String(targetId).trim(),
      p_risk_level: riskLevel,
      p_reasons: cleanReasons,
    })
  );
}

export async function enqueueOfflineOperation({
  user_id,
  clientId,
  operation,
  payload,
} = {}) {
  const cleanClientId = String(clientId || '').trim();
  const cleanOperation = String(operation || '').trim();

  if (!user_id || !cleanClientId || !cleanOperation) {
    throw new Error('invalid_offline_operation');
  }

  // Un clientId identifie une seule opération : ne jamais réinitialiser
  // une opération déjà enregistrée, même si elle est terminée ou en échec.
  const inserted = await requireSupabaseSuccess(
    supabase.from('offline_sync_queue').upsert({
      user_id,
      client_id: cleanClientId,
      operation: cleanOperation,
      payload: payload ?? {},
      status: 'pending',
      attempts: 0,
      next_attempt_at: new Date().toISOString(),
    }, {
      onConflict: 'user_id,client_id',
      ignoreDuplicates: true,
    }).select('*').maybeSingle()
  );

  if (inserted.data) return inserted;

  // Le conflit signifie que cet identifiant existe déjà.
  const existing = await requireSupabaseSuccess(
    supabase.from('offline_sync_queue')
      .select('*')
      .eq('user_id', user_id)
      .eq('client_id', cleanClientId)
      .maybeSingle()
  );

  if (!existing.data) {
    throw new Error('offline_operation_not_found');
  }

  if (existing.data.operation !== cleanOperation) {
    throw new Error('offline_client_id_conflict');
  }

  return existing;
}

export async function getFuturePreferences(user_id) {
  if (!user_id) return {};

  const { data, error } = await supabase
    .from('user_settings')
    .select('enabled_modules')
    .eq('user_id', user_id)
    .maybeSingle();

  if (error) throw error;

  if (!data?.enabled_modules || Object.keys(data.enabled_modules).length === 0) {
    return Object.fromEntries(
      FUTURE_CORE_MODULES.map((key) => [key, true])
    );
  }

  return data.enabled_modules;
}

export async function setFuturePreference(user_id, module_key, enabled) {
  if (!user_id || !module_key) {
    throw new Error('invalid_preference');
  }

  if (!FUTURE_CORE_MODULES.includes(module_key)) {
    throw new Error('unknown_module');
  }

  const current = await getFuturePreferences(user_id);
  const next = { ...current, [module_key]: !!enabled };

  const { data, error } = await supabase
    .from('user_settings')
    .upsert({
      user_id,
      enabled_modules: next,
      updated_at: new Date().toISOString(),
    }, { onConflict: 'user_id' })
    .select('enabled_modules')
    .single();

  if (error) throw error;
  if (!data?.enabled_modules) {
    throw new Error('preference_not_saved');
  }

  return data.enabled_modules;
}

export async function toggleFutureModule(user_id, module_key) {
  if (!user_id) throw new Error('invalid_preference');

  if (!FUTURE_CORE_MODULES.includes(module_key)) {
    throw new Error('unknown_module');
  }

  const current = await getFuturePreferences(user_id);
  return setFuturePreference(user_id, module_key, !current[module_key]);
}

export async function isModuleEnabled(user_id, module_key) {
  if (!FUTURE_CORE_MODULES.includes(module_key)) {
    throw new Error('unknown_module');
  }

  const prefs = await getFuturePreferences(user_id);
  return !!prefs[module_key];
}
