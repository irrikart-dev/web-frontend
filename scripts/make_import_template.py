"""Generates web-frontend/public/product-import-template.xlsx.
Column headers must match COLUMNS in web-frontend/src/lib/productImport.ts."""
import sys
from openpyxl import Workbook
from openpyxl.styles import Alignment, Font, PatternFill
from openpyxl.worksheet.datavalidation import DataValidation

out = sys.argv[1]
UNITS = ['piece', 'pack', 'meter', 'kg', 'litre']

# (header, width, required, what to enter, example)
COLS = [
    ('Name *', 32, True, 'Product name as customers see it.', 'Hans Mini Micro Sprinkler'),
    ('Category *', 20, True, 'As named on the Categories page. A new name creates a top-level category; "Parent › Child" must already exist.', 'Sprinklers'),
    ('Price (₹)', 12, False, 'Selling price per unit, GST included. Numbers only. Blank = ₹0 and the product is saved as Draft until you set a price.', 45),
    ('Unit', 10, False, f"One of: {', '.join(UNITS)}. Blank = piece.", 'piece'),
    ('Pack size', 10, False, 'Only when Unit is pack: items in one pack, 2 or more. Price and Stock are then per pack.', ''),
    ('Stock', 9, False, 'Units in stock, a whole number. Blank = 0. For a pack, packs in stock.', 250),
    ('SKU', 16, False, 'Your product code. Blank = generated from the name.', 'IK-HAN-MIN'),
    ('Variant size', 16, False, 'Only for a product sold in several sizes/colours: one row per variant, same Name, rows one below the other. Each row has its own Price, Stock, SKU, Unit and Weight; the other columns are read from the first row.', '4 mm'),
    ('Variant colour', 14, False, 'As Variant size. Fill either or both.', 'Blue'),
    ('Brand', 16, False, 'As named on the Brands page; a new name creates the brand. Blank = no brand.', ''),
    ('Vendor', 18, False, 'Store name from the Vendors page. Blank = the vendor picked when importing.', ''),
    ('Tagline', 36, False, 'One line under the name.', 'Compact micro sprinkler for close-spaced crops'),
    ('Description', 48, False, 'What it does, who it suits, how it installs.', 'Low-flow sprinkler for nurseries and greenhouses.'),
    ('Features', 36, False, 'One per line (Alt+Enter in Excel, Option+Enter on Mac).', 'Anti-clog arrow design\nUV-stabilised plastic'),
    ('Specifications', 36, False, 'One per line, as  Label: value', 'Flow Rate: 2 - 8 LPH\nInlet: 4mm'),
    ('Image URLs', 40, False, 'Photo links, one per line. The first is the main photo. Up to 11.', 'https://example.com/sprinkler-1.jpg\nhttps://example.com/sprinkler-2.jpg'),
    ('Video URL', 30, False, 'YouTube link for the "See it in action" section.', ''),
    # not read by the import: the backend only takes a manual uploaded to our storage,
    # so it is added on the product page afterwards from what's written here
    ('Manual / PDF', 30, False, 'Spec sheet or user manual: a link, or the PDF file name if you send the files separately. One PDF per product, up to 10MB. Added after import.', 'hans-mini-sprinkler-manual.pdf'),
    ('GST %', 8, False, 'Tax rate included in the price, e.g. 5 or 18.', 18),
    ('HSN code', 11, False, '4 to 8 digits.', '8424'),
    ('Status', 10, False, 'Live, Draft or Archived. Blank = Live.', 'Live'),
    ('In stock', 9, False, 'Yes or No. Blank = Yes.', 'Yes'),
    ('Weight (kg)', 11, False, 'Packed weight of one unit, for courier charges. Blank = 0.5.', 0.2),
    ('Length (cm)', 11, False, 'Packed box length of one unit. Blank = 10.', 12),
    ('Width (cm)', 11, False, 'Packed box width of one unit. Blank = 10.', 8),
    ('Height (cm)', 11, False, 'Packed box height of one unit. Blank = 10.', 5),
]

wb = Workbook()
ws = wb.active
ws.title = 'Products'
head_fill = PatternFill('solid', fgColor='E8F5E2')
req_fill = PatternFill('solid', fgColor='C9E8BC')
for i, (header, width, required, _, _) in enumerate(COLS, start=1):
    cell = ws.cell(row=1, column=i, value=header)
    cell.font = Font(bold=True)
    cell.fill = req_fill if required else head_fill
    cell.alignment = Alignment(vertical='center')
    ws.column_dimensions[cell.column_letter].width = width
ws.freeze_panes = 'A2'
ws.row_dimensions[1].height = 22

def col(header):
    return ws.cell(row=1, column=[c[0] for c in COLS].index(header) + 1).column_letter

for header, options in [('Unit', UNITS), ('Status', ['Live', 'Draft', 'Archived']), ('In stock', ['Yes', 'No'])]:
    dv = DataValidation(type='list', formula1='"' + ','.join(options) + '"', allow_blank=True)
    ws.add_data_validation(dv)
    dv.add(f'{col(header)}2:{col(header)}1000')
# multi-line columns wrap so each line stays readable
for header in ['Description', 'Features', 'Specifications', 'Image URLs']:
    for r in range(2, 1001):
        ws[f'{col(header)}{r}'].alignment = Alignment(wrap_text=True, vertical='top')

info = wb.create_sheet('How to fill')
info.column_dimensions['A'].width = 18
info.column_dimensions['B'].width = 70
info.column_dimensions['C'].width = 44
info['A1'] = 'Product import template'
info['A1'].font = Font(bold=True, size=14)
info['A2'] = 'One product per row on the "Products" sheet. Columns marked * are required. Keep the header row as it is.'
info['A3'] = 'Upload the file from Product Catalog > Import from Excel. You see every row checked before anything is saved.'
info.append([])
info.append(['Column', 'What to enter', 'Example'])
for c in info[5]:
    c.font = Font(bold=True)
    c.fill = head_fill
for header, _, _, what, example in COLS:
    info.append([header, what, example])
    for c in info[info.max_row]:
        c.alignment = Alignment(wrap_text=True, vertical='top')

wb.save(out)
print('wrote', out)
