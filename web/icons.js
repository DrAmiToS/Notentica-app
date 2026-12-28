// Lucide SVG paths are selected from the pinned package by build-web.cjs.
import {paths} from './icon-paths.js';
export function icon(name){return `<svg class="icon" viewBox="0 0 24 24" aria-hidden="true" focusable="false">${paths[name]||paths.note}</svg>`;}
export function setIcon(button,name,label){button.innerHTML=icon(name);button.title=label;button.setAttribute('aria-label',label);}
export function decorateIcons(root=document){root.querySelectorAll('[data-icon]').forEach(node=>{const svg=icon(node.dataset.icon);if(node.dataset.iconOnly!==undefined)setIcon(node,node.dataset.icon,node.title||node.textContent.trim());else node.insertAdjacentHTML('afterbegin',svg);});}
