"""Build the offline, double-clickable game from the same files as the hosted version."""
import base64
import json
import mimetypes
import posixpath
import re
import sys
import zipfile
from pathlib import Path

root = Path(sys.argv[1]).resolve()
destination = root / 'Cote-Blanche-ThreeJS.zip'
entry = 'js/main.js'
imports = re.compile(r"""(\bfrom\s*|\bimport\s*\(\s*|\bimport\s*)(['"])([^'"]+)\2""")
mod = {}
def convert(name):
    if name in mod:
        return
    mod[name] = None
    source = (root / name).read_text()
    def rewrite(match):
        prefix, quote, value = match.groups()
        if value == 'three':
            target = 'vendor/three.module.min.js'
        elif value.startswith('three/addons/'):
            target = 'vendor/addons/' + value.removeprefix('three/addons/')
        elif value.startswith('.'):
            target = posixpath.normpath(posixpath.join(posixpath.dirname(name), value))
        else:
            return match.group(0)
        if not (root / target).is_file():
            raise FileNotFoundError(f'{name} depends on {target}')
        convert(target)
        return prefix + quote + '@tomo/' + target + quote
    mod[name] = imports.sub(rewrite, source)
convert(entry)
def data_url(path):
    mime = mimetypes.guess_type(path.name)[0] or 'application/octet-stream'
    if path.suffix == '.hdr':
        mime = 'application/octet-stream'
    return 'data:' + mime + ';base64,' + base64.b64encode(path.read_bytes()).decode()
assets_dir = root / 'assets'
resources = sorted(
    p for p in assets_dir.rglob('*')
    if p.suffix in ('.webp', '.hdr', '.jpg', '.glb')
    or (p.suffix == '.wav' and p.parent == assets_dir / 'audio' / 'banks')
    or p == assets_dir / 'audio' / 'Credits.txt'
)
assets = {str(p.relative_to(root)): data_url(p) for p in resources}
def safe_json(obj):
    return json.dumps(obj, ensure_ascii=False, separators=(',',':')).replace('<','\\u003c')
styles = (root/'style.css').read_text()
def css_url(match):
    name=match.group(1)
    if name == 'assets/poster.jpg':
        return 'var(--tomo-poster)'
    return 'url("'+data_url(root/name)+'")'
styles=re.sub(r"""url\(['"]\./([^'"]+)['"]\)""",css_url,styles)
html=(root/'index.html').read_text()
html=re.sub(r'<link rel="stylesheet" href="\./style\.css(?:\?[^"]*)?">',lambda _: '<style>'+styles+'</style>',html,count=1)
bootstrap = """<script>
window.TOMO_PORTABLE = true;
window.TOMO_ASSETS = ASSETS_JSON;
document.documentElement.style.setProperty('--tomo-poster','url("'+window.TOMO_ASSETS['assets/poster.jpg']+'")');
const sourceModules = MODULES_JSON;
const imports = {};
for (const [name,source] of Object.entries(sourceModules)) {
  imports['@tomo/'+name] = URL.createObjectURL(new Blob([source],{type:'text/javascript'}));
}
const mapTag = document.createElement('script');
mapTag.type='importmap'; mapTag.textContent=JSON.stringify({imports}); document.head.appendChild(mapTag);
</script>""".replace('ASSETS_JSON',safe_json(assets)).replace('MODULES_JSON',safe_json(mod))
html=re.sub(r'<script type="importmap">.*?</script>',lambda _:bootstrap,html,count=1,flags=re.S)
html=re.sub(r'<script type="module" src="\./js/main\.js(?:\?[^"]*)?"></script>',"""<script type="module">import '@tomo/js/main.js';</script>""",html,count=1)
html=re.sub(r'href="\./Cote-Blanche-ThreeJS\.zip(?:\?[^"]*)?" download(?:="[^"]*")?', 'hidden', html)

credits = [
    ('assets/surf/Credits.txt', 'Credits/Chaussee.txt'),
    ('assets/surf/CC-BY-4.0.txt', 'Credits/CC-BY-4.0.txt'),
    ('assets/audio/Credits.txt', 'Credits/Moteurs.txt'),
    ('assets/sky-credits.txt', 'Credits/Ciel.txt'),
    ('vendor/THREE-LICENSE.txt', 'Credits/ThreeJS.txt'),
]
credits.extend((p.relative_to(root), 'Credits/' + p.name) for p in sorted((root/'fonts').glob('OFL-*.txt')))
members = [('Jouer-Tomo-Valley-Drift.html', html.encode('utf-8'))]
members.extend((name, (root / path).read_bytes()) for path, name in credits)
with zipfile.ZipFile(destination, 'w') as archive:
    for name, data in members:
        # A fixed timestamp keeps the download stable when another lesson changes.
        entry_info = zipfile.ZipInfo(name, (1980, 1, 1, 0, 0, 0))
        archive.writestr(entry_info, data, compress_type=zipfile.ZIP_DEFLATED, compresslevel=8)
print(f'{destination.name} — {len(mod)} modules, {len(assets)} assets')
