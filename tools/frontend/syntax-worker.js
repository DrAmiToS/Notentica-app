import hljs from 'highlight.js/lib/core';
import bash from 'highlight.js/lib/languages/bash';
import powershell from 'highlight.js/lib/languages/powershell';
import python from 'highlight.js/lib/languages/python';
import javascript from 'highlight.js/lib/languages/javascript';
import json from 'highlight.js/lib/languages/json';
import yaml from 'highlight.js/lib/languages/yaml';
import ini from 'highlight.js/lib/languages/ini';
import sql from 'highlight.js/lib/languages/sql';
import xml from 'highlight.js/lib/languages/xml';
import css from 'highlight.js/lib/languages/css';
for(const [name,grammar] of Object.entries({bash,powershell,python,javascript,json,yaml,ini,sql,xml,css}))hljs.registerLanguage(name,grammar);
self.onmessage=({data})=>{
 const results=data.map(text=>{
  const detected=hljs.highlightAuto(text);
  // Short shell commands often have too little evidence for auto-detection.
  return (detected.relevance>0?detected:hljs.highlight(text,{language:'bash',ignoreIllegals:true})).value;
 });
 self.postMessage(results);
};
