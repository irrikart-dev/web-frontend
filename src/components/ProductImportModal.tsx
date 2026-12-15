import { useEffect, useRef, useState } from 'react';
import { readSheet } from 'read-excel-file/browser';

import { Modal } from './Modal';
import { ApiError, api } from '../lib/api';
import { parseProductSheet, type ParsedRow } from '../lib/productImport';
import { invalidateBrands } from '../lib/brands';
import { invalidateCategories } from '../lib/categories';
import { getVendors } from '../lib/vendors';
import type { Brand, Category, Vendor } from '../lib/types';

// rows per request — each is a full product create, so this keeps one request
// well inside the serverless time limit (the backend caps it at 50)
const BATCH = 20;
const MAX_ROWS = 1000;

type Step =
  | { kind: 'pick' }
  | { kind: 'review'; fileName: string; rows: ParsedRow[] }
  | { kind: 'importing'; done: number; total: number }
  | { kind: 'done'; created: number; failed: { row: number; name: string; error: string }[] };

/** Admin bulk create from the downloadable .xlsx template: parse and check every
 * row in the browser, then create the valid ones in batches. */
export function ProductImportModal({
  categories,
  brands,
  onClose,
  onImported,
}: {
  categories: Category[];
  brands: Brand[];
  onClose: () => void;
  /** called once after an import that created at least one product */
  onImported: (created: number) => void;
}) {
  const [step, setStep] = useState<Step>({ kind: 'pick' });
  const [vendors, setVendors] = useState<Vendor[]>([]);
  const [vendorId, setVendorId] = useState('');
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    getVendors()
      .then((v) => {
        setVendors(v);
        setVendorId((id) => id || v[0]?.id || '');
      })
      .catch((e) => setError((e as Error).message));
  }, []);

  async function onFile(file: File) {
    setError(null);
    try {
      const sheet = await readSheet(file, 'Products');
      const result = parseProductSheet(sheet, { categories, brands, vendors, defaultVendorId: vendorId });
      if (!result.ok) return setError(result.error);
      if (!result.rows.length) return setError('The Products sheet has no rows to import.');
      if (result.rows.length > MAX_ROWS) return setError(`Up to ${MAX_ROWS} rows per file — split it and import in parts.`);
      setStep({ kind: 'review', fileName: file.name, rows: result.rows });
    } catch {
      setError('Could not read that file. Use the .xlsx template, with the products on a sheet named "Products".');
    }
  }

  // one import at a time: a second click used to start a second run that created
  // every new category and every product again
  const running = useRef(false);

  async function runImport(rows: ParsedRow[]) {
    if (running.current) return;
    running.current = true;
    try {
      await importRows(rows);
    } finally {
      running.current = false;
    }
  }

  async function importRows(rows: ParsedRow[]) {
    let valid = rows.filter((r) => r.payload);
    // leave the review screen (and its Import button) before the first request
    setStep({ kind: 'importing', done: 0, total: valid.length });
    const failed: { row: number; name: string; error: string }[] = [];
    let created = 0;

    // Brands and categories the sheet names that don't exist yet: create each once.
    // The list is re-fetched so one made by an earlier import isn't created twice.
    async function createMissing(
      field: 'newBrand' | 'newCategory',
      path: string,
      what: string,
      assign: (row: ParsedRow, id: string) => void,
      invalidate: () => void,
    ) {
      const wanted = valid.filter((r) => r[field]);
      if (!wanted.length) return;
      const ids = new Map<string, string>();
      const errors = new Map<string, string>();
      try {
        const r = await api<{ data: (Brand | Category)[] }>(path);
        for (const b of r.data) if (!('parentId' in b) || !b.parentId) ids.set(b.name.trim().toLowerCase(), b.id);
      } catch {
        // fall through: the server reuses a same-name brand/category rather than duplicating it
      }
      for (const row of wanted) {
        const name = row[field]!;
        const k = name.toLowerCase();
        if (ids.has(k) || errors.has(k)) continue;
        try {
          const r = await api<{ data: { id: string } }>(path, { method: 'POST', body: JSON.stringify({ name }) });
          ids.set(k, r.data.id);
          invalidate(); // cached lists would show the new one's raw id
        } catch (e) {
          errors.set(k, `Couldn't create ${what} "${name}": ${e instanceof ApiError ? e.fullMessage : 'request failed'}`);
        }
      }
      valid = valid.filter((row) => {
        if (!row[field]) return true;
        const k = row[field]!.toLowerCase();
        if (errors.has(k)) {
          failed.push({ row: row.row, name: row.name, error: errors.get(k)! });
          return false;
        }
        assign(row, ids.get(k)!);
        return true;
      });
    }
    await createMissing('newBrand', '/admin/brands', 'brand', (row, id) => (row.payload!.brandId = id), invalidateBrands);
    await createMissing('newCategory', '/admin/categories', 'category', (row, id) => (row.payload!.category = id), invalidateCategories);
    setStep({ kind: 'importing', done: 0, total: valid.length });
    for (let i = 0; i < valid.length; i += BATCH) {
      const batch = valid.slice(i, i + BATCH);
      try {
        const r = await api<{ data: { results: { index: number; ok: boolean; error?: string }[] } }>(
          '/admin/products/import',
          { method: 'POST', body: JSON.stringify({ products: batch.map((b) => b.payload) }) },
        );
        for (const res of r.data.results) {
          if (res.ok) created++;
          else failed.push({ row: batch[res.index].row, name: batch[res.index].name, error: res.error ?? 'Failed' });
        }
      } catch (e) {
        // the whole batch was refused (e.g. signed out) — report each row, keep going
        const msg = e instanceof ApiError ? e.fullMessage : 'Request failed';
        for (const b of batch) failed.push({ row: b.row, name: b.name, error: msg });
      }
      setStep({ kind: 'importing', done: Math.min(i + BATCH, valid.length), total: valid.length });
    }
    setStep({ kind: 'done', created, failed });
    if (created) onImported(created);
  }

  const busy = step.kind === 'importing';

  return (
    // closing mid-import would hide progress while requests carry on
    <Modal onClose={busy ? () => {} : onClose}>
      <div className="card space-y-5 p-6">
        <div className="flex items-start justify-between gap-4">
          <div>
            <h2 className="text-lg font-bold text-ink-900">Import products from Excel</h2>
            <p className="text-sm text-ink-500">One product per row. Every row is checked before anything is saved.</p>
          </div>
          {!busy && (
            <button type="button" className="btn-ghost" onClick={onClose}>
              Close
            </button>
          )}
        </div>

        {error && (
          <p className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">{error}</p>
        )}

        {step.kind === 'pick' && (
          <div className="space-y-4">
            <ol className="list-decimal space-y-1 pl-5 text-sm text-ink-700">
              <li>
                <a href="/product-import-template.xlsx" download className="font-semibold text-brand-600 hover:underline">
                  Download the template
                </a>{' '}
                and fill one row per product. The "How to fill" sheet explains each column.
              </li>
              <li>A Category or Brand not in the dashboard yet is created for you. Vendor must match an existing one.</li>
              <li>Photos go in as web links. To use photos from your computer, add them on the product page afterwards.</li>
            </ol>
            <label className="block">
              <span className="label">Vendor for rows that leave Vendor blank</span>
              <select className="field" value={vendorId} onChange={(e) => setVendorId(e.target.value)}>
                {vendors.map((v) => (
                  <option key={v.id} value={v.id}>
                    {v.storeName}
                  </option>
                ))}
              </select>
            </label>
            <label className="btn-primary w-full cursor-pointer justify-center">
              Choose .xlsx file
              <input
                type="file"
                accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
                className="hidden"
                disabled={!vendorId}
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  e.target.value = '';
                  if (f) void onFile(f);
                }}
              />
            </label>
          </div>
        )}

        {step.kind === 'review' && <Review step={step} onBack={() => setStep({ kind: 'pick' })} onImport={runImport} />}

        {step.kind === 'importing' && (
          <div className="space-y-2">
            <p className="text-sm font-medium text-ink-700">
              Importing {step.done} of {step.total}... keep this window open.
            </p>
            <div className="h-2 overflow-hidden rounded-full bg-ink-100">
              <div
                className="h-full bg-brand-500 transition-all"
                style={{ width: `${step.total ? (step.done / step.total) * 100 : 0}%` }}
              />
            </div>
          </div>
        )}

        {step.kind === 'done' && (
          <div className="space-y-3">
            <p className="text-sm font-semibold text-ink-900">
              {step.created} product{step.created === 1 ? '' : 's'} created
              {step.failed.length > 0 && `, ${step.failed.length} failed`}.
            </p>
            {step.failed.length > 0 && <RowTable rows={step.failed.map((f) => ({ ...f, problems: [f.error] }))} />}
            <button type="button" className="btn-ghost" onClick={() => setStep({ kind: 'pick' })}>
              Import another file
            </button>
          </div>
        )}
      </div>
    </Modal>
  );
}

function Review({
  step,
  onBack,
  onImport,
}: {
  step: { fileName: string; rows: ParsedRow[] };
  onBack: () => void;
  onImport: (rows: ParsedRow[]) => void;
}) {
  const ready = step.rows.filter((r) => r.payload).length;
  const problems = step.rows.filter((r) => !r.payload);
  const unique = (field: 'newBrand' | 'newCategory') => [
    ...new Map(step.rows.filter((r) => r.payload && r[field]).map((r) => [r[field]!.toLowerCase(), r[field]!])).values(),
  ];
  const newBrands = unique('newBrand');
  const newCategories = unique('newCategory');

  return (
    <div className="space-y-4">
      <p className="text-sm text-ink-700">
        <span className="font-semibold">{step.fileName}</span>: {ready} ready to import
        {problems.length > 0 && (
          <span className="text-red-700">
            , {problems.length} with problems (skipped — fix them in the sheet and import those rows again)
          </span>
        )}
        .
      </p>
      {newBrands.length > 0 && (
        <p className="rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-800">
          New brand{newBrands.length > 1 ? 's' : ''} will be created: <span className="font-semibold">{newBrands.join(', ')}</span>.
          Check the spelling — a typo makes a separate brand.
        </p>
      )}
      {newCategories.length > 0 && (
        <p className="rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-800">
          New categor{newCategories.length > 1 ? 'ies' : 'y'} will be created: <span className="font-semibold">{newCategories.join(', ')}</span>.
          Check the spelling — a typo makes a separate category.
        </p>
      )}
      {problems.length > 0 && <RowTable rows={problems.map((r) => ({ row: r.row, name: r.name, problems: r.errors }))} />}
      {ready > 0 && (
        <details className="text-sm">
          <summary className="cursor-pointer font-medium text-ink-700">Show the {ready} ready rows</summary>
          <ul className="mt-2 max-h-48 space-y-1 overflow-y-auto text-ink-500">
            {step.rows
              .filter((r) => r.payload)
              .map((r) => (
                <li key={r.row}>
                  Row {r.row}: {r.name} · {r.categoryName} · ₹{r.price}
                  {r.variantCount > 1 && ` · ${r.variantCount} variants`}
                </li>
              ))}
          </ul>
        </details>
      )}
      <div className="flex justify-end gap-2">
        <button type="button" className="btn-ghost" onClick={onBack}>
          Choose another file
        </button>
        <button type="button" className="btn-primary" disabled={!ready} onClick={() => onImport(step.rows)}>
          Import {ready} product{ready === 1 ? '' : 's'}
        </button>
      </div>
    </div>
  );
}

function RowTable({ rows }: { rows: { row: number; name: string; problems: string[] }[] }) {
  return (
    <div className="max-h-64 overflow-y-auto rounded-lg border border-ink-100">
      <table className="w-full text-left text-sm">
        <thead className="sticky top-0 bg-ink-50 text-xs text-ink-500">
          <tr>
            <th className="px-3 py-2 font-semibold">Row</th>
            <th className="px-3 py-2 font-semibold">Product</th>
            <th className="px-3 py-2 font-semibold">Problem</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-ink-100">
          {rows.map((r) => (
            <tr key={r.row} className="align-top">
              <td className="px-3 py-2 text-ink-500">{r.row}</td>
              <td className="px-3 py-2 font-medium text-ink-900">{r.name || '—'}</td>
              <td className="px-3 py-2 text-red-700">
                {r.problems.map((p, i) => (
                  <div key={i}>{p}</div>
                ))}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
