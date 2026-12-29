import{g as l}from"./chunk-DHI2RRQN.js";function f(e,{fillCls:t="",trackCls:s=""}={}){let a=Math.min(Math.max(e||0,0),1)*100;return`<div class="budget-track ${s}"><div class="budget-fill ${t}" style="transform:scaleX(${(a/100).toFixed(4)})"></div></div>`}function R({label:e,value:t,sub:s="",valueCls:a="",bar:n=null,actionHtml:r=""}){return`<div class="stat-block">
    ${r?`<div class="stat-head"><div class="stat-label">${l(e)}</div>${r}</div>`:`<div class="stat-label">${l(e)}</div>`}
    <div class="stat-value ${a}">${t}</div>
    ${s?`<div class="stat-sub">${s}</div>`:""}
    ${n==null?"":f(n.ratio,n)}
  </div>`}function q(e,t,{name:s,label:a=""}={}){return`<div class="filter-chips" role="radiogroup" ${a?`aria-label="${l(a)}"`:""}>
    ${e.map(n=>`<label class="filter-chip ${n.id===t?"active":""}">
      <input type="radio" name="${l(s)}" value="${l(n.id)}" ${n.id===t?"checked":""}>
      <span class="filter-chip-label">${l(n.label)}</span>${n.count!=null?`<span class="filter-chip-count">${Number(n.count).toLocaleString("ko-KR")}</span>`:""}
    </label>`).join("")}
  </div>`}function B(e){let t=String(e||"-"),s=t.lastIndexOf(".");return s>0&&t.length-s-1>=1&&t.length-s-1<=10&&!/\s/.test(t.slice(s+1))?`<span class="file-name" title="${l(t)}"><span class="file-name-base">${l(t.slice(0,s))}</span><span class="file-name-ext">${l(t.slice(s))}</span></span>`:`<span class="file-name" title="${l(t)}"><span class="file-name-base">${l(t)}</span></span>`}var m=e=>`<p class="empty">${l(e)}</p>`;function D({name:e,sub:t="",amount:s="",dataAttrs:a=""}){return`<div class="detail-row" ${a} role="button" tabindex="0">
    <div class="detail-main">
      <span class="detail-name">${e}</span>
      ${t?`<span class="detail-when">${l(t)}</span>`:""}
    </div>
    ${s?`<span class="detail-amt">${s}</span>`:""}
  </div>`}var G=(e,t="\uB0B4\uC5ED\uC774 \uC5C6\uC2B5\uB2C8\uB2E4")=>`<div class="detail-list">${e||m(t)}</div>`,v=(e,t)=>e[t]||"__none__";function I(e,t){return!e||e.key!==t?{key:t,dir:"asc"}:e.dir==="asc"?{key:t,dir:"desc"}:{key:null,dir:"asc"}}function N(e,{filterColumns:t=[],filters:s={},sort:a={key:null,dir:"asc"},sortValue:n,tieBreak:r=()=>0}={}){let p=e.filter(o=>t.every(({key:d})=>!s[d]||v(o,d)===s[d]));if(!a?.key)return p;let i=a.dir==="asc"?1:-1;return p.slice().sort((o,d)=>{let c=n(o,a.key),u=n(d,a.key);return c==null||u==null?c==null&&u==null?r(o,d):c==null?1:-1:(c<u?-1:c>u?1:0)*i||r(o,d)})}function x({key:e,label:t},s,a){let n=new Map;for(let i of s){let o=v(i,e);n.set(o,(n.get(o)||0)+1)}a&&!n.has(a)&&n.set(a,0);let r=[...n.keys()].sort((i,o)=>(i==="__none__"?1:0)-(o==="__none__"?1:0)),p=(i,o)=>`<option value="${l(i)}" ${a===i?"selected":""}>${l(o)}</option>`;return p("",`${t} \uC804\uCCB4`)+r.map(i=>p(i,`${t}\xB7${i==="__none__"?"(\uC5C6\uC74C)":i} (${n.get(i)})`)).join("")}function O({key:e,label:t},s,a){let n=s?.key===e,r=n?s.dir==="asc"?" \u2191":" \u2193":"",p=n?s.dir==="asc"?"\uB0B4\uB9BC\uCC28\uC21C":"\uC815\uB82C \uD574\uC81C":"\uC624\uB984\uCC28\uC21C";return`<th class="exp-sort-th" ${n?`aria-sort="${s.dir==="asc"?"ascending":"descending"}"`:""}>
    <button type="button" class="note-sort-btn exp-sort-btn ${n?"active":""}"
      ${a}="${l(e)}" title="${l(t)} \uAE30\uC900 ${p}">${l(t)}${r}</button></th>`}function P({filterColumns:e=[],sortColumns:t=[],filters:s={},sort:a={key:null,dir:"asc"},rows:n=[],filterAttr:r,sortSelectAttr:p,defaultSortLabel:i,ariaLabel:o}){let d=a?.key?`${a.key}:${a.dir}`:"";return`<div class="list-controls" aria-label="${l(o)}">
    ${e.map(c=>`<select class="${s[c.key]?"active":""}"
      ${r}="${l(c.key)}" aria-label="${l(c.label)} \uD544\uD130">${x(c,n,s[c.key])}</select>`).join("")}
    <span class="list-sort-select"><select class="${d?"active":""}" ${p} aria-label="\uC815\uB82C">
      <option value="" ${d?"":"selected"}>\uC815\uB82C\xB7${l(i)}</option>
      ${t.flatMap(({key:c,label:u})=>["asc","desc"].map($=>`<option value="${l(c)}:${$}" ${d===`${c}:${$}`?"selected":""}>\uC815\uB82C\xB7${l(u)} ${$==="asc"?"\uC624\uB984\uCC28\uC21C":"\uB0B4\uB9BC\uCC28\uC21C"}</option>`)).join("")}
    </select></span>
  </div>`}var K=()=>`<div class="list-controls list-controls-skel" aria-hidden="true">
    <div class="skel skel-input" style="width:150px"></div>
    <div class="skel skel-input" style="width:150px"></div>
    <div class="skel skel-input list-sort-select" style="width:auto"></div>
  </div>`;var T=()=>'<button type="button" class="btn card-perf-export-btn" data-card-perf-export aria-label="\uCE74\uB4DC \uC2E4\uC801 \uB0B4\uC5ED\uC744 MD \uD30C\uC77C\uB85C \uB0B4\uBCF4\uB0B4\uAE30">MD \uB0B4\uBCF4\uB0B4\uAE30</button>';export{f as a,R as b,q as c,B as d,m as e,D as f,G as g,I as h,N as i,O as j,P as k,K as l,T as m};
