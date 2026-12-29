"""Put a fingerprint of each file in index.html, such as styles.css?v=1a2b3c4d. Run it before every publish.

Browsers and Cloudflare keep the site's files for hours. A changed file gets a new address, so everyone sees it right away.
Use --check to only report whether index.html is up to date.
"""
import hashlib, pathlib, re, sys

docs = pathlib.Path(__file__).resolve().parent.parent / "docs"
page = docs / "index.html"
old = page.read_text()

def stamp(m):
    name = m[2]
    return f'{m[1]}="{name}?v={hashlib.md5((docs / name).read_bytes()).hexdigest()[:8]}"'

new = re.sub(r'(src|href)="([\w.-]+\.(?:css|js|png|webmanifest))(?:\?v=\w+)?"', stamp, old)
if "--check" in sys.argv:
    sys.exit("index.html is out of date. Run python scripts/stamp.py" if new != old else 0)
page.write_text(new)
