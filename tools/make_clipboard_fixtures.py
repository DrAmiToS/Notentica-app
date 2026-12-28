#!/usr/bin/env python3
"""Original synthetic markup shaped like articles, wiki and chat clippings."""
import base64
import json
from pathlib import Path
root = Path(__file__).resolve().parents[1]
image = 'data:image/png;base64,' + base64.b64encode((root/'fixtures/sample.png').read_bytes()).decode()
cases = [
    {'name':'article','html':'<h2>Проверка инструкции</h2><p>Сначала сохраните настройки.</p><pre class="wp-block-code"><code>printf "пример\\n"\n  echo "шаг 2"</code></pre><img src="https://images.example.invalid/article.png" alt="Снимок экрана">','code':'printf "пример\\n"\n  echo "шаг 2"'},
    {'name':'highlight','html':'<div class="highlight"><pre class="chroma"><code class="language-bash"><span class="line"><span class="ln" aria-hidden="true">1</span><span class="cl">printf "один"</span></span>\n<span class="line"><span class="ln" aria-hidden="true">2</span><span class="cl">  printf "два"</span></span></code></pre></div>','code':'printf "один"\n  printf "два"'},
    {'name':'wiki','html':'<h2 id="section">Настройка</h2><pre>setting = true\npath = /example/demo\n</pre><p><a href="#section">К началу</a></p><img src="/images/demo.png" alt="Относительная картинка">','code':'setting = true\npath = /example/demo\n'},
    {'name':'chat','html':'<article><div style="display:flex;gap:12px"><div>Вопрос</div><div>Ответ</div></div><div class="code-toolbar"><button onclick="alert(1)">Copy</button><pre><code class="language-python">def demo():\n    return "пример"\n</code></pre></div><table><tr><th>Ключ</th><th>Значение</th></tr><tr><td>offline</td><td>true</td></tr></table><details><summary>Пояснение</summary><p>Дополнительный текст</p></details></article>','code':'def demo():\n    return "пример"\n'},
    {'name':'embedded','html':f'<p>Локальная картинка</p><img src="{image}" width="360" height="90">','code':None},
    {'name':'unsafe','html':'<script>window.__unsafeRan=true</script><img src="https://images.example.invalid/pixel" onerror="window.__unsafeRan=true"><iframe src="https://images.example.invalid/frame"></iframe><form action="https://images.example.invalid/form"><input name="password"></form><div style="background-image:url(https://images.example.invalid/css)">Текст</div><img srcset="https://images.example.invalid/2x 2x" src="https://images.example.invalid/1x"><a href="javascript:alert(1)">Ссылка</a><svg onload="alert(1)"></svg>','code':None},
]
(root/'fixtures/clipboard-cases.json').write_text(json.dumps({'cases':cases,'sampleImage':image},ensure_ascii=False,indent=2),encoding='utf-8')
# Reuse the site's original application icon, as requested by its owner.
import shutil
icon_dir=root/'src-tauri/icons'
icon_dir.mkdir(parents=True,exist_ok=True)
shutil.copyfile(root/'assets/brand/notentica.png',icon_dir/'icon.png')
shutil.copyfile(root/'assets/brand/notentica.ico',icon_dir/'icon.ico')
print('Clipboard fixtures generated; original Notentica icon copied.')
