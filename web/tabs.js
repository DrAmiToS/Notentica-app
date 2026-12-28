// Pointer dragging also works in WebView2 without native file-drop interception.
export function installTabReordering(container,{blocked,order,commit}){
    let drag=null,frame=0,suppressClick=false;
    function position(){
        if(!drag?.active)return;
        const bounds=container.getBoundingClientRect();
        const speed=drag.x<bounds.left+28?-10:drag.x>bounds.right-28?10:0;
        if(speed)container.scrollLeft+=speed;
        const others=[...container.querySelectorAll('.tab')].filter(tab=>tab!==drag.tab);
        const before=others.find(tab=>{const r=tab.getBoundingClientRect();return drag.x<r.left+r.width/2;});
        container.insertBefore(drag.tab,before||null);
        frame=requestAnimationFrame(position);
    }
    function finish(cancel=false){
        if(!drag)return;
        const saved=drag;drag=null;cancelAnimationFrame(frame);
        container.classList.remove('reordering');saved.tab.classList.remove('dragging');
        if(container.hasPointerCapture(saved.pointer))container.releasePointerCapture(saved.pointer);
        if(saved.active){
            suppressClick=true;setTimeout(()=>{suppressClick=false;},0);
            commit(cancel?saved.order:[...container.querySelectorAll('[data-tab-id]')].map(b=>Number(b.dataset.tabId)));
        }
    }
    container.addEventListener('pointerdown',e=>{
        const button=e.target.closest('[data-tab-id]');
        if(!button||e.button!==0||blocked())return;
        drag={pointer:e.pointerId,x:e.clientX,start:e.clientX,tab:button.parentElement,order:[...order()],active:false};
    });
    container.addEventListener('pointermove',e=>{
        if(!drag||drag.pointer!==e.pointerId)return;drag.x=e.clientX;
        if(!drag.active&&Math.abs(drag.x-drag.start)>6){
            container.setPointerCapture(e.pointerId);drag.active=true;container.classList.add('reordering');drag.tab.classList.add('dragging');position();
        }
        if(drag.active)e.preventDefault();
    });
    document.addEventListener('pointerup',()=>finish());
    document.addEventListener('pointercancel',()=>finish(true));
    container.addEventListener('lostpointercapture',()=>finish(true));
    container.addEventListener('click',e=>{if(suppressClick){e.preventDefault();e.stopImmediatePropagation();}},true);
    document.addEventListener('keydown',e=>{if(e.key==='Escape'&&drag){e.preventDefault();finish(true);}});
    container.addEventListener('keydown',e=>{
        const button=e.target.closest('[data-tab-id]');
        if(!button||blocked()||!e.altKey||!e.shiftKey||!['ArrowLeft','ArrowRight'].includes(e.key))return;
        e.preventDefault();const ids=[...order()],id=Number(button.dataset.tabId),from=ids.indexOf(id),to=from+(e.key==='ArrowLeft'?-1:1);
        if(to<0||to>=ids.length)return;[ids[from],ids[to]]=[ids[to],ids[from]];commit(ids);
        container.querySelector(`[data-tab-id="${id}"]`).focus();
    });
}
