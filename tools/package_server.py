#!/usr/bin/env python3
"""Package only the generated self-hosted application, never runtime state."""
from pathlib import Path
import zipfile

root = Path(__file__).resolve().parents[1]
source = root / 'artifacts' / 'selfhosted'
output = root / 'artifacts' / 'Notentica-web-prototype.zip'
required = {'src/update-public-key.txt', 'LICENSE', 'README.md', 'src/editor.html', 'src/bootstrap.php',
            'bin/maintenance.php', 'public/.htaccess', 'public/index.php',
            'public/api.php', 'public/upload.php', 'public/download.php',
            'public/app/index.php', 'public/app/licenses/dependencies.json'}
files = []
if not source.is_dir() or source.is_symlink():
    raise SystemExit('Build the self-hosted application before packaging')
for p in sorted(source.rglob('*')):
    rel = p.relative_to(source)
    if p.is_symlink() or any(part in ('var', 'tests', 'fixtures', 'node_modules') or
                             part.startswith('.') and rel.as_posix() != 'public/.htaccess'
                             for part in rel.parts):
        raise SystemExit(f'Runtime/unexpected file in package: {rel}')
    if p.is_dir():
        continue
    private_code = rel.parent.as_posix() in ('src', 'bin') and p.suffix == '.php'
    public_asset = rel.parts[0] == 'public' and p.suffix in ('.js', '.css', '.png', '.html', '.md', '.txt')
    notice = rel.parts[:3] == ('public', 'app', 'licenses') and p.name in ('LICENSE', 'LICENSE-MPL')
    if not p.is_file() or not (rel.as_posix() in required or private_code or public_asset or notice):
        raise SystemExit(f'Unexpected file in package: {rel}')
    files.append(p)
missing = required - {p.relative_to(source).as_posix() for p in files}
if missing:
    raise SystemExit(f'Incomplete package: {sorted(missing)}')
with zipfile.ZipFile(output, 'w', compression=zipfile.ZIP_DEFLATED) as z:
    for p in files:
        z.write(p, p.relative_to(source))
print(f'Self-hosted ZIP: {output} ({output.stat().st_size} bytes)')

# Hosting with a fixed document root. Unpack beside public_html, never inside it.
# The path is fixed at build time; HTTP headers do not participate in resolving it.
shared = root / 'artifacts' / 'Notentica-web-shared.zip'
with zipfile.ZipFile(shared, 'w', compression=zipfile.ZIP_DEFLATED) as z:
    for p in files:
        rel = p.relative_to(source)
        if rel.parts[0] != 'public':
            z.write(p, Path('notentica-private') / rel)
            continue
        target = Path('public_html/notes', *rel.parts[1:])
        if p.suffix != '.php':
            z.write(p, target)
            continue
        levels = len(rel.parts)-1
        expr = 'dirname(__DIR__)' if levels == 1 else f'dirname(__DIR__,{levels})'
        body = p.read_text()
        if expr not in body:
            raise SystemExit(f'Unrecognized entry point: {p}')
        z.writestr(str(target), body.replace(expr, f"dirname(__DIR__,{levels+1}).'/notentica-private'"))
print(f'Shared hosting ZIP: {shared} ({shared.stat().st_size} bytes)')
