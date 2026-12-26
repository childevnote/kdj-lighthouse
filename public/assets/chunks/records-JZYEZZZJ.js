import{m as A,n as yt}from"./chunk-6TM7H5RL.js";import{c as p}from"./chunk-AOTSKVJH.js";import{d as mt,e as xt}from"./chunk-PFB7AA67.js";import"./chunk-TSNXSXQ7.js";import"./chunk-LYPYSZMG.js";import{$ as X,A as z,C as j,F as pt,N as G,S as ht,T as bt,V as J,W as ut,X as Q,Y as W,Z as I,_ as Z,a as e,b as B,ba as Y,c as g,ca as tt,d as K,e as N,f as M,g as f,ga as et,h as _,ha as at,i as it,ka as vt,na as rt,ra as H,sa as O,ta as st,va as lt,xa as ft,y as V,z as ct}from"./chunk-RPAIJUPH.js";async function qt(){let t=e("#view-tx");if(!t.dataset.init||!e("#tx-from",t)){t.innerHTML=`
      ${st("\uAC70\uB798\uB0B4\uC5ED","\uB9E4\uC218\xB7\uB9E4\uB3C4 \uAC70\uB798 \uAE30\uB85D",H("tx"))}
      <div class="card tx-chart-card">
        <div class="tx-chart-head">
          <div>
            <h3 class="card-title">\uAC70\uB798 \uCD94\uC774</h3>
            <p class="card-desc">\uAC70\uB798\uAD6C\uBD84\uBCC4 \uB204\uC801 \xB7 \uD544\uD130 \uC801\uC6A9</p>
          </div>
          <div class="tx-chart-toggles">
            <div class="seg" id="tx-metric">
              <button data-v="c" class="active">\uAC74\uC218</button>
              <button data-v="amt">\uAE08\uC561</button>
            </div>
            <div class="seg" id="tx-gran">
              <button data-v="month" class="active">\uC6D4\uBCC4</button>
              <button data-v="year">\uC5F0\uBCC4</button>
            </div>
          </div>
        </div>
        <div id="tx-chart">${lt(4)}</div>
        <div id="tx-legend" class="tx-legend"></div>
        <p class="muted tx-chart-note" id="tx-chart-note"></p>
      </div>
      <div class="filters filters-tx">
        <input type="search" id="tx-q" placeholder="\uC885\uBAA9\xB7\uAC70\uB798\uAD6C\uBD84 \uAC80\uC0C9" class="search-input">
        <div class="date-range">
          <label class="date-field"><span>\uC2DC\uC791\uC77C</span><input type="date" id="tx-from" required aria-label="\uC2DC\uC791\uC77C"></label>
          <span class="date-sep muted">~</span>
          <label class="date-field"><span>\uC885\uB8CC\uC77C</span><input type="date" id="tx-to" required aria-label="\uC885\uB8CC\uC77C"></label>
        </div>
        <div class="filter-row">
          <select id="tx-type"><option value="">\uC804\uCCB4 \uAC70\uB798\uAD6C\uBD84</option></select>
          <button id="tx-fx" class="btn">\uD658\uC804\uB9CC \uBCF4\uAE30</button>
          <button id="tx-reset" class="btn">\uCD08\uAE30\uD654</button>
        </div>
      </div>
      <div id="tx-table">${lt(8)}</div>`,t.dataset.init="1",O(t);let n=0,u=W(),s=[],i="c",v="month",x=()=>{let h=e("#tx-chart",t),y=e("#tx-legend",t),l=e("#tx-chart-note",t),d=i==="c"?a=>_(Math.round(a),0)+"\uAC74":a=>K(a)+"\uC6D0";if(l.textContent=i==="amt"?"\uAE08\uC561\uC740 \uAC70\uB798\uB300\uAE08 \uC6D0\uD654 \uD569\uACC4 \uAE30\uC900\uC785\uB2C8\uB2E4. \uB2EC\uB7EC \uAC70\uB798\uB294 \uAC70\uB798 \uC2DC\uC810 \uD658\uC728\uB85C \uD658\uC0B0\uB41C \uAE08\uC561\uC73C\uB85C \uD569\uC0B0\uD569\uB2C8\uB2E4. \uC0C1\uC704 8\uAC1C \uAC70\uB798\uAD6C\uBD84 \uC678\uC5D0\uB294 \uAE30\uD0C0\uB85C \uBB36\uC5C8\uC2B5\uB2C8\uB2E4.":"\uC0C1\uC704 8\uAC1C \uAC70\uB798\uAD6C\uBD84 \uC678\uC5D0\uB294 \uAE30\uD0C0\uB85C \uBB36\uC5C8\uC2B5\uB2C8\uB2E4.",!s.length){h.innerHTML='<p class="empty">\uB370\uC774\uD130\uAC00 \uC5C6\uC2B5\uB2C8\uB2E4</p>',y.innerHTML="";return}let b=new Map;for(let a of s)b.set(a.type,(b.get(a.type)||0)+(a[i]||0));let r=[...b.entries()].sort((a,c)=>c[1]-a[1]),m=r.slice(0,8).map(([a])=>a),E=r.length>8,$=m.map((a,c)=>({label:a,color:it(c)}));E&&$.push({label:"\uAE30\uD0C0",color:"#9ca3af"});let U=a=>{let c=m.indexOf(a);return c>=0?c:$.length-1},o=a=>v==="month"?a:a.slice(0,4),T=s.map(a=>o(a.ym)).sort(),C=[];if(v==="month"){let[a,c]=T[0].split("-").map(Number),[P,F]=T[T.length-1].split("-").map(Number);for(;a<P||a===P&&c<=F;){let D=`${a}-${String(c).padStart(2,"0")}`;C.push({key:D,label:D,tipLabel:`${a}\uB144 ${c}\uC6D4`,values:$.map(()=>0)}),++c>12&&(c=1,a++)}}else for(let a=Number(T[0]);a<=Number(T[T.length-1]);a++)C.push({key:String(a),label:`${a}\uB144`,tipLabel:`${a}\uB144`,values:$.map(()=>0)});let gt=new Map(C.map(a=>[a.key,a]));for(let a of s)gt.get(o(a.ym)).values[U(a.type)]+=a[i]||0;h.innerHTML=vt(C,$,{fmt:d}),at(h);let kt=r.reduce((a,[,c])=>a+c,0)||1;y.innerHTML=$.map((a,c)=>{let P=c<m.length?b.get(m[c]):r.slice(8).reduce((F,[,D])=>F+D,0);return`<div class="legend-row">
          <span class="dot" style="background:${a.color}"></span>
          <span class="name">${f(a.label)}</span>
          <span class="amt">${d(P)}</span>
          <span class="pct">${(P/kt*100).toFixed(1)}%</span>
        </div>`}).join("")},k=(h,y)=>{B(h+" button",t).forEach(l=>l.addEventListener("click",()=>{B(h+" button",t).forEach(d=>d.classList.toggle("active",d===l)),y(l.dataset.v),x()}))};k("#tx-metric",h=>{i=h}),k("#tx-gran",h=>{v=h});let R=async(h=!1)=>{let y=++n,l=new URLSearchParams({per_page:Q,page:u});e("#tx-from",t).value&&l.set("from",e("#tx-from",t).value),e("#tx-to",t).value&&l.set("to",e("#tx-to",t).value),e("#tx-type",t).value&&l.set("type",e("#tx-type",t).value),e("#tx-q",t).value.trim()&&l.set("q",e("#tx-q",t).value.trim());let d;try{d=await j("/api/transactions?"+l)}catch(o){if(y!==n||!e("#tx-table",t))return;e("#tx-table",t).innerHTML=`<div class="card"><p class="empty">\uAC70\uB798\uB0B4\uC5ED\uC744 \uBD88\uB7EC\uC624\uC9C0 \uBABB\uD588\uC2B5\uB2C8\uB2E4: ${f(z(o))}</p></div>`;return}let{transactions:b,types:r,chart:m,total:E}=d;if(y!==n||!e("#tx-table",t))return;s=m||[],x();let $=e("#tx-type",t);$.options.length===1&&r.forEach(o=>$.add(new Option(o,o)));let U=!!(e("#tx-from",t).value||e("#tx-to",t).value||e("#tx-type",t).value||e("#tx-q",t).value.trim());e("#tx-table",t).innerHTML=`
        ${tt(E,{label:U?"\uD544\uD130 \uACB0\uACFC":""})}
        <div class="table-wrap tx-table resp-table"><table>
          <thead><tr><th>\uB0A0\uC9DC</th><th>\uAC70\uB798\uAD6C\uBD84</th><th>\uC885\uBAA9</th><th>\uC218\uB7C9</th><th>\uAC70\uB798\uB300\uAE08</th><th>\uD658\uC728</th><th>\uC794\uACE0</th></tr></thead>
          <tbody>${b.map(o=>`<tr>
            <td class="mono" data-label="\uB0A0\uC9DC">${f(o.date)}</td>
            <td style="text-align:left" data-label="\uAC70\uB798\uAD6C\uBD84"><span class="badge">${f(o.type)}</span></td>
            <td style="text-align:left" data-label="\uC885\uBAA9">${f(o.name||"-")}</td>
            <td data-label="\uC218\uB7C9">${o.qty!=null?_(o.qty,4):"-"}</td>
            <td data-label="\uAC70\uB798\uB300\uAE08">${o.section==="\uB2EC\uB7EC"&&o.amount_usd!=null?"$"+_(o.amount_usd):g(o.amount_krw)}</td>
            <td data-label="\uD658\uC728">${o.fx!=null?_(o.fx):"-"}</td>
            <td data-label="\uC794\uACE0">${o.section==="\uB2EC\uB7EC"&&o.balance_usd!=null?"$"+_(o.balance_usd):g(o.balance_krw)}</td>
          </tr>`).join("")}</tbody>
        </table></div>
        ${Z(u,E)}`,X(e("#tx-table",t),o=>{u=Y(o,E),I(u),R(!0)}),h&&e("#tx-table",t).scrollIntoView({behavior:"smooth",block:"start"})},L=()=>{u=1,I(1),R()};["#tx-from","#tx-to","#tx-type"].forEach(h=>e(h,t).addEventListener("change",L)),J(e("#tx-q",t),L),e("#tx-fx",t).addEventListener("click",()=>{e("#tx-type",t).value="\uD658\uC804\uC6D0\uD654\uCD9C\uAE08",L()}),e("#tx-reset",t).addEventListener("click",()=>{e("#tx-from",t).value="",e("#tx-to",t).value="",e("#tx-type",t).value="",e("#tx-q",t).value="",L()}),t._load=R}await t._load()}var S="",w=null;async function $t(t,n=""){let u=new URLSearchParams({per_page:Q,page:t,merged:"1"});return n&&u.set("q",n),j("/api/reports?"+u)}var q=0;async function dt(){let t=++q,n=e("#view-reports");if(ct()==="reports"&&V("/reports"+(p.mode==="read"&&p.selectedId?"/"+p.selectedId:"")),p.mode==="read"&&p.selectedId)return _t(n,p.selectedId,t);w==null&&(w=W()),n.innerHTML=`
    ${st("\uB9AC\uD3EC\uD2B8","\uC77C\uBCC4 \uD3EC\uD2B8\uD3F4\uB9AC\uC624 \uB9AC\uD3EC\uD2B8",H("reports"))}
    <div class="grid grid-2">
      ${rt("\uCD1D\uC218\uC775\uB960 \uCD94\uC774","\uD658\uC728 \uACE0\uB824",'<div id="report-chart-rate"><div class="skel skel-chart" style="height:220px"></div></div>')}
      ${rt("\uCD1D\uD3C9\uAC00\uAE08 \uCD94\uC774","\uCD1D\uC218\uC775\uB960 \uB9AC\uD3EC\uD2B8 \uAE30\uC900",'<div id="report-chart-eval"><div class="skel skel-chart" style="height:220px"></div></div>')}
    </div>
    <h2 class="section-title">\uB9AC\uD3EC\uD2B8 \uBAA9\uB85D</h2>
    <div class="filters">
      <input type="search" id="report-q" placeholder="\uB0A0\uC9DC\xB7\uBCF8\uBB38 \uAC80\uC0C9" value="${f(S)}" class="search-input" style="flex:1;max-width:420px">
    </div>
    <div id="report-table">
      <div class="table-wrap resp-table"><table>
        <thead><tr><th>\uB0A0\uC9DC</th><th>\uCD1D\uD3C9\uAC00\uAE08</th><th>\uC6D0\uAE08</th><th>\uC218\uC775\uB960</th><th>\uC804\uC77C\uB300\uBE44</th><th>\uAE30\uC900\uD658\uC728</th><th>\uD658\uCC28\uC190\uC775</th><th aria-label="\uBCF8\uBB38"></th></tr></thead>
        <tbody>${Array.from({length:8},()=>'<tr><td colspan="8"><div class="skel skel-line" style="width:100%;height:18px"></div></td></tr>').join("")}</tbody>
      </table></div>
    </div>`,O(n);let u=new Map,s=null,i=0,v=0,x=!1,k=(l,d=i)=>{let b=e("#report-table",n);b.innerHTML=`
    ${tt(d,{label:S?"\uAC80\uC0C9 \uACB0\uACFC":""})}
    <div class="table-wrap resp-table"><table>
      <thead><tr><th>\uB0A0\uC9DC</th><th>\uCD1D\uD3C9\uAC00\uAE08</th><th>\uC6D0\uAE08</th><th>\uC218\uC775\uB960</th><th>\uC804\uC77C\uB300\uBE44</th><th>\uAE30\uC900\uD658\uC728</th><th>\uD658\uCC28\uC190\uC775</th><th aria-label="\uBCF8\uBB38"></th></tr></thead>
      <tbody>${l.map(r=>{let m=u.get(r.date);return`<tr class="${r.has_body?"clickable":""}" ${r.has_body?`data-report="${r.id}"`:""}>
        <td class="mono" style="text-align:left" data-label="\uB0A0\uC9DC">${f(r.date)}${r.snippet?`<div class="cell-sub search-snippet">${f(ut(r.snippet))}</div>`:""}</td>
        <td data-label="\uCD1D\uD3C9\uAC00\uAE08">${g(r.total_eval_krw)}</td>
        <td data-label="\uC6D0\uAE08">${g(r.principal_krw)}</td>
        <td data-label="\uC218\uC775\uB960" class="${M(r.return_rate)}">${N(r.return_rate)}</td>
        <td data-label="\uC804\uC77C\uB300\uBE44" class="${M(m)}">${m!=null?ht(m):"-"}</td>
        <td data-label="\uAE30\uC900\uD658\uC728">${r.fx_rate!=null?_(r.fx_rate):"-"}</td>
        <td data-label="\uD658\uCC28\uC190\uC775" class="${M(r.fx_pnl_krw)}">${r.fx_pnl_krw!=null?g(r.fx_pnl_krw):"-"}</td>
        <td class="report-open">${r.has_body?"\u203A":""}</td>
      </tr>`}).join("")||'<tr><td colspan="8" class="empty">\uACB0\uACFC\uAC00 \uC5C6\uC2B5\uB2C8\uB2E4</td></tr>'}</tbody>
    </table></div>
    ${Z(w,d)}`,X(b,r=>{w=Y(r,d),I(w),L(S).then(()=>e("#report-table",n)?.scrollIntoView({behavior:"smooth",block:"start"}))}),B("[data-report]",b).forEach(r=>r.addEventListener("click",()=>{p.selectedId=Number(r.dataset.report),p.mode="read",p.enteredViaPush=!0,dt()}))},R=()=>{let l=e("#report-table",n);l&&(l.innerHTML=`<div class="table-wrap resp-table"><table>
        <thead><tr><th>\uB0A0\uC9DC</th><th>\uCD1D\uD3C9\uAC00\uAE08</th><th>\uC6D0\uAE08</th><th>\uC218\uC775\uB960</th><th>\uC804\uC77C\uB300\uBE44</th><th>\uAE30\uC900\uD658\uC728</th><th>\uD658\uCC28\uC190\uC775</th><th aria-label="\uBCF8\uBB38"></th></tr></thead>
        <tbody>${Array.from({length:8},()=>'<tr><td colspan="8"><div class="skel skel-line" style="width:100%;height:18px"></div></td></tr>').join("")}</tbody>
      </table></div>`)},L=async l=>{let d=e("#report-q",n),b=++v;x=!0,R();try{let r=await $t(w,l);if(b!==v||!d?.isConnected)return;s=r.reports,i=r.total??s.length,x=!1,k(s,i)}catch{if(b!==v||!d?.isConnected)return;x=!1;let r=e("#report-table",n);r&&(r.innerHTML='<div class="card"><p class="empty">\uBD88\uB7EC\uC624\uC9C0 \uBABB\uD588\uC2B5\uB2C8\uB2E4. \uC7A0\uC2DC \uD6C4 \uB2E4\uC2DC \uC2DC\uB3C4\uD574 \uC8FC\uC138\uC694.</p></div>')}};J(e("#report-q",n),l=>{l!==S&&(S=l,w=1,I(1),L(l))});let h=pt().then(l=>{if(t!==q)return;u=bt(l);let d=e("#report-chart-rate",n);d&&(d.innerHTML=et(G(l,"return_rate"),{fmt:r=>N(r,1),color:"#1e40af",zeroLine:!0}));let b=e("#report-chart-eval",n);b&&(b.innerHTML=et(G(l,"total_eval_krw"),{fmt:r=>K(r)+"\uC6D0"})),at(n),s&&!x&&k(s,i)}).catch(()=>{if(t===q)for(let l of["#report-chart-rate","#report-chart-eval"]){let d=e(l,n);d&&(d.innerHTML='<div class="stat-sub">\uB370\uC774\uD130\uB97C \uBD88\uB7EC\uC624\uC9C0 \uBABB\uD588\uC2B5\uB2C8\uB2E4</div>')}}),y=$t(w,S).then(l=>{t!==q||v>0||(s=l.reports,i=l.total??s.length,k(s,i))}).catch(()=>{if(t!==q)return;let l=e("#report-table",n);l&&(l.innerHTML='<div class="card"><p class="empty">\uBD88\uB7EC\uC624\uC9C0 \uBABB\uD588\uC2B5\uB2C8\uB2E4. \uC7A0\uC2DC \uD6C4 \uB2E4\uC2DC \uC2DC\uB3C4\uD574 \uC8FC\uC138\uC694.</p></div>')});await Promise.all([h,y])}async function _t(t,n,u){t.innerHTML=`
    ${H("reports")}
    <div class="note-head"><button class="btn" id="report-back">\u2190 \uBAA9\uB85D</button></div>
    ${ft()}`,nt(t),ot(t);let s;try{if(s=await j("/api/reports/"+n),u!==q)return}catch(v){t.innerHTML=`
      ${H("reports")}
      <div class="note-head"><button class="btn" id="report-back">\u2190 \uBAA9\uB85D</button></div>
      <div class="card"><p class="empty">\uB9AC\uD3EC\uD2B8\uB97C \uBD88\uB7EC\uC62C \uC218 \uC5C6\uC2B5\uB2C8\uB2E4: ${f(z(v))}</p></div>`,nt(t),ot(t);return}document.title=s.date+" \uB9AC\uD3EC\uD2B8 \xB7 \uC8FC\uC2DD \xB7 KDJ Lighthouse";let i=(v,x,k="")=>`<div class="report-stat"><span>${v}</span><strong class="${k}">${x}</strong></div>`;t.innerHTML=`
    ${H("reports")}
    <div class="note-head">
      <button class="btn" id="report-back">\u2190 \uBAA9\uB85D</button>
    </div>
    <div class="card note-doc">
      <h2 class="note-title">${f(s.date)} \uB9AC\uD3EC\uD2B8</h2>
      <div class="report-stats">
        ${i("\uCD1D\uD3C9\uAC00\uAE08",g(s.total_eval_krw))}
        ${i("\uC6D0\uAE08",g(s.principal_krw))}
        ${i("\uC218\uC775\uB960",N(s.return_rate),M(s.return_rate))}
        ${i("\uAE30\uC900\uD658\uC728",s.fx_rate!=null?_(s.fx_rate):"-")}
        ${i("\uD658\uCC28\uC190\uC775",s.fx_pnl_krw!=null?g(s.fx_pnl_krw):"-",M(s.fx_pnl_krw))}
      </div>
      ${s.summary_body?`<div class="md-body report-summary">${A(s.summary_body)}</div>`:""}
      ${s.report_body?`<div class="md-body">${A(s.report_body)}</div>`:""}
      ${!s.summary_body&&!s.report_body?'<p class="empty">\uBCF8\uBB38\uC774 \uC5C6\uC2B5\uB2C8\uB2E4</p>':""}
    </div>`,nt(t),yt(t,"report-"+s.id),xt(t,{renderMarkdown:A}).then(()=>mt(t)),ot(t),window.scrollTo({top:0})}function nt(t){O(t,(n,u)=>{let s=p.mode==="read";p.mode="list",p.selectedId=null,p.enteredViaPush=!1,n==="reports"&&u&&s&&(V("/reports",{replace:!0}),dt())})}function ot(t){e("#report-back",t)?.addEventListener("click",()=>{p.mode="list",p.selectedId=null,p.enteredViaPush=!1,V("/reports",{replace:!0}),dt()})}export{dt as renderReports,qt as renderTx,p as reportState};
