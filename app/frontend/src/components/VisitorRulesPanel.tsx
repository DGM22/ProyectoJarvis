import { useEffect, useState } from 'react';
import { Plus, Trash2 } from 'lucide-react';
import {
  getVisitorRules,
  MAX_INSTRUCTION,
  MAX_REASON,
  MAX_RULES,
  saveVisitorRules,
  type VisitorRule,
} from '@/lib/api/visitorRules';
import { cn } from '@/lib/utils';
import { useCurrentUser } from '@/providers/AuthProvider';

const EXAMPLE: Omit<VisitorRule, 'id'> = {
  reason: 'Dejar un paquete de Amazon o Mercado Libre',
  instruction: 'Que lo deje en la caja gris junto a la puerta y darle las gracias',
  enabled: true,
};

function newId(): string {
  return `regla-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
}

/**
 * Excepciones de visitantes: "si viene a X → Jarvis hace Y" sin llamarte.
 * Solo el dueño las cambia. Nunca abren la puerta.
 */
export function VisitorRulesPanel() {
  const user = useCurrentUser();
  const canEdit = user?.role === 'owner';
  const [rules, setRules] = useState<VisitorRule[] | null>(null);
  const [saved, setSaved] = useState<VisitorRule[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    getVisitorRules()
      .then((loaded) => {
        setRules(loaded);
        setSaved(loaded);
      })
      .catch((err: unknown) =>
        setError(err instanceof Error ? err.message : 'No se pudieron cargar las reglas'),
      );
  }, []);

  if (!rules) {
    return error ? (
      <p className="text-sm text-danger-soft">{error}</p>
    ) : (
      <div className="h-32 animate-pulse rounded-2xl border border-border bg-surface" />
    );
  }

  const dirty = JSON.stringify(rules) !== JSON.stringify(saved);

  const patch = (id: string, change: Partial<VisitorRule>) => {
    setNotice(null);
    setRules(rules.map((rule) => (rule.id === id ? { ...rule, ...change } : rule)));
  };

  const save = async () => {
    setSaving(true);
    setError(null);
    try {
      const next = await saveVisitorRules(rules);
      setRules(next);
      setSaved(next);
      setNotice('Guardado. Jarvis lo usa desde el siguiente timbrazo.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo guardar');
    } finally {
      setSaving(false);
    }
  };

  const inputClass =
    'w-full rounded-xl border border-border bg-bg px-3 py-2 text-sm text-text-hi placeholder:text-text-low focus:border-accent-400 focus:outline-none disabled:opacity-60';

  return (
    <div className="space-y-3">
      {rules.length === 0 && (
        <p className="rounded-2xl border border-dashed border-border p-4 text-sm text-text-mid">
          Sin excepciones: Jarvis te llama para decidir cada visita.
        </p>
      )}

      {rules.map((rule, index) => (
        <div
          key={rule.id}
          className={cn(
            'space-y-2.5 rounded-2xl border bg-surface p-4',
            rule.enabled ? 'border-border' : 'border-border/50 opacity-70',
          )}
        >
          <div className="flex items-center justify-between gap-3">
            <span className="font-mono text-[11px] tracking-[.12em] text-text-low">
              EXCEPCIÓN {index + 1}
            </span>
            <div className="flex items-center gap-3">
              <label className="flex items-center gap-2 text-xs text-text-mid">
                <input
                  type="checkbox"
                  checked={rule.enabled}
                  disabled={!canEdit}
                  onChange={(event) => patch(rule.id, { enabled: event.target.checked })}
                  className="accent-[var(--color-accent-400)]"
                />
                Activa
              </label>
              {canEdit && (
                <button
                  type="button"
                  aria-label={`Borrar excepción ${index + 1}`}
                  onClick={() => setRules(rules.filter((item) => item.id !== rule.id))}
                  className="text-text-low hover:text-danger-soft"
                >
                  <Trash2 size={16} />
                </button>
              )}
            </div>
          </div>
          <label className="block space-y-1">
            <span className="text-xs text-text-mid">Si el visitante viene a…</span>
            <input
              value={rule.reason}
              maxLength={MAX_REASON}
              disabled={!canEdit}
              placeholder={EXAMPLE.reason}
              onChange={(event) => patch(rule.id, { reason: event.target.value })}
              className={inputClass}
            />
          </label>
          <label className="block space-y-1">
            <span className="text-xs text-text-mid">Jarvis le dice / hace…</span>
            <textarea
              value={rule.instruction}
              maxLength={MAX_INSTRUCTION}
              rows={2}
              disabled={!canEdit}
              placeholder={EXAMPLE.instruction}
              onChange={(event) => patch(rule.id, { instruction: event.target.value })}
              className={cn(inputClass, 'resize-y')}
            />
          </label>
        </div>
      ))}

      {canEdit ? (
        <div className="flex flex-wrap items-center gap-3">
          <button
            type="button"
            disabled={rules.length >= MAX_RULES}
            onClick={() =>
              setRules([
                ...rules,
                rules.length === 0
                  ? { id: newId(), ...EXAMPLE }
                  : { id: newId(), reason: '', instruction: '', enabled: true },
              ])
            }
            className="flex items-center gap-2 rounded-xl border border-border px-3 py-2 text-sm text-text-hi hover:border-accent-600/60 disabled:opacity-50"
          >
            <Plus size={16} /> Agregar excepción
          </button>
          <button
            type="button"
            disabled={!dirty || saving}
            onClick={() => void save()}
            className="rounded-xl bg-accent-400 px-4 py-2 text-sm font-semibold text-bg disabled:opacity-40"
          >
            {saving ? 'Guardando…' : 'Guardar'}
          </button>
          {notice && <span className="text-xs text-text-mid">{notice}</span>}
        </div>
      ) : (
        <p className="text-xs text-text-low">Solo el dueño de la casa puede cambiar esto.</p>
      )}
      <p className="text-xs text-text-low">
        Jarvis aplica estas excepciones sin llamarte. Nunca abren la puerta ni dicen si hay
        alguien en casa.
      </p>
      {error && (
        <p role="alert" className="text-sm text-danger-soft">
          {error}
        </p>
      )}
    </div>
  );
}
