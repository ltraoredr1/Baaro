import { useCallback, useEffect, useState } from "react";
import { ChevronDown, ChevronUp, ListTodo, Loader2 } from "lucide-react";
import { supabase } from "../../supabaseClient.js";

const PRIORITY_RANK = { urgent: 0, high: 1, normal: 2, low: 3 };

export default function MyTasksPanel({ userId, C, onOpen }) {
  const [open, setOpen] = useState(false);
  const [tasks, setTasks] = useState([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  const load = useCallback(async () => {
    if (!userId) return;
    setLoading(true);
    setError("");
    try {
      const { data, error: loadError } = await supabase
        .from("community_space_tasks")
        .select("id,title,due_at,priority,status,group_id,group:groups(id,name)")
        .eq("assigned_to", userId)
        .neq("status", "done")
        .limit(50);
      if (loadError) throw loadError;
      setTasks((data || []).sort((a, b) => {
        const priority = (PRIORITY_RANK[a.priority] ?? 2) - (PRIORITY_RANK[b.priority] ?? 2);
        if (priority) return priority;
        return (a.due_at ? new Date(a.due_at).getTime() : Infinity) - (b.due_at ? new Date(b.due_at).getTime() : Infinity);
      }));
    } catch {
      setError("Tâches indisponibles pour le moment.");
    } finally {
      setLoading(false);
    }
  }, [userId]);

  useEffect(() => {
    if (open) void load();
  }, [open, load]);

  if (!userId) return null;

  return (
    <div className="rounded-xl border" style={{ borderColor: C.border, background: C.surface2 }}>
      <button type="button" onClick={() => setOpen((value) => !value)} aria-expanded={open} className="flex w-full items-center gap-2 px-3 py-2 text-xs font-bold" style={{ color: C.teal }}>
        <ListTodo size={14} />
        <span className="flex-1 text-left">Mes tâches (tous mes espaces)</span>
        {open ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
      </button>
      {open && (
        <div className="max-h-48 space-y-1 overflow-y-auto px-2 pb-2">
          {loading && <Loader2 size={16} className="mx-auto my-2 animate-spin" style={{ color: C.gold }} />}
          {error && <p role="alert" className="px-1 text-[11px] text-red-400">{error}</p>}
          {!loading && !error && tasks.length === 0 && <p className="px-1 text-[11px]" style={{ color: C.muted }}>Aucune tâche en cours.</p>}
          {tasks.map((task) => {
            const overdue = task.due_at && new Date(task.due_at).getTime() < Date.now();
            return (
              <button key={task.id} type="button" onClick={() => onOpen?.(task)} className="block w-full rounded-lg px-2 py-1.5 text-left" style={{ background: C.surface }}>
                <span className="block truncate text-xs font-semibold">{task.title}</span>
                <span className="block truncate text-[10px]" style={{ color: overdue ? "#ef4444" : C.muted }}>
                  {task.group?.name || "Espace"}{task.due_at ? ` · ${overdue ? "En retard" : "Échéance"} ${new Date(task.due_at).toLocaleDateString()}` : ""}
                </span>
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
