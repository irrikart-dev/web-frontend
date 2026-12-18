import { useEffect, useState, type FormEvent, type ReactNode } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';

import { IconCheck, IconImage, IconPlus, IconTrash } from '../components/icons';
import { Dropzone } from '../components/Dropzone';
import { Field, ListEditor, Toggle } from '../components/form';
import { ApiError, api, imageSrc, resolveAssetUrl, uploadImage, uploadPdf } from '../lib/api';
import { useAuth } from '../lib/auth';
import { getBrands } from '../lib/brands';
import { getCategories } from '../lib/categories';
import { formatMoney } from '../lib/format';
import { PRODUCT_UNIT_NAMES, PRODUCT_UNITS, unitLabel } from '../lib/productImport';
import { getVendors } from '../lib/vendors';
import type {
  Brand,
  Category,
  Product,
  ProductStatus,
  ProductVariant,
  Spec,
  Vendor,
} from '../lib/types';

interface FormState {
  name: string;
  sku: string;
  category: string;
  brandId: string;
  // admin-only: which vendor this product is created under. Ignored on update (no
  // vendor reassignment) and never shown/sent for a VENDOR-role caller — the backend
  // pins that to their own vendor id regardless.
  vendorId: string;
  tagline: string;
  description: string;
  unit: string;
  /** items in one pack; only sent when unit is pack */
  packSize: string;
  price: string;
  /** GST % included in the price; blank = not set. */
  gstRate: string;
  hsnCode: string;
  stockQty: string;
  imageUrl: string;
  videoUrl: string;
  /** stored manual PDF; '' = none */
  manualUrl: string;
  features: string[];
  specs: Spec[];
  inStock: boolean;
  status: ProductStatus;
}

const EMPTY: FormState = {
  name: '',
  sku: '',
  category: '',
  brandId: '',
  vendorId: '',
  tagline: '',
  description: '',
  unit: 'piece',
  packSize: '',
  price: '',
  gstRate: '',
  hsnCode: '',
  stockQty: '0',
  imageUrl: '',
  videoUrl: '',
  manualUrl: '',
  features: [],
  specs: [],
  inStock: true,
  status: 'PUBLISHED',
};

/** The form's fields as the saved product has them. */
function toForm(p: Product): FormState {
  return {
    name: p.name,
    sku: p.sku,
    category: p.category,
    brandId: p.brandId ?? '',
    vendorId: p.vendorId,
    tagline: p.tagline,
    description: p.description,
    unit: p.unit,
    packSize: p.unitsPerPack > 1 ? String(p.unitsPerPack) : '',
    price: String(p.price),
    gstRate: p.gstRate == null ? '' : String(p.gstRate),
    hsnCode: p.hsnCode ?? '',
    stockQty: String(p.stockQty),
    imageUrl: p.imageUrl ?? '',
    videoUrl: p.videoUrl ?? '',
    manualUrl: p.manualUrl ?? '',
    features: p.features,
    specs: p.specs,
    inStock: p.inStock,
    status: p.status,
  };
}

// a different pack size (a pack of 4, a pack of 6) is its own variant with its own price
const UNITS = PRODUCT_UNITS;

// matches galleryUrls' max(10) in the backend's create schema
const MAX_GALLERY = 10;

// matches MAX_MANUAL_BYTES in the backend's catalog service
const MAX_MANUAL_BYTES = 10 * 1024 * 1024;

/** Add and edit share one screen — the only difference is the request verb. Also
 * shared between the admin's Product Catalog and a vendor's My Products, just against
 * a different API base (see `base` below). */
export function ProductFormPage() {
  const { id } = useParams<{ id: string }>();
  const isNew = !id || id === 'new';
  const navigate = useNavigate();
  const { user } = useAuth();
  const isAdmin = user?.role !== 'VENDOR';
  const base = isAdmin ? '/admin' : '/vendor';

  const [form, setForm] = useState<FormState>(EMPTY);
  const [categories, setCategories] = useState<Category[]>([]);
  const [brands, setBrands] = useState<Brand[]>([]);
  const [vendors, setVendors] = useState<Vendor[]>([]);
  const [existing, setExisting] = useState<Product | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(!isNew);
  const [saving, setSaving] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [mode, setMode] = useState<'edit' | 'preview'>('edit');

  // Picking a file only swaps the local preview — it doesn't touch storage.
  // The file is uploaded once, on submit, so re-picking never orphans images.
  const [imageFile, setImageFile] = useState<File | null>(null);
  const [imagePreview, setImagePreview] = useState<string | null>(null);
  // same deal for the manual PDF: picked locally, uploaded on submit, replaces the old one
  const [manualFile, setManualFile] = useState<File | null>(null);
  const [manualError, setManualError] = useState<string | null>(null);

  function onManualFile(file: File | undefined) {
    if (!file) return;
    // `accept` only filters the browse dialog, so the type is checked here too
    if (file.type !== 'application/pdf') return setManualError('Only PDF files can be uploaded.');
    if (file.size > MAX_MANUAL_BYTES) return setManualError('PDF is too large (max 10MB).');
    setManualError(null);
    setManualFile(file);
  }

  function onFile(file: File) {
    setUploadError(null);
    setImagePreview((prev) => {
      if (prev) URL.revokeObjectURL(prev);
      return URL.createObjectURL(file);
    });
    setImageFile(file);
  }

  useEffect(() => {
    return () => {
      if (imagePreview) URL.revokeObjectURL(imagePreview);
    };
  }, [imagePreview]);

  useEffect(() => {
    getCategories()
      .then((cats) => {
        setCategories(cats);
        setForm((f) => (f.category ? f : { ...f, category: cats[0]?.id ?? '' }));
      })
      .catch((e) => setError((e as Error).message));
  }, []);

  useEffect(() => {
    getBrands()
      .then(setBrands)
      .catch((e) => setError((e as Error).message));
  }, []);

  // vendor picker is admin-only, and only matters on create (no vendor reassignment)
  useEffect(() => {
    if (!isAdmin || !isNew) return;
    getVendors()
      .then((v) => {
        setVendors(v);
        setForm((f) => (f.vendorId ? f : { ...f, vendorId: v[0]?.id ?? '' }));
      })
      .catch((e) => setError((e as Error).message));
  }, [isAdmin, isNew]);

  useEffect(() => {
    if (isNew) return;
    api<{ data: Product }>(`${base}/products/${id}`)
      .then((r) => {
        setExisting(r.data);
        setForm(toForm(r.data));
      })
      .catch((e) => setError((e as Error).message))
      .finally(() => setLoading(false));
  }, [id, isNew, base]);

  // "Saved" shows after a save until the next edit
  const [saved, setSaved] = useState(false);
  const set = <K extends keyof FormState>(key: K, value: FormState[K]) => {
    setSaved(false);
    setForm((f) => ({ ...f, [key]: value }));
  };

  // Gallery images and variants save immediately on their own actions rather
  // than waiting for the main form submit — each is a standalone admin
  // endpoint, and re-pulling the product after every mutation keeps the
  // lists (and their server-assigned ids) in sync without re-deriving state.
  // Admin-only: there's no vendor-scoped gallery/variant API yet (vendors.routes.js
  // only has plain product CRUD), so a vendor caller never sees these sections.
  const [galleryError, setGalleryError] = useState<string | null>(null);
  const [galleryUploading, setGalleryUploading] = useState(false);
  // New product only: extra photos held locally and uploaded with the form on
  // submit (same as the main image), since there's no product id to attach to yet.
  const [galleryFiles, setGalleryFiles] = useState<{ file: File; preview: string }[]>([]);
  const [variantError, setVariantError] = useState<string | null>(null);

  async function reloadExisting() {
    if (isNew) return;
    const r = await api<{ data: Product }>(`/admin/products/${id}`);
    setExisting(r.data);
  }

  async function addGalleryFiles(files: File[]) {
    setGalleryError(null);
    if (isNew) {
      setGalleryFiles((prev) => [
        ...prev,
        ...files
          .slice(0, MAX_GALLERY - prev.length)
          .map((file) => ({ file, preview: URL.createObjectURL(file) })),
      ]);
      return;
    }
    setGalleryUploading(true);
    try {
      // one at a time — the endpoint appends each at position = current count
      for (const file of files) {
        const url = await uploadImage(file, '/admin');
        await api(`/admin/products/${id}/images`, { method: 'POST', body: JSON.stringify({ url }) });
      }
    } catch (e) {
      setGalleryError(e instanceof ApiError ? e.fullMessage : 'Could not add that image.');
    } finally {
      setGalleryUploading(false);
      await reloadExisting().catch(() => {});
    }
  }

  function removePendingGalleryFile(index: number) {
    setGalleryFiles((prev) => {
      URL.revokeObjectURL(prev[index].preview);
      return prev.filter((_, i) => i !== index);
    });
  }

  async function removeGalleryImage(imageId: string) {
    if (!id) return;
    setGalleryError(null);
    try {
      await api(`/admin/products/${id}/images/${imageId}`, { method: 'DELETE' });
      await reloadExisting();
    } catch (e) {
      setGalleryError(e instanceof ApiError ? e.fullMessage : 'Could not remove that image.');
    }
  }

  async function addVariant(input: VariantDraft) {
    if (!id) return;
    setVariantError(null);
    try {
      await api(`/admin/products/${id}/variants`, {
        method: 'POST',
        body: JSON.stringify({
          size: input.size.trim() || undefined,
          unit: input.unit,
          ...(input.unit === 'pack' ? { unitsPerPack: Number(input.packSize) } : {}),
          price: Number(input.price),
          stockQty: Number(input.stockQty) || 0,
        }),
      });
      await reloadExisting();
    } catch (e) {
      setVariantError(e instanceof ApiError ? e.fullMessage : 'Could not add that variant.');
    }
  }

  async function saveVariant(variantId: string, patch: Partial<ProductVariant>) {
    if (!id) return;
    setVariantError(null);
    try {
      await api(`/admin/products/${id}/variants/${variantId}`, {
        method: 'PATCH',
        body: JSON.stringify(patch),
      });
      await reloadExisting();
    } catch (e) {
      setVariantError(e instanceof ApiError ? e.fullMessage : 'Could not save that variant.');
    }
  }

  async function deleteVariant(variantId: string) {
    if (!id) return;
    setVariantError(null);
    try {
      await api(`/admin/products/${id}/variants/${variantId}`, { method: 'DELETE' });
      await reloadExisting();
    } catch (e) {
      setVariantError(e instanceof ApiError ? e.fullMessage : 'Could not delete that variant.');
    }
  }

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setSaving(true);
    setError(null);
    setFieldErrors({});
    if (!validPackSize(form.unit, form.packSize)) {
      setMode('edit');
      setFieldErrors({ unitsPerPack: 'A pack holds at least 2 items.' });
      setSaving(false);
      return;
    }

    let imageUrl = form.imageUrl.trim() || null;
    let galleryUrls: string[] = [];
    let manualUrl = form.manualUrl || null;
    if (imageFile || galleryFiles.length || manualFile) {
      setUploading(true);
      try {
        if (imageFile) imageUrl = await uploadImage(imageFile, base);
        galleryUrls = await Promise.all(galleryFiles.map((g) => uploadImage(g.file, base)));
        if (manualFile) manualUrl = await uploadPdf(manualFile, base);
      } catch (err) {
        const message = err instanceof ApiError ? err.message : 'Upload failed.';
        if (manualFile) setManualError(message);
        setUploadError(message);
        setSaving(false);
        return;
      } finally {
        setUploading(false);
      }
    }

    const payload = {
      name: form.name.trim(),
      // Blank SKU means "derive one from the name" — the backend does it, and the
      // URL slug is always auto-derived from the name too, never user-set.
      ...(form.sku.trim() ? { sku: form.sku.trim() } : {}),
      category: form.category,
      brandId: form.brandId || null,
      // vendorId only makes sense for admin's create request — a vendor's own create
      // endpoint doesn't accept it at all, it's pinned server-side to their own vendor
      ...(isAdmin && isNew ? { vendorId: form.vendorId } : {}),
      tagline: form.tagline.trim(),
      description: form.description.trim(),
      unit: form.unit,
      ...(form.unit === 'pack' ? { unitsPerPack: Number(form.packSize) } : {}),
      price: Number(form.price),
      gstRate: form.gstRate === '' ? null : Number(form.gstRate),
      hsnCode: form.hsnCode.trim() || null,
      stockQty: Number(form.stockQty),
      imageUrl,
      // only ever non-empty on create; afterwards the gallery saves on its own
      ...(galleryUrls.length ? { galleryUrls } : {}),
      videoUrl: form.videoUrl.trim() || null,
      manualUrl,
      features: form.features.map((f) => f.trim()).filter(Boolean),
      specs: form.specs.filter((s) => s.label.trim() && s.value.trim()),
      inStock: form.inStock,
      status: form.status,
    };

    try {
      if (isNew) {
        const r = await api<{ data: Product }>(`${base}/products`, { method: 'POST', body: JSON.stringify(payload) });
        // keep editing the product just created, at its own URL
        setGalleryFiles([]);
        navigate(`/products/${r.data.id}`, { replace: true });
      } else {
        // stay on the page, showing what the server saved
        const r = await api<{ data: Product }>(`${base}/products/${id}`, { method: 'PATCH', body: JSON.stringify(payload) });
        setExisting(r.data);
        setForm(toForm(r.data));
        setImageFile(null);
        setImagePreview(null);
        setManualFile(null);
        setSaved(true);
      }
    } catch (err) {
      if (err instanceof ApiError) {
        setError(err.message);
        const fieldErrors = err.details?.fieldErrors ?? {};
        // the inputs (and their error text) only exist in the editor
        if (Object.keys(fieldErrors).length) setMode('edit');
        setFieldErrors(
          Object.fromEntries(Object.entries(fieldErrors).map(([k, v]) => [k, v?.[0] ?? ''])),
        );
      } else {
        setError('Could not save the product.');
      }
    } finally {
      setSaving(false);
    }
  }

  if (loading) return <p className="text-sm text-ink-500">Loading product...</p>;

  const mainSrc =
    imagePreview || resolveAssetUrl(form.imageUrl.trim()) || (existing ? imageSrc(existing) : null);
  // galleryImages[0] is the main image, so "more photos" starts after it
  const morePhotos = isNew
    ? galleryFiles.map((g, i) => ({ key: g.preview, src: g.preview, onRemove: () => removePendingGalleryFile(i) }))
    : (existing?.galleryImages.slice(1) ?? []).map((img) => ({
        key: img.id,
        src: resolveAssetUrl(img.url),
        onRemove: () => removeGalleryImage(img.id),
      }));
  // admin-only, like the gallery endpoints it saves through on edit
  const canEditGallery = isAdmin && (isNew || !!existing);
  const galleryFull = isNew && galleryFiles.length >= MAX_GALLERY;
  const category = categories.find((c) => c.id === form.category);
  const stock = stockStatus(form.inStock, Number(form.stockQty) || 0);
  const err = (key: string) =>
    fieldErrors[key] ? <p className="text-xs text-red-600">{fieldErrors[key]}</p> : null;

  return (
    <form onSubmit={onSubmit} className="mx-auto max-w-5xl space-y-5">
      <div className="flex flex-wrap items-center gap-3">
        <div>
          <h2 className="text-xl font-extrabold tracking-tight text-ink-900">
            {isNew ? 'Add a product' : form.name}
          </h2>
          <p className="text-sm text-ink-500">
            {isNew
              ? 'It goes live in the mobile app as soon as you save it.'
              : existing?.source === 'seed'
                ? 'From the original IrriKart catalogue. Pricing, SKU and stock are editable.'
                : 'Added in this dashboard.'}
          </p>
        </div>
        <div className="ml-auto flex items-center gap-2">
          <div className="inline-flex rounded-lg border border-ink-100 bg-white p-0.5" role="tablist">
            {(['edit', 'preview'] as const).map((m) => (
              <button
                key={m}
                type="button"
                role="tab"
                aria-selected={mode === m}
                onClick={() => setMode(m)}
                className={`rounded-md px-3 py-1.5 text-sm font-semibold capitalize transition ${
                  mode === m ? 'bg-ink-900 text-white' : 'text-ink-500 hover:text-ink-900'
                }`}
              >
                {m}
              </button>
            ))}
          </div>
          {saved && (
            <span className="text-sm font-semibold text-brand-600" role="status">
              Saved
            </span>
          )}
          <Link to="/products" className="btn-ghost">
            {isNew ? 'Cancel' : 'Back'}
          </Link>
          <button className="btn-primary" disabled={saving}>
            {saving ? 'Saving...' : isNew ? 'Create product' : 'Save changes'}
          </button>
        </div>
      </div>

      {error && (
        <p className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">
          {error}
        </p>
      )}

      {mode === 'preview' ? (
        <ProductPreview
          photos={[mainSrc, ...morePhotos.map((p) => p.src)].filter((s): s is string => !!s)}
          categoryName={category?.label ?? category?.name ?? ''}
          name={form.name}
          tagline={form.tagline}
          price={Number(form.price) || 0}
          unit={unitLabel(form.unit, Number(form.packSize))}
          stock={stock}
          stockQty={Number(form.stockQty) || 0}
          variants={existing?.variants ?? []}
          description={form.description}
          features={form.features.map((f) => f.trim()).filter(Boolean)}
          specs={form.specs.filter((s) => s.label.trim() && s.value.trim())}
          videoUrl={form.videoUrl.trim()}
        />
      ) : (
        <>
          {/* The product page as customers see it, edited in place. */}
          <div className="card overflow-hidden">
            <div className="grid gap-8 p-6 lg:grid-cols-2">
              <div className="space-y-3">
                <Dropzone
                  uploading={uploading}
                  onFile={onFile}
                  className={`aspect-square w-full rounded-xl bg-ink-50 ${
                    mainSrc ? 'border border-ink-100' : 'border-2 border-dashed border-ink-200 hover:border-ink-300'
                  }`}
                >
                  {mainSrc ? (
                    <>
                      <img src={mainSrc} alt="" className="absolute inset-0 h-full w-full object-cover" />
                      <span className="absolute right-2 bottom-2 rounded-md bg-ink-900/70 px-2 py-1 text-xs font-medium text-white">
                        Replace main photo
                      </span>
                    </>
                  ) : (
                    <>
                      <IconImage width={28} height={28} className="text-ink-300" />
                      <p className="text-sm font-medium text-ink-500">Add the main photo</p>
                      <p className="text-[11px] text-ink-300">Drag it here or click. JPG, PNG or WebP, up to 5MB.</p>
                    </>
                  )}
                </Dropzone>
                {uploadError && <p className="text-xs text-red-600">{uploadError}</p>}
                {err('imageUrl')}

                {canEditGallery && (
                  <>
                    <div className="grid grid-cols-5 gap-2">
                      {morePhotos.map((p) => (
                        <div
                          key={p.key}
                          className="group relative aspect-square overflow-hidden rounded-lg border border-ink-100"
                        >
                          {p.src && <img src={p.src} alt="" className="h-full w-full object-cover" />}
                          <button
                            type="button"
                            onClick={p.onRemove}
                            className="absolute top-1 right-1 rounded-full bg-black/60 p-1 text-white opacity-0 transition group-hover:opacity-100 focus:opacity-100"
                            aria-label="Remove photo"
                          >
                            <IconTrash width={12} height={12} />
                          </button>
                        </div>
                      ))}
                      {!galleryFull && (
                        <Dropzone
                          uploading={galleryUploading}
                          onFiles={addGalleryFiles}
                          className="aspect-square w-full rounded-lg border-2 border-dashed border-ink-200 bg-ink-50 hover:border-ink-300"
                        >
                          <IconPlus width={16} height={16} className="text-ink-500" />
                          <span className="text-[10px] font-medium text-ink-500">Add photos</span>
                        </Dropzone>
                      )}
                    </div>
                    {galleryError && <p className="text-xs text-red-600">{galleryError}</p>}
                    <p className="text-[11px] text-ink-300">
                      Up to {MAX_GALLERY} more photos, shown after the main one in the app's gallery.
                    </p>
                  </>
                )}
              </div>

              <div className="space-y-4">
                <div>
                  <select
                    className="inline-field text-xs font-bold tracking-wider text-brand-600 uppercase"
                    value={form.category}
                    onChange={(e) => set('category', e.target.value)}
                    aria-label="Category"
                    required
                  >
                    {categories.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.label ?? c.name}
                      </option>
                    ))}
                  </select>
                  {err('category')}
                  <input
                    className="inline-field text-2xl font-extrabold tracking-tight text-ink-900"
                    value={form.name}
                    onChange={(e) => set('name', e.target.value)}
                    placeholder="Product name"
                    aria-label="Product name"
                    required
                  />
                  {err('name')}
                  <input
                    className="inline-field text-sm text-ink-500"
                    value={form.tagline}
                    onChange={(e) => set('tagline', e.target.value)}
                    placeholder="Add a one-line tagline"
                    aria-label="Tagline"
                  />
                  {err('tagline')}
                </div>

                <div>
                  <div className="flex flex-wrap items-center gap-x-1">
                    <span className="text-2xl font-extrabold text-ink-900">₹</span>
                    <input
                      className="inline-field mx-0 w-36 text-3xl font-extrabold text-ink-900"
                      type="number"
                      min={0}
                      value={form.price}
                      onChange={(e) => set('price', e.target.value)}
                      placeholder="0"
                      aria-label="Selling price"
                      required
                    />
                    <span className="text-sm text-ink-500">/</span>
                    <UnitPicker
                      className="inline-field mx-0 text-sm text-ink-500"
                      units={UNITS}
                      unit={form.unit}
                      packSize={form.packSize}
                      onUnit={(u) => set('unit', u)}
                      onPackSize={(n) => set('packSize', n)}
                    />
                    <StockPill stock={stock} className="ml-auto" />
                  </div>
                  <p className="text-xs text-ink-300">Inclusive of all taxes</p>
                  {err('price')}
                  {err('unitsPerPack')}
                </div>

                <div className="grid grid-cols-3 gap-2">
                  <FactTile label="Available">
                    <input
                      // h-5 = text-sm's line height, so this tile lines up with its text-only siblings
                      className="inline-field mx-0 h-5 w-full py-0 text-center"
                      type="number"
                      min={0}
                      value={form.stockQty}
                      onChange={(e) => set('stockQty', e.target.value)}
                      aria-label="Stock quantity"
                    />
                  </FactTile>
                  <FactTile label="Sold per">{capitalize(unitLabel(form.unit, Number(form.packSize)))}</FactTile>
                  <FactTile label="Dispatch">24–48h</FactTile>
                </div>
                {err('stockQty')}
                <Toggle
                  label="In stock"
                  hint="Buyable in the app"
                  checked={form.inStock}
                  onChange={(v) => set('inStock', v)}
                />
              </div>
            </div>

            <PageSection title="About this product">
              <textarea
                className="inline-field min-h-24 resize-y text-sm leading-relaxed text-ink-700"
                value={form.description}
                onChange={(e) => set('description', e.target.value)}
                placeholder="What the product does, who it suits, how it installs."
                aria-label="Description"
              />
              {err('description')}
              <p className="pt-1 text-xs font-semibold text-ink-500">
                Key features <span className="font-normal text-ink-300">(the app shows the first {MAX_HIGHLIGHTS})</span>
              </p>
              <ListEditor
                values={form.features}
                placeholder="Anti-clog arrow design"
                addLabel="Add feature"
                onChange={(features) => set('features', features)}
              />
            </PageSection>

            <PageSection title="Specifications">
              <SpecEditor specs={form.specs} onChange={(specs) => set('specs', specs)} />
            </PageSection>

            <PageSection title="See it in action">
              <input
                className="field"
                type="url"
                value={form.videoUrl}
                onChange={(e) => set('videoUrl', e.target.value)}
                placeholder="YouTube URL, e.g. https://youtube.com/watch?v=..."
                aria-label="Demo video URL"
              />
              {err('videoUrl')}
            </PageSection>

            <PageSection title="Upload Document">
              <div className="flex flex-wrap items-center gap-2">
                {manualFile ? (
                  <span className="text-sm text-ink-700">
                    {manualFile.name} <span className="text-ink-300">(uploads when you save)</span>
                  </span>
                ) : form.manualUrl ? (
                  <a
                    href={resolveAssetUrl(form.manualUrl) ?? undefined}
                    target="_blank"
                    rel="noreferrer"
                    className="text-sm font-semibold text-brand-700 hover:underline"
                  >
                    View current PDF
                  </a>
                ) : (
                  <span className="text-sm text-ink-300">No PDF yet</span>
                )}
                <label className="btn-ghost cursor-pointer">
                  <IconPlus width={15} height={15} />
                  {manualFile || form.manualUrl ? 'Replace PDF' : 'Upload PDF'}
                  <input
                    type="file"
                    accept="application/pdf"
                    className="hidden"
                    onChange={(e) => {
                      onManualFile(e.target.files?.[0]);
                      e.target.value = '';
                    }}
                  />
                </label>
                {(manualFile || form.manualUrl) && (
                  <button
                    type="button"
                    className="btn-ghost px-3"
                    onClick={() => (manualFile ? setManualFile(null) : set('manualUrl', ''))}
                    aria-label="Remove PDF"
                  >
                    <IconTrash width={16} height={16} />
                  </button>
                )}
              </div>
              <p className="text-[11px] text-ink-300">One PDF, up to 10MB. A new upload replaces the current one.</p>
              {manualError && <p className="text-xs text-red-600">{manualError}</p>}
              {err('manualUrl')}
            </PageSection>
          </div>

          <div className="space-y-5">
            <section className="card space-y-4 p-5">
              <div>
                <h3 className="text-sm font-bold text-ink-900">Listing details</h3>
                <p className="text-xs text-ink-500">Not shown on the product page.</p>
              </div>
              <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
                <Field label="SKU" error={fieldErrors.sku} hint={isNew ? 'Leave blank to auto-generate' : undefined}>
                  <input
                    className="field font-mono"
                    value={form.sku}
                    onChange={(e) => set('sku', e.target.value.toUpperCase())}
                    placeholder="IK-HAN-MIN"
                  />
                </Field>
                <Field label="Brand" error={fieldErrors.brandId}>
                  <select className="field" value={form.brandId} onChange={(e) => set('brandId', e.target.value)}>
                    <option value="">No brand</option>
                    {brands.map((b) => (
                      <option key={b.id} value={b.id}>
                        {b.name}
                      </option>
                    ))}
                  </select>
                </Field>
                <Field label="GST %" error={fieldErrors.gstRate} hint="Included in the price.">
                  <input
                    className="field"
                    type="number"
                    min={0}
                    max={40}
                    step="0.01"
                    list="gst-rates"
                    placeholder="Not set"
                    value={form.gstRate}
                    onChange={(e) => set('gstRate', e.target.value)}
                  />
                  <datalist id="gst-rates">
                    {[0, 5, 18, 40].map((r) => (
                      <option key={r} value={r} />
                    ))}
                  </datalist>
                </Field>
                <Field label="HSN code" error={fieldErrors.hsnCode}>
                  <input
                    className="field"
                    inputMode="numeric"
                    pattern="[0-9]{4,8}"
                    placeholder="e.g. 8424"
                    value={form.hsnCode}
                    onChange={(e) => set('hsnCode', e.target.value)}
                  />
                </Field>
                {isAdmin && isNew && (
                  <Field label="Vendor" error={fieldErrors.vendorId} required>
                    <select
                      className="field"
                      value={form.vendorId}
                      onChange={(e) => set('vendorId', e.target.value)}
                      required
                    >
                      {vendors.map((v) => (
                        <option key={v.id} value={v.id}>
                          {v.storeName}
                        </option>
                      ))}
                    </select>
                  </Field>
                )}
                <Field label="Status" hint="Only Live products appear in the app.">
                  <select
                    className="field"
                    value={form.status}
                    onChange={(e) => set('status', e.target.value as ProductStatus)}
                  >
                    <option value="PUBLISHED">Live</option>
                    <option value="DRAFT">Draft</option>
                    <option value="ARCHIVED">Archived</option>
                  </select>
                </Field>
              </div>
              {isAdmin && !isNew && existing?.vendor && (
                <p className="text-xs text-ink-300">Sold by {existing.vendor.storeName}</p>
              )}
            </section>

            {isAdmin && !isNew && existing && (
              <VariantsSection
                variants={existing.variants}
                units={UNITS}
                error={variantError}
                onAdd={addVariant}
                onSave={saveVariant}
                onDelete={deleteVariant}
              />
            )}
          </div>
        </>
      )}
    </form>
  );
}

// the app's PDP shows this many features as "highlights"
const MAX_HIGHLIGHTS = 5;

type Stock = { label: string; tone: 'success' | 'warning' | 'error' };

/** Same thresholds as the app's title block. */
function stockStatus(inStock: boolean, qty: number): Stock {
  if (!inStock || qty <= 0) return { label: 'Out of stock', tone: 'error' };
  if (qty <= 5) return { label: `Only ${qty} left`, tone: 'warning' };
  return { label: 'In stock', tone: 'success' };
}

const capitalize = (s: string) => (s ? s[0].toUpperCase() + s.slice(1) : s);

const validPackSize = (unit: string, packSize: string) =>
  unit !== 'pack' || (Number.isInteger(Number(packSize)) && Number(packSize) >= 2);

/** Unit select; for a pack, also how many items one pack holds. */
function UnitPicker({
  units,
  unit,
  packSize,
  onUnit,
  onPackSize,
  className = 'field',
}: {
  units: string[];
  unit: string;
  packSize: string;
  onUnit: (unit: string) => void;
  onPackSize: (packSize: string) => void;
  className?: string;
}) {
  return (
    <span className="flex items-center gap-1">
      <select className={className} value={unit} onChange={(e) => onUnit(e.target.value)} aria-label="Unit">
        {units.map((u) => (
          <option key={u} value={u}>
            {PRODUCT_UNIT_NAMES[u] ?? u}
          </option>
        ))}
      </select>
      {unit === 'pack' && (
        <>
          <span className="text-xs text-ink-500">of</span>
          <input
            className={`${className} w-16`}
            type="number"
            min={2}
            step={1}
            value={packSize}
            onChange={(e) => onPackSize(e.target.value)}
            placeholder="4"
            aria-label="Items per pack"
          />
        </>
      )}
    </span>
  );
}

function StockPill({ stock, className = '' }: { stock: Stock; className?: string }) {
  const tone = {
    success: 'bg-brand-50 text-brand-700',
    warning: 'bg-amber-50 text-amber-700',
    error: 'bg-red-50 text-red-700',
  }[stock.tone];
  return (
    <span className={`inline-flex items-center gap-1.5 rounded-full whitespace-nowrap px-2.5 py-1 text-xs font-semibold ${tone} ${className}`}>
      <span className="h-1.5 w-1.5 rounded-full bg-current" />
      {stock.label}
    </span>
  );
}

function FactTile({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="rounded-lg bg-ink-50 px-2 py-2.5 text-center">
      <div className="text-sm font-bold text-ink-900">{children}</div>
      <div className="text-[11px] text-ink-500">{label}</div>
    </div>
  );
}

function PageSection({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="space-y-3 border-t border-ink-100 px-6 py-5">
      <h3 className="text-base font-bold text-ink-900">{title}</h3>
      {children}
    </section>
  );
}

/** Read-only render of the product page from the form's current values, laid
 * out like the editor. Empty sections are hidden, as the app hides them. */
function ProductPreview({
  photos,
  categoryName,
  name,
  tagline,
  price,
  unit,
  stock,
  stockQty,
  variants,
  description,
  features,
  specs,
  videoUrl,
}: {
  photos: string[];
  categoryName: string;
  name: string;
  tagline: string;
  price: number;
  unit: string;
  stock: Stock;
  stockQty: number;
  variants: ProductVariant[];
  description: string;
  features: string[];
  specs: Spec[];
  videoUrl: string;
}) {
  const [active, setActive] = useState(0);
  const shown = photos[Math.min(active, photos.length - 1)];

  return (
    <div className="space-y-2">
      <p className="text-xs text-ink-500">
        How customers will see this product. The app adds delivery info, reviews and related products.
      </p>
      <div className="card overflow-hidden">
        <div className="grid gap-8 p-6 lg:grid-cols-2">
          <div className="space-y-3">
            <div className="aspect-square overflow-hidden rounded-xl border border-ink-100 bg-ink-50">
              {shown ? (
                <img src={shown} alt="" className="h-full w-full object-cover" />
              ) : (
                <div className="flex h-full items-center justify-center text-xs text-ink-300">No photos yet</div>
              )}
            </div>
            {photos.length > 1 && (
              <div className="grid grid-cols-5 gap-2">
                {photos.map((src, i) => (
                  <button
                    key={i}
                    type="button"
                    onClick={() => setActive(i)}
                    className={`aspect-square overflow-hidden rounded-lg border-2 ${
                      i === Math.min(active, photos.length - 1) ? 'border-brand-500' : 'border-transparent'
                    }`}
                    aria-label={`Show photo ${i + 1}`}
                  >
                    <img src={src} alt="" className="h-full w-full object-cover" />
                  </button>
                ))}
              </div>
            )}
          </div>

          <div className="space-y-4">
            <div className="space-y-1.5">
              {categoryName && (
                <p className="text-xs font-bold tracking-wider text-brand-600 uppercase">{categoryName}</p>
              )}
              <h1 className="text-2xl font-extrabold tracking-tight text-ink-900">
                {name || <span className="text-ink-300">Product name</span>}
              </h1>
              {tagline.trim() && <p className="text-sm text-ink-500">{tagline}</p>}
            </div>
            <div>
              <div className="flex flex-wrap items-end gap-2">
                <span className="text-3xl font-extrabold text-ink-900">{formatMoney(price)}</span>
                <span className="pb-1 text-sm text-ink-500">/ {unit}</span>
                <StockPill stock={stock} className="mb-1 ml-auto" />
              </div>
              <p className="text-xs text-ink-300">Inclusive of all taxes</p>
            </div>
            <div className="grid grid-cols-3 gap-2">
              <FactTile label="Available">{stock.tone === 'error' ? 'Sold out' : stockQty > 99 ? '99+' : stockQty}</FactTile>
              <FactTile label="Sold per">{capitalize(unit)}</FactTile>
              <FactTile label="Dispatch">24–48h</FactTile>
            </div>
            {variants.length > 1 && (
              <div className="flex flex-wrap gap-2">
                {variants.map((v, i) => (
                  <span
                    key={v.id}
                    className={`rounded-lg border px-3 py-1.5 text-sm ${
                      i === 0 ? 'border-brand-500 bg-brand-50 font-semibold text-brand-700' : 'border-ink-100 text-ink-700'
                    }`}
                  >
                    {[v.size, unitLabel(v.unit, v.unitsPerPack)].filter(Boolean).join(' · ')}
                  </span>
                ))}
              </div>
            )}
          </div>
        </div>

        {(description.trim() || features.length > 0) && (
          <PageSection title="About this product">
            {description.trim() && (
              <p className="text-sm leading-relaxed whitespace-pre-line text-ink-700">{description}</p>
            )}
            {features.length > 0 && (
              <ul className="space-y-1.5">
                {features.slice(0, MAX_HIGHLIGHTS).map((f, i) => (
                  <li key={i} className="flex items-start gap-2 text-sm text-ink-700">
                    <IconCheck width={16} height={16} className="mt-0.5 shrink-0 text-brand-600" />
                    {f}
                  </li>
                ))}
              </ul>
            )}
          </PageSection>
        )}

        {specs.length > 0 && (
          <PageSection title="Specifications">
            <dl className="divide-y divide-ink-100 overflow-hidden rounded-lg border border-ink-100 text-sm">
              {specs.map((s, i) => (
                <div key={i} className="grid grid-cols-3 gap-3 px-3 py-2 odd:bg-ink-50">
                  <dt className="text-ink-500">{s.label}</dt>
                  <dd className="col-span-2 font-medium text-ink-900">{s.value}</dd>
                </div>
              ))}
            </dl>
          </PageSection>
        )}

        {videoUrl && (
          <PageSection title="See it in action">
            <a href={videoUrl} target="_blank" rel="noreferrer" className="btn-ghost inline-flex">
              ▶ Watch video
            </a>
          </PageSection>
        )}
      </div>
    </div>
  );
}

function SpecEditor({
  specs,
  onChange,
}: {
  specs: Spec[];
  onChange: (v: Spec[]) => void;
}) {
  const update = (i: number, patch: Partial<Spec>) =>
    onChange(specs.map((s, j) => (j === i ? { ...s, ...patch } : s)));

  return (
    <div className="space-y-2">
      {specs.map((spec, i) => (
        <div key={i} className="flex gap-2">
          <input
            className="field sm:w-1/3"
            value={spec.label}
            placeholder="Flow Rate"
            onChange={(e) => update(i, { label: e.target.value })}
          />
          <input
            className="field flex-1"
            value={spec.value}
            placeholder="2 - 8 LPH"
            onChange={(e) => update(i, { value: e.target.value })}
          />
          <button
            type="button"
            className="btn-ghost px-3"
            onClick={() => onChange(specs.filter((_, j) => j !== i))}
            aria-label="Remove"
          >
            <IconTrash width={16} height={16} />
          </button>
        </div>
      ))}
      <button
        type="button"
        className="btn-ghost"
        onClick={() => onChange([...specs, { label: '', value: '' }])}
      >
        <IconPlus width={15} height={15} />
        Add specification
      </button>
    </div>
  );
}

interface VariantDraft {
  size: string;
  unit: string;
  packSize: string;
  price: string;
  stockQty: string;
}

/** Size options beyond the primary variant created with the product. Each keeps
 * its own stock — the backend also supports packs (stock drawn from another
 * variant), but that's not offered here to keep this simple. */
function VariantsSection({
  variants,
  units,
  error,
  onAdd,
  onSave,
  onDelete,
}: {
  variants: ProductVariant[];
  units: string[];
  error: string | null;
  onAdd: (input: VariantDraft) => Promise<void>;
  onSave: (variantId: string, patch: Partial<ProductVariant>) => Promise<void>;
  onDelete: (variantId: string) => Promise<void>;
}) {
  const empty: VariantDraft = { size: '', unit: units[0] ?? 'piece', packSize: '', price: '', stockQty: '0' };
  const [draft, setDraft] = useState<VariantDraft>(empty);
  const [busy, setBusy] = useState(false);
  const draftValid =
    !!draft.price &&
    Number.isInteger(Number(draft.stockQty)) &&
    Number(draft.stockQty) >= 0 &&
    validPackSize(draft.unit, draft.packSize);

  return (
    <section className="card space-y-4 p-5">
      <div>
        <h3 className="text-sm font-bold text-ink-900">
          Variants <span className="font-normal text-ink-300">({variants.length})</span>
        </h3>
        <p className="text-xs text-ink-500">
          Options the app shows as a selector, each with its own price and stock. The first is the
          default shown everywhere else and can't be deleted.
        </p>
      </div>
      {error && <p className="text-xs text-red-600">{error}</p>}

      <div className="overflow-hidden rounded-lg border border-ink-100">
        <div className={`${VARIANT_COLS} hidden bg-ink-50 px-4 py-2 text-[11px] font-semibold uppercase tracking-wide text-ink-500 md:grid`}>
          <span>SKU</span>
          <span>Size / label</span>
          <span>Unit</span>
          <span>Price (₹)</span>
          <span>Stock</span>
          <span />
        </div>
        <div className="divide-y divide-ink-100">
          {variants.map((v, i) => (
            <VariantRow
              key={v.id}
              variant={v}
              units={units}
              isDefault={i === 0}
              onSave={(patch) => onSave(v.id, patch)}
              onDelete={() => onDelete(v.id)}
            />
          ))}

          {/* add row: same columns as the variants above */}
          <div className={`${VARIANT_COLS} bg-ink-50/60 px-4 py-3`}>
            <div className="col-span-2 md:col-span-1">
              <span className="text-xs font-semibold text-ink-700">New variant</span>
              <span className="block text-[11px] text-ink-300">SKU generated automatically</span>
            </div>
            <CellInput label="Size / label">
              <input
                className="field"
                value={draft.size}
                onChange={(e) => setDraft((d) => ({ ...d, size: e.target.value }))}
                placeholder="e.g. 16mm"
              />
            </CellInput>
            <CellInput label="Unit">
              <UnitPicker
                units={units}
                unit={draft.unit}
                packSize={draft.packSize}
                onUnit={(unit) => setDraft((d) => ({ ...d, unit }))}
                onPackSize={(packSize) => setDraft((d) => ({ ...d, packSize }))}
              />
            </CellInput>
            <CellInput label="Price (₹)">
              <input
                className="field"
                type="number"
                min={0}
                value={draft.price}
                onChange={(e) => setDraft((d) => ({ ...d, price: e.target.value }))}
                placeholder="0"
              />
            </CellInput>
            <CellInput label="Stock">
              <input
                className="field"
                type="number"
                min={0}
                step={1}
                value={draft.stockQty}
                onChange={(e) => setDraft((d) => ({ ...d, stockQty: e.target.value }))}
              />
            </CellInput>
            <div className="col-span-2 flex justify-end md:col-span-1">
              <button
                type="button"
                className="btn-primary w-full justify-center md:w-auto"
                disabled={busy || !draftValid}
                onClick={async () => {
                  setBusy(true);
                  await onAdd(draft);
                  setDraft(empty);
                  setBusy(false);
                }}
              >
                <IconPlus width={15} height={15} />
                Add
              </button>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}

/** One column template for the header, every variant row and the add row, so they line up.
 * Below md each row stacks into two columns with its own labels. */
const VARIANT_COLS =
  'grid grid-cols-2 gap-3 md:grid-cols-[minmax(0,1.5fr)_minmax(0,1.6fr)_minmax(0,1fr)_minmax(0,1fr)_minmax(0,1fr)_8.5rem] md:items-center';

/** A table cell: its label only shows on small screens, where there's no header row. */
function CellInput({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label className="block">
      <span className="label md:sr-only">{label}</span>
      {children}
    </label>
  );
}

function VariantRow({
  variant,
  units,
  isDefault,
  onSave,
  onDelete,
}: {
  variant: ProductVariant;
  units: string[];
  /** the first variant: mirrors the page's price/stock and can't be deleted */
  isDefault: boolean;
  onSave: (patch: Partial<ProductVariant>) => Promise<void>;
  onDelete: () => Promise<void>;
}) {
  const [size, setSize] = useState(variant.size ?? '');
  const [unit, setUnit] = useState(variant.unit);
  const savedPackSize = variant.unitsPerPack > 1 ? String(variant.unitsPerPack) : '';
  const [packSize, setPackSize] = useState(savedPackSize);
  const [price, setPrice] = useState(String(variant.price));
  const [stockQty, setStockQty] = useState(String(variant.stockQty));
  const [busy, setBusy] = useState(false);

  const dirty =
    size !== (variant.size ?? '') ||
    unit !== variant.unit ||
    packSize !== savedPackSize ||
    price !== String(variant.price) ||
    stockQty !== String(variant.stockQty);

  return (
    <div className={`${VARIANT_COLS} px-4 py-3 transition hover:bg-ink-50/50`}>
      <div className="col-span-2 min-w-0 md:col-span-1">
        <p className="truncate font-mono text-xs font-semibold text-ink-900" title={variant.sku}>
          {variant.sku}
        </p>
        {variant.packOf && (
          <span className="mt-1 inline-block rounded-full whitespace-nowrap bg-amber-50 px-2 py-0.5 text-[10px] font-semibold text-amber-700">
            Pack
          </span>
        )}
      </div>
      <CellInput label="Size / label">
        <input className="field" value={size} onChange={(e) => setSize(e.target.value)} placeholder="e.g. 16mm" />
      </CellInput>
      <CellInput label="Unit">
        <UnitPicker units={units} unit={unit} packSize={packSize} onUnit={setUnit} onPackSize={setPackSize} />
      </CellInput>
      <CellInput label="Price (₹)">
        <input className="field" type="number" min={0} value={price} onChange={(e) => setPrice(e.target.value)} />
      </CellInput>
      {variant.packOf ? (
        // a pack's stock is the base variant's — it can't be set here
        <div className="text-sm text-ink-700" title={`${variant.unitsPerPack} ${variant.packOf.unit} each, from another variant's stock`}>
          <span className="label md:sr-only">Stock</span>
          {variant.available} packs
        </div>
      ) : (
        <CellInput label="Stock">
          <input className="field" type="number" min={0} value={stockQty} onChange={(e) => setStockQty(e.target.value)} />
        </CellInput>
      )}
      <div className="col-span-2 flex items-center justify-end gap-1 md:col-span-1">
        {dirty && (
          <button
            type="button"
            className="btn-primary px-3 py-1.5 text-xs"
            disabled={busy || !validPackSize(unit, packSize)}
            onClick={async () => {
              setBusy(true);
              await onSave({
                size: size.trim() || undefined,
                unit,
                ...(unit === 'pack' ? { unitsPerPack: Number(packSize) } : {}),
                price: Number(price),
                ...(variant.packOf ? {} : { stockQty: Number(stockQty) }),
              });
              setBusy(false);
            }}
          >
            {busy ? 'Saving...' : 'Save'}
          </button>
        )}
        {isDefault ? (
          <span
            className="rounded-full whitespace-nowrap bg-brand-50 px-2 py-0.5 text-[11px] font-semibold text-brand-700"
            title="Same price and stock as the product page above; can't be deleted"
          >
            Default
          </span>
        ) : (
          <button
            type="button"
            className="rounded-md p-1.5 text-ink-300 transition hover:bg-red-50 hover:text-red-600"
            disabled={busy}
            onClick={async () => {
              setBusy(true);
              await onDelete();
              setBusy(false);
            }}
            aria-label="Delete variant"
          >
            <IconTrash width={15} height={15} />
          </button>
        )}
      </div>
    </div>
  );
}
