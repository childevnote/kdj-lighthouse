import{a as J,b as pt,d as vt}from"./chunk-U4QIZKXX.js";import{h as mt,j as ht,k as _t}from"./chunk-RI5ZICD3.js";import{A as P,Ba as B,C as nt,D as S,Fa as A,L as ot,a as u,b as x,c as h,ca as V,d as v,e as y,f as K,fa as it,g as m,ga as X,h as at,ha as rt,ia as ct,na as D,oa as N,ta as dt,v as lt,ya as ut,za as W}from"./chunk-T7F4XE5T.js";import"./chunk-6DHFEWGX.js";var Pt=["\uC801\uAE08","\uCCAD\uC57D","\uC608\uAE08","\uD604\uAE08","\uAE30\uD0C0"],bt=pt.filter(({key:c})=>["eval_krw","weight","return_rate"].includes(c)),U={account:"",market:""},j={key:null,dir:"asc"};function At(c,l){if(!c||!l)return 0;let[a,e,b]=c.split("-").map(Number),[f,g,k]=l.split("-").map(Number),p=(f-a)*12+(g-e);return k<b&&(p-=1),p}function Tt(c){let{today:l,months:a,stockReturn:e,future:b,free:f,cheongyak:g,other:k,sgov:p,stockExSgov:T,isaMonthly:C,futureMaturityAmount:q,freeRate:I,cheongyakRate:_}=c,M=b?.maturity?Math.max(0,At(l,b.maturity)):null,w=b?.est_balance||0,H=f?.est_balance||0,E=g?.est_balance||0,t=T||0,n=[];for(let i=0;i<=a;i++){i>0&&(M!=null&&i===M?w=q:M!=null&&i>M?w=w*(1+I/12)+(b?.monthly||0):w+=b?.monthly||0,H=H*(1+I/12)+(f?.monthly||0),E=E*(1+_/12)+(g?.monthly||0),t=t*(1+e/12)+C);let o=(k?.est_balance||0)+i*(k?.monthly||0),r=w+p+H,d=t+p;n.push({month:i,future:Math.round(w),sgov:Math.round(p),free:Math.round(H),cashPool:Math.round(r),cheongyak:Math.round(E),stock:Math.round(d),other:Math.round(o),total:Math.round(r+E+t+o)})}return{rows:n,maturityMonth:M}}function Ct(c,l,a){if(a===0)return(c||[]).slice(-2);let[e,b,f]=l.split("-").map(Number),g=new Date(Date.UTC(e,b-1-a,f)).toISOString().slice(0,10),k=(c||[]).filter(p=>p.date>=g);return k.length>=2?k:(c||[]).slice(-2)}function Ht(c){if(!c||c.length<2)return null;let l=c[0].total_krw,a=c[c.length-1].total_krw;return{from:c[0].date,amount:a-l,rate:l?(a-l)/l:null}}function O(c,l){return c.find(a=>String(a.name).includes(l))||null}function Nt(c,l){let a=c.settings,e=O(c.assets,"\uBBF8\uB798\uC801\uAE08"),b=O(c.assets,"\uCCAD\uC57D"),f=O(c.assets,"\uC790\uC720\uC801\uAE08"),g=new Set([e,b,f].filter(Boolean).map(p=>p.id)),k=c.assets.filter(p=>!g.has(p.id));return{today:c.today,months:Math.max(1,Math.round(a.asset_sim_months||36)),stockReturn:l,future:e,free:f,cheongyak:b,other:{est_balance:k.reduce((p,T)=>p+T.est_balance,0),monthly:k.reduce((p,T)=>p+(T.monthly||0),0)},sgov:c.stock.sgov_eval_krw||0,stockExSgov:Math.max(0,c.stock.total_eval_krw-(c.stock.sgov_eval_krw||0)),isaMonthly:(a.asset_isa_sp500_monthly||0)+(a.asset_isa_world_monthly||0),futureMaturityAmount:a.asset_future_maturity_amount||0,freeRate:a.asset_free_rate_after_tax||0,cheongyakRate:a.asset_cheongyak_rate||0}}var $t=0;async function F(){let c=++$t,l=u("#view-assets");l.innerHTML=ut("assets");let a=await nt("/api/assets");if(c!==$t||!l.isConnected)return;let e=a.settings,b=e.asset_sim_stock_return??.07,f=!1,g=6,k=O(a.assets,"\uBBF8\uB798\uC801\uAE08"),p=O(a.assets,"\uC790\uC720\uC801\uAE08"),T=O(a.assets,"\uCCAD\uC57D"),C=(e.asset_isa_sp500_monthly||0)+(e.asset_isa_world_monthly||0),q=a.totals.monthly_total+C,I=(k?.est_balance||0)+a.stock.sgov_eval_krw+(p?.est_balance||0),_=()=>{let t=Tt(Nt(a,b)),n=t.rows.length-1,i=t.rows[Math.min(t.maturityMonth??n,n)],o=t.rows[n],r=e.asset_goal_amount?I/e.asset_goal_amount:0,d=e.asset_goal_amount?i.cashPool/e.asset_goal_amount:0,G=[...new Set([0,6,12,18,24,t.maturityMonth,n].filter(s=>s!=null&&s<=n))].sort((s,$)=>s-$),gt=(f?t.rows:G.map(s=>t.rows[s])).map(s=>`<tr${s.month===t.maturityMonth?' class="row-mark"':""}>
        <td>${s.month}\uAC1C\uC6D4${s.month===t.maturityMonth?" \xB7 \uB9CC\uAE30":""}</td>
        <td>${v(s.future)}\uC6D0</td><td>${v(s.sgov)}\uC6D0</td>
        <td>${v(s.free)}\uC6D0</td><td><b style="font-weight:600">${v(s.cashPool)}\uC6D0</b></td>
        <td>${v(s.cheongyak)}\uC6D0</td><td>${v(s.stock)}\uC6D0</td>
        <td><b style="font-weight:600">${v(s.total)}\uC6D0</b></td></tr>`).join(""),yt=[["\uC801\uAE08",i.future,`\uB9CC\uAE30 \uC218\uB839 ${h(e.asset_future_maturity_amount)}`],["\uD604\uAE08\uC131 \uC790\uC0B0",i.sgov,"\uD604\uC7AC \uD3C9\uAC00\uC561 \uACE0\uC815 \uAC00\uC815"],["\uC790\uC720\uC801\uAE08",i.free,`\uC138\uD6C4 \uC5F0 ${y(e.asset_free_rate_after_tax,2)} \uC6D4\uBCF5\uB9AC`]].map(([s,$,R])=>N(s,h($),R)).join(""),Q=[...a.assets.map(s=>[s.name,s.monthly||0]),["ISA \xB7 \uC9C0\uC218 ETF 1",e.asset_isa_sp500_monthly||0],["ISA \xB7 \uC9C0\uC218 ETF 2",e.asset_isa_world_monthly||0],["\uACE0\uC815\uC9C0\uCD9C (\uAD6C\uB3C5 \uB4F1)",e.asset_fixed_cost||0]],ft=Q.reduce((s,[,$])=>s+$,0),Y=(e.asset_salary||0)-ft,kt=Q.map(([s,$])=>`<tr><td>${m(s)}</td><td>${h($)}</td>
       <td>${e.asset_salary?y($/e.asset_salary,1):"-"}</td></tr>`).join("")+`<tr><td><b style="font-weight:600">\uC0DD\uD65C\uBE44 (\uC794\uC5EC)</b></td>
         <td><b style="font-weight:600">${h(Y)}</b></td>
         <td>${e.asset_salary?y(Y/e.asset_salary,1):"-"}</td></tr>`,wt=a.assets.map(s=>`<tr data-asset-id="${s.id}" class="clickable">
        <td><b style="font-weight:500">${m(s.name)}</b>
          <div class="cell-sub">${m(s.kind)}${s.memo?" \xB7 "+m(s.memo):""}</div></td>
        <td data-label="\uC608\uC0C1 \uD604\uC7AC \uC794\uC561">${h(s.est_balance)}<div class="cell-sub">\uAE30\uB85D ${h(s.balance)} \xB7 ${m(s.base_date||"-")} \uAE30\uC900</div></td>
        <td data-label="\uC6D4 \uB0A9\uC785">${h(s.monthly)}</td>
        <td data-label="\uB9CC\uAE30">${s.maturity?m(s.maturity):"-"}${s.maturity_est!=null?`<div class="cell-sub">\uB0A9\uC785 \uC6D0\uAE08 \uAE30\uC900 ${h(s.maturity_est)}</div>`:""}</td>
      </tr>`).join("")+`<tr data-stock-link="1" class="clickable">
        <td><b style="font-weight:500">\uC8FC\uC2DD \uD3EC\uD2B8\uD3F4\uB9AC\uC624</b>
          <div class="cell-sub">holdings \uC790\uB3D9 \uC5F0\uB3D9 \xB7 \uC8FC\uC2DD \uD654\uBA74\uC5D0\uC11C \uC218\uC815</div></td>
        <td data-label="\uC608\uC0C1 \uD604\uC7AC \uC794\uC561">${h(a.stock.total_eval_krw)}<div class="cell-sub">${a.stock.holdings_count}\uC885\uBAA9${a.stock.latest_report_date?" \xB7 "+m(a.stock.latest_report_date)+" \uB9AC\uD3EC\uD2B8":""}</div></td>
        <td data-label="\uC6D4 \uB0A9\uC785">${h(C)}<div class="cell-sub">ISA \uC790\uB3D9\uB9E4\uC218</div></td>
        <td data-label="\uB9CC\uAE30">-</td></tr>`,Z=e.asset_prescriptions||{},tt=vt(a.holdings,a.stock.total_eval_krw,U,j),st=J.some(({key:s})=>U[s]),xt=tt.map(s=>{let $=Z[s.ticker]?s.ticker:s.name,R=Z[$]||{},Lt=a.stock.total_eval_krw?(s.eval_krw||0)/a.stock.total_eval_krw:0;return`<tr data-rx-key="${m($)}" class="clickable">
        <td><b style="font-weight:500">${m(s.name)}</b>
          <div class="cell-sub">${m(s.account||"")} \xB7 ${at(s.qty,4)}\uC8FC</div></td>
        <td data-label="\uD3C9\uAC00\uAE08">${h(s.eval_krw)}</td>
        <td data-label="\uBE44\uC911">${y(Lt,1)}</td>
        <td data-label="\uC218\uC775\uB960" class="${K(s.return_rate)}">${y(s.return_rate)}</td>
        <td data-label="\uCC98\uBC29"><b style="font-weight:600">${m(R.action||"\u2014")}</b>
          ${R.memo?`<div class="cell-sub">${m(R.memo)}</div>`:""}</td></tr>`}).join(""),z=e.asset_checklist||[],St=z.map((s,$)=>`
      <label class="check-row">
        <input type="checkbox" data-check-idx="${$}" ${s.done?"checked":""}>
        <span><b style="font-weight:500" class="${s.done?"check-done":""}">${m(s.label)}</b>
        ${s.detail?`<span class="cell-sub" style="display:block">${m(s.detail)}</span>`:""}</span>
      </label>`).join(""),et=Ct(a.history,a.today,g),L=Ht(et),Mt=g===0?"\uC5B4\uC81C \uB300\uBE44":g===1?"\uCD5C\uADFC \uD55C\uB2EC":g===12?"\uCD5C\uADFC 1\uB144":`\uCD5C\uADFC ${g}\uAC1C\uC6D4`,Et=L?`<span class="${K(L.amount)}" style="font-weight:700">${L.amount>=0?"+":"\u2212"}${h(Math.abs(L.amount))} (${L.amount>=0?"+":"\u2212"}${y(Math.abs(L.rate),1)})</span>
         <span class="muted">\xB7 ${Mt} (${m(L.from)}\uBD80\uD130)</span>`:'<span class="muted">\uCD94\uC774 \uB370\uC774\uD130 \uBD80\uC871</span>';l.innerHTML=`
    ${dt("\uC790\uC0B0","\uC21C\uC790\uC0B0 \uCD94\uC774\uC640 \uC6D4 \uBC30\uBD84 \uACC4\uD68D")}
    <div class="card" style="margin-bottom:16px">
      <div class="tx-chart-head">
        <div>
          <h3 class="card-title">\uD604\uC7AC \uCD1D \uAE08\uC735 \uC21C\uC790\uC0B0</h3>
          <div class="stat-value">${h(a.totals.net_worth)}</div>
          <div class="stat-sub">${Et}</div>
          <div class="stat-sub">\uC8FC\uC2DD ${v(a.stock.total_eval_krw)}\uC6D0 \xB7 \uD604\uAE08\uC131 ${v(a.totals.cash)}\uC6D0</div>
        </div>
        <div class="seg" id="trend-range-seg">
          ${[[0,"\uD558\uB8E8"],[1,"\uD55C\uB2EC"],[6,"6\uAC1C\uC6D4"],[12,"1\uB144"]].map(([s,$])=>`<button type="button" data-months="${s}" class="${g===s?"active":""}">${$}</button>`).join("")}
        </div>
      </div>
      ${X(et.map(s=>({x:s.date.slice(5),y:s.total_krw,tip:`${s.date} \xB7 \uC8FC\uC2DD ${v(s.stock_krw)}\uC6D0 + \uD604\uAE08\uC131 ${v(s.cash_krw)}\uC6D0`})),{fmt:s=>v(s)+"\uC6D0",height:240})}
      <p class="tx-chart-note muted">\uC8FC\uC2DD \uB9AC\uD3EC\uD2B8 \uCD1D\uD3C9\uAC00 + \uC801\uAE08\xB7\uCCAD\uC57D \uC794\uC561 \uC5ED\uC0B0(\uC6D4 \uB0A9\uC785 \uAE30\uC900, \uC774\uC790 \uC81C\uC678) \uCD94\uC815
        ${a.history?.length?`\xB7 \uAE30\uB85D \uC2DC\uC791 ${m(a.history[0].date)}`:""}</p>
    </div>

    <div class="grid grid-3">
      ${N(`${m(e.asset_goal_name)} (${m(e.asset_goal_date)} \uB9CC\uAE30)`,h(i.cashPool),`\uBAA9\uD45C ${h(e.asset_goal_amount)} \uB300\uBE44 ${y(d,1)}`)}
      ${N(`${n}\uAC1C\uC6D4 \uB4A4 \uC608\uC0C1 \uCD1D\uC790\uC0B0`,h(o.total),`\uC8FC\uC2DD \uC5F0 ${y(b,0)} \uAC00\uC815 \xB7 \uD604\uAE08 \uD480 ${v(o.cashPool)}\uC6D0`)}
      ${N("\uC6D4 \uC801\uB9BD \uD569\uACC4",h(q),`\uC801\uAE08\xB7\uCCAD\uC57D ${v(a.totals.monthly_total)}\uC6D0 + ISA ${v(C)}\uC6D0`)}
    </div>

    <div class="grid grid-2 stack">
      ${D("\uC790\uC0B0 \uAD6C\uC131","\uC608\uC0C1 \uD604\uC7AC \uC794\uC561 \uAE30\uC900",ct(Object.entries(a.totals.by_kind).map(([s,$])=>({label:s,value:$})),{centerLabel:"\uC21C\uC790\uC0B0",centerValue:v(a.totals.net_worth)+"\uC6D0"}))}
      <div class="card">
        <div class="card-head"><h3 class="card-title">${m(e.asset_goal_name)} \uBAA9\uD45C</h3>
          <p class="card-desc">\uD604\uC7AC \uD604\uAE08 \uD480(\uC801\uAE08 + \uD604\uAE08\uC131 \uC790\uC0B0 + \uC790\uC720\uC801\uAE08) \uAE30\uC900</p></div>
        <div class="stat-value">${h(I)}</div>
        <div class="stat-sub">\uBAA9\uD45C ${h(e.asset_goal_amount)} \xB7 ${m(e.asset_goal_date)}\uAE4C\uC9C0 \xB7 ${y(r,1)} \uB2EC\uC131</div>
        <div class="budget-track"><div class="budget-fill${r>1?" over":""}"
          style="transform:scaleX(${Math.min(r,1).toFixed(4)})"></div></div>
        <p class="muted" style="margin:12px 0 0">\uB9CC\uAE30 \uC2DC\uC810 \uC608\uC0C1 ${h(i.cashPool)} (${y(d,1)})
          \xB7 ${n}\uAC1C\uC6D4 \uC2DC\uC810 ${h(o.cashPool)}</p>
        <div style="margin-top:12px"><button class="btn" id="asset-goal-edit">\uBAA9\uD45C\xB7\uAC00\uC815\uAC12 \uC218\uC815</button></div>
      </div>
    </div>

    <h2 class="section-title">\uC790\uC0B0 \uC2DC\uBBAC\uB808\uC774\uC158</h2>
    <div class="card">
      <div class="filters" style="margin-bottom:12px">
        <span class="muted" style="font-size:13px">\uC8FC\uC2DD \uC5F0\uC218\uC775\uB960</span>
        <span style="flex:1"></span>
        <div class="seg" id="sim-return-seg">
          ${[0,.07,.1].map(s=>`<button type="button" data-ret="${s}" class="${b===s?"active":""}">${y(s,0)}</button>`).join("")}
        </div>
        <button class="btn" id="sim-all-toggle">${f?"\uB9C8\uC77C\uC2A4\uD1A4\uB9CC \uBCF4\uAE30":"\uC804\uCCB4 \uAC1C\uC6D4 \uBCF4\uAE30"}</button>
        <button class="btn" id="asset-assump-edit">\uAC00\uC815\uAC12 \uC218\uC815</button>
      </div>
      ${X(t.rows.map(s=>({x:`${s.month}\uAC1C\uC6D4`,y:s.total})),{fmt:s=>v(s)+"\uC6D0",height:240})}
      <p class="muted" style="margin:8px 0 12px">\uD604\uC7AC \uC2E4\uB370\uC774\uD130\uC5D0\uC11C \uCD9C\uBC1C \xB7 \uBBF8\uB798\uC801\uAE08 \uB9CC\uAE30 \uC218\uB839 ${h(e.asset_future_maturity_amount)},
        \uC790\uC720\uC801\uAE08 \uC138\uD6C4 \uC5F0 ${y(e.asset_free_rate_after_tax,2)}, \uCCAD\uC57D \uC5F0 ${y(e.asset_cheongyak_rate,1)},
        \uD604\uAE08\uC131 \uC790\uC0B0 \uD604\uC7AC \uD3C9\uAC00\uC561 \uACE0\uC815, ISA \uC6D4 ${h(C)} \uC801\uB9BD \uAC00\uC815</p>
      <div class="table-wrap" style="border:0;padding:0"><table>
        <thead><tr><th>\uD68C\uCC28</th><th>\uC801\uAE08</th><th>\uD604\uAE08\uC131 \uC790\uC0B0</th><th>\uC790\uC720\uC801\uAE08</th>
          <th>\uD604\uAE08 \uD480</th><th>\uCCAD\uC57D</th><th>\uC8FC\uC2DD</th><th>\uCD1D\uC790\uC0B0</th></tr></thead>
        <tbody>${gt}</tbody></table></div>
    </div>

    <h2 class="section-title">\uD604\uAE08 \uD480 \uC870\uB2EC \uAD6C\uC870</h2>
    <div class="grid grid-4">${yt}
      ${N("\uD569\uACC4 (\uB9CC\uAE30 \uC2DC\uC810)",h(i.cashPool),`\uBAA9\uD45C ${h(e.asset_goal_amount)} \uB300\uBE44 ${y(d,1)}`)}
    </div>

    <div class="grid grid-2 stack">
      <div>
        <h2 class="section-title flush">\uC6D4 \uD604\uAE08\uD750\uB984 \uBC30\uBD84</h2>
        ${D(`\uC6D4\uAE09 ${h(e.asset_salary)}`,"\uC0DD\uD65C\uBE44\uB294 \uC794\uC5EC\uB85C \uACC4\uC0B0",`<div class="table-wrap" style="border:0;padding:0"><table>
            <thead><tr><th>\uD56D\uBAA9</th><th>\uAE08\uC561</th><th>\uBE44\uC911</th></tr></thead>
            <tbody>${kt}</tbody></table></div>`)}
      </div>
      <div>
        <h2 class="section-title flush">\uACC4\uC88C</h2>
        <div class="filters" style="margin-bottom:10px">
          ${V(a.assets.length+1,{unit:"\uAC1C"})}
          <span style="flex:1"></span>
          <button class="btn" id="asset-snapshot">\uC2A4\uB0C5\uC0F7 \uAE30\uB85D</button>
          <button class="btn btn-primary" id="asset-add">\uACC4\uC88C \uCD94\uAC00</button>
        </div>
        <div class="table-wrap resp-table"><table>
          <thead><tr><th>\uACC4\uC88C</th><th>\uC608\uC0C1 \uD604\uC7AC \uC794\uC561</th><th>\uC6D4 \uB0A9\uC785</th><th>\uB9CC\uAE30</th></tr></thead>
          <tbody>${wt}</tbody></table></div>
        <p class="muted" style="margin:8px 0 0">\uC608\uC0C1 \uD604\uC7AC \uC794\uC561 = \uAE30\uB85D \uC794\uC561 + \uAE30\uC900\uC77C \uC774\uD6C4 \uACBD\uACFC \uAC1C\uC6D4 \xD7 \uC6D4 \uB0A9\uC785 (\uC774\uC790 \uC81C\uC678).
          \uC794\uC561\uC744 \uACE0\uCE58\uBA74 \uAE30\uC900\uC77C\uC774 \uADF8\uB0A0\uB85C \uAC31\uC2E0\uB429\uB2C8\uB2E4.</p>
      </div>
    </div>

    <h2 class="section-title">\uD3EC\uD2B8\uD3F4\uB9AC\uC624 \uCC98\uBC29\uC804</h2>
    ${V(tt.length,{label:st?"\uD544\uD130 \uACB0\uACFC":"",unit:"\uC885\uBAA9"})}
    ${_t({filterColumns:J,sortColumns:bt,filters:U,sort:j,rows:a.holdings,filterAttr:"data-rx-filter",sortSelectAttr:"data-rx-sort-select",defaultSortLabel:"\uAE30\uBCF8 \uD3C9\uAC00\uAE08\uC21C",ariaLabel:"\uD3EC\uD2B8\uD3F4\uB9AC\uC624 \uCC98\uBC29\uC804 \uD544\uD130\uC640 \uC815\uB82C"})}
    <div class="table-wrap resp-table"><table>
      <thead><tr><th>\uC885\uBAA9</th>${bt.map(s=>ht(s,j,"data-rx-sort")).join("")}<th>\uCC98\uBC29 (\uB20C\uB7EC\uC11C \uC218\uC815)</th></tr></thead>
      <tbody>${xt||`<tr><td colspan="5" class="empty">${st?"\uC870\uAC74\uC5D0 \uB9DE\uB294 \uC885\uBAA9\uC774 \uC5C6\uC2B5\uB2C8\uB2E4":"\uBCF4\uC720 \uC885\uBAA9\uC774 \uC5C6\uC2B5\uB2C8\uB2E4"}</td></tr>`}</tbody></table></div>

    <div class="stack">
      ${D("\uB9AC\uC2A4\uD06C \xB7 \uCCB4\uD06C\uB9AC\uC2A4\uD2B8",`${z.filter(s=>s.done).length}/${z.length} \uC644\uB8CC`,St)}
    </div>`,rt(l),it(l),M(t)},M=()=>{x("#trend-range-seg button",l).forEach(t=>{t.addEventListener("click",()=>{g=Number(t.dataset.months),_()})}),x("#sim-return-seg button",l).forEach(t=>{t.addEventListener("click",()=>{b=Number(t.dataset.ret),_()})}),u("#sim-all-toggle",l).addEventListener("click",()=>{f=!f,_()}),u("#asset-goal-edit",l).addEventListener("click",()=>E()),u("#asset-assump-edit",l).addEventListener("click",()=>E()),u("#asset-add",l).addEventListener("click",()=>w(null)),u("#asset-snapshot",l).addEventListener("click",async()=>{await S("/api/assets/snapshot","POST",{}),F()}),x("[data-asset-id]",l).forEach(t=>{t.addEventListener("click",()=>{let n=a.assets.find(i=>i.id===Number(t.dataset.assetId));n&&w(n)})}),u("[data-stock-link]",l)?.addEventListener("click",()=>lt("stocks")),x("[data-rx-key]",l).forEach(t=>{t.addEventListener("click",()=>H(t.dataset.rxKey))}),x("[data-rx-filter]",l).forEach(t=>t.addEventListener("change",()=>{U[t.dataset.rxFilter]=t.value,_()})),x("[data-rx-sort]",l).forEach(t=>t.addEventListener("click",()=>{j=mt(j,t.dataset.rxSort),_()})),u("[data-rx-sort-select]",l)?.addEventListener("change",t=>{let[n,i]=t.target.value.split(":");j=n?{key:n,dir:i}:{key:null,dir:"asc"},_()}),x("[data-check-idx]",l).forEach(t=>{t.addEventListener("change",()=>{let n=e.asset_checklist,i=(e.asset_checklist||[]).map((o,r)=>r===Number(t.dataset.checkIdx)?{...o,done:t.checked}:o);e.asset_checklist=i,t.closest(".check-row")?.querySelector("b")?.classList.toggle("check-done",t.checked),S("/api/settings/asset_checklist","PUT",{value:i},{silent:!0}).catch(o=>{e.asset_checklist=n,t.checked=!t.checked,t.closest(".check-row")?.querySelector("b")?.classList.toggle("check-done",t.checked),A("\uCCB4\uD06C\uB9AC\uC2A4\uD2B8 \uC800\uC7A5 \uC2E4\uD328: "+P(o))})})})},w=t=>{let n=!t,i=t?.id??null;B({title:n?"\uACC4\uC88C \uCD94\uAC00":"\uACC4\uC88C \uC218\uC815",bodyHtml:`
        <label class="field"><span>\uACC4\uC88C\uBA85</span>
          <input id="as-name" type="text" value="${m(t?.name||"")}"></label>
        <div class="field-row">
          <label class="field"><span>\uC885\uB958</span><select id="as-kind">
            ${Pt.map(o=>`<option ${t?.kind===o?"selected":""}>${o}</option>`).join("")}
          </select></label>
          <label class="field"><span>\uC794\uC561 (\uC6D0)</span>
            <input id="as-balance" type="number" inputmode="numeric" min="0" value="${t?.balance??""}"></label>
        </div>
        <div class="field-row">
          <label class="field"><span>\uC6D4 \uB0A9\uC785\uC561 (\uC6D0)</span>
            <input id="as-monthly" type="number" inputmode="numeric" min="0" value="${t?.monthly??""}"></label>
          <label class="field"><span>\uC794\uC561 \uAE30\uC900\uC77C</span>
            <input id="as-base" type="date" value="${m(t?.base_date||a.today)}"></label>
          <label class="field"><span>\uB9CC\uAE30\uC77C</span>
            <input id="as-maturity" type="date" value="${m(t?.maturity||"")}"></label>
        </div>
        <label class="field"><span>\uBA54\uBAA8</span>
          <input id="as-memo" type="text" value="${m(t?.memo||"")}"></label>`,resolveFocus:()=>i!=null?u(`[data-asset-id="${i}"]`,l):u("#asset-add",l),onSave:async()=>{let o={name:u("#as-name").value.trim(),kind:u("#as-kind").value,balance:u("#as-balance").value===""?0:Number(u("#as-balance").value),monthly:u("#as-monthly").value===""?0:Number(u("#as-monthly").value),base_date:u("#as-base").value||a.today,maturity:u("#as-maturity").value||null,memo:u("#as-memo").value.trim()||null,sort:t?.sort??99};if(!o.name)throw new Error("\uACC4\uC88C\uBA85\uC744 \uC785\uB825\uD574\uC8FC\uC138\uC694.");if(n){let r={id:-Date.now(),version:1,...o,est_balance:o.balance,maturity_est:null};i=r.id,a.assets.push(r),_(),S("/api/assets","POST",o,{silent:!0}).then(d=>(d?.id&&(r.id=d.id,i=d.id),d?.version!=null&&(r.version=d.version),F())).then(()=>{let d=u(`[data-asset-id="${i}"]`,l);d&&W(d,{scroll:!1})}).catch(d=>{a.assets=a.assets.filter(G=>G!==r),_(),A("\uACC4\uC88C \uC800\uC7A5 \uC2E4\uD328: "+P(d))})}else{let r={...t};Object.assign(t,o,{est_balance:o.balance}),_(),S(`/api/assets/${t.id}`,"PUT",{...o,...t.version!=null?{expected_version:t.version}:{}},{silent:!0}).then(d=>(d?.version!=null&&(t.version=d.version),F())).then(()=>{let d=u(`[data-asset-id="${t.id}"]`,l);d&&W(d,{scroll:!1})}).catch(d=>{Object.assign(t,r),_(),A("\uACC4\uC88C \uC800\uC7A5 \uC2E4\uD328: "+P(d))})}},onDelete:n?null:async()=>{let o=a.assets.findIndex(d=>d.id===t.id),r=o>=0?a.assets.splice(o,1)[0]:t;_(),S(`/api/assets/${t.id}`,"DELETE",null,{silent:!0}).then(()=>F()).catch(d=>{o>=0&&a.assets.splice(o,0,r),_(),A("\uACC4\uC88C \uC0AD\uC81C \uC2E4\uD328: "+P(d))})},deleteLabel:t?.name})},H=t=>{let n=(e.asset_prescriptions||{})[t]||{},i=a.holdings.find(o=>o.ticker===t||o.name===t);B({title:`\uCC98\uBC29 \uC218\uC815 \xB7 ${i?.name||t}`,bodyHtml:`
        <label class="field"><span>\uCC98\uBC29</span>
          <input id="rx-action" type="text" value="${m(n.action||"")}"></label>
        <label class="field"><span>\uBA54\uBAA8</span>
          <textarea id="rx-memo" rows="3">${m(n.memo||"")}</textarea></label>`,resolveFocus:()=>u(`[data-rx-key="${CSS.escape(t)}"]`,l),onSave:async()=>{let o={...e.asset_prescriptions||{},[t]:{action:u("#rx-action").value.trim(),memo:u("#rx-memo").value.trim()}},r=e.asset_prescriptions;e.asset_prescriptions=o,_(),S("/api/settings/asset_prescriptions","PUT",{value:o},{silent:!0}).catch(d=>{e.asset_prescriptions=r,_(),A("\uCC98\uBC29 \uC800\uC7A5 \uC2E4\uD328: "+P(d))})}})},E=()=>{let t=(n,i,o,r="any")=>`<label class="field"><span>${i}</span>
        <input id="${n}" type="number" inputmode="decimal" step="${r}" value="${o??""}"></label>`;B({title:"\uBAA9\uD45C \xB7 \uAC00\uC815\uAC12 \uC218\uC815",resolveFocus:()=>u("#asset-goal-edit",l)||u("#asset-assump-edit",l),bodyHtml:`
        <label class="field"><span>\uBAA9\uD45C \uC774\uB984</span>
          <input id="ag-name" type="text" value="${m(e.asset_goal_name||"")}"></label>
        <div class="field-row">
          ${t("ag-amount","\uBAA9\uD45C\uC561 (\uC6D0)",e.asset_goal_amount)}
          <label class="field"><span>\uBAA9\uD45C\uC77C</span>
            <input id="ag-date" type="date" value="${m(e.asset_goal_date||"")}"></label>
        </div>
        <div class="field-row">
          ${t("ag-salary","\uC6D4\uAE09 (\uC6D0)",e.asset_salary)}
          ${t("ag-fixed","\uACE0\uC815\uC9C0\uCD9C (\uC6D0)",e.asset_fixed_cost)}
        </div>
        <div class="field-row">
          ${t("ag-isa-sp","ISA S&P500 \uC6D4 \uC801\uB9BD (\uC6D0)",e.asset_isa_sp500_monthly)}
          ${t("ag-isa-world","ISA \uD1A0\uD0C8\uC6D4\uB4DC \uC6D4 \uC801\uB9BD (\uC6D0)",e.asset_isa_world_monthly)}
        </div>
        <div class="field-row">
          ${t("ag-months","\uC2DC\uBBAC\uB808\uC774\uC158 \uAC1C\uC6D4",e.asset_sim_months,"1")}
          ${t("ag-ret","\uC8FC\uC2DD \uC5F0\uC218\uC775\uB960 (%)",(e.asset_sim_stock_return??0)*100)}
        </div>
        <div class="field-row">
          ${t("ag-future-amt","\uBBF8\uB798\uC801\uAE08 \uB9CC\uAE30 \uC218\uB839\uC561 (\uC6D0)",e.asset_future_maturity_amount)}
          ${t("ag-free-rate","\uC790\uC720\uC801\uAE08 \uC138\uD6C4 \uAE08\uB9AC (%)",(e.asset_free_rate_after_tax??0)*100)}
          ${t("ag-cheong-rate","\uCCAD\uC57D \uAE08\uB9AC (%)",(e.asset_cheongyak_rate??0)*100)}
        </div>
        <p class="muted" style="font-size:13px">\uC804\uBD80 DB(settings)\uC5D0 \uC800\uC7A5\uB418\uACE0 \uBCC0\uACBD \uAE30\uB85D\uC5D0 \uB0A8\uC2B5\uB2C8\uB2E4.</p>`,onSave:async()=>{let n=r=>Number(u("#"+r).value),i={asset_goal_name:u("#ag-name").value.trim()||e.asset_goal_name,asset_goal_amount:n("ag-amount"),asset_goal_date:u("#ag-date").value||e.asset_goal_date,asset_salary:n("ag-salary"),asset_fixed_cost:n("ag-fixed"),asset_isa_sp500_monthly:n("ag-isa-sp"),asset_isa_world_monthly:n("ag-isa-world"),asset_sim_months:Math.max(1,Math.round(n("ag-months"))),asset_sim_stock_return:n("ag-ret")/100,asset_future_maturity_amount:n("ag-future-amt"),asset_free_rate_after_tax:n("ag-free-rate")/100,asset_cheongyak_rate:n("ag-cheong-rate")/100};if(Object.values(i).some(r=>typeof r=="number"&&!Number.isFinite(r)))throw new Error("\uC22B\uC790 \uD56D\uBAA9\uC744 \uD655\uC778\uD574\uC8FC\uC138\uC694.");let o={};for(let r of Object.keys(i))o[r]=e[r];Object.assign(e,i),_(),S("/api/settings","PUT",i,{silent:!0}).then(()=>{ot(),F()}).catch(r=>{Object.assign(e,o),_(),A("\uAC00\uC815\uAC12 \uC800\uC7A5 \uC2E4\uD328: "+P(r))})}})};_()}export{Ct as filterTrend,At as fullMonthsBetween,F as renderAssets,Tt as simulateAssets,Ht as trendChange};
