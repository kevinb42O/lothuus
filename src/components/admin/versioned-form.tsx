'use client';
import { useEffect, useRef, useState, type FormEvent } from 'react';

export type RegisterLeave = (handler: (() => Promise<boolean>) | null) => void;

type Fields = Record<string, string | boolean>;
type Edit = { version: number; base: Fields; changes: Fields; labels: Record<string, string> };

// Keep the revision and the fields first displayed together. A background
// refresh may only replace untouched values after the owner reviews it.
export function useVersionedForm(
  values: Fields,
  version: number,
  registerLeave: RegisterLeave,
  onSave: (fields: Fields, version: number) => Promise<boolean>,
  onResolve: () => void,
  reapply?: (changes: Fields, previous: Fields) => Fields,
) {
  const [edit, setEdit] = useState<Edit | null>(null);
  const [reset, setReset] = useState(0);
  const [saving, setSaving] = useState(false);
  const conflict = edit !== null && edit.version !== version;
  const base = edit?.base ?? values;
  const fields = { ...base, ...edit?.changes };
  const dirty = Boolean(edit);

  useEffect(() => {
    if (!dirty && !saving) return;
    registerLeave(async () => !saving && window.confirm('Je hebt nog wijzigingen die niet zijn opgeslagen. Wil je ze verwerpen?'));
    function warn(e: BeforeUnloadEvent) { e.preventDefault(); e.returnValue = ''; }
    window.addEventListener('beforeunload', warn);
    return () => { registerLeave(null); window.removeEventListener('beforeunload', warn); };
  }, [dirty, saving, registerLeave]);

  function read(event: FormEvent<HTMLFormElement>) {
    const data = new FormData(event.currentTarget);
    const changes: Fields = {};
    const labels: Record<string, string> = {};
    for (const [name, original] of Object.entries(base)) {
      const current = typeof original === 'boolean' ? data.has(name) : String(data.get(name) ?? '');
      if (current !== original) {
        changes[name] = current;
        labels[name] = event.currentTarget.querySelector(`[name="${name}"]`)?.closest('label')?.querySelector('span')?.textContent || name;
      }
    }
    const next = Object.keys(changes).length ? { base, changes, labels, version: edit?.version ?? version } : null;
    setEdit(next);
    return { ...base, ...changes };
  }
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (conflict || saving) return;
    const input = read(event);
    setSaving(true);
    try {
      if (await onSave(input, edit?.version ?? version)) {
        setEdit(null);
        setReset(n => n + 1);
      }
    } finally { setSaving(false); }
  }
  function resolve(keep: boolean) {
    onResolve();
    const pending = keep && reapply ? reapply(edit!.changes, base) : edit!.changes;
    const changes = Object.fromEntries(Object.entries(pending).filter(([name, value]) => value !== values[name]));
    setEdit(keep && Object.keys(changes).length ? { version, base: values, changes, labels: edit!.labels } : null);
    setReset(n => n + 1);
  }
  const warning = useRef<HTMLDivElement>(null);
  useEffect(() => { if (conflict && !saving) warning.current?.focus(); }, [conflict, saving]);
  const notice = conflict && !saving && (
    <div className="a-version-conflict" role="alert" tabIndex={-1} ref={warning}>
      <strong>Deze gegevens zijn intussen gewijzigd.</strong>
      <p>Gebruik de nieuwste versie of zet je eigen wijzigingen erop terug. Controleer daarna de velden en sla opnieuw op.</p>
      {Object.keys(edit.changes).filter(name => base[name] !== values[name] && values[name] !== fields[name]).map(name => {
        const label = edit.labels[name];
        const show = (value: string | boolean) => typeof value === 'boolean' ? (value ? 'Aan' : 'Uit') : value || 'Leeg';
        return <p key={name}><strong>{label || name}</strong><br />Opgeslagen · {show(values[name])}<br />Jouw invoer · {show(fields[name])}</p>;
      })}
      <div className="a-actions">
        <button type="button" className="a-secondary" onClick={() => resolve(false)}>Nieuwste versie gebruiken</button>
        <button type="button" className="a-button" onClick={() => resolve(true)}>Mijn wijzigingen opnieuw toepassen</button>
      </div>
    </div>
  );
  return {
    formProps: { onChange: read, onSubmit: submit },
    formKey: `${edit?.version ?? version}:${reset}`,
    dirty, fields, notice, disabled: conflict || saving,
  };
}
