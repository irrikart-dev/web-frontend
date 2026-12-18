import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';

import { Field } from '../components/form';
import { MultiPicker } from '../components/Picker';
import { ApiError, api } from '../lib/api';
import { getCategories } from '../lib/categories';
import { formatDate } from '../lib/format';
import type { Category, NotificationCampaign, Product } from '../lib/types';

const TITLE_MAX = 65;
const BODY_MAX = 240;

/** What tapping the notification opens. Each maps to a route the app understands. */
type Target = 'none' | 'category' | 'product' | 'orders' | 'rfq' | 'url';

const TARGETS: { value: Target; label: string }[] = [
  { value: 'none', label: 'Notifications screen (default)' },
  { value: 'category', label: 'A category' },
  { value: 'product', label: 'A product' },
  { value: 'orders', label: 'Their orders' },
  { value: 'rfq', label: 'Bulk quote form' },
  { value: 'url', label: 'A website link' },
];

/** The app link for a target, or undefined when it isn't complete yet. */
function buildLink(target: Target, id: string, url: string): string | undefined {
  switch (target) {
    case 'category':
      return id ? `/category/${id}` : undefined;
    case 'product':
      return id ? `/product/${id}` : undefined;
    case 'orders':
      return '/orders';
    case 'rfq':
      return '/rfq';
    case 'url':
      return /^https?:\/\/\S+\.\S+/.test(url.trim()) ? url.trim() : undefined;
    default:
      return undefined;
  }
}

/**
 * Broadcast composer. Every active customer gets it in the app's notification
 * centre, and as a push on each phone they're signed in on. Order, return and
 * refund updates are sent automatically — this is for announcements and offers.
 */
export function NotificationsPage() {
  const [campaigns, setCampaigns] = useState<NotificationCampaign[] | null>(null);
  const [title, setTitle] = useState('');
  const [body, setBody] = useState('');
  const [target, setTarget] = useState<Target>('none');
  const [targetId, setTargetId] = useState('');
  const [url, setUrl] = useState('');
  // null = still loading; a failed load becomes [] plus pickerError
  const [categories, setCategories] = useState<Category[] | null>(null);
  const [products, setProducts] = useState<Product[] | null>(null);
  const [pickerError, setPickerError] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      setCampaigns((await api<{ data: NotificationCampaign[] }>('/admin/notifications/campaigns')).data);
    } catch (e) {
      setError((e as Error).message);
    }
  }, []);

  useEffect(() => {
    void load();
    // for the "Opens" pickers and for naming targets in the Sent list; failures just leave them empty
    const failed = (e: unknown) => setPickerError((e as Error).message);
    getCategories().then(setCategories, (e) => {
      setCategories([]);
      failed(e);
    });
    api<{ data: Product[] }>('/admin/products').then(
      (r) => setProducts(r.data),
      (e) => {
        setProducts([]);
        failed(e);
      },
    );
  }, [load]);

  const link = buildLink(target, targetId, url);
  const needsTarget = target !== 'none' && !link;

  /** "Drip Kits (category)" for /category/<id>, else the raw link. */
  const describe = useMemo(() => {
    const categoryName = new Map((categories ?? []).map((c) => [c.id, c.label ?? c.name]));
    const productName = new Map((products ?? []).map((p) => [p.id, p.name]));
    return (l: string) => {
      const [, kind, id] = l.split('/');
      if (kind === 'category' && categoryName.has(id)) return `category ${categoryName.get(id)}`;
      if (kind === 'product' && productName.has(id)) return `product ${productName.get(id)}`;
      if (l === '/orders') return 'their orders';
      if (l === '/rfq') return 'bulk quote form';
      return l;
    };
  }, [categories, products]);

  function pickTarget(t: Target) {
    setTarget(t);
    setTargetId('');
  }

  // Only live products: a draft or archived one would open a not-found screen in the app.
  const productOptions = useMemo(
    () => (products ?? []).filter((p) => p.status === 'PUBLISHED').map((p) => ({ id: p.id, label: p.name, sub: p.sku })),
    [products],
  );
  const categoryOptions = useMemo(() => (categories ?? []).map((c) => ({ id: c.id, label: c.label ?? c.name })), [categories]);
  // the picker is multi-select; keep only the latest pick
  const pickerValue = targetId ? [targetId] : [];
  const pickOne = (ids: string[]) => setTargetId(ids.at(-1) ?? '');

  async function send(e: FormEvent) {
    e.preventDefault();
    if (!confirm('Send this to every customer now? It cannot be recalled.')) return;
    setSending(true);
    setError(null);
    try {
      const res = await api<{ data: NotificationCampaign }>('/admin/notifications/campaigns', {
        method: 'POST',
        body: JSON.stringify({ title: title.trim(), body: body.trim(), link }),
      });
      setCampaigns((rows) => [res.data, ...(rows ?? [])]);
      setNotice(`Sent to ${res.data.recipients} customers — ${res.data.pushSent} phones reached.`);
      setTitle('');
      setBody('');
      pickTarget('none');
      setUrl('');
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not send the notification.');
    } finally {
      setSending(false);
    }
  }

  return (
    <div className="grid gap-5 lg:grid-cols-[minmax(0,26rem)_1fr]">
      <form onSubmit={send} className="card h-fit space-y-4 p-5">
        <div>
          <h3 className="text-sm font-bold text-ink-900">New announcement</h3>
          <p className="mt-1 text-xs text-ink-500">
            Goes to every active customer. Order, return and refund updates are sent automatically.
          </p>
        </div>
        {error && <p className="text-sm text-red-600">{error}</p>}
        {notice && <p className="rounded-lg bg-brand-50 px-3 py-2 text-sm text-brand-800">{notice}</p>}

        <Field label="Title" required hint={`${title.length}/${TITLE_MAX}`}>
          <input className="field" value={title} maxLength={TITLE_MAX} onChange={(e) => setTitle(e.target.value)} required />
        </Field>
        <Field label="Message" required hint={`${body.length}/${BODY_MAX}`}>
          <textarea
            className="field min-h-24"
            value={body}
            maxLength={BODY_MAX}
            onChange={(e) => setBody(e.target.value)}
            required
          />
        </Field>
        <Field label="When tapped, open" hint="Where the customer lands after tapping the notification.">
          <select className="field" value={target} onChange={(e) => pickTarget(e.target.value as Target)}>
            {TARGETS.map((t) => (
              <option key={t.value} value={t.value}>
                {t.label}
              </option>
            ))}
          </select>
        </Field>
        {(target === 'category' || target === 'product') && (
          <Field label={target === 'category' ? 'Category' : 'Product'} required>
            <MultiPicker
              key={target}
              options={target === 'category' ? categoryOptions : productOptions}
              loading={(target === 'category' ? categories : products) === null}
              value={pickerValue}
              onChange={pickOne}
              placeholder={target === 'category' ? 'Search categories' : 'Search products by name or SKU'}
            />
            {pickerError && <p className="mt-1 text-xs text-red-600">Could not load the list: {pickerError}</p>}
            {!pickerError && (target === 'category' ? categoryOptions : productOptions).length === 0 &&
              (target === 'category' ? categories : products) !== null && (
                <p className="mt-1 text-xs text-ink-500">
                  {target === 'category' ? 'No categories yet.' : 'No published products yet.'}
                </p>
              )}
          </Field>
        )}
        {target === 'url' && (
          <Field label="Website link" required hint="Opens in the phone's browser.">
            <input
              className="field"
              type="url"
              value={url}
              maxLength={300}
              placeholder="https://"
              onChange={(e) => setUrl(e.target.value)}
              required
            />
          </Field>
        )}

        <div className="rounded-lg border border-ink-100 bg-ink-50 p-3">
          <p className="text-[11px] font-semibold tracking-wide text-ink-500 uppercase">Preview</p>
          <p className="mt-1 text-sm font-semibold text-ink-900">{title || 'Title'}</p>
          <p className="text-sm text-ink-700">{body || 'Your message'}</p>
          <p className="mt-2 text-xs text-ink-500">Tap opens: {link ? describe(link) : target === 'none' ? 'notifications screen' : '—'}</p>
        </div>

        <div className="flex justify-end">
          <button className="btn-primary" disabled={sending || !title.trim() || !body.trim() || needsTarget}>
            {sending ? 'Sending...' : 'Send to all customers'}
          </button>
        </div>
      </form>

      <div className="card overflow-hidden">
        <div className="border-b border-ink-100 px-4 py-3">
          <h3 className="text-sm font-bold text-ink-900">Sent</h3>
        </div>
        {!campaigns && !error && <p className="px-4 py-8 text-center text-sm text-ink-500">Loading...</p>}
        {campaigns?.length === 0 && <p className="px-4 py-8 text-center text-sm text-ink-500">Nothing sent yet.</p>}
        <ul className="divide-y divide-ink-100">
          {campaigns?.map((c) => (
            <li key={c.id} className="px-4 py-3 text-sm">
              <div className="flex items-baseline gap-2">
                <p className="font-semibold text-ink-900">{c.title}</p>
                <span className="ml-auto shrink-0 text-xs text-ink-300">{formatDate(c.createdAt)}</span>
              </div>
              <p className="text-ink-700">{c.body}</p>
              <p className="mt-1 text-xs text-ink-500">
                {c.recipients} customers · {c.pushSent} phones reached
                {c.pushFailed > 0 ? ` · ${c.pushFailed} failed` : ''}
                {c.link ? ` · opens ${describe(c.link)}` : ''}
              </p>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}
