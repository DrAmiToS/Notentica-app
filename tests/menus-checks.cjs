const assert=require('node:assert/strict');
exports.check=async(page,prefix)=>{
 const errors=[];page.on('pageerror',e=>errors.push(e.message));
 await page.waitForFunction(()=>document.querySelector('main').getAttribute('aria-busy')==='false');
 const body=page.frameLocator('#editor_ifr').locator('body');await body.locator('h2').first().click();
 await page.locator('.tox-tbtn--bespoke').click();
 await page.getByRole('menuitemcheckbox',{name:'Заголовок 3',exact:true}).click();
 assert(await body.locator('h3').count());
 await body.locator('p').first().click();
 await page.getByRole('button',{name:'Списки',exact:true}).click();
 await page.getByRole('menuitem',{name:'Нумерованный список',exact:true}).hover();
 const choices=page.locator('.tox-menu [role="menuitemradio"]');await choices.first().waitFor();await choices.nth(1).click();
 assert(await body.locator('ol').count());
 await page.getByRole('button',{name:'Вставка',exact:true}).click();await page.getByRole('menuitem',{name:'Таблица',exact:true}).hover();await page.locator('.tox-menu').first().waitFor({state:'visible'});await page.keyboard.press('Escape');
 for(const theme of ['light','dark']){
  await page.locator('#settings').click();await page.locator('[data-settings-page=appearance]').click();await page.locator('#theme-choice').selectOption(theme);await page.locator('#settings-close').click();
  const tab=page.locator('[data-tab-id]').first();await tab.hover();await page.locator('#app-tooltip').waitFor({state:'visible'});
  assert.equal(await tab.getAttribute('title'),null);
  assert.equal(await page.locator('#app-tooltip').textContent(),await tab.getAttribute('data-tooltip'));
  const color=await page.locator('#app-tooltip').evaluate(n=>getComputedStyle(n).backgroundColor);
  assert.equal(color,theme==='dark'?'rgb(36, 40, 47)':'rgb(255, 255, 255)');
  await page.screenshot({path:`artifacts/${prefix}-${theme}.png`});
  await page.keyboard.press('Escape');assert(await page.locator('#app-tooltip').isHidden());
  await page.locator('.tox-tbtn[data-mce-name=bold]').hover();await page.locator('.tox-tooltip__body').waitFor({state:'visible'});
  assert.equal(await page.locator('.tox-tooltip__body').evaluate(n=>getComputedStyle(n).backgroundColor),color);
  await page.locator('#settings').click();await page.locator('#settings-close').hover();await page.locator('#app-tooltip').waitFor({state:'visible'});assert.equal(await page.locator('#app-tooltip').evaluate(n=>n.parentElement.id),'settings-dialog');await page.locator('#settings-close').click();assert(await page.locator('#app-tooltip').isHidden());
 }
 assert.deepEqual(errors,[]);return {passed:true,blockMenu:true,listMenu:true,tableMenu:true,tooltipsBothThemes:true,dialogTooltip:true,errors};
};
