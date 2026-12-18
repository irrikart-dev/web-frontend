import type { Brand, Category, ProductStatus, Spec, Vendor } from './types';

/** Units offered in the dashboard (the product form and the import). A `pack`
 * also carries how many items it holds (`unitsPerPack`, at least 2). */
export const PRODUCT_UNITS = ['piece', 'pack', 'meter', 'kg', 'litre'];

/** Display names for the unit pickers. */
export const PRODUCT_UNIT_NAMES: Record<string, string> = {
  piece: 'Piece',
  pack: 'Pack',
  meter: 'Meter',
  kg: 'Kg',
  litre: 'Litre',
};

/** "piece", "kg", or "pack of 4". */
export const unitLabel = (unit: string, unitsPerPack = 1) =>
  unit === 'pack' && unitsPerPack > 1 ? `pack of ${unitsPerPack}` : unit;

/** Extra photos the backend accepts on create, after the main one. */
const MAX_GALLERY = 10;

/** Spreadsheet columns, keyed by the header with case, spaces and symbols
 * stripped — so "Price (₹) *" and "price" both match `price`. Must stay in step
 * with scripts/make_import_template.py, which writes the downloadable template. */
const COLUMNS = [
  'name', 'category', 'price', 'unit', 'packsize', 'stock', 'sku', 'brand', 'vendor', 'tagline', 'description',
  'features', 'specifications', 'imageurls', 'videourl', 'gst', 'hsncode', 'status', 'instock',
  'weightkg', 'lengthcm', 'widthcm', 'heightcm', 'variantsize', 'variantcolour', 'variantcolor',
] as const;
type Column = (typeof COLUMNS)[number];
const REQUIRED: Column[] = ['name', 'category'];

type Cell = string | number | boolean | Date | null | undefined | object;

/** One sellable size/colour of a product: its own SKU, price and stock. */
export interface ImportVariant {
  sku?: string;
  size?: string;
  color?: string;
  unit: string;
  /** items in one pack — only when `unit` is pack */
  unitsPerPack?: number;
  price: number;
  stockQty: number;
  weightKg?: number;
  lengthCm?: number;
  widthCm?: number;
  heightCm?: number;
}

/** Body for POST /admin/products/import — the product form's fields, plus the
 * first variant's size/colour and any further variants. */
export interface ImportPayload extends ImportVariant {
  name: string;
  category: string;
  brandId: string | null;
  vendorId: string;
  tagline: string;
  description: string;
  gstRate: number | null;
  hsnCode: string | null;
  imageUrl: string | null;
  galleryUrls?: string[];
  videoUrl: string | null;
  features: string[];
  specs: Spec[];
  inStock: boolean;
  status: ProductStatus;
  /** the product's other variants, from the rows right below it with the same name */
  variants?: ImportVariant[];
}

export interface ParsedRow {
  /** spreadsheet row number, as Excel shows it (the header is row 1) */
  row: number;
  name: string;
  categoryName: string;
  price: number | null;
  /** how many variants (rows) this product has */
  variantCount: number;
  /** a Brand not on the Brands page yet: created at import, then set as brandId */
  newBrand?: string;
  /** a top-level Category not on the Categories page yet: created at import, then set as category */
  newCategory?: string;
  errors: string[];
  /** set only when `errors` is empty */
  payload?: ImportPayload;
}

export interface Lookups {
  categories: Category[];
  brands: Brand[];
  vendors: Vendor[];
  /** used for rows that leave Vendor blank */
  defaultVendorId: string;
}

export type ParseResult = { ok: true; rows: ParsedRow[] } | { ok: false; error: string };

const key = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, '');
const same = (a: string, b: string) => a.trim().replace(/\s+/g, ' ').toLowerCase() === b.trim().replace(/\s+/g, ' ').toLowerCase();
const text = (v: Cell) => (v == null ? '' : v instanceof Date ? v.toISOString().slice(0, 10) : String(v).trim());
// one item per line (Alt+Enter in a cell); " | " also works for people who type it inline
const lines = (v: Cell) => text(v).split(/\r?\n|\s\|\s/).map((s) => s.trim()).filter(Boolean);
const isUrl = (s: string) => /^https?:\/\/\S+$/i.test(s);

/** Numbers may arrive as numeric cells or as text like "₹1,200" or "18%". */
function number(v: Cell): number | null {
  if (typeof v === 'number') return v;
  const s = text(v).replace(/[₹,%\s]/g, '');
  return s === '' || !Number.isFinite(Number(s)) ? null : Number(s);
}

const STATUSES: Record<string, ProductStatus> = { live: 'PUBLISHED', published: 'PUBLISHED', draft: 'DRAFT', archived: 'ARCHIVED' };
const YES = ['yes', 'y', 'true', '1'];
const NO = ['no', 'n', 'false', '0'];

/** Turns the "Products" sheet (header row first) into rows ready to create,
 * each with every problem found so the sheet can be fixed in one pass. */
export function parseProductSheet(sheet: Cell[][], lookups: Lookups): ParseResult {
  const [header = [], ...body] = sheet;
  const index = new Map<Column, number>();
  header.forEach((h, i) => {
    const k = key(text(h)) as Column;
    if ((COLUMNS as readonly string[]).includes(k) && !index.has(k)) index.set(k, i);
  });
  const missing = REQUIRED.filter((c) => !index.has(c));
  if (missing.length) {
    return {
      ok: false,
      error: `The first row must be the template's header row. Missing column${missing.length > 1 ? 's' : ''}: ${missing.join(', ')}.`,
    };
  }

  const rows: (ParsedRow & { variant?: ImportVariant; isVariant: boolean; noPrice: boolean })[] = [];
  body.forEach((cells, i) => {
    const get = (c: Column) => {
      const at = index.get(c);
      return at === undefined ? null : cells[at];
    };
    if (cells.every((c) => text(c) === '')) return;

    const errors: string[] = [];
    const name = text(get('name'));
    if (!name) errors.push('Name is required.');

    const categoryName = text(get('category'));
    const category = categoryName
      ? lookups.categories.find((c) => same(c.name, categoryName) || (c.label && same(c.label, categoryName)))
      : undefined;
    if (!categoryName) errors.push('Category is required.');
    // an unknown plain name becomes a new top-level category; "Parent › Child" must already exist
    else if (!category && categoryName.includes('›')) errors.push(`No category called "${categoryName}".`);

    // Blank price imports as ₹0 for the admin to fill in later; such a product is
    // kept as a Draft so customers can never order it at ₹0.
    const noPrice = text(get('price')) === '';
    const price = noPrice ? 0 : number(get('price'));
    if (!noPrice && (price === null || price < 0)) errors.push(`Price "${text(get('price'))}" isn't a valid amount.`);

    const unit = text(get('unit')).toLowerCase() || 'piece';
    if (!PRODUCT_UNITS.includes(unit)) errors.push(`Unit "${unit}" isn't one of: ${PRODUCT_UNITS.join(', ')}.`);
    const unitsPerPack = number(get('packsize'));
    if (unit === 'pack' && (unitsPerPack === null || !Number.isInteger(unitsPerPack) || unitsPerPack < 2)) {
      errors.push(`Pack size "${text(get('packsize'))}" must be a whole number, 2 or more, when Unit is pack.`);
    }

    const stock = text(get('stock')) === '' ? 0 : number(get('stock'));
    if (stock === null || !Number.isInteger(stock) || stock < 0) errors.push(`Stock "${text(get('stock'))}" must be a whole number, 0 or more.`);

    const brandName = text(get('brand'));
    const brand = brandName ? lookups.brands.find((b) => same(b.name, brandName)) : undefined;

    const vendorName = text(get('vendor'));
    const vendor = vendorName ? lookups.vendors.find((v) => same(v.storeName, vendorName)) : undefined;
    if (vendorName && !vendor) errors.push(`No vendor called "${vendorName}".`);

    const specs: Spec[] = [];
    for (const line of lines(get('specifications'))) {
      const at = line.indexOf(':');
      if (at <= 0 || !line.slice(at + 1).trim()) errors.push(`Specification "${line}" should be written as  Label: value`);
      else specs.push({ label: line.slice(0, at).trim(), value: line.slice(at + 1).trim() });
    }

    const images = text(get('imageurls')).split(/[\s,|]+/).filter(Boolean);
    const badImage = images.find((u) => !isUrl(u));
    if (badImage) errors.push(`Image "${badImage}" isn't a web link (http:// or https://).`);
    if (images.length > MAX_GALLERY + 1) errors.push(`Up to ${MAX_GALLERY + 1} images per product (found ${images.length}).`);

    const videoUrl = text(get('videourl'));
    if (videoUrl && !isUrl(videoUrl)) errors.push(`Video "${videoUrl}" isn't a web link.`);

    const gstText = text(get('gst'));
    const gstRate = gstText === '' ? null : number(get('gst'));
    if (gstText !== '' && (gstRate === null || gstRate < 0 || gstRate > 40)) errors.push(`GST "${gstText}" must be between 0 and 40.`);

    const hsnCode = text(get('hsncode'));
    if (hsnCode && !/^\d{4,8}$/.test(hsnCode)) errors.push(`HSN code "${hsnCode}" must be 4–8 digits.`);

    const statusText = text(get('status')).toLowerCase();
    const status = statusText ? STATUSES[statusText] : 'PUBLISHED';
    if (!status) errors.push(`Status "${text(get('status'))}" must be Live, Draft or Archived.`);

    const inStockCell = get('instock');
    const inStockText = text(inStockCell).toLowerCase();
    const inStock = typeof inStockCell === 'boolean' ? inStockCell : inStockText === '' || YES.includes(inStockText);
    if (typeof inStockCell !== 'boolean' && inStockText && !YES.includes(inStockText) && !NO.includes(inStockText)) {
      errors.push(`In stock "${text(inStockCell)}" must be Yes or No.`);
    }

    const dims: Partial<Record<'weightKg' | 'lengthCm' | 'widthCm' | 'heightCm', number>> = {};
    for (const [c, field, label] of [
      ['weightkg', 'weightKg', 'Weight'],
      ['lengthcm', 'lengthCm', 'Length'],
      ['widthcm', 'widthCm', 'Width'],
      ['heightcm', 'heightCm', 'Height'],
    ] as const) {
      if (text(get(c)) === '') continue;
      const n = number(get(c));
      if (n === null || n <= 0) errors.push(`${label} "${text(get(c))}" must be a number above 0.`);
      else dims[field] = n;
    }

    const sku = text(get('sku')).toUpperCase();
    const size = text(get('variantsize'));
    const color = text(get('variantcolour') ?? get('variantcolor'));
    const variant: ImportVariant = {
      ...(sku ? { sku } : {}),
      ...(size ? { size } : {}),
      ...(color ? { color } : {}),
      unit,
      ...(unit === 'pack' ? { unitsPerPack: unitsPerPack! } : {}),
      price: price!,
      stockQty: stock!,
      ...dims,
    };
    rows.push({
      row: i + 2,
      name,
      categoryName: category ? (category.label ?? category.name) : categoryName,
      price,
      variantCount: 1,
      ...(brandName && !brand ? { newBrand: brandName.replace(/\s+/g, ' ') } : {}),
      ...(categoryName && !category ? { newCategory: categoryName.replace(/\s+/g, ' ') } : {}),
      errors,
      isVariant: Boolean(size || color),
      noPrice,
      variant: errors.length ? undefined : variant,
      payload: errors.length
        ? undefined
        : {
            name,
            ...variant,
            category: category?.id ?? '', // filled in at import for a newCategory
            brandId: brand?.id ?? null,
            vendorId: vendor?.id ?? lookups.defaultVendorId,
            tagline: text(get('tagline')),
            description: text(get('description')),
            gstRate,
            hsnCode: hsnCode || null,
            imageUrl: images[0] ?? null,
            ...(images.length > 1 ? { galleryUrls: images.slice(1) } : {}),
            videoUrl: videoUrl || null,
            features: lines(get('features')),
            specs,
            inStock,
            status: noPrice ? 'DRAFT' : status!,
          },
    });
  });

  // A variant row (Variant size/colour filled) right below a variant row of the
  // same name is another variant of that product: its product columns are ignored,
  // and a problem in any of its rows holds back the whole product.
  const products: ParsedRow[] = [];
  let last: (typeof rows)[number] | undefined;
  for (const r of rows) {
    const { variant, isVariant, noPrice, ...row } = r;
    const into = products[products.length - 1];
    if (isVariant && last?.isVariant && into && same(into.name, r.name)) {
      into.variantCount++;
      into.errors.push(...r.errors.map((e) => `Row ${r.row}: ${e}`));
      if (into.payload && variant) into.payload.variants = [...(into.payload.variants ?? []), variant];
      if (r.errors.length) into.payload = undefined;
      if (into.payload && noPrice) into.payload.status = 'DRAFT';
    } else {
      products.push(row);
    }
    last = r;
  }

  return { ok: true, rows: products };
}
