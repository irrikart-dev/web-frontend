import { useMemo, useState } from 'react';

export interface PickerOption {
  id: string;
  label: string;
  sub?: string;
}

/** Searchable multi-select; the picked options show as removable chips. */
export function MultiPicker({
  options,
  value,
  onChange,
  placeholder,
  loading,
}: {
  options: PickerOption[];
  value: string[];
  onChange: (ids: string[]) => void;
  placeholder: string;
  loading?: boolean;
}) {
  const [query, setQuery] = useState('');
  const [open, setOpen] = useState(false);
  const byId = useMemo(() => new Map(options.map((o) => [o.id, o])), [options]);
  const q = query.trim().toLowerCase();
  const matches = options
    .filter((o) => !value.includes(o.id))
    .filter((o) => !q || o.label.toLowerCase().includes(q) || o.sub?.toLowerCase().includes(q))
    .slice(0, 50);

  return (
    <div className="relative">
      {value.length > 0 && (
        <div className="mb-2 flex flex-wrap gap-1.5">
          {value.map((id) => (
            <span
              key={id}
              className="inline-flex max-w-full items-center gap-1 rounded-full bg-brand-50 py-0.5 pr-1 pl-2.5 text-xs font-medium text-brand-700"
            >
              <span className="truncate">{byId.get(id)?.label ?? (loading ? 'Loading…' : 'Deleted item')}</span>
              <button
                type="button"
                aria-label="Remove"
                className="rounded-full px-1 leading-none hover:bg-brand-100"
                onClick={() => onChange(value.filter((v) => v !== id))}
              >
                ×
              </button>
            </span>
          ))}
        </div>
      )}
      <input
        className="field"
        value={query}
        placeholder={loading ? 'Loading…' : placeholder}
        disabled={loading}
        onChange={(e) => {
          setQuery(e.target.value);
          setOpen(true);
        }}
        onFocus={() => setOpen(true)}
        // let a click on an option land before the list closes
        onBlur={() => setTimeout(() => setOpen(false), 150)}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            e.preventDefault();
            if (matches[0]) {
              onChange([...value, matches[0].id]);
              setQuery('');
            }
          } else if (e.key === 'Escape') {
            setOpen(false);
          }
        }}
      />
      {open && !loading && (
        <ul className="absolute z-20 mt-1 max-h-60 w-full overflow-y-auto rounded-lg border border-ink-100 bg-white py-1 text-sm shadow-lg">
          {matches.length === 0 && <li className="px-3 py-2 text-ink-300">No matches</li>}
          {matches.map((o) => (
            <li key={o.id}>
              <button
                type="button"
                className="flex w-full items-baseline gap-2 px-3 py-1.5 text-left hover:bg-ink-50"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => {
                  onChange([...value, o.id]);
                  setQuery('');
                }}
              >
                <span className="truncate text-ink-900">{o.label}</span>
                {o.sub && <span className="shrink-0 font-mono text-xs text-ink-300">{o.sub}</span>}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
