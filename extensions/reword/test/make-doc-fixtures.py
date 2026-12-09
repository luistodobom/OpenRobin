# Builds the small documents used by test/docs.mjs (run: python3 test/make-doc-fixtures.py).
# DOCX, PPTX and EPUB are written by hand (no third-party packages), XLSX with openpyxl when
# available, ODT with macOS textutil. Text files are written as they are. The PDF is made by
# test/docs.mjs (Chromium's page.pdf()).
import os, sys, zipfile, zlib, struct, subprocess, shutil

OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), 'fixtures', 'docs')
os.makedirs(OUT, exist_ok=True)

def png(w=96, h=64):
    raw = b''.join(b'\x00' + b''.join(bytes((int(255 * x / w), 80, int(255 * y / h))) for x in range(w)) for y in range(h))
    def chunk(t, d): return struct.pack('>I', len(d)) + t + d + struct.pack('>I', zlib.crc32(t + d) & 0xffffffff)
    return b'\x89PNG\r\n\x1a\n' + chunk(b'IHDR', struct.pack('>IIBBBBB', w, h, 8, 2, 0, 0, 0)) + chunk(b'IDAT', zlib.compress(raw)) + chunk(b'IEND', b'')

IMG = png()

def write_zip(path, files, first=None):
    with zipfile.ZipFile(path, 'w', zipfile.ZIP_DEFLATED) as z:
        if first:
            z.writestr(zipfile.ZipInfo(first[0]), first[1], compress_type=zipfile.ZIP_STORED)
        for name, data in files.items():
            z.writestr(name, data)

# ------------------------------------------------------------------------------- DOCX
W = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture"'
def run(t, b=False, i=False, color=None):
    pr = ''.join(['<w:b/>' if b else '', '<w:i/>' if i else '', f'<w:color w:val="{color}"/>' if color else '', '<w:lang w:val="en-US"/>'])
    return f'<w:r><w:rPr>{pr}</w:rPr><w:t xml:space="preserve">{t}</w:t></w:r>'
def para(*runs, style=None):
    ppr = f'<w:pPr><w:pStyle w:val="{style}"/></w:pPr>' if style else ''
    return f'<w:p>{ppr}{"".join(runs)}</w:p>'
image = '''<w:p><w:r><w:drawing><wp:inline distT="0" distB="0" distL="0" distR="0"><wp:extent cx="1828800" cy="1219200"/><wp:docPr id="1" name="Picture 1"/>
<a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:pic><pic:nvPicPr><pic:cNvPr id="1" name="image1.png"/><pic:cNvPicPr/></pic:nvPicPr>
<pic:blipFill><a:blip r:embed="rIdImg"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill><pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="1828800" cy="1219200"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r></w:p>'''
cell = lambda t, b=False: f'<w:tc><w:tcPr><w:tcW w:w="3000" w:type="dxa"/></w:tcPr>{para(run(t, b))}</w:tc>'
table = ('<w:tbl><w:tblPr><w:tblStyle w:val="TableGrid"/><w:tblW w:w="9000" w:type="dxa"/><w:tblBorders>'
         + ''.join(f'<w:{s} w:val="single" w:sz="4" w:space="0" w:color="888888"/>' for s in ('top', 'left', 'bottom', 'right', 'insideH', 'insideV'))
         + '</w:tblBorders></w:tblPr><w:tblGrid><w:gridCol w:w="3000"/><w:gridCol w:w="3000"/><w:gridCol w:w="3000"/></w:tblGrid>'
         + '<w:tr>' + cell('Product', True) + cell('Price', True) + cell('Notes', True) + '</w:tr>'
         + '<w:tr>' + cell('Green apples') + cell('2.50') + cell('Fresh from the farm every morning') + '</w:tr>'
         + '<w:tr>' + cell('Whole wheat bread') + cell('3.75') + cell('Baked in our kitchen') + '</w:tr></w:tbl>')
body = ''.join([
    para(run('Quarterly report for the garden shop'), style='Title'),
    para(run('This report explains how the shop did during the spring. '), run('Sales grew quickly', b=True), run(' and customers were '), run('very happy', i=True), run(' with the new opening hours.')),
    para(run('The team planted more trees near the entrance, and the parking area is now much larger than before.')),
    para(run('Summary of products'), style='Heading1'),
    table,
    para(run('The picture below shows the new logo.')),
    image,
    para(run('Thank you for reading, and see you next season.', color='1F4E79')),
    '<w:sectPr><w:headerReference w:type="default" r:id="rIdHdr"/><w:pgSz w:w="12240" w:h="15840"/><w:pgMar w:top="1440" w:right="1440" w:bottom="1440" w:left="1440" w:header="720" w:footer="720" w:gutter="0"/></w:sectPr>',
])
docx = {
    '[Content_Types].xml': '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Default Extension="png" ContentType="image/png"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/><Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/><Override PartName="/word/header1.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.header+xml"/></Types>',
    '_rels/.rels': '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>',
    'word/_rels/document.xml.rels': '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rIdStyles" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/><Relationship Id="rIdHdr" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/header" Target="header1.xml"/><Relationship Id="rIdImg" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/image1.png"/></Relationships>',
    'word/document.xml': f'<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document {W}><w:body>{body}</w:body></w:document>',
    'word/header1.xml': f'<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:hdr {W}>{para(run("Garden Shop — internal document", i=True))}</w:hdr>',
    'word/styles.xml': '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="Calibri" w:hAnsi="Calibri"/><w:sz w:val="22"/><w:lang w:val="en-US"/></w:rPr></w:rPrDefault></w:docDefaults><w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/><w:pPr><w:spacing w:after="160"/></w:pPr></w:style><w:style w:type="paragraph" w:styleId="Title"><w:name w:val="Title"/><w:basedOn w:val="Normal"/><w:rPr><w:sz w:val="48"/></w:rPr></w:style><w:style w:type="paragraph" w:styleId="Heading1"><w:name w:val="heading 1"/><w:basedOn w:val="Normal"/><w:rPr><w:b/><w:color w:val="2F5496"/><w:sz w:val="32"/></w:rPr></w:style><w:style w:type="table" w:styleId="TableGrid"><w:name w:val="Table Grid"/></w:style></w:styles>',
    'word/media/image1.png': IMG,
}
write_zip(os.path.join(OUT, 'report.docx'), docx)

# ------------------------------------------------------------------------------- PPTX
P = 'xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"'
def sp(id, name, x, y, cx, cy, paras):
    return (f'<p:sp><p:nvSpPr><p:cNvPr id="{id}" name="{name}"/><p:cNvSpPr txBox="1"/><p:nvPr/></p:nvSpPr><p:spPr><a:xfrm><a:off x="{x}" y="{y}"/><a:ext cx="{cx}" cy="{cy}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr>'
            f'<p:txBody><a:bodyPr wrap="square"><a:normAutofit/></a:bodyPr><a:lstStyle/>{paras}</p:txBody></p:sp>')
ar = lambda t, sz=2400, b=False: f'<a:r><a:rPr lang="en-US" sz="{sz}"{" b=\"1\"" if b else ""} dirty="0"/><a:t>{t}</a:t></a:r>'
ap = lambda *rs: f'<a:p>{"".join(rs)}</a:p>'
pic = '<p:pic><p:nvPicPr><p:cNvPr id="4" name="Picture"/><p:cNvPicPr/><p:nvPr/></p:nvPicPr><p:blipFill><a:blip r:embed="rId2"/><a:stretch><a:fillRect/></a:stretch></p:blipFill><p:spPr><a:xfrm><a:off x="6000000" y="2500000"/><a:ext cx="2400000" cy="1600000"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr></p:pic>'
slide = lambda shapes: f'<?xml version="1.0" encoding="UTF-8" standalone="yes"?><p:sld {P}><p:cSld><p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr/>{shapes}</p:spTree></p:cSld></p:sld>'
s1 = slide(sp(2, 'Title', 500000, 400000, 8000000, 1000000, ap(ar('Welcome to the spring meeting', 4000, True)))
           + sp(3, 'Body', 500000, 1700000, 5200000, 3000000, ap(ar('Our goals for this year are simple.')) + ap(ar('We want to '), ar('grow sales', b=True), ar(' and hire two new people.')) + ap(ar('Questions are welcome at the end.')))
           + pic)
s2 = slide(sp(2, 'Title', 500000, 400000, 8000000, 1000000, ap(ar('Next steps', 4000, True))) + sp(3, 'Body', 500000, 1700000, 8000000, 3000000, ap(ar('Open the new shop in June.')) + ap(ar('Thank you all for your hard work.'))))
theme = '''<?xml version="1.0" encoding="UTF-8" standalone="yes"?><a:theme xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" name="Office"><a:themeElements><a:clrScheme name="Office"><a:dk1><a:srgbClr val="000000"/></a:dk1><a:lt1><a:srgbClr val="FFFFFF"/></a:lt1><a:dk2><a:srgbClr val="1F497D"/></a:dk2><a:lt2><a:srgbClr val="EEECE1"/></a:lt2><a:accent1><a:srgbClr val="4F81BD"/></a:accent1><a:accent2><a:srgbClr val="C0504D"/></a:accent2><a:accent3><a:srgbClr val="9BBB59"/></a:accent3><a:accent4><a:srgbClr val="8064A2"/></a:accent4><a:accent5><a:srgbClr val="4BACC6"/></a:accent5><a:accent6><a:srgbClr val="F79646"/></a:accent6><a:hlink><a:srgbClr val="0000FF"/></a:hlink><a:folHlink><a:srgbClr val="800080"/></a:folHlink></a:clrScheme><a:fontScheme name="Office"><a:majorFont><a:latin typeface="Calibri"/><a:ea typeface=""/><a:cs typeface=""/></a:majorFont><a:minorFont><a:latin typeface="Calibri"/><a:ea typeface=""/><a:cs typeface=""/></a:minorFont></a:fontScheme><a:fmtScheme name="Office"><a:fillStyleLst><a:solidFill><a:schemeClr val="phClr"/></a:solidFill><a:solidFill><a:schemeClr val="phClr"/></a:solidFill><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:fillStyleLst><a:lnStyleLst><a:ln w="9525"><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:ln><a:ln w="25400"><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:ln><a:ln w="38100"><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:ln></a:lnStyleLst><a:effectStyleLst><a:effectStyle><a:effectLst/></a:effectStyle><a:effectStyle><a:effectLst/></a:effectStyle><a:effectStyle><a:effectLst/></a:effectStyle></a:effectStyleLst><a:bgFillStyleLst><a:solidFill><a:schemeClr val="phClr"/></a:solidFill><a:solidFill><a:schemeClr val="phClr"/></a:solidFill><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:bgFillStyleLst></a:fmtScheme></a:themeElements></a:theme>'''
master = f'<?xml version="1.0" encoding="UTF-8" standalone="yes"?><p:sldMaster {P}><p:cSld><p:bg><p:bgPr><a:solidFill><a:srgbClr val="F4F1EA"/></a:solidFill><a:effectLst/></p:bgPr></p:bg><p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr/></p:spTree></p:cSld><p:clrMap bg1="lt1" tx1="dk1" bg2="lt2" tx2="dk2" accent1="accent1" accent2="accent2" accent3="accent3" accent4="accent4" accent5="accent5" accent6="accent6" hlink="hlink" folHlink="folHlink"/><p:sldLayoutIdLst><p:sldLayoutId id="2147483649" r:id="rId1"/></p:sldLayoutIdLst></p:sldMaster>'
layout = f'<?xml version="1.0" encoding="UTF-8" standalone="yes"?><p:sldLayout {P} type="blank"><p:cSld name="Blank"><p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr/></p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sldLayout>'
rel = lambda *rs: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' + ''.join(f'<Relationship Id="{i}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/{t}" Target="{g}"/>' for i, t, g in rs) + '</Relationships>'
pptx = {
    '[Content_Types].xml': '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Default Extension="png" ContentType="image/png"/><Override PartName="/ppt/presentation.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.presentation.main+xml"/><Override PartName="/ppt/slides/slide1.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slide+xml"/><Override PartName="/ppt/slides/slide2.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slide+xml"/><Override PartName="/ppt/slideLayouts/slideLayout1.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slideLayout+xml"/><Override PartName="/ppt/slideMasters/slideMaster1.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slideMaster+xml"/><Override PartName="/ppt/theme/theme1.xml" ContentType="application/vnd.openxmlformats-officedocument.theme+xml"/></Types>',
    '_rels/.rels': rel(('rId1', 'officeDocument', 'ppt/presentation.xml')),
    'ppt/presentation.xml': f'<?xml version="1.0" encoding="UTF-8" standalone="yes"?><p:presentation {P}><p:sldMasterIdLst><p:sldMasterId id="2147483648" r:id="rId1"/></p:sldMasterIdLst><p:sldIdLst><p:sldId id="256" r:id="rId2"/><p:sldId id="257" r:id="rId3"/></p:sldIdLst><p:sldSz cx="9144000" cy="5143500"/><p:notesSz cx="6858000" cy="9144000"/></p:presentation>',
    'ppt/_rels/presentation.xml.rels': rel(('rId1', 'slideMaster', 'slideMasters/slideMaster1.xml'), ('rId2', 'slide', 'slides/slide1.xml'), ('rId3', 'slide', 'slides/slide2.xml'), ('rId4', 'theme', 'theme/theme1.xml')),
    'ppt/slides/slide1.xml': s1,
    'ppt/slides/_rels/slide1.xml.rels': rel(('rId1', 'slideLayout', '../slideLayouts/slideLayout1.xml'), ('rId2', 'image', '../media/image1.png')),
    'ppt/slides/slide2.xml': s2,
    'ppt/slides/_rels/slide2.xml.rels': rel(('rId1', 'slideLayout', '../slideLayouts/slideLayout1.xml')),
    'ppt/slideLayouts/slideLayout1.xml': layout,
    'ppt/slideLayouts/_rels/slideLayout1.xml.rels': rel(('rId1', 'slideMaster', '../slideMasters/slideMaster1.xml')),
    'ppt/slideMasters/slideMaster1.xml': master,
    'ppt/slideMasters/_rels/slideMaster1.xml.rels': rel(('rId1', 'slideLayout', '../slideLayouts/slideLayout1.xml'), ('rId2', 'theme', '../theme/theme1.xml')),
    'ppt/theme/theme1.xml': theme,
    'ppt/media/image1.png': IMG,
}
write_zip(os.path.join(OUT, 'slides.pptx'), pptx)

# ------------------------------------------------------------------------------- XLSX
try:
    import openpyxl
    from openpyxl.styles import Font
    wb = openpyxl.Workbook()
    ws = wb.active
    ws.title = 'Sales'
    ws.append(['Product', 'Quantity', 'Unit price', 'Total', 'Comment'])
    for c in ws[1]: c.font = Font(bold=True)
    ws.append(['Green apples', 12, 2.5, '=B2*C2', 'Sold out by noon'])
    ws.append(['Whole wheat bread', 30, 3.75, '=B3*C3', 'Customers asked for more'])
    ws.append(['Orange juice', 8, 4.2, '=B4*C4', 'New this month'])
    ws.append(['2024-05-01', 'ID-4471', 'Total', '=SUM(D2:D4)', ''])
    ws2 = wb.create_sheet('Notes')
    ws2['A1'] = 'The shop opens at nine in the morning.'
    wb.save(os.path.join(OUT, 'sales.xlsx'))
except ImportError:
    print('openpyxl not installed: skipping sales.xlsx', file=sys.stderr)

# ------------------------------------------------------------------------------- EPUB
X = lambda title, body: f'<?xml version="1.0" encoding="UTF-8"?><!DOCTYPE html><html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops" lang="en" xml:lang="en"><head><title>{title}</title><link rel="stylesheet" href="style.css"/></head><body>{body}</body></html>'
epub = {
    'META-INF/container.xml': '<?xml version="1.0"?><container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/></rootfiles></container>',
    'OEBPS/content.opf': '<?xml version="1.0" encoding="UTF-8"?><package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="id"><metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:identifier id="id">urn:uuid:1234</dc:identifier><dc:title>A Short Walk</dc:title><dc:language>en</dc:language><meta property="dcterms:modified">2024-01-01T00:00:00Z</meta></metadata><manifest><item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/><item id="c1" href="ch1.xhtml" media-type="application/xhtml+xml"/><item id="css" href="style.css" media-type="text/css"/></manifest><spine><itemref idref="c1"/></spine></package>',
    'OEBPS/nav.xhtml': X('Contents', '<nav epub:type="toc"><h1>Contents</h1><ol><li><a href="ch1.xhtml">Chapter one: the river</a></li></ol></nav>'),
    'OEBPS/ch1.xhtml': X('Chapter one', '<h1>Chapter one: the river</h1><p>The morning was <em>cold</em> and the river was <strong>quiet</strong>.</p><p>She walked along the bank and counted the boats. <a href="#n1">Read the note</a> before you continue.</p><pre><code>print("do not translate")</code></pre><p id="n1">This is the last paragraph of the chapter.</p>'),
    'OEBPS/style.css': 'body { font-family: serif; } em { color: #a00; }',
}
write_zip(os.path.join(OUT, 'book.epub'), epub, first=('mimetype', 'application/epub+zip'))

# ------------------------------------------------------------------------------- text formats
open(os.path.join(OUT, 'notes.txt'), 'w').write('Meeting notes\n\nWe talked about the new opening hours and agreed that the shop\nwill open earlier on Saturdays starting next month, because many\ncustomers asked for it.\n\n- Buy more flower pots\n- Call the bakery on Monday\n')
open(os.path.join(OUT, 'readme.md'), 'w').write('---\ntitle: Garden guide\n---\n\n# Garden guide\n\nWater the plants **every morning** and read the [watering tips](https://example.com/tips) before you start.\n\n- Use `npm install` to set up the tools\n- Keep the soil *moist* but not wet\n\n```js\nconst message = "do not translate this";\n```\n\n| Plant | Water |\n|-------|-------|\n| Tomato | Every day |\n\n> Gardening is a quiet kind of joy.\n')
open(os.path.join(OUT, 'movie.srt'), 'w').write('1\n00:00:01,000 --> 00:00:03,500\nWhere are you going\nso early in the morning?\n\n2\n00:00:04,000 --> 00:00:06,000\n<i>To the market, of course.</i>\n\n3\n00:00:06,500 --> 00:00:08,000\n- Wait for me!\n- Hurry up!\n')
open(os.path.join(OUT, 'talk.vtt'), 'w').write('WEBVTT\n\nNOTE This note stays as it is.\n\nintro\n00:00:01.000 --> 00:00:04.000 align:center\n<v Anna>Good evening and welcome to the show.\n\n00:00:05.000 --> 00:00:07.000\nTonight we talk about gardens.\n')
open(os.path.join(OUT, 'prices.csv'), 'w').write('Product,Price,Description,Link\nApples,2.50,"Fresh, crunchy and sweet",https://example.com/a\nBread,3.75,Baked every morning,https://example.com/b\n')
open(os.path.join(OUT, 'page.html'), 'w').write('<!doctype html>\n<html lang="en"><head><meta charset="utf-8"><title>Opening hours</title><style>body{font-family:sans-serif}</style></head><body><h1>Opening hours</h1><p>The shop is open <b>every day</b> from nine to six. <a href="/map">See the map</a>.</p><ul><li>Free parking</li><li>Coffee corner</li></ul><table><tr><th>Day</th><th>Hours</th></tr><tr><td>Monday</td><td>9–18</td></tr></table><script>var x = "do not translate";</script></body></html>\n')

# ------------------------------------------------------------------------------- ODT (macOS textutil)
if shutil.which('textutil'):
    html = os.path.join(OUT, '_odt.html')
    open(html, 'w').write('<html><body><h1>Letter to the neighbours</h1><p>Dear neighbours, we are planting <b>new trees</b> in the park on <i>Sunday</i>.</p><table border="1"><tr><td>Time</td><td>Activity</td></tr><tr><td>10:00</td><td>Meet at the gate</td></tr></table><p>Bring gloves and a smile.</p></body></html>')
    subprocess.run(['textutil', '-convert', 'odt', html, '-output', os.path.join(OUT, 'letter.odt')], check=True)
    os.remove(html)
print('fixtures written to', OUT)
