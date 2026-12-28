#!/usr/bin/env python3
"""Bounded-memory, synthetic checkout archive for an opt-in load measurement."""
import json
from pathlib import Path
import zipfile
root = Path(__file__).resolve().parents[1]
output = root / 'fixtures' / 'large.zip'
manifest = {'format': 'notentica-export', 'version': 1, 'scope': 'active-notes-in-active-folders', 'folders': [{'id':'1','name':'Синтетическая коллекция','order':'0'}], 'notes': []}
with zipfile.ZipFile(output, 'w', compression=zipfile.ZIP_DEFLATED) as archive:
    for i in range(1, 10001):
        meta = {'id':str(i),'folder_id':'1','name':f'Инструкция {i}','order':'0','json':f'notes/{i}.json'}
        manifest['notes'].append(meta)
        row = dict(meta, note='<p>' + ('Синтетическая инструкция для проверки поиска. ' * 60) + f'Метка {i}</p>')
        archive.writestr(meta['json'], json.dumps(row, ensure_ascii=False))
    archive.writestr('manifest.json', json.dumps(manifest, ensure_ascii=False))
print(output)
