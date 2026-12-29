import{a as Y,b as yt,d as ft}from"./chunk-GBUK2UK3.js";import{h as pt,j as bt,k as vt}from"./chunk-FB4OTBM5.js";import{A as N,Aa as U,C as ct,D as T,Ea as j,L as P,a as h,b as A,ba as X,c as b,d as y,e as w,ea as dt,f as W,fa as J,g as p,ga as ut,h as it,ha as mt,ma as B,na as O,sa as ht,v as rt,xa as _t,ya as Q}from"./chunk-PXAXTWBB.js";import"./chunk-6DHFEWGX.js";var Nt=["\uC801\uAE08","\uCCAD\uC57D","\uC608\uAE08","\uD604\uAE08","\uAE30\uD0C0"],gt=yt.filter(({key:d})=>["eval_krw","weight","return_rate"].includes(d)),q={account:"",market:""},H={key:null,dir:"asc"};function tt(d,o){if(!d||!o)return 0;let[e,a,f]=d.split("-").map(Number),[x,$,u]=o.split("-").map(Number),v=(x-e)*12+($-a);return u<f&&(v-=1),v}function Pt(d){let{today:o,months:e,stockReturn:a,future:f,free:x,cheongyak:$,other:u,sgov:v,stockExSgov:S,isaMonthly:E,futureMaturityAmount:G,freeRate:R,cheongyakRate:K}=d,L=f?.maturity?Math.max(0,tt(o,f.maturity)):null,t=f?.est_balance||0,n=x?.est_balance||0,i=$?.est_balance||0,l=S||0,c=[];for(let r=0;r<=e;r++){r>0&&(L!=null&&r===L?t=G:L!=null&&r>L?t=t*(1+R/12)+(f?.monthly||0):t+=f?.monthly||0,n=n*(1+R/12)+(x?.monthly||0),i=i*(1+K/12)+($?.monthly||0),l=l*(1+a/12)+E);let _=(u?.est_balance||0)+r*(u?.monthly||0),m=t+v+n,k=l+v;c.push({month:r,future:Math.round(t),sgov:Math.round(v),free:Math.round(n),cashPool:Math.round(m),cheongyak:Math.round(i),stock:Math.round(k),other:Math.round(_),total:Math.round(m+i+l+_)})}return{rows:c,maturityMonth:L}}function jt(d,o,e){if(e===0)return(d||[]).slice(-2);let[a,f,x]=o.split("-").map(Number),$=new Date(Date.UTC(a,f-1-e,x)).toISOString().slice(0,10),u=(d||[]).filter(v=>v.date>=$);return u.length>=2?u:(d||[]).slice(-2)}function Ot(d){if(!d||d.length<2)return null;let o=d[0].total_krw,e=d[d.length-1].total_krw;return{from:d[0].date,amount:e-o,rate:o?(e-o)/o:null}}function I(d,o){return d.find(e=>String(e.name).includes(o))||null}function Ht(d,o){let e=d.settings,a=I(d.assets,"\uBBF8\uB798\uC801\uAE08"),f=I(d.assets,"\uCCAD\uC57D"),x=I(d.assets,"\uC790\uC720\uC801\uAE08"),$=new Set([a,f,x].filter(Boolean).map(v=>v.id)),u=d.assets.filter(v=>!$.has(v.id));return{today:d.today,months:Math.max(1,Math.round(e.asset_sim_months||36)),stockReturn:o,future:a,free:x,cheongyak:f,other:{est_balance:u.reduce((v,S)=>v+S.est_balance,0),monthly:u.reduce((v,S)=>v+(S.monthly||0),0)},sgov:d.stock.sgov_eval_krw||0,stockExSgov:Math.max(0,d.stock.total_eval_krw-(d.stock.sgov_eval_krw||0)),isaMonthly:(e.asset_isa_sp500_monthly||0)+(e.asset_isa_world_monthly||0),futureMaturityAmount:e.asset_future_maturity_amount||0,freeRate:e.asset_free_rate_after_tax||0,cheongyakRate:e.asset_cheongyak_rate||0}}var Z=0;async function Bt(){let d=++Z,o=h("#view-assets");o.innerHTML=_t("assets");let e=await ct("/api/assets");if(d!==Z||!o.isConnected)return;let a=e.settings,f=a.asset_sim_stock_return??.07,x=!1,$=6,u=()=>{let t=I(e.assets,"\uBBF8\uB798\uC801\uAE08"),n=I(e.assets,"\uC790\uC720\uC801\uAE08"),i=I(e.assets,"\uCCAD\uC57D"),l=(a.asset_isa_sp500_monthly||0)+(a.asset_isa_world_monthly||0),c=(e.totals?.monthly_total||0)+l,r=(t?.est_balance||0)+(e.stock?.sgov_eval_krw||0)+(n?.est_balance||0),_=Pt(Ht(e,f)),m=_.rows.length-1,k=_.rows[Math.min(_.maturityMonth??m,m)],M=_.rows[m],F=a.asset_goal_amount?r/a.asset_goal_amount:0,V=a.asset_goal_amount?k.cashPool/a.asset_goal_amount:0,$t=[...new Set([0,6,12,18,24,_.maturityMonth,m].filter(s=>s!=null&&s<=m))].sort((s,g)=>s-g),kt=(x?_.rows:$t.map(s=>_.rows[s])).map(s=>`<tr${s.month===_.maturityMonth?' class="row-mark"':""}>
        <td>${s.month}\uAC1C\uC6D4${s.month===_.maturityMonth?" \xB7 \uB9CC\uAE30":""}</td>
        <td>${y(s.future)}\uC6D0</td><td>${y(s.sgov)}\uC6D0</td>
        <td>${y(s.free)}\uC6D0</td><td><b style="font-weight:600">${y(s.cashPool)}\uC6D0</b></td>
        <td>${y(s.cheongyak)}\uC6D0</td><td>${y(s.stock)}\uC6D0</td>
        <td><b style="font-weight:600">${y(s.total)}\uC6D0</b></td></tr>`).join(""),wt=[["\uC801\uAE08",k.future,`\uB9CC\uAE30 \uC218\uB839 ${b(a.asset_future_maturity_amount)}`],["\uD604\uAE08\uC131 \uC790\uC0B0",k.sgov,"\uD604\uC7AC \uD3C9\uAC00\uC561 \uACE0\uC815 \uAC00\uC815"],["\uC790\uC720\uC801\uAE08",k.free,`\uC138\uD6C4 \uC5F0 ${w(a.asset_free_rate_after_tax,2)} \uC6D4\uBCF5\uB9AC`]].map(([s,g,D])=>O(s,b(g),D)).join(""),st=[...e.assets.map(s=>[s.name,s.monthly||0]),["ISA \xB7 \uC9C0\uC218 ETF 1",a.asset_isa_sp500_monthly||0],["ISA \xB7 \uC9C0\uC218 ETF 2",a.asset_isa_world_monthly||0],["\uACE0\uC815\uC9C0\uCD9C (\uAD6C\uB3C5 \uB4F1)",a.asset_fixed_cost||0]],xt=st.reduce((s,[,g])=>s+g,0),et=(a.asset_salary||0)-xt,St=st.map(([s,g])=>`<tr><td>${p(s)}</td><td>${b(g)}</td>
       <td>${a.asset_salary?w(g/a.asset_salary,1):"-"}</td></tr>`).join("")+`<tr><td><b style="font-weight:600">\uC0DD\uD65C\uBE44 (\uC794\uC5EC)</b></td>
         <td><b style="font-weight:600">${b(et)}</b></td>
         <td>${a.asset_salary?w(et/a.asset_salary,1):"-"}</td></tr>`,Mt=e.assets.map(s=>`<tr data-asset-id="${s.id}" class="clickable">
        <td><b style="font-weight:500">${p(s.name)}</b>
          <div class="cell-sub">${p(s.kind)}${s.memo?" \xB7 "+p(s.memo):""}</div></td>
        <td data-label="\uC608\uC0C1 \uD604\uC7AC \uC794\uC561">${b(s.est_balance)}<div class="cell-sub">\uAE30\uB85D ${b(s.balance)} \xB7 ${p(s.base_date||"-")} \uAE30\uC900</div></td>
        <td data-label="\uC6D4 \uB0A9\uC785">${b(s.monthly)}</td>
        <td data-label="\uB9CC\uAE30">${s.maturity?p(s.maturity):"-"}${s.maturity_est!=null?`<div class="cell-sub">\uB0A9\uC785 \uC6D0\uAE08 \uAE30\uC900 ${b(s.maturity_est)}</div>`:""}</td>
      </tr>`).join("")+`<tr data-stock-link="1" class="clickable">
        <td><b style="font-weight:500">\uC8FC\uC2DD \uD3EC\uD2B8\uD3F4\uB9AC\uC624</b>
          <div class="cell-sub">holdings \uC790\uB3D9 \uC5F0\uB3D9 \xB7 \uC8FC\uC2DD \uD654\uBA74\uC5D0\uC11C \uC218\uC815</div></td>
        <td data-label="\uC608\uC0C1 \uD604\uC7AC \uC794\uC561">${b(e.stock.total_eval_krw)}<div class="cell-sub">${e.stock.holdings_count}\uC885\uBAA9${e.stock.latest_report_date?" \xB7 "+p(e.stock.latest_report_date)+" \uB9AC\uD3EC\uD2B8":""}</div></td>
        <td data-label="\uC6D4 \uB0A9\uC785">${b(l)}<div class="cell-sub">ISA \uC790\uB3D9\uB9E4\uC218</div></td>
        <td data-label="\uB9CC\uAE30">-</td></tr>`,at=a.asset_prescriptions||{},lt=ft(e.holdings,e.stock.total_eval_krw,q,H),nt=Y.some(({key:s})=>q[s]),Et=lt.map(s=>{let g=at[s.ticker]?s.ticker:s.name,D=at[g]||{},Ct=e.stock.total_eval_krw?(s.eval_krw||0)/e.stock.total_eval_krw:0;return`<tr data-rx-key="${p(g)}" class="clickable">
        <td><b style="font-weight:500">${p(s.name)}</b>
          <div class="cell-sub">${p(s.account||"")} \xB7 ${it(s.qty,4)}\uC8FC</div></td>
        <td data-label="\uD3C9\uAC00\uAE08">${b(s.eval_krw)}</td>
        <td data-label="\uBE44\uC911">${w(Ct,1)}</td>
        <td data-label="\uC218\uC775\uB960" class="${W(s.return_rate)}">${w(s.return_rate)}</td>
        <td data-label="\uCC98\uBC29"><b style="font-weight:600">${p(D.action||"\u2014")}</b>
          ${D.memo?`<div class="cell-sub">${p(D.memo)}</div>`:""}</td></tr>`}).join(""),z=a.asset_checklist||[],Lt=z.map((s,g)=>`
      <label class="check-row">
        <input type="checkbox" data-check-idx="${g}" ${s.done?"checked":""}>
        <span><b style="font-weight:500" class="${s.done?"check-done":""}">${p(s.label)}</b>
        ${s.detail?`<span class="cell-sub" style="display:block">${p(s.detail)}</span>`:""}</span>
      </label>`).join(""),ot=jt(e.history,e.today,$),C=Ot(ot),At=$===0?"\uC5B4\uC81C \uB300\uBE44":$===1?"\uCD5C\uADFC \uD55C\uB2EC":$===12?"\uCD5C\uADFC 1\uB144":`\uCD5C\uADFC ${$}\uAC1C\uC6D4`,Tt=C?`<span class="${W(C.amount)}" style="font-weight:700">${C.amount>=0?"+":"\u2212"}${b(Math.abs(C.amount))} (${C.amount>=0?"+":"\u2212"}${w(Math.abs(C.rate),1)})</span>
         <span class="muted">\xB7 ${At} (${p(C.from)}\uBD80\uD130)</span>`:'<span class="muted">\uCD94\uC774 \uB370\uC774\uD130 \uBD80\uC871</span>';o.innerHTML=`
    ${ht("\uC790\uC0B0","\uC21C\uC790\uC0B0 \uCD94\uC774\uC640 \uC6D4 \uBC30\uBD84 \uACC4\uD68D")}
    <div class="card" style="margin-bottom:16px">
      <div class="tx-chart-head">
        <div>
          <h3 class="card-title">\uD604\uC7AC \uCD1D \uAE08\uC735 \uC21C\uC790\uC0B0</h3>
          <div class="stat-value">${b(e.totals.net_worth)}</div>
          <div class="stat-sub">${Tt}</div>
          <div class="stat-sub">\uC8FC\uC2DD ${y(e.stock.total_eval_krw)}\uC6D0 \xB7 \uD604\uAE08\uC131 ${y(e.totals.cash)}\uC6D0</div>
        </div>
        <div class="seg" id="trend-range-seg">
          ${[[0,"\uD558\uB8E8"],[1,"\uD55C\uB2EC"],[6,"6\uAC1C\uC6D4"],[12,"1\uB144"]].map(([s,g])=>`<button type="button" data-months="${s}" class="${$===s?"active":""}">${g}</button>`).join("")}
        </div>
      </div>
      ${J(ot.map(s=>({x:s.date.slice(5),y:s.total_krw,tip:`${s.date} \xB7 \uC8FC\uC2DD ${y(s.stock_krw)}\uC6D0 + \uD604\uAE08\uC131 ${y(s.cash_krw)}\uC6D0`})),{fmt:s=>y(s)+"\uC6D0",height:240})}
      <p class="tx-chart-note muted">\uC8FC\uC2DD \uB9AC\uD3EC\uD2B8 \uCD1D\uD3C9\uAC00 + \uC801\uAE08\xB7\uCCAD\uC57D \uC794\uC561 \uC5ED\uC0B0(\uC6D4 \uB0A9\uC785 \uAE30\uC900, \uC774\uC790 \uC81C\uC678) \uCD94\uC815
        ${e.history?.length?`\xB7 \uAE30\uB85D \uC2DC\uC791 ${p(e.history[0].date)}`:""}</p>
    </div>

    <div class="grid grid-3">
      ${O(`${p(a.asset_goal_name)} (${p(a.asset_goal_date)} \uB9CC\uAE30)`,b(k.cashPool),`\uBAA9\uD45C ${b(a.asset_goal_amount)} \uB300\uBE44 ${w(V,1)}`)}
      ${O(`${m}\uAC1C\uC6D4 \uB4A4 \uC608\uC0C1 \uCD1D\uC790\uC0B0`,b(M.total),`\uC8FC\uC2DD \uC5F0 ${w(f,0)} \uAC00\uC815 \xB7 \uD604\uAE08 \uD480 ${y(M.cashPool)}\uC6D0`)}
      ${O("\uC6D4 \uC801\uB9BD \uD569\uACC4",b(c),`\uC801\uAE08\xB7\uCCAD\uC57D ${y(e.totals.monthly_total)}\uC6D0 + ISA ${y(l)}\uC6D0`)}
    </div>

    <div class="grid grid-2 stack">
      ${B("\uC790\uC0B0 \uAD6C\uC131","\uC608\uC0C1 \uD604\uC7AC \uC794\uC561 \uAE30\uC900",mt(Object.entries(e.totals.by_kind).map(([s,g])=>({label:s,value:g})),{centerLabel:"\uC21C\uC790\uC0B0",centerValue:y(e.totals.net_worth)+"\uC6D0"}))}
      <div class="card">
        <div class="card-head"><h3 class="card-title">${p(a.asset_goal_name)} \uBAA9\uD45C</h3>
          <p class="card-desc">\uD604\uC7AC \uD604\uAE08 \uD480(\uC801\uAE08 + \uD604\uAE08\uC131 \uC790\uC0B0 + \uC790\uC720\uC801\uAE08) \uAE30\uC900</p></div>
        <div class="stat-value">${b(r)}</div>
        <div class="stat-sub">\uBAA9\uD45C ${b(a.asset_goal_amount)} \xB7 ${p(a.asset_goal_date)}\uAE4C\uC9C0 \xB7 ${w(F,1)} \uB2EC\uC131</div>
        <div class="budget-track"><div class="budget-fill${F>1?" over":""}"
          style="transform:scaleX(${Math.min(F,1).toFixed(4)})"></div></div>
        <p class="muted" style="margin:12px 0 0">\uB9CC\uAE30 \uC2DC\uC810 \uC608\uC0C1 ${b(k.cashPool)} (${w(V,1)})
          \xB7 ${m}\uAC1C\uC6D4 \uC2DC\uC810 ${b(M.cashPool)}</p>
        <div style="margin-top:12px"><button class="btn" id="asset-goal-edit">\uBAA9\uD45C\xB7\uAC00\uC815\uAC12 \uC218\uC815</button></div>
      </div>
    </div>

    <h2 class="section-title">\uC790\uC0B0 \uC2DC\uBBAC\uB808\uC774\uC158</h2>
    <div class="card">
      <div class="filters" style="margin-bottom:12px">
        <span class="muted" style="font-size:13px">\uC8FC\uC2DD \uC5F0\uC218\uC775\uB960</span>
        <span style="flex:1"></span>
        <div class="seg" id="sim-return-seg">
          ${[0,.07,.1].map(s=>`<button type="button" data-ret="${s}" class="${f===s?"active":""}">${w(s,0)}</button>`).join("")}
        </div>
        <button class="btn" id="sim-all-toggle">${x?"\uB9C8\uC77C\uC2A4\uD1A4\uB9CC \uBCF4\uAE30":"\uC804\uCCB4 \uAC1C\uC6D4 \uBCF4\uAE30"}</button>
        <button class="btn" id="asset-assump-edit">\uAC00\uC815\uAC12 \uC218\uC815</button>
      </div>
      ${J(_.rows.map(s=>({x:`${s.month}\uAC1C\uC6D4`,y:s.total})),{fmt:s=>y(s)+"\uC6D0",height:240})}
      <p class="muted" style="margin:8px 0 12px">\uD604\uC7AC \uC2E4\uB370\uC774\uD130\uC5D0\uC11C \uCD9C\uBC1C \xB7 \uBBF8\uB798\uC801\uAE08 \uB9CC\uAE30 \uC218\uB839 ${b(a.asset_future_maturity_amount)},
        \uC790\uC720\uC801\uAE08 \uC138\uD6C4 \uC5F0 ${w(a.asset_free_rate_after_tax,2)}, \uCCAD\uC57D \uC5F0 ${w(a.asset_cheongyak_rate,1)},
        \uD604\uAE08\uC131 \uC790\uC0B0 \uD604\uC7AC \uD3C9\uAC00\uC561 \uACE0\uC815, ISA \uC6D4 ${b(l)} \uC801\uB9BD \uAC00\uC815</p>
      <div class="table-wrap" style="border:0;padding:0"><table>
        <thead><tr><th>\uD68C\uCC28</th><th>\uC801\uAE08</th><th>\uD604\uAE08\uC131 \uC790\uC0B0</th><th>\uC790\uC720\uC801\uAE08</th>
          <th>\uD604\uAE08 \uD480</th><th>\uCCAD\uC57D</th><th>\uC8FC\uC2DD</th><th>\uCD1D\uC790\uC0B0</th></tr></thead>
        <tbody>${kt}</tbody></table></div>
    </div>

    <h2 class="section-title">\uD604\uAE08 \uD480 \uC870\uB2EC \uAD6C\uC870</h2>
    <div class="grid grid-4">${wt}
      ${O("\uD569\uACC4 (\uB9CC\uAE30 \uC2DC\uC810)",b(k.cashPool),`\uBAA9\uD45C ${b(a.asset_goal_amount)} \uB300\uBE44 ${w(V,1)}`)}
    </div>

    <div class="grid grid-2 stack">
      <div>
        <h2 class="section-title flush">\uC6D4 \uD604\uAE08\uD750\uB984 \uBC30\uBD84</h2>
        ${B(`\uC6D4\uAE09 ${b(a.asset_salary)}`,"\uC0DD\uD65C\uBE44\uB294 \uC794\uC5EC\uB85C \uACC4\uC0B0",`<div class="table-wrap" style="border:0;padding:0"><table>
            <thead><tr><th>\uD56D\uBAA9</th><th>\uAE08\uC561</th><th>\uBE44\uC911</th></tr></thead>
            <tbody>${St}</tbody></table></div>`)}
      </div>
      <div>
        <h2 class="section-title flush">\uACC4\uC88C</h2>
        <div class="filters" style="margin-bottom:10px">
          ${X(e.assets.length+1,{unit:"\uAC1C"})}
          <span style="flex:1"></span>
          <button class="btn" id="asset-snapshot">\uC2A4\uB0C5\uC0F7 \uAE30\uB85D</button>
          <button class="btn btn-primary" id="asset-add">\uACC4\uC88C \uCD94\uAC00</button>
        </div>
        <div class="table-wrap resp-table"><table>
          <thead><tr><th>\uACC4\uC88C</th><th>\uC608\uC0C1 \uD604\uC7AC \uC794\uC561</th><th>\uC6D4 \uB0A9\uC785</th><th>\uB9CC\uAE30</th></tr></thead>
          <tbody>${Mt}</tbody></table></div>
        <p class="muted" style="margin:8px 0 0">\uC608\uC0C1 \uD604\uC7AC \uC794\uC561 = \uAE30\uB85D \uC794\uC561 + \uAE30\uC900\uC77C \uC774\uD6C4 \uACBD\uACFC \uAC1C\uC6D4 \xD7 \uC6D4 \uB0A9\uC785 (\uC774\uC790 \uC81C\uC678).
          \uC794\uC561\uC744 \uACE0\uCE58\uBA74 \uAE30\uC900\uC77C\uC774 \uADF8\uB0A0\uB85C \uAC31\uC2E0\uB429\uB2C8\uB2E4.</p>
      </div>
    </div>

    <h2 class="section-title">\uD3EC\uD2B8\uD3F4\uB9AC\uC624 \uCC98\uBC29\uC804</h2>
    ${X(lt.length,{label:nt?"\uD544\uD130 \uACB0\uACFC":"",unit:"\uC885\uBAA9"})}
    ${vt({filterColumns:Y,sortColumns:gt,filters:q,sort:H,rows:e.holdings,filterAttr:"data-rx-filter",sortSelectAttr:"data-rx-sort-select",defaultSortLabel:"\uAE30\uBCF8 \uD3C9\uAC00\uAE08\uC21C",ariaLabel:"\uD3EC\uD2B8\uD3F4\uB9AC\uC624 \uCC98\uBC29\uC804 \uD544\uD130\uC640 \uC815\uB82C"})}
    <div class="table-wrap resp-table"><table>
      <thead><tr><th>\uC885\uBAA9</th>${gt.map(s=>bt(s,H,"data-rx-sort")).join("")}<th>\uCC98\uBC29 (\uB20C\uB7EC\uC11C \uC218\uC815)</th></tr></thead>
      <tbody>${Et||`<tr><td colspan="5" class="empty">${nt?"\uC870\uAC74\uC5D0 \uB9DE\uB294 \uC885\uBAA9\uC774 \uC5C6\uC2B5\uB2C8\uB2E4":"\uBCF4\uC720 \uC885\uBAA9\uC774 \uC5C6\uC2B5\uB2C8\uB2E4"}</td></tr>`}</tbody></table></div>

    <div class="stack">
      ${B("\uB9AC\uC2A4\uD06C \xB7 \uCCB4\uD06C\uB9AC\uC2A4\uD2B8",`${z.filter(s=>s.done).length}/${z.length} \uC644\uB8CC`,Lt)}
    </div>`,ut(o),dt(o),G(_)},v=new Set(["\uC801\uAE08","\uC608\uAE08","\uD604\uAE08"]),S=()=>{let t=e.today,n=Math.round(e.stock?.total_eval_krw||0),i=0,l=0,c=0,r={\uC8FC\uC2DD:n};for(let m of e.assets){let k=Math.max(0,tt(m.base_date,t)),M=Math.round((Number(m.balance)||0)+(Number(m.monthly)||0)*k);if(m.est_balance=M,m.maturity){let F=Math.max(0,tt(t,m.maturity));m.maturity_est=Math.round(M+(Number(m.monthly)||0)*F)}else m.maturity_est=null;v.has(m.kind)?i+=M:l+=M,c+=Number(m.monthly)||0,r[m.kind]=(r[m.kind]||0)+M}let _=n+i+l;if(e.totals={...e.totals||{},cash:i,other:l,monthly_total:c,net_worth:_,by_kind:r},Array.isArray(e.history)){let m=e.history.find(k=>k.date===t);m?(m.total_krw=_,m.cash_krw=i,m.stock_krw=n):(e.history.push({date:t,total_krw:_,cash_krw:i,stock_krw:n}),e.history.sort((k,M)=>k.date.localeCompare(M.date)))}},E=()=>d===Z&&o.isConnected,G=()=>{A("#trend-range-seg button",o).forEach(t=>{t.addEventListener("click",()=>{$=Number(t.dataset.months),u()})}),A("#sim-return-seg button",o).forEach(t=>{t.addEventListener("click",()=>{f=Number(t.dataset.ret),u()})}),h("#sim-all-toggle",o).addEventListener("click",()=>{x=!x,u()}),h("#asset-goal-edit",o).addEventListener("click",()=>L()),h("#asset-assump-edit",o).addEventListener("click",()=>L()),h("#asset-add",o).addEventListener("click",()=>R(null)),h("#asset-snapshot",o).addEventListener("click",async()=>{let t=await T("/api/assets/snapshot","POST",{});if(E()){if(t?.date&&t.total_krw!=null&&Array.isArray(e.history)){let n=e.history.find(i=>i.date===t.date);n?n.total_krw=t.total_krw:(e.history.push({date:t.date,total_krw:t.total_krw}),e.history.sort((i,l)=>i.date.localeCompare(l.date)))}u()}}),A("[data-asset-id]",o).forEach(t=>{t.addEventListener("click",()=>{let n=Number(t.dataset.assetId);if(n<0)return;let i=e.assets.find(l=>l.id===n);i&&R(i)})}),h("[data-stock-link]",o)?.addEventListener("click",()=>rt("stocks")),A("[data-rx-key]",o).forEach(t=>{t.addEventListener("click",()=>K(t.dataset.rxKey))}),A("[data-rx-filter]",o).forEach(t=>t.addEventListener("change",()=>{q[t.dataset.rxFilter]=t.value,u()})),A("[data-rx-sort]",o).forEach(t=>t.addEventListener("click",()=>{H=pt(H,t.dataset.rxSort),u()})),h("[data-rx-sort-select]",o)?.addEventListener("change",t=>{let[n,i]=t.target.value.split(":");H=n?{key:n,dir:i}:{key:null,dir:"asc"},u()}),A("[data-check-idx]",o).forEach(t=>{t.addEventListener("change",()=>{let n=a.asset_checklist,i=(a.asset_checklist||[]).map((l,c)=>c===Number(t.dataset.checkIdx)?{...l,done:t.checked}:l);a.asset_checklist=i,P({asset_checklist:i}),t.closest(".check-row")?.querySelector("b")?.classList.toggle("check-done",t.checked),T("/api/settings/asset_checklist","PUT",{value:i},{silent:!0}).catch(l=>{a.asset_checklist=n,P({asset_checklist:n}),t.checked=!t.checked,t.closest(".check-row")?.querySelector("b")?.classList.toggle("check-done",t.checked),j("\uCCB4\uD06C\uB9AC\uC2A4\uD2B8 \uC800\uC7A5 \uC2E4\uD328: "+N(l))})})})},R=t=>{let n=!t,i=t?.id??null;U({title:n?"\uACC4\uC88C \uCD94\uAC00":"\uACC4\uC88C \uC218\uC815",bodyHtml:`
        <label class="field"><span>\uACC4\uC88C\uBA85</span>
          <input id="as-name" type="text" value="${p(t?.name||"")}"></label>
        <div class="field-row">
          <label class="field"><span>\uC885\uB958</span><select id="as-kind">
            ${Nt.map(l=>`<option ${t?.kind===l?"selected":""}>${l}</option>`).join("")}
          </select></label>
          <label class="field"><span>\uC794\uC561 (\uC6D0)</span>
            <input id="as-balance" type="number" inputmode="numeric" min="0" value="${t?.balance??""}"></label>
        </div>
        <div class="field-row">
          <label class="field"><span>\uC6D4 \uB0A9\uC785\uC561 (\uC6D0)</span>
            <input id="as-monthly" type="number" inputmode="numeric" min="0" value="${t?.monthly??""}"></label>
          <label class="field"><span>\uC794\uC561 \uAE30\uC900\uC77C</span>
            <input id="as-base" type="date" value="${p(t?.base_date||e.today)}"></label>
          <label class="field"><span>\uB9CC\uAE30\uC77C</span>
            <input id="as-maturity" type="date" value="${p(t?.maturity||"")}"></label>
        </div>
        <label class="field"><span>\uBA54\uBAA8</span>
          <input id="as-memo" type="text" value="${p(t?.memo||"")}"></label>`,resolveFocus:()=>i!=null?h(`[data-asset-id="${i}"]`,o):h("#asset-add",o),onSave:async()=>{let l={name:h("#as-name").value.trim(),kind:h("#as-kind").value,balance:h("#as-balance").value===""?0:Number(h("#as-balance").value),monthly:h("#as-monthly").value===""?0:Number(h("#as-monthly").value),base_date:h("#as-base").value||e.today,maturity:h("#as-maturity").value||null,memo:h("#as-memo").value.trim()||null,sort:t?.sort??99};if(!l.name)throw new Error("\uACC4\uC88C\uBA85\uC744 \uC785\uB825\uD574\uC8FC\uC138\uC694.");if(n){let c={id:-Date.now(),version:1,...l,est_balance:l.balance,maturity_est:null};i=c.id,e.assets.push(c),S(),u(),T("/api/assets","POST",l,{silent:!0}).then(r=>{if(r?.item&&Object.assign(c,r.item),r?.id&&(c.id=r.id,i=r.id),r?.version!=null&&(c.version=r.version),S(),!E())return;u();let _=h(`[data-asset-id="${i}"]`,o);_&&Q(_,{scroll:!1})}).catch(r=>{e.assets=e.assets.filter(_=>_!==c),S(),E()&&u(),j("\uACC4\uC88C \uC800\uC7A5 \uC2E4\uD328: "+N(r))})}else{let c={...t};Object.assign(t,l),S(),u(),T(`/api/assets/${t.id}`,"PUT",{...l,...t.version!=null?{expected_version:t.version}:{}},{silent:!0}).then(r=>{if(r?.item?Object.assign(t,r.item):r?.version!=null&&(t.version=r.version),S(),!E())return;u();let _=h(`[data-asset-id="${t.id}"]`,o);_&&Q(_,{scroll:!1})}).catch(r=>{Object.assign(t,c),S(),E()&&u(),j("\uACC4\uC88C \uC800\uC7A5 \uC2E4\uD328: "+N(r))})}},onDelete:n?null:async()=>{let l=e.assets.findIndex(r=>r.id===t.id),c=l>=0?e.assets.splice(l,1)[0]:t;S(),u(),T(`/api/assets/${t.id}`,"DELETE",null,{silent:!0}).catch(r=>{l>=0&&e.assets.splice(l,0,c),S(),E()&&u(),j("\uACC4\uC88C \uC0AD\uC81C \uC2E4\uD328: "+N(r))})},deleteLabel:t?.name})},K=t=>{let n=(a.asset_prescriptions||{})[t]||{},i=e.holdings.find(l=>l.ticker===t||l.name===t);U({title:`\uCC98\uBC29 \uC218\uC815 \xB7 ${i?.name||t}`,bodyHtml:`
        <label class="field"><span>\uCC98\uBC29</span>
          <input id="rx-action" type="text" value="${p(n.action||"")}"></label>
        <label class="field"><span>\uBA54\uBAA8</span>
          <textarea id="rx-memo" rows="3">${p(n.memo||"")}</textarea></label>`,resolveFocus:()=>h(`[data-rx-key="${CSS.escape(t)}"]`,o),onSave:async()=>{let l=h("#rx-action").value.trim(),c=h("#rx-memo").value.trim();if(l===(n.action||"")&&c===(n.memo||""))return;let r={...a.asset_prescriptions||{},[t]:{action:l,memo:c}},_=a.asset_prescriptions;a.asset_prescriptions=r,P({asset_prescriptions:r}),u(),T("/api/settings/asset_prescriptions","PUT",{value:r},{silent:!0}).catch(m=>{a.asset_prescriptions=_,P({asset_prescriptions:_}),E()&&u(),j("\uCC98\uBC29 \uC800\uC7A5 \uC2E4\uD328: "+N(m))})}})},L=()=>{let t=(n,i,l,c="any")=>`<label class="field"><span>${i}</span>
        <input id="${n}" type="number" inputmode="decimal" step="${c}" value="${l??""}"></label>`;U({title:"\uBAA9\uD45C \xB7 \uAC00\uC815\uAC12 \uC218\uC815",resolveFocus:()=>h("#asset-goal-edit",o)||h("#asset-assump-edit",o),bodyHtml:`
        <label class="field"><span>\uBAA9\uD45C \uC774\uB984</span>
          <input id="ag-name" type="text" value="${p(a.asset_goal_name||"")}"></label>
        <div class="field-row">
          ${t("ag-amount","\uBAA9\uD45C\uC561 (\uC6D0)",a.asset_goal_amount)}
          <label class="field"><span>\uBAA9\uD45C\uC77C</span>
            <input id="ag-date" type="date" value="${p(a.asset_goal_date||"")}"></label>
        </div>
        <div class="field-row">
          ${t("ag-salary","\uC6D4\uAE09 (\uC6D0)",a.asset_salary)}
          ${t("ag-fixed","\uACE0\uC815\uC9C0\uCD9C (\uC6D0)",a.asset_fixed_cost)}
        </div>
        <div class="field-row">
          ${t("ag-isa-sp","ISA S&P500 \uC6D4 \uC801\uB9BD (\uC6D0)",a.asset_isa_sp500_monthly)}
          ${t("ag-isa-world","ISA \uD1A0\uD0C8\uC6D4\uB4DC \uC6D4 \uC801\uB9BD (\uC6D0)",a.asset_isa_world_monthly)}
        </div>
        <div class="field-row">
          ${t("ag-months","\uC2DC\uBBAC\uB808\uC774\uC158 \uAC1C\uC6D4",a.asset_sim_months,"1")}
          ${t("ag-ret","\uC8FC\uC2DD \uC5F0\uC218\uC775\uB960 (%)",(a.asset_sim_stock_return??0)*100)}
        </div>
        <div class="field-row">
          ${t("ag-future-amt","\uBBF8\uB798\uC801\uAE08 \uB9CC\uAE30 \uC218\uB839\uC561 (\uC6D0)",a.asset_future_maturity_amount)}
          ${t("ag-free-rate","\uC790\uC720\uC801\uAE08 \uC138\uD6C4 \uAE08\uB9AC (%)",(a.asset_free_rate_after_tax??0)*100)}
          ${t("ag-cheong-rate","\uCCAD\uC57D \uAE08\uB9AC (%)",(a.asset_cheongyak_rate??0)*100)}
        </div>
        <p class="muted" style="font-size:13px">\uC804\uBD80 DB(settings)\uC5D0 \uC800\uC7A5\uB418\uACE0 \uBCC0\uACBD \uAE30\uB85D\uC5D0 \uB0A8\uC2B5\uB2C8\uB2E4.</p>`,onSave:async()=>{let n=c=>Number(h("#"+c).value),i={asset_goal_name:h("#ag-name").value.trim()||a.asset_goal_name,asset_goal_amount:n("ag-amount"),asset_goal_date:h("#ag-date").value||a.asset_goal_date,asset_salary:n("ag-salary"),asset_fixed_cost:n("ag-fixed"),asset_isa_sp500_monthly:n("ag-isa-sp"),asset_isa_world_monthly:n("ag-isa-world"),asset_sim_months:Math.max(1,Math.round(n("ag-months"))),asset_sim_stock_return:n("ag-ret")/100,asset_future_maturity_amount:n("ag-future-amt"),asset_free_rate_after_tax:n("ag-free-rate")/100,asset_cheongyak_rate:n("ag-cheong-rate")/100};if(Object.values(i).some(c=>typeof c=="number"&&!Number.isFinite(c)))throw new Error("\uC22B\uC790 \uD56D\uBAA9\uC744 \uD655\uC778\uD574\uC8FC\uC138\uC694.");if(Object.keys(i).every(c=>i[c]===a[c]))return;let l={};for(let c of Object.keys(i))l[c]=a[c];Object.assign(a,i),P(i),u(),T("/api/settings","PUT",i,{silent:!0}).catch(c=>{Object.assign(a,l),P(l),E()&&u(),j("\uAC00\uC815\uAC12 \uC800\uC7A5 \uC2E4\uD328: "+N(c))})}})};u()}export{jt as filterTrend,tt as fullMonthsBetween,Bt as renderAssets,Pt as simulateAssets,Ot as trendChange};
