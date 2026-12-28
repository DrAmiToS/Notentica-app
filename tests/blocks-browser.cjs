const {chromium}=require('playwright'),assert=require('node:assert/strict'),fs=require('node:fs');
(async()=>{const browser=await chromium.launch({executablePath:process.env.NOTENTICA_CHROMIUM||'/usr/bin/chromium',args:['--no-sandbox']});
 const {page,errors,requests}=await require('./helpers/editor-page.cjs').open(browser);
 const checks=[];
 const set=async(html,selector,offset)=>page.evaluate(({html,selector,offset})=>{
  edit.setHtml(html);edit.tiny.focus();const target=edit.body.querySelector(selector);const walker=edit.doc.createTreeWalker(target,NodeFilter.SHOW_TEXT,{acceptNode:n=>n.parentElement.closest('[data-nt-ui]')?NodeFilter.FILTER_REJECT:NodeFilter.FILTER_ACCEPT});
  let node=walker.nextNode(),left=offset;while(node&&left>node.data.replace(/\uFEFF/g,'').length){left-=node.data.replace(/\uFEFF/g,'').length;node=walker.nextNode();}
  let pos=0;if(node){while(pos<node.length&&(left>0||node.data[pos]==='\uFEFF')){if(node.data[pos]!=='\uFEFF')left--;pos++;}}
  if(node)edit.tiny.selection.setCursorLocation(node,pos);else edit.tiny.selection.setCursorLocation(target,0);edit.captureRange();
 },{html,selector,offset});
 const state=()=>page.evaluate(()=>{const r=edit.tiny.selection.getRng(),e=r.startContainer.nodeType===1?r.startContainer:r.startContainer.parentElement;
  return {html:edit.serialize(),code:[...edit.body.querySelectorAll('pre')].map(p=>{const c=p.cloneNode(true);c.querySelectorAll('[data-nt-ui],[data-mce-bogus]').forEach(n=>n.remove());return c.textContent.replace(/\uFEFF/g,'')}),inCode:!!e.closest('pre'),inQuote:!!e.closest('blockquote'),inList:!!e.closest('li'),inCell:!!e.closest('td'),tag:e.tagName,text:r.startContainer.textContent,offset:r.startOffset};});
 const ok=(v,name)=>{assert(v,name);checks.push(name);};
 try{
  await set('<pre><code>abcdef</code></pre>','pre',3);await page.keyboard.press('Enter');
  let s=await state();ok(s.code[0]==='abc\ndef'&&s.inCode,'Enter splits code internally');
  await page.keyboard.type('X');s=await state();ok(s.code[0]==='abc\nXdef','caret stays at split');
  await set('<pre>abc</pre>','pre',0);await page.keyboard.press('Enter');await page.keyboard.type('X');ok((await state()).code[0]==='\nXabc','Enter at start of unwrapped PRE');
  await set('<pre></pre>','pre',0);await page.keyboard.press('Control+Enter');await page.keyboard.type('X');ok((await state()).code[0]==='\nX','empty code block expands');
  await set('<pre><code>abc</code></pre>','pre',3);await page.keyboard.press('Enter');s=await state();ok(s.code[0]==='abc'&&!s.inCode&&s.tag==='P','Enter exits at end');
  await page.keyboard.type('Outside');ok((await state()).html.includes('<p>Outside</p>'),'exit caret is in new paragraph');
  await set('<pre><code>abc \t\n </code></pre>','pre',3);await page.keyboard.press('Enter');ok(!(await state()).inCode,'whitespace-only tail exits');
  await set('<pre><code>abc</code></pre>','pre',3);await page.keyboard.press('Control+Enter');await page.keyboard.type('def');s=await state();ok(s.inCode&&s.code[0]==='abc\ndef','Ctrl+Enter extends code at end');
  await page.keyboard.press('Control+Enter');await page.keyboard.press('Control+Enter');await page.keyboard.type('ghi');ok((await state()).code[0]==='abc\ndef\n\nghi','repeated Ctrl+Enter retains empty lines');
  await set('<pre><code>abc</code></pre>','pre',1);await page.keyboard.press('Shift+Enter');await page.keyboard.type('X');ok((await state()).code[0]==='a\nXbc','Shift+Enter stays inside code');
  await set('<pre><code><span style="color:red">abc</span><span>def</span></code></pre>','pre',2);await page.keyboard.press('Enter');await page.keyboard.type('X');ok((await state()).code[0]==='ab\nXcdef','formatted code keeps text and caret');
  await set('<pre><code>abc</code></pre>','pre',3);const original=(await state()).html;await page.keyboard.press('Control+Enter');
  await page.evaluate(()=>edit.tiny.undoManager.undo());ok((await state()).html===original,'Undo code break is one step');await page.evaluate(()=>edit.tiny.undoManager.redo());ok((await state()).code[0]==='abc\n','Redo code break');await page.keyboard.type('X');ok((await state()).code[0]==='abc\nX','Redo caret restored');
  for(const tag of ['h1','h2','h3']){await set(`<${tag}>abc</${tag}>`,tag,3);await page.keyboard.press('Enter');await page.keyboard.type('Body');s=await state();ok(s.html.includes('<p>Body</p>'),tag+' ends into paragraph');}
  await set('<blockquote><p>abc</p></blockquote>','p',3);await page.keyboard.press('Enter');await page.keyboard.type('next');s=await state();ok(s.inQuote&&s.html.includes('<p>next</p>'),'quote continues normally');
  await page.keyboard.press('Enter');await page.keyboard.press('Enter');s=await state();ok(!s.inQuote,'empty quote paragraph exits');
  for(const tag of ['ul','ol']){await set(`<${tag}><li>abc</li></${tag}>`,'li',3);await page.keyboard.press('Enter');await page.keyboard.type('next');s=await state();ok(s.inList&&s.html.includes('<li>next</li>'),tag+' continues');await page.keyboard.press('Enter');await page.keyboard.press('Enter');ok(!(await state()).inList,tag+' empty item exits');}
  await set('<table><tbody><tr><td>abc</td><td>next</td></tr></tbody></table>','td',3);await page.keyboard.press('Enter');await page.keyboard.type('line');ok((await state()).inCell,'table Enter remains inside cell');
  await set('<p>Task</p>','p',4);await page.getByRole('button',{name:'Списки',exact:true}).click();await page.getByRole('menuitemcheckbox',{name:'Чеклист',exact:true}).click();
  ok(await page.evaluate(()=>!!edit.body.querySelector('ul[data-notentica-checklist="true"]>li')),'create checklist from paragraph');
  await page.frameLocator('#editor_ifr').getByRole('checkbox').click();ok((await state()).html.includes('data-notentica-checked="true"'),'click persists checked attribute');
  await page.evaluate(()=>edit.tiny.undoManager.undo());ok(!(await state()).html.includes('data-notentica-checked="true"'),'Undo toggle');await page.evaluate(()=>edit.tiny.undoManager.redo());ok((await state()).html.includes('data-notentica-checked="true"'),'Redo toggle');
  await page.evaluate(()=>{const li=edit.body.querySelector('li');edit.tiny.selection.select(li,true);edit.tiny.selection.collapse(false);edit.tiny.focus();edit.captureRange();});
  await page.keyboard.press('Enter');await page.keyboard.type('Next');
  let tasks=await page.evaluate(()=>[...edit.body.querySelectorAll('li')].map(n=>({checked:n.getAttribute('data-notentica-checked'),text:n.textContent})));
  ok(tasks.length===2&&tasks[0].checked==='true'&&tasks[1].checked!=='true'&&tasks[1].text==='Next','new task is unchecked with correct caret');
  await page.keyboard.press('Enter');await page.keyboard.press('Enter');ok(!(await state()).inList,'empty task exits checklist');
  const saved=(await state()).html;ok(!saved.includes('data-nt-check')&&!saved.includes('<button'),'transient checkboxes excluded');
  await page.evaluate(()=>{const html=edit.serialize(),session=edit.captureSession();edit.setHtml('<p>Other</p>');edit.setHtml(html);edit.restoreSession(session);});
  ok(await page.frameLocator('#editor_ifr').getByRole('checkbox').first().isChecked(),'state survives tab restoration');
  const exported=await page.evaluate(async()=>{const {exportHtml}=await import('/export-html.js');return exportHtml(edit.serialize());});ok(exported.includes('checked=""')&&exported.includes('disabled=""'),'export includes static checked controls');
  await page.getByRole('button',{name:'Сохранить · Ctrl+S',exact:true}).click();
  await page.waitForFunction(()=>window.testNotes()[0].html.includes('data-notentica-checked="true"'));
  await page.evaluate(()=>edit.setHtml(window.testNotes()[0].html));ok(await page.frameLocator('#editor_ifr').getByRole('checkbox').first().isChecked(),'saved note reopens with checked state');
  await page.evaluate(async()=>{const {createHistoryPreview}=await import('/history-preview.js');const frame=document.createElement('iframe');frame.id='task-history-test';document.body.append(frame);createHistoryPreview(frame)(edit.serialize());});
  await page.frameLocator('#task-history-test').getByRole('checkbox').first().waitFor();ok(await page.frameLocator('#task-history-test').getByRole('checkbox').first().isChecked(),'history shows checked state');
  await page.evaluate(()=>document.querySelector('#task-history-test').remove());
  await page.evaluate(()=>edit.setReadOnly(true));ok(await page.frameLocator('#editor_ifr').getByRole('checkbox').first().isDisabled(),'readonly blocks toggles');await page.evaluate(()=>edit.setReadOnly(false));
  await page.evaluate(()=>{edit.tiny.selection.select(edit.body.querySelector('li'),true);edit.tiny.selection.collapse(false);edit.tiny.execCommand('InsertOrderedList');});
  ok(await page.evaluate(()=>!!edit.body.querySelector('ol')&&!edit.body.querySelector('[data-nt-check]')),'checklist converts to numbered list');
  await set('<ul data-notentica-checklist="true"><li data-notentica-checked="true">Task</li></ul>','li',4);
  await page.evaluate(()=>edit.tiny.execCommand('InsertUnorderedList',false,{'list-style-type':'square'}));
  ok(await page.evaluate(()=>!!edit.body.querySelector('ul')&&!edit.body.querySelector('[data-nt-check]')),'checklist converts to bullet list');
  await set('<p>abc</p>','p',3);await page.locator('.tox-tbtn--select').first().click();
  const items=await page.locator('.tox-menu').innerText();ok(items.includes('Блок кода')&&!/Заголовок [456]/.test(items),'compact block menu');await page.keyboard.press('Escape');
  await set('<pre><code>abc</code></pre>','pre',3);await page.keyboard.press('Backspace');ok((await state()).code[0]==='ab','Backspace in code does not jump');
  await set('<pre><code>abc</code></pre>','pre',1);await page.keyboard.press('Delete');ok((await state()).code[0]==='ac','Delete in code does not jump');
  await page.evaluate(()=>{const n=edit.body.querySelector('code').firstChild;const r=edit.doc.createRange();r.setStart(n,0);r.setEnd(n,1);edit.tiny.selection.setRng(r);});
  await page.keyboard.press('Control+Enter');await page.keyboard.type('X');ok((await state()).code[0]==='\nXc','selected code replaced by newline');
  ok(await page.evaluate(async()=>{const {codeText}=await import('/editor.js');return codeText(edit.body.querySelector('pre'))==='\nXc';}),'copy text excludes caret guards and rendering sentinel');
  ok(errors.length===0,'no browser exceptions');ok(requests.length===0,'no network requests');
  fs.writeFileSync('artifacts/blocks-browser.json',JSON.stringify({passed:true,checks},null,2));console.log('PASS',checks.length,'block editing checks');
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exit(1);});
