#!/usr/bin/env python3
"""Collect dependency manifests and upstream notices from Cargo/npm, never user data."""
import argparse
import json
from pathlib import Path
import shutil
import subprocess
parser = argparse.ArgumentParser()
parser.add_argument('--web-only', action='store_true', help='Collect only shipped web dependencies, without Cargo')
args = parser.parse_args()
root = Path(__file__).resolve().parents[1]
out = root / 'artifacts' / 'licenses'
if out.exists(): shutil.rmtree(out)
out.mkdir(parents=True, exist_ok=True)
meta = {'packages': []} if args.web_only else json.loads(subprocess.check_output(['cargo','metadata','--locked','--format-version','1','--manifest-path',str(root/'src-tauri/Cargo.toml')]))
records = []
for package in meta['packages']:
    if not package.get('source'):
        continue
    directory = Path(package['manifest_path']).parent
    target = out / 'rust' / (package['name']+'-'+package['version'])
    target.mkdir(parents=True, exist_ok=True)
    files = set()
    for pattern in ['LICENSE*','LICENCE*','COPYING*','NOTICE*','UNLICENSE*','license*','licence*','copying*','notice*']:
        files.update(p for p in directory.glob(pattern) if p.is_file())
    if package.get('license_file'):
        source = directory / package['license_file']
        if source.is_file(): files.add(source)
    for file in files: shutil.copyfile(file,target/file.name)
    records.append({'name':package['name'],'version':package['version'],'license':package.get('license'),'repository':package.get('repository'),'notices':sorted(p.name for p in files)})
for name in ['tinymce','tinymce-i18n','dompurify','marked','lucide-static','highlight.js'] + (['js-sha256'] if args.web_only else []):
    directory = root/'node_modules'/name
    package = json.loads((directory/'package.json').read_text(encoding='utf-8'))
    target = out/'npm'/name; target.mkdir(parents=True, exist_ok=True)
    for pattern in ['LICENSE*','license*','NOTICE*','notices*']:
        for file in directory.glob(pattern):
            if file.is_file(): shutil.copyfile(file,target/file.name)
    records.append({'name':name,'version':package['version'],'license':package.get('license'),'repository':package.get('repository')})
(out/'dependencies.json').write_text(json.dumps(records,ensure_ascii=False,indent=2)+'\n',encoding='utf-8')
shutil.copyfile(root/'LICENSE',out/'Notentica-GPL-3.0.txt')
print(f'Collected {len(records)} dependency records; includes build/platform dependencies, not only linked code.')
