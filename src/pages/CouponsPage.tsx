import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';

import { Field, Toggle } from '../components/form';
import { IconPlus } from '../components/icons';
import { Modal } from '../components/Modal';
import { ApiError, api } from '../lib/api';
import { getCategories } from '../lib/categories';
import { formatDate, formatMoney } from '../lib/format';
import type { Category, Coupon, Product } from '../lib/types';

interface FormState {
  code: string;
  type: Coupon['type'];
  value: string;
  buyQty: string;
  getQty: string;
  /** BUY_X_GET_Y: blank = no cap. */
  maxFreeUnits: string;
  /** BUY_X_GET_Y: both empty = every product. */
  eligibleProductIds: string[];
  eligibleCategoryIds: string[];
  autoApply: boolean;
  minCartValue: string;
  usageLimit: string;
  perUserLimit: string;
  expiresAt: string;
  active: boolean;
  description: string;
  listed: boolean;
  firstOrderOnly: boolean;
  /** Email or phone of the one customer it's for; blank = everyone. */
  customerContact: string;
}

const EMPTY: FormState = {
  code: '',
  type: 'PERCENT',
  value: '',
  buyQty: '1',
  getQty: '1',
  maxFreeUnits: '',
  eligibleProductIds: [],
  eligibleCategoryIds: [],
  autoApply: false,
  minCartValue: '',
  usageLimit: '',
  perUserLimit: '1',
  expiresAt: '',
  active: true,
  description: '',
  listed: false,
  firstOrderOnly: false,
  customerContact: '',
};

const discountLabel = (c: Coupon) =>
  [
    c.type === 'BUY_X_GET_Y'
      ? `Buy ${c.buyQty} get ${c.getQty} free`
      : c.type === 'PERCENT'
        ? `${c.value}% off`
        : `${formatMoney(c.value)} off`,
    c.type === 'BUY_X_GET_Y' && c.maxFreeUnits != null ? `max ${c.maxFreeUnits}` : null,
    c.autoApply ? 'auto' : null,
  ]
    .filter(Boolean)
    .join(' · ');

/** Which products a BUY_X_GET_Y coupon covers, for the list's rules column. */
const eligibilityLabel = (c: Coupon) => {
  const products = c.eligibleProductIds?.length ?? 0;
  const categories = c.eligibleCategoryIds?.length ?? 0;
  if (!products && !categories) return 'Any products';
  const parts = [
    products ? `${products} product${products === 1 ? '' : 's'}` : null,
    categories ? `${categories} categor${categories === 1 ? 'y' : 'ies'}` : null,
  ];
  return `On ${parts.filter(Boolean).join(' + ')}`;
};
const isExpired = (c: Coupon) => !!c.expiresAt && new Date(c.expiresAt) < new Date();

export function CouponsPage() {
  const [coupons, setCoupons] = useState<Coupon[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [editingId, setEditingId] = useState<string | 'new' | null>(null);

  const load = useCallback(async () => {
    try {
      setCoupons((await api<{ data: Coupon[] }>('/admin/coupons')).data);
      setError(null);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  async function run(fn: () => Promise<unknown>) {
    setError(null);
    try {
      await fn();
      await load();
    } catch (e) {
      setError((e as Error).message);
    }
  }

  const toggleActive = (c: Coupon) =>
    run(() => api(`/admin/coupons/${c.id}`, { method: 'PATCH', body: JSON.stringify({ active: !c.active }) }));

  function remove(c: Coupon) {
    if (!confirm(`Delete coupon ${c.code}?`)) return;
    void run(() => api(`/admin/coupons/${c.id}`, { method: 'DELETE' }));
  }

  const totals = coupons.reduce(
    (t, c) => ({ uses: t.uses + c.uses, discount: t.discount + c.discountGiven, revenue: t.revenue + c.revenue }),
    { uses: 0, discount: 0, revenue: 0 },
  );
  const tiles = [
    { label: 'Live coupons', value: String(coupons.filter((c) => c.active && !isExpired(c)).length) },
    { label: 'Redemptions', value: String(totals.uses) },
    { label: 'Discount given', value: formatMoney(totals.discount) },
    { label: 'Revenue with coupons', value: formatMoney(totals.revenue) },
  ];

  return (
    <div className="space-y-5">
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        {tiles.map((t) => (
          <div key={t.label} className="card p-5">
            <p className="text-xs font-semibold tracking-wide text-ink-500 uppercase">{t.label}</p>
            <p className="mt-2 text-2xl font-extrabold tracking-tight text-ink-900">{t.value}</p>
          </div>
        ))}
      </div>

      <div className="flex items-center gap-3">
        <p className="text-sm text-ink-500">
          Coupon codes customers enter at checkout, or offers applied automatically. A used coupon can't be deleted —
          switch it off instead.
        </p>
        <button className="btn-primary ml-auto" onClick={() => setEditingId('new')}>
          <IconPlus width={16} height={16} />
          New coupon
        </button>
      </div>

      {error && (
        <p className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">{error}</p>
      )}

      {editingId && (
        <Modal onClose={() => setEditingId(null)}>
          <CouponForm
            key={editingId}
            coupon={editingId === 'new' ? null : (coupons.find((c) => c.id === editingId) ?? null)}
            onClose={() => setEditingId(null)}
            onSaved={() => {
              setEditingId(null);
              void load();
            }}
          />
        </Modal>
      )}

      <div className="card overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full min-w-[900px] text-sm">
            <thead className="bg-ink-50 text-left text-xs font-semibold tracking-wide text-ink-500 uppercase">
              <tr>
                <th className="px-4 py-3">Code</th>
                <th className="px-4 py-3">Rules</th>
                <th className="px-4 py-3">Used</th>
                <th className="px-4 py-3">Discount given</th>
                <th className="px-4 py-3">Revenue</th>
                <th className="px-4 py-3">Status</th>
                <th className="px-4 py-3 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-ink-100">
              {loading && (
                <tr>
                  <td colSpan={7} className="px-4 py-10 text-center text-ink-500">
                    Loading coupons...
                  </td>
                </tr>
              )}
              {!loading && coupons.length === 0 && (
                <tr>
                  <td colSpan={7} className="px-4 py-10 text-center text-ink-500">
                    No coupons yet.
                  </td>
                </tr>
              )}
              {coupons.map((c) => (
                <tr key={c.id} className="align-top hover:bg-ink-50/60">
                  <td className="px-4 py-3">
                    <p className="font-mono font-semibold text-ink-900">{c.code}</p>
                    <p className="text-xs text-ink-500">{discountLabel(c)}</p>
                  </td>
                  <td className="px-4 py-3 text-xs text-ink-500">
                    {c.type === 'BUY_X_GET_Y' && <p>{eligibilityLabel(c)}</p>}
                    {c.autoApply && <p className="text-brand-700">Applied automatically</p>}
                    {c.minCartValue != null && <p>Min cart {formatMoney(c.minCartValue)}</p>}
                    {c.perUserLimit != null && <p>{c.perUserLimit} per customer</p>}
                    {c.firstOrderOnly && <p>First order only</p>}
                    {c.customer && <p>Only for {c.customer.name ?? c.customer.email ?? c.customer.phone}</p>}
                    {c.listed && <p className="text-brand-700">Shown in the app's offers</p>}
                    <p>{c.expiresAt ? `${isExpired(c) ? 'Expired' : 'Expires'} ${formatDate(c.expiresAt)}` : 'No expiry'}</p>
                  </td>
                  <td className="px-4 py-3 text-ink-700">
                    {c.uses}
                    {c.usageLimit != null && <span className="text-ink-300"> / {c.usageLimit}</span>}
                    <p className="text-xs text-ink-300">{c.uniqueCustomers} customers</p>
                  </td>
                  <td className="px-4 py-3 text-ink-700">{formatMoney(c.discountGiven)}</td>
                  <td className="px-4 py-3 text-ink-700">{formatMoney(c.revenue)}</td>
                  <td className="px-4 py-3">
                    <button
                      onClick={() => toggleActive(c)}
                      className={`rounded-full px-2.5 py-1 text-xs font-semibold transition ${
                        c.active ? 'bg-brand-50 text-brand-700 hover:bg-brand-100' : 'bg-ink-100 text-ink-500 hover:bg-ink-100/70'
                      }`}
                    >
                      {c.active ? 'Active' : 'Off'}
                    </button>
                  </td>
                  <td className="px-4 py-3 text-right whitespace-nowrap">
                    <button onClick={() => setEditingId(c.id)} className="btn-ghost px-3 py-1.5 text-xs">
                      Edit
                    </button>
                    {c.uses === 0 && (
                      <button onClick={() => remove(c)} className="btn-ghost px-3 py-1.5 text-xs text-red-600 hover:bg-red-50">
                        Delete
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}

function CouponForm({ coupon, onClose, onSaved }: { coupon: Coupon | null; onClose: () => void; onSaved: () => void }) {
  const [form, setForm] = useState<FormState>(
    coupon
      ? {
          code: coupon.code,
          type: coupon.type,
          value: coupon.type === 'BUY_X_GET_Y' ? '' : String(coupon.value),
          buyQty: String(coupon.buyQty ?? 1),
          getQty: String(coupon.getQty ?? 1),
          maxFreeUnits: coupon.maxFreeUnits == null ? '' : String(coupon.maxFreeUnits),
          eligibleProductIds: coupon.eligibleProductIds ?? [],
          eligibleCategoryIds: coupon.eligibleCategoryIds ?? [],
          autoApply: coupon.autoApply ?? false,
          minCartValue: coupon.minCartValue == null ? '' : String(coupon.minCartValue),
          usageLimit: coupon.usageLimit == null ? '' : String(coupon.usageLimit),
          perUserLimit: coupon.perUserLimit == null ? '' : String(coupon.perUserLimit),
          expiresAt: coupon.expiresAt ? coupon.expiresAt.slice(0, 10) : '',
          active: coupon.active,
          description: coupon.description ?? '',
          listed: coupon.listed,
          firstOrderOnly: coupon.firstOrderOnly,
          customerContact: coupon.customer?.email ?? coupon.customer?.phone ?? '',
        }
      : EMPTY,
  );
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const set = <K extends keyof FormState>(key: K, value: FormState[K]) => setForm((f) => ({ ...f, [key]: value }));
  const num = (v: string) => (v.trim() === '' ? null : Number(v));

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setSaving(true);
    setError(null);
    const body = {
      code: form.code.trim(),
      type: form.type,
      ...(form.type === 'BUY_X_GET_Y'
        ? {
            value: 0,
            buyQty: Number(form.buyQty),
            getQty: Number(form.getQty),
            maxFreeUnits: num(form.maxFreeUnits),
            eligibleProductIds: form.eligibleProductIds,
            eligibleCategoryIds: form.eligibleCategoryIds,
          }
        : {
            value: Number(form.value),
            buyQty: null,
            getQty: null,
            maxFreeUnits: null,
            eligibleProductIds: [],
            eligibleCategoryIds: [],
          }),
      autoApply: form.autoApply,
      minCartValue: num(form.minCartValue),
      usageLimit: num(form.usageLimit),
      perUserLimit: num(form.perUserLimit),
      // valid through the end of the chosen day, local time
      expiresAt: form.expiresAt ? new Date(`${form.expiresAt}T23:59:59`).toISOString() : null,
      active: form.active,
      description: form.description.trim() || null,
      listed: form.listed,
      firstOrderOnly: form.firstOrderOnly,
      customerContact: form.customerContact.trim() || null,
    };
    try {
      await api(coupon ? `/admin/coupons/${coupon.id}` : '/admin/coupons', {
        method: coupon ? 'PATCH' : 'POST',
        body: JSON.stringify(body),
      });
      onSaved();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not save the coupon.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <form onSubmit={onSubmit} className="card space-y-4 p-5">
      <h3 className="text-sm font-bold text-ink-900">{coupon ? `Edit ${coupon.code}` : 'New coupon'}</h3>
      {error && <p className="text-sm text-red-600">{error}</p>}

      <div className="grid gap-4 sm:grid-cols-3">
        <Field label="Code" required hint="Stored upper-case.">
          <input
            className="field font-mono uppercase"
            value={form.code}
            onChange={(e) => set('code', e.target.value)}
            pattern="[A-Za-z0-9_\-]{3,32}"
            required
          />
        </Field>
        <Field label="Type" required>
          <select className="field" value={form.type} onChange={(e) => set('type', e.target.value as Coupon['type'])}>
            <option value="PERCENT">Percent off</option>
            <option value="FLAT">Flat ₹ off</option>
            <option value="BUY_X_GET_Y">Buy X get Y free</option>
          </select>
        </Field>
        {form.type === 'BUY_X_GET_Y' ? (
          <div className="grid grid-cols-2 gap-3">
            <Field label="Buy" required>
              <input className="field" type="number" min={1} step={1} value={form.buyQty} onChange={(e) => set('buyQty', e.target.value)} required />
            </Field>
            <Field label="Get free" required>
              <input className="field" type="number" min={1} step={1} value={form.getQty} onChange={(e) => set('getQty', e.target.value)} required />
            </Field>
          </div>
        ) : (
          <Field label={form.type === 'PERCENT' ? 'Percent' : 'Amount (₹)'} required>
            <input
              className="field"
              type="number"
              min={1}
              max={form.type === 'PERCENT' ? 100 : undefined}
              step="0.01"
              value={form.value}
              onChange={(e) => set('value', e.target.value)}
              required
            />
          </Field>
        )}
      </div>
      {form.type === 'BUY_X_GET_Y' && <BuyXGetYFields form={form} set={set} />}

      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Minimum cart value (₹)" hint="Blank = no minimum.">
          <input className="field" type="number" min={0} value={form.minCartValue} onChange={(e) => set('minCartValue', e.target.value)} />
        </Field>
        <Field label="Expires on" hint="Blank = never.">
          <input className="field" type="date" value={form.expiresAt} onChange={(e) => set('expiresAt', e.target.value)} />
        </Field>
        <Field label="Total uses allowed" hint="Blank = unlimited.">
          <input className="field" type="number" min={1} step={1} value={form.usageLimit} onChange={(e) => set('usageLimit', e.target.value)} />
        </Field>
        <Field label="Uses per customer" hint="1 = one-time per customer. Blank = unlimited.">
          <input className="field" type="number" min={1} step={1} value={form.perUserLimit} onChange={(e) => set('perUserLimit', e.target.value)} />
        </Field>
      </div>

      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Offer text" hint="One line shown in the app's offers list.">
          <input
            className="field"
            maxLength={120}
            placeholder="e.g. ₹100 off drip kits over ₹2,000"
            value={form.description}
            onChange={(e) => set('description', e.target.value)}
          />
        </Field>
        <Field label="Only for customer" hint="Their email or phone. Blank = anyone with the code.">
          <input
            className="field"
            placeholder="ramesh@example.com or 98765 43210"
            value={form.customerContact}
            onChange={(e) => set('customerContact', e.target.value)}
          />
        </Field>
      </div>

      <div className="space-y-3">
        <Toggle
          label="Active"
          hint="Customers can only apply active, unexpired coupons."
          checked={form.active}
          onChange={(v) => set('active', v)}
        />
        <Toggle
          label="Apply automatically"
          hint="No code needed — applied at checkout when the cart qualifies; the best offer wins."
          checked={form.autoApply}
          onChange={(v) => set('autoApply', v)}
        />
        <Toggle
          label="Show in the app's offers"
          hint="Lists it for every customer. A customer-only coupon always shows for that customer."
          checked={form.listed}
          onChange={(v) => set('listed', v)}
        />
        <Toggle
          label="First order only"
          hint="Only customers who haven't completed an order yet can use it."
          checked={form.firstOrderOnly}
          onChange={(v) => set('firstOrderOnly', v)}
        />
      </div>

      <div className="flex justify-end gap-2 border-t border-ink-100 pt-4">
        <button type="button" className="btn-ghost" onClick={onClose}>
          Cancel
        </button>
        <button className="btn-primary" disabled={saving}>
          {saving ? 'Saving...' : 'Save'}
        </button>
      </div>
    </form>
  );
}

type SetField = <K extends keyof FormState>(key: K, value: FormState[K]) => void;

/** Eligibility, cap and explanation for a BUY_X_GET_Y coupon. */
function BuyXGetYFields({ form, set }: { form: FormState; set: SetField }) {
  const [products, setProducts] = useState<Product[] | null>(null);
  const [categories, setCategories] = useState<Category[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    Promise.all([api<{ data: Product[] }>('/admin/products'), getCategories()])
      .then(([p, c]) => {
        if (!live) return;
        setProducts(p.data);
        setCategories(c);
      })
      .catch((e: Error) => live && setLoadError(e.message));
    return () => {
      live = false;
    };
  }, []);

  const productOptions = useMemo(
    () => (products ?? []).map((p) => ({ id: p.id, label: p.name, sub: p.sku })),
    [products],
  );
  const categoryOptions = useMemo(
    () => (categories ?? []).map((c) => ({ id: c.id, label: c.label ?? c.name })),
    [categories],
  );
  const buy = Number(form.buyQty) || 0;
  const get = Number(form.getQty) || 0;
  const everything = !form.eligibleProductIds.length && !form.eligibleCategoryIds.length;

  return (
    <div className="space-y-4 rounded-lg border border-ink-100 bg-ink-50/50 p-4">
      <p className="text-xs text-ink-500">
        Mix and match: any eligible products count; the cheapest ones go free. For every{' '}
        {buy + get || 'X+Y'} eligible items in the cart the customer pays for the {buy || 'X'} dearest and gets the{' '}
        {get || 'Y'} cheapest free{form.maxFreeUnits ? `, up to ${form.maxFreeUnits} free per order` : ''}.{' '}
        {everything ? 'Covers every product until you pick products or categories below.' : ''}
      </p>
      {loadError && <p className="text-xs text-red-600">Could not load products and categories: {loadError}</p>}
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Eligible products" hint="Empty (and no categories) = every product.">
          <MultiPicker
            options={productOptions}
            loading={!products && !loadError}
            value={form.eligibleProductIds}
            onChange={(v) => set('eligibleProductIds', v)}
            placeholder="Search products by name or SKU"
          />
        </Field>
        <Field label="Eligible categories" hint="A category also covers its sub-categories.">
          <MultiPicker
            options={categoryOptions}
            loading={!categories && !loadError}
            value={form.eligibleCategoryIds}
            onChange={(v) => set('eligibleCategoryIds', v)}
            placeholder="Search categories"
          />
        </Field>
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Max free units per order" hint="Blank = no cap.">
          <input
            className="field"
            type="number"
            min={1}
            step={1}
            value={form.maxFreeUnits}
            onChange={(e) => set('maxFreeUnits', e.target.value)}
          />
        </Field>
      </div>
    </div>
  );
}

interface PickerOption {
  id: string;
  label: string;
  sub?: string;
}

/** Searchable multi-select; the picked options show as removable chips. */
function MultiPicker({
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
