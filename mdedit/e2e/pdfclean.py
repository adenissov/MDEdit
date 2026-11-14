# Removes personal metadata from a PDF before it is kept as evidence (milestone 8 review F13): the
# "Microsoft Print to PDF" driver writes the Windows account's full name as the Author. Clears the
# Author, Creator and Keywords fields and any XMP packet, and rewrites the file without the old
# objects (so the name is not left in an earlier revision).
#   py -I e2e/pdfclean.py <in.pdf> <out.pdf>
import sys

import fitz  # PyMuPDF


def main(src, dst):
    doc = fitz.open(src)
    meta = dict(doc.metadata or {})
    for key in ("author", "creator", "keywords", "subject"):
        meta[key] = ""
    doc.set_metadata({k: v for k, v in meta.items() if k in ("title", "author", "subject", "keywords", "creator", "producer", "creationDate", "modDate", "trapped")})
    doc.del_xml_metadata()
    doc.save(dst, garbage=4, deflate=True, clean=True)


if __name__ == "__main__":
    main(sys.argv[1], sys.argv[2])
