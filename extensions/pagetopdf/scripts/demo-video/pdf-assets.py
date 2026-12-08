# Renders page 1 of the exported PDF and finds "lighthouse" in its text layer, for the
# demo video's search shot. Usage: python3 pdf-assets.py file.pdf out_dir
import json, sys
import pymupdf

pdf, out = sys.argv[1], sys.argv[2]
doc = pymupdf.open(pdf)
page = doc[0]
zoom = 2.5
page.get_pixmap(matrix=pymupdf.Matrix(zoom, zoom)).save(f"{out}/pdf-page.png")
total = sum(len(p.search_for("lighthouse")) for p in doc)
hits = [[r.x0 * zoom, r.y0 * zoom, r.width * zoom, r.height * zoom] for r in page.search_for("lighthouse")]
json.dump({"w": page.rect.width * zoom, "h": page.rect.height * zoom, "pages": len(doc),
           "hits": hits, "total": total}, open(f"{out}/pdf.json", "w"), indent=1)
print(f"pdf: {len(doc)} pages, {total} matches for 'lighthouse', {len(hits)} on page 1")
