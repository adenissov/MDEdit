# What a PDF holds, for the end-to-end checks of exports and printing (milestone 8): pages and their
# size in points, each page's text, the fonts (and whether each is embedded), the images per page,
# text that lies outside the page or its margins (clipped content), and a sample of the page colour
# (to see that a print is light). Uses PyMuPDF (`fitz`). Prints one JSON object.
#   py -I e2e/pdfinfo.py <file.pdf>
import json
import sys

import fitz  # PyMuPDF


def main(path):
    doc = fitz.open(path)
    pages = []
    fonts = {}
    for page in doc:
        r = page.rect
        words = page.get_text("words")
        outside = [w[4] for w in words if w[0] < r.x0 - 1 or w[2] > r.x1 + 1 or w[1] < r.y0 - 1 or w[3] > r.y1 + 1]
        for f in page.get_fonts(full=True):
            xref, ext, ftype, basefont = f[0], f[1], f[2], f[3]
            # A font is embedded when its file stream exists (extension other than "n/a").
            # A Type 3 font is drawn by the PDF itself: always "embedded".
            fonts[basefont or f"type3-{xref}"] = {"type": ftype, "embedded": ftype == "Type3" or ext not in ("n/a", "")}
        # The page's colour: the most common colour of a small rendering.
        pix = page.get_pixmap(matrix=fitz.Matrix(0.2, 0.2))
        samples = pix.samples
        n = pix.n
        counts = {}
        for i in range(0, len(samples) - n + 1, n * 7):
            c = tuple(samples[i:i + 3])
            counts[c] = counts.get(c, 0) + 1
        common = max(counts.items(), key=lambda kv: kv[1])[0] if counts else None
        dark = sum(v for c, v in counts.items() if sum(c) < 150)
        # A 30 × 42 grey picture of the page (a print, whose text may be pictures, is compared with it).
        g = page.get_pixmap(matrix=fitz.Matrix(30 / r.width, 42 / r.height), colorspace=fitz.csGRAY)
        thumb = list(g.samples)
        text = page.get_text("text")
        lines = [l.strip() for l in text.splitlines() if l.strip()]
        pages.append({
            "width": round(r.width, 1),
            "height": round(r.height, 1),
            "text": text,
            "first": lines[:3],
            "last": lines[-3:],
            "images": len(page.get_images(full=True)),
            "drawings": len(page.get_drawings()),
            "outside": outside,
            "background": list(common) if common else None,
            "darkShare": round(dark / max(1, sum(counts.values())), 3),
            "thumb": thumb,
            "thumbW": g.width,
            "minX": round(min((w[0] for w in words), default=0), 1),
            "maxX": round(max((w[2] for w in words), default=0), 1),
            "minY": round(min((w[1] for w in words), default=0), 1),
            "maxY": round(max((w[3] for w in words), default=0), 1),
        })
    print(json.dumps({"pages": pages, "fonts": fonts, "metadata": doc.metadata}))


if __name__ == "__main__":
    main(sys.argv[1])
