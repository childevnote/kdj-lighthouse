import{h as ot,i as ct,j as B,k as dt,l as vt}from"./chunk-ZQ7Q4CVI.js";import{C as I,D as G,E as X,F as J,G as Q,K as Y,L as Z,M as S,R as tt,S as et,a as y,b as E,ba as at,c as p,ca as lt,d as D,e as m,ea as C,f as j,fa as O,g as f,ga as st,h as $,ha as R,ma as x,na as U,oa as N,pa as K,qa as it,ra as rt,sa as nt}from"./chunk-DHI2RRQN.js";var z=[{key:"account",label:"\uACC4\uC88C"},{key:"market",label:"\uC2DC\uC7A5"}],W=[{key:"qty",label:"\uC218\uB7C9"},{key:"eval_krw",label:"\uD3C9\uAC00\uAE08"},{key:"weight",label:"\uBE44\uC911"},{key:"target_weight",label:"\uBAA9\uD45C"},{key:"return_rate",label:"\uC218\uC775\uB960"}],A={account:"",market:""},_={key:null,dir:"asc"},mt=(t,s,a)=>s==="weight"?a?(t.eval_krw||0)/a:null:t[s]==null?null:Number(t[s]),$t=(t,s)=>(s.eval_krw||0)-(t.eval_krw||0)||String(t.name).localeCompare(String(s.name),"ko"),xt=(t,s,a=A,o=_)=>ct(t,{filterColumns:z,filters:a,sort:o,sortValue:(b,w)=>mt(b,w,s),tieBreak:$t});function ut(t,s,a){return a==="avg"?`
      <div class="stat-value">${$(t.fx.lifo_avg)}\uC6D0</div>
      <div class="stat-sub">\uC804\uCCB4 \uD3C9\uADE0 ${$(t.fx.overall_avg)}\uC6D0 \xB7 \uC720\uD6A8 \uD658\uC804 ${t.fx.valid_count}\uAC74</div>
      <div class="spark-spacer"></div>`:K(s)}function bt(t,s,a){return`<div class="card stat-card fx-card">
    <div class="fx-head">
      <div class="stat-label" id="fx-label">${f(a==="avg"?"\uD3C9\uADE0 \uD658\uC804\uD658\uC728 (\uBCF4\uC720\uBD84)":"\uD604\uC7AC \uD658\uC728 (USD/KRW)")}</div>
      <div class="seg seg-mini" id="fx-toggle" role="tablist" aria-label="\uD658\uC728 \uCE74\uB4DC \uD45C\uC2DC \uC804\uD658">
        <button type="button" data-fx-mode="current" class="${a==="current"?"active":""}">\uD604\uC7AC</button>
        <button type="button" data-fx-mode="avg" class="${a==="avg"?"active":""}">\uD3C9\uADE0</button>
      </div>
    </div>
    <div id="fx-body">${ut(t,s,a)}</div>
  </div>`}function _t(t,s){return`<div class="card stat-card fx-card">
    <div class="stat-label">${f(t)}</div>
    ${K(s,{unit:"",failText:"\uC9C0\uC218 \uB370\uC774\uD130\uB97C \uAC00\uC838\uC624\uC9C0 \uBABB\uD588\uC2B5\uB2C8\uB2E4"})}
  </div>`}function yt(t,s){let a=t.latest_report,o=a?a.total_eval_krw-a.principal_krw:null,b=(e,L)=>{if(e.length<2)return"var(--muted-foreground)";let F=L?e[e.length-1].y:e[e.length-1].y-e[0].y;return F>0?"var(--up)":F<0?"var(--down)":"var(--muted-foreground)"},w=S(s,"total_eval_krw").slice(-30),T=S(s,"return_rate").slice(-30),q=s.filter(e=>e.kind==="\uCD1D\uC218\uC775\uB960"&&e.total_eval_krw!=null&&e.principal_krw!=null).sort((e,L)=>e.date<L.date?-1:e.date>L.date?1:0).slice(-30).map(e=>({x:e.date,y:e.total_eval_krw-e.principal_krw})),M=a?et(s).get(a.date):null,V=[M!=null?`\uC804\uC77C\uB300\uBE44 <span class="${j(M)}">${tt(M)}</span>`:"",a?.fx_pnl_krw!=null?`\uD658\uCC28\uC190\uC775 ${p(a.fx_pnl_krw)}`:""].filter(Boolean).join(" \xB7 ");return`${U("\uCD1D\uD3C9\uAC00\uAE08",p(t.total_eval_krw),`\uBCF4\uC720 ${t.holdings_count}\uC885\uBAA9`,"",N(w,{color:b(w),fmt:e=>p(e)}))}
      ${U(`\uCD1D\uC218\uC775\uB960${a?" \xB7 "+f(a.date):""}`,m(a?.return_rate),`\uC6D0\uAE08 ${p(a?.principal_krw)}`,j(a?.return_rate),N(T,{color:b(T,!0),fmt:e=>m(e),zeroLine:!0}))}
      ${U("\uCD1D\uC218\uC775\uAE08",o==null?"-":(o>0?"+":"")+p(o),V,j(o),N(q,{color:b(q,!0),fmt:e=>(e>0?"+":"")+p(e),zeroLine:!0}))}`}var wt=t=>`<p class="fx-note">\uD3C9\uADE0 \uD658\uC804 \uD658\uC728(\uBCF4\uC720\uBD84) ${$(t.fx.lifo_avg)}\uC6D0 \xB7 \uBCF4\uC720 \uB2EC\uB7EC\uC6D0\uAE08 $${$(t.usd_principal)} / \uC6D0\uD654 \uC6D0\uAE08 ${p(t.fx.lifo_krw)} \u2014 \uCD5C\uADFC \uD658\uC804\uBD80\uD130 \uC5ED\uC0B0(LIFO), \uC804\uCCB4 \uD658\uC804 ${p(t.fx.total_krw)} \u2192 $${$(t.fx.total_usd)}</p>`,H=(t,s)=>`<div class="card stat-card" id="${s}">
    <div class="stat-label">${f(t)}</div>
    <div class="skel skel-line" style="width:65%;height:26px;margin-top:8px"></div>
    <div class="skel skel-line" style="width:80%;height:12px;margin-top:8px"></div>
    <div class="spark-spacer"></div>
  </div>`,ht=0;async function Ht(){let t=y("#view-stocks"),s=++ht,a=()=>s===ht&&t.isConnected,o=i=>a()?y(i,t):null;t.innerHTML=`
    ${nt("\uC8FC\uC2DD","\uBCF4\uC720 \uC885\uBAA9\xB7\uBE44\uC911\uACFC \uC218\uC775\uB960",it("stocks"))}
    <div class="grid grid-summary">
      ${H("\uCD1D\uD3C9\uAC00\uAE08","stock-card-eval")}
      ${H("\uCD1D\uC218\uC775\uB960","stock-card-rate")}
      ${H("\uCD1D\uC218\uC775\uAE08","stock-card-pnl")}
      ${H("\uD604\uC7AC \uD658\uC728 (USD/KRW)","stock-card-fx")}
      ${H("\uB098\uC2A4\uB2E5","stock-card-nasdaq")}
      ${H("S&P 500","stock-card-sp500")}
    </div>
    <div id="stock-fx-note"><div class="skel skel-line" style="width:72%;height:12px;margin-top:8px"></div></div>
    <h2 class="section-title">USD/KRW</h2>
    ${x("\uAE30\uC900\uD658\uC728 \uCD94\uC774","\uB9AC\uD3EC\uD2B8 \uAE30\uB85D \uAE30\uC900",'<div id="stock-chart-fx"><div class="skel skel-chart" style="height:200px"></div></div>')}
    <div class="grid grid-2 stack">
      ${x("\uCD1D\uD3C9\uAC00\uAE08","\uCD1D\uC218\uC775\uB960 \uB9AC\uD3EC\uD2B8 \uAE30\uC900",'<div id="stock-chart-eval"><div class="skel skel-chart" style="height:220px"></div></div>')}
      ${x("\uCD1D\uC218\uC775\uB960","\uD658\uC728 \uACE0\uB824",'<div id="stock-chart-rate"><div class="skel skel-chart" style="height:220px"></div></div>')}
    </div>
    <div class="grid grid-2 stack stock-donuts" id="stock-donuts">
      ${x("\uBE44\uC911","\uC885\uBAA9\uBCC4 \uD3C9\uAC00 \uBE44\uC911",'<div class="skel skel-chart" style="height:220px"></div>')}
      ${x("\uC2DC\uC7A5\uBCC4","\uC2DC\uC7A5\uBCC4 \uD3C9\uAC00 \uBE44\uC911",'<div class="skel skel-chart" style="height:220px"></div>')}
      ${x("\uACC4\uC88C\uBCC4","\uACC4\uC88C\uBCC4 \uD3C9\uAC00 \uBE44\uC911",'<div class="skel skel-chart" style="height:220px"></div>')}
    </div>
    <h2 class="section-title">\uD604\uC7AC\uBE44\uC911 / \uBAA9\uD45C\uBE44\uC911</h2>
    <div class="card" id="stock-weights">
      ${Array.from({length:6},()=>'<div class="skel skel-line" style="width:100%;height:18px;margin:10px 0"></div>').join("")}
    </div>
    <h2 class="section-title">\uBCF4\uC720 \uC885\uBAA9</h2>
    <div id="stock-holdings">
      ${vt()}
      <div class="table-wrap resp-table"><table>
        <thead><tr><th>\uC885\uBAA9</th>${B(W[0],_,"data-holding-sort")}<th>\uD3C9\uADE0\uB9E4\uC218\uAC00</th><th>\uD604\uC7AC\uAC00</th>${W.slice(1).map(i=>B(i,_,"data-holding-sort")).join("")}</tr></thead>
        <tbody>${Array.from({length:6},()=>'<tr><td colspan="8"><div class="skel skel-line" style="width:100%;height:18px"></div></td></tr>').join("")}</tbody>
      </table></div>
    </div>`,rt(t);let b=X(),w=Q(),T=J(),q=Y(),M=I("/api/fx").catch(()=>null),V=I("/api/indices").catch(()=>null),e=i=>{let v=o(i);v&&(v.innerHTML='<div class="stat-sub">\uB370\uC774\uD130\uB97C \uBD88\uB7EC\uC624\uC9C0 \uBABB\uD588\uC2B5\uB2C8\uB2E4</div>')},L=T.then(i=>{let v=o("#stock-chart-fx");v&&(v.innerHTML=O(S(i,"fx_rate"),{fmt:c=>$(c,0)+"\uC6D0",color:"#92400e",height:200}));let d=o("#stock-chart-eval");d&&(d.innerHTML=O(S(i,"total_eval_krw"),{fmt:c=>D(c)+"\uC6D0"}));let n=o("#stock-chart-rate");n&&(n.innerHTML=O(S(i,"return_rate"),{fmt:c=>m(c,1),color:"#1e40af",zeroLine:!0})),a()&&st(t)}).catch(()=>{e("#stock-chart-fx"),e("#stock-chart-eval"),e("#stock-chart-rate")}),F=Promise.all([b,T]).then(([i,v])=>{let d=o(".grid-summary");if(!d)return;let n=document.createElement("div");n.innerHTML=yt(i,v),[...d.children].slice(0,3).forEach((g,k)=>g.replaceWith(n.children[0]));let c=o("#stock-fx-note");c&&(c.innerHTML=wt(i)),a()&&C(t)}).catch(()=>{e("#stock-card-eval"),e("#stock-card-rate"),e("#stock-card-pnl")}),ft=Promise.all([b,q,M]).then(([i,v,d])=>{let n=v.fx_card_mode==="avg"?"avg":"current",c=o("#stock-card-fx");if(!c)return;let g=document.createElement("div");g.innerHTML=bt(i,d,n),c.replaceWith(g.firstElementChild),E("#fx-toggle button",t).forEach(k=>{k.addEventListener("click",()=>{let u=k.dataset.fxMode;u!==n&&(n=u,E("#fx-toggle button",t).forEach(r=>r.classList.toggle("active",r===k)),y("#fx-label",t).textContent=u==="avg"?"\uD3C9\uADE0 \uD658\uC804\uD658\uC728 (\uBCF4\uC720\uBD84)":"\uD604\uC7AC \uD658\uC728 (USD/KRW)",y("#fx-body",t).innerHTML=ut(i,d,u),C(y("#fx-body",t)),Z({fx_card_mode:u}),G("/api/settings/fx_card_mode","PUT",{value:u},{silent:!0}).catch(()=>{}))})}),a()&&C(t)}).catch(()=>e("#stock-card-fx")),gt=V.then(i=>{for(let[v,d,n]of[["#stock-card-nasdaq","\uB098\uC2A4\uB2E5",i?.nasdaq],["#stock-card-sp500","S&P 500",i?.sp500]]){let c=o(v);if(!c)continue;let g=document.createElement("div");g.innerHTML=_t(d,n),c.replaceWith(g.firstElementChild)}a()&&C(t)}),kt=Promise.all([b,w]).then(([i,v])=>{if(!a())return;let d=v.filter(r=>r.qty>0).sort((r,h)=>(h.eval_krw||0)-(r.eval_krw||0)),n=i.total_eval_krw,c=o("#stock-donuts");c&&(c.innerHTML=`
      ${x("\uBE44\uC911","\uC885\uBAA9\uBCC4 \uD3C9\uAC00 \uBE44\uC911",R(d.map(r=>({label:r.name,value:r.eval_krw||0})),{centerLabel:"\uCD1D\uD3C9\uAC00\uAE08",centerValue:D(n)+"\uC6D0"}))}
      ${x("\uC2DC\uC7A5\uBCC4","\uC2DC\uC7A5\uBCC4 \uD3C9\uAC00 \uBE44\uC911",R(Object.entries(i.by_market).map(([r,h])=>({label:r,value:h})),{centerLabel:"\uCD1D\uD3C9\uAC00\uAE08",centerValue:D(n)+"\uC6D0"}))}
      ${x("\uACC4\uC88C\uBCC4","\uACC4\uC88C\uBCC4 \uD3C9\uAC00 \uBE44\uC911",R(Object.entries(i.by_account).map(([r,h])=>({label:r,value:h})),{centerLabel:"\uCD1D\uD3C9\uAC00\uAE08",centerValue:D(n)+"\uC6D0"}))}`);let g=o("#stock-weights");g&&(g.innerHTML=d.map(r=>{let h=n?(r.eval_krw||0)/n:0,l=r.target_weight,P=Math.max(h,l||0,.01)*1.15;return`<div class="weight-row">
        <span class="name" title="${f(r.name)}">${f(r.name)}</span>
        <div class="weight-track">
          <div class="weight-fill" style="transform:scaleX(${(h/P).toFixed(4)})"></div>
          ${l!=null?`<div class="weight-target" style="left:${(l/P*100).toFixed(1)}%" data-tip="${lt([`\uBAA9\uD45C ${m(l,0)}`])}"></div>`:""}
        </div>
        <span class="weight-nums">${m(h,1)}${l!=null?` <span class="tgt">/ ${m(l,0)}</span>`:""}</span>
      </div>`}).join("")+'<p class="muted" style="margin:10px 0 0">\uB9C9\uB300 = \uD604\uC7AC\uBE44\uC911 (\uC804\uCCB4 \uD3C9\uAC00\uAE08 \uAE30\uC900), <span style="color:var(--up)">\u2502</span> = \uBAA9\uD45C\uBE44\uC911</p>');let k=o("#stock-holdings"),u=()=>{if(!k||!a())return;let r=xt(d,n),h=z.some(({key:l})=>A[l]);k.innerHTML=`
      ${at(r.length,{label:h?"\uD544\uD130 \uACB0\uACFC":"",unit:"\uC885\uBAA9"})}
      ${dt({filterColumns:z,sortColumns:W,filters:A,sort:_,rows:d,filterAttr:"data-holding-filter",sortSelectAttr:"data-holding-sort-select",defaultSortLabel:"\uAE30\uBCF8 \uD3C9\uAC00\uAE08\uC21C",ariaLabel:"\uBCF4\uC720 \uC885\uBAA9 \uD544\uD130\uC640 \uC815\uB82C"})}
      <div class="table-wrap resp-table"><table>
        <thead><tr><th>\uC885\uBAA9</th>${B(W[0],_,"data-holding-sort")}<th>\uD3C9\uADE0\uB9E4\uC218\uAC00</th><th>\uD604\uC7AC\uAC00</th>${W.slice(1).map(l=>B(l,_,"data-holding-sort")).join("")}</tr></thead>
        <tbody>${r.map(l=>`<tr>
          <td><b style="font-weight:500">${f(l.name)}</b><div class="cell-sub">${f(l.account||"")} \xB7 ${f(l.market||"")}</div></td>
          <td data-label="\uC218\uB7C9">${$(l.qty,4)}</td>
          <td data-label="\uD3C9\uADE0\uB9E4\uC218\uAC00">${$(l.avg_price)} <span class="cell-sub">${f(l.currency||"")}</span></td>
          <td data-label="\uD604\uC7AC\uAC00">${$(l.current_price)}</td>
          <td data-label="\uD3C9\uAC00\uAE08">${p(l.eval_krw)}</td>
          <td data-label="\uBE44\uC911">${n?m((l.eval_krw||0)/n,1):"-"}</td>
          <td data-label="\uBAA9\uD45C">${l.target_weight!=null?m(l.target_weight,0):"-"}</td>
          <td data-label="\uC218\uC775\uB960" class="${j(l.return_rate)}">${m(l.return_rate)}</td>
        </tr>`).join("")||`<tr><td colspan="8" class="empty">${h?"\uC870\uAC74\uC5D0 \uB9DE\uB294 \uC885\uBAA9\uC774 \uC5C6\uC2B5\uB2C8\uB2E4":"\uBCF4\uC720 \uC885\uBAA9\uC774 \uC5C6\uC2B5\uB2C8\uB2E4"}</td></tr>`}</tbody>
      </table></div>`,E("[data-holding-filter]",k).forEach(l=>l.addEventListener("change",()=>{A[l.dataset.holdingFilter]=l.value,u()})),E("[data-holding-sort]",k).forEach(l=>l.addEventListener("click",()=>{_=ot(_,l.dataset.holdingSort),u()})),y("[data-holding-sort-select]",k)?.addEventListener("change",l=>{let[P,pt]=l.target.value.split(":");_=P?{key:P,dir:pt}:{key:null,dir:"asc"},u()})};u(),a()&&C(t)}).catch(()=>{e("#stock-donuts"),e("#stock-weights"),e("#stock-holdings")});await Promise.all([L,F,ft,gt,kt])}export{z as a,W as b,mt as c,xt as d,Ht as e};
