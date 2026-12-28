#!/usr/bin/env python3
"""Synthetic archives only. No production files or credentials are read."""
import base64
import json
from pathlib import Path
import struct
import zipfile
import zlib

ROOT = Path(__file__).resolve().parents[1] / 'fixtures'
ROOT.mkdir(exist_ok=True)


def png():
    def chunk(name, data):
        return struct.pack('>I', len(data)) + name + data + struct.pack('>I', zlib.crc32(name + data))
    rows = b''.join(b'\0' + bytes((48, 108, 214) if y < 45 else (84, 175, 169)) * 360 for y in range(90))
    return b'\x89PNG\r\n\x1a\n' + chunk(b'IHDR', struct.pack('>IIBBBBB', 360, 90, 8, 2, 0, 0, 0)) + chunk(b'IDAT', zlib.compress(rows)) + chunk(b'IEND', b'')


IMAGE = 'data:image/png;base64,' + base64.b64encode(png()).decode()
HTML = '''<h2>План на январь</h2><p>Здесь собраны <b>важные задачи</b> и идеи. Всё доступно <i>без интернета</i>.</p>
<ul><li>Сохранить архив заметок</li><li>Проверить таблицы и изображения</li><li>Подготовить локальный редактор</li></ul>
<h3>Список проверок</h3><table border="1" cellpadding="6"><tr><th>Функция</th><th>Статус</th></tr><tr><td>Русский текст 🐈</td><td>Сохранён</td></tr><tr><td>Форматирование</td><td>Проверяем</td></tr></table>
<p style="color:#2469c8">Цветной текст и <a href="https://example.invalid">ссылка</a>.</p>
<pre>echo "Привет, Notentica"\nprint("Заметки офлайн")</pre><p><img src="''' + IMAGE + '''" width="360" height="90"></p>'''
COMPLEX = '''<h2>Проверка совместимости HTML</h2><div style="display:flex;gap:24px"><div style="background:#e2ecff;padding:16px;width:40%">Левая колонка</div><div style="background:#dff4e9;padding:16px;width:40%">Правая колонка</div></div><details><summary>Раскрываемый блок</summary><p>Вложенный текст</p></details><p style="text-shadow:1px 1px red">Эффект CSS</p><iframe src="https://example.invalid/video"></iframe>'''
FOLDERS = [{'id': '1', 'folder_id': '0', 'name': 'Личные заметки', 'icon': '', 'order': '10', 'create_date': None, 'update_date': None},
           {'id': '2', 'folder_id': '0', 'name': 'Пустой блокнот', 'icon': '', 'order': '0', 'create_date': None, 'update_date': None}]


def note(i, title, html):
    return {'id': str(i), 'folder_id': '1', 'name': title, 'note': html, 'icon': 'mdi-file', 'order': '0', 'create_date': '1700000000', 'update_date': None}


def write_zip(name, rows, folders=FOLDERS, extra=None, change=None, skip=None):
    manifest = {'format': 'notentica-export', 'version': 1, 'scope': 'active-notes-in-active-folders', 'exported_at': '2026-12-26T00:00:00+00:00', 'folders': folders, 'notes': []}
    files = {}
    for row in rows:
        meta = {k: v for k, v in row.items() if k != 'note'}
        meta.update(json=f"notes/{row['id']}.json", html=f"notes/{row['id']}.html")
        manifest['notes'].append(meta)
        files[meta['json']] = json.dumps(row, ensure_ascii=False)
        files[meta['html']] = '<!doctype html><meta charset="utf-8">' + (row['note'] or '')
    if change:
        change(manifest)
    files['manifest.json'] = json.dumps(manifest, ensure_ascii=False)
    files.update(extra or {})
    with zipfile.ZipFile(ROOT / name, 'w', compression=zipfile.ZIP_DEFLATED) as z:
        for path, data in files.items():
            if path != skip:
                z.writestr(path, data)


rows = [note(1, 'Рабочие заметки', HTML), note(2, 'Сложное оформление', COMPLEX), note(3, 'Пустая заметка', None)]
write_zip('sample.zip', rows)
write_zip('same-content.zip', rows, change=lambda m: m.update(exported_at='2027-01-01T00:00:00+00:00'))
write_zip('empty.zip', [], [])
write_zip('traversal.zip', rows, extra={'../escape.txt': 'must not be written'})
write_zip('missing-note.zip', rows, skip='notes/1.json')
write_zip('wrong-version.zip', rows, change=lambda m: m.update(version=99))
write_zip('bad-folder.zip', rows, change=lambda m: m['notes'][0].update(folder_id='999'))
write_zip('duplicate-note.zip', rows, change=lambda m: m['notes'].append(m['notes'][0]))
write_zip('mismatch.zip', rows, change=lambda m: m['notes'][0].update(name='Different title'))
write_zip('too-large.zip', [], extra={'oversized.bin': b'x' * (33 * 1024 * 1024)})
(ROOT / 'broken.zip').write_bytes(b'PK\x03\x04broken')
(ROOT / 'reference.html').write_text('<!doctype html><html lang="ru"><meta charset="utf-8"><title>Синтетический образец Notentica</title><body style="font:15px sans-serif;max-width:760px;margin:32px">' + HTML + COMPLEX + '</body></html>', encoding='utf-8')
(ROOT / 'sample.png').write_bytes(png())
print('Synthetic fixtures generated in', ROOT)

