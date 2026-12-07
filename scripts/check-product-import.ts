// Self-check for the spreadsheet parser. Run: node scripts/check-product-import.ts
import assert from 'node:assert/strict';

import { parseProductSheet } from '../src/lib/productImport.ts';

const lookups = {
  categories: [
    { id: 'c1', name: 'Sprinklers' },
    { id: 'c2', name: 'Drip', label: 'Irrigation › Drip' },
  ],
  brands: [{ id: 'b1', name: 'Hans' }],
  vendors: [{ id: 'v1', storeName: 'IrriKart' }, { id: 'v2', storeName: 'Green Farms' }],
  defaultVendorId: 'v1',
} as never;

const header = ['Name *', 'Category *', 'Price (₹) *', 'Unit', 'Stock', 'SKU', 'Brand', 'Vendor', 'Tagline', 'Description',
  'Features', 'Specifications', 'Image URLs', 'Video URL', 'GST %', 'HSN code', 'Status', 'In stock'];

// missing required header
const bad = parseProductSheet([['Name', 'Price']], lookups);
assert.equal(bad.ok, false);

const result = parseProductSheet(
  [
    header,
    ['Mini Sprinkler', 'sprinklers', 45, '', 250, 'ik-1', 'hans', 'green farms', 'Tag', 'Desc',
      'Anti-clog\nUV safe', 'Flow: 2 LPH\nInlet: 4mm', 'https://x.io/a.jpg\nhttps://x.io/b.jpg', '', 18, 8424, 'draft', 'No'],
    [], // blank rows are skipped
    ['Dripper', 'Irrigation › Drip', '₹1,200', 'dozen'],
    ['', 'Pumps', 'abc', 'bag', 1.5, '', 'Nope', '', '', '', '', 'no colon', 'not-a-url', '', 99, '12', 'live', 'maybe'],
  ],
  lookups,
);
assert.ok(result.ok);
const [a, b, c] = result.rows;

assert.equal(a.row, 2);
assert.deepEqual(a.errors, []);
assert.deepEqual(a.payload, {
  name: 'Mini Sprinkler', sku: 'IK-1', category: 'c1', brandId: 'b1', vendorId: 'v2', tagline: 'Tag',
  description: 'Desc', unit: 'piece', price: 45, gstRate: 18, hsnCode: '8424', stockQty: 250,
  imageUrl: 'https://x.io/a.jpg', galleryUrls: ['https://x.io/b.jpg'], videoUrl: null,
  features: ['Anti-clog', 'UV safe'], specs: [{ label: 'Flow', value: '2 LPH' }, { label: 'Inlet', value: '4mm' }],
  inStock: false, status: 'DRAFT',
});

// defaults + label match + text price; blank row 3 skipped so this is row 4
assert.equal(b.row, 4);
assert.deepEqual(b.errors, []);
assert.equal(b.payload?.category, 'c2');
assert.equal(b.payload?.price, 1200);
assert.equal(b.payload?.vendorId, 'v1');
assert.equal(b.payload?.status, 'PUBLISHED');
assert.equal(b.payload?.inStock, true);
assert.equal(b.payload?.stockQty, 0);

// every problem reported at once, no payload
assert.equal(c.payload, undefined);
assert.equal(c.errors.length, 9, c.errors.join('\n'));
assert.equal(c.newCategory, 'Pumps'); // unknown category is created at import, not an error

// unknown "Parent › Child" can't be guessed: still an error
const nested = parseProductSheet([['Name', 'Category'], ['X', 'Pumps › Solar']], lookups);
assert.ok(nested.ok);
assert.deepEqual(nested.rows[0].errors, ['No category called "Pumps › Solar".']);

// blank price: ₹0 placeholder and forced Draft, even if Status says Live;
// a blank-price variant holds back its whole product as Draft
const priced = parseProductSheet(
  [
    ['Name', 'Category', 'Price', 'Status', 'Variant size'],
    ['Plug', 'sprinklers', '', 'live'],
    ['Valve', 'sprinklers', 10, 'live', '1 in'],
    ['Valve', 'sprinklers', '', 'live', '2 in'],
  ],
  lookups,
);
assert.ok(priced.ok);
assert.deepEqual(priced.rows[0].errors, []);
assert.equal(priced.rows[0].payload?.price, 0);
assert.equal(priced.rows[0].payload?.status, 'DRAFT');
assert.equal(priced.rows[1].payload?.status, 'DRAFT');
assert.equal(priced.rows[1].payload?.variants?.[0].price, 0);

console.log('product import parser: OK');
