import{a as X,b as ht,d as _t}from"./chunk-2BP6BGCJ.js";import{h as dt,j as ut,k as mt}from"./chunk-Z5AOA4ZJ.js";import{A as P,C as at,D as S,Da as T,L as lt,a as m,b as x,c as u,ca as K,d as p,e as y,f as z,fa as nt,g as d,ga as V,h as st,ha as ot,ia as it,na as F,oa as j,ta as rt,v as et,ya as ct,za as B}from"./chunk-ZAOQAYCU.js";var Lt=["\uC801\uAE08","\uCCAD\uC57D","\uC608\uAE08","\uD604\uAE08","\uAE30\uD0C0"],pt=ht.filter(({key:i})=>["eval_krw","weight","return_rate"].includes(i)),U={account:"",market:""},C={key:null,dir:"asc"};function Pt(i,o){if(!i||!o)return 0;let[a,e,b]=i.split("-").map(Number),[$,g,f]=o.split("-").map(Number),_=($-a)*12+(g-e);return f<b&&(_-=1),_}function Tt(i){let{today:o,months:a,stockReturn:e,future:b,free:$,cheongyak:g,other:f,sgov:_,stockExSgov:A,isaMonthly:H,futureMaturityAmount:q,freeRate:I,cheongyakRate:h}=i,M=b?.maturity?Math.max(0,Pt(o,b.maturity)):null,k=b?.est_balance||0,N=$?.est_balance||0,E=g?.est_balance||0,s=A||0,n=[];for(let l=0;l<=a;l++){l>0&&(M!=null&&l===M?k=q:M!=null&&l>M?k=k*(1+I/12)+(b?.monthly||0):k+=b?.monthly||0,N=N*(1+I/12)+($?.monthly||0),E=E*(1+h/12)+(g?.monthly||0),s=s*(1+e/12)+H);let c=(f?.est_balance||0)+l*(f?.monthly||0),r=k+_+N,w=s+_;n.push({month:l,future:Math.round(k),sgov:Math.round(_),free:Math.round(N),cashPool:Math.round(r),cheongyak:Math.round(E),stock:Math.round(w),other:Math.round(c),total:Math.round(r+E+s+c)})}return{rows:n,maturityMonth:M}}function At(i,o,a){if(a===0)return(i||[]).slice(-2);let[e,b,$]=o.split("-").map(Number),g=new Date(Date.UTC(e,b-1-a,$)).toISOString().slice(0,10),f=(i||[]).filter(_=>_.date>=g);return f.length>=2?f:(i||[]).slice(-2)}function Ht(i){if(!i||i.length<2)return null;let o=i[0].total_krw,a=i[i.length-1].total_krw;return{from:i[0].date,amount:a-o,rate:o?(a-o)/o:null}}function O(i,o){return i.find(a=>String(a.name).includes(o))||null}function Nt(i,o){let a=i.settings,e=O(i.assets,"\uBBF8\uB798\uC801\uAE08"),b=O(i.assets,"\uCCAD\uC57D"),$=O(i.assets,"\uC790\uC720\uC801\uAE08"),g=new Set([e,b,$].filter(Boolean).map(_=>_.id)),f=i.assets.filter(_=>!g.has(_.id));return{today:i.today,months:Math.max(1,Math.round(a.asset_sim_months||36)),stockReturn:o,future:e,free:$,cheongyak:b,other:{est_balance:f.reduce((_,A)=>_+A.est_balance,0),monthly:f.reduce((_,A)=>_+(A.monthly||0),0)},sgov:i.stock.sgov_eval_krw||0,stockExSgov:Math.max(0,i.stock.total_eval_krw-(i.stock.sgov_eval_krw||0)),isaMonthly:(a.asset_isa_sp500_monthly||0)+(a.asset_isa_world_monthly||0),futureMaturityAmount:a.asset_future_maturity_amount||0,freeRate:a.asset_free_rate_after_tax||0,cheongyakRate:a.asset_cheongyak_rate||0}}var bt=0;async function D(){let i=++bt,o=m("#view-assets");o.innerHTML=ct("assets");let a=await at("/api/assets");if(i!==bt||!o.isConnected)return;let e=a.settings,b=e.asset_sim_stock_return??.07,$=!1,g=6,f=O(a.assets,"\uBBF8\uB798\uC801\uAE08"),_=O(a.assets,"\uC790\uC720\uC801\uAE08"),A=O(a.assets,"\uCCAD\uC57D"),H=(e.asset_isa_sp500_monthly||0)+(e.asset_isa_world_monthly||0),q=a.totals.monthly_total+H,I=(f?.est_balance||0)+a.stock.sgov_eval_krw+(_?.est_balance||0),h=()=>{let s=Tt(Nt(a,b)),n=s.rows.length-1,l=s.rows[Math.min(s.maturityMonth??n,n)],c=s.rows[n],r=e.asset_goal_amount?I/e.asset_goal_amount:0,w=e.asset_goal_amount?l.cashPool/e.asset_goal_amount:0,vt=[...new Set([0,6,12,18,24,s.maturityMonth,n].filter(t=>t!=null&&t<=n))].sort((t,v)=>t-v),gt=($?s.rows:vt.map(t=>s.rows[t])).map(t=>`<tr${t.month===s.maturityMonth?' class="row-mark"':""}>
        <td>${t.month}\uAC1C\uC6D4${t.month===s.maturityMonth?" \xB7 \uB9CC\uAE30":""}</td>
        <td>${p(t.future)}\uC6D0</td><td>${p(t.sgov)}\uC6D0</td>
        <td>${p(t.free)}\uC6D0</td><td><b style="font-weight:600">${p(t.cashPool)}\uC6D0</b></td>
        <td>${p(t.cheongyak)}\uC6D0</td><td>${p(t.stock)}\uC6D0</td>
        <td><b style="font-weight:600">${p(t.total)}\uC6D0</b></td></tr>`).join(""),yt=[["\uC801\uAE08",l.future,`\uB9CC\uAE30 \uC218\uB839 ${u(e.asset_future_maturity_amount)}`],["\uD604\uAE08\uC131 \uC790\uC0B0",l.sgov,"\uD604\uC7AC \uD3C9\uAC00\uC561 \uACE0\uC815 \uAC00\uC815"],["\uC790\uC720\uC801\uAE08",l.free,`\uC138\uD6C4 \uC5F0 ${y(e.asset_free_rate_after_tax,2)} \uC6D4\uBCF5\uB9AC`]].map(([t,v,R])=>j(t,u(v),R)).join(""),W=[...a.assets.map(t=>[t.name,t.monthly||0]),["ISA \xB7 \uC9C0\uC218 ETF 1",e.asset_isa_sp500_monthly||0],["ISA \xB7 \uC9C0\uC218 ETF 2",e.asset_isa_world_monthly||0],["\uACE0\uC815\uC9C0\uCD9C (\uAD6C\uB3C5 \uB4F1)",e.asset_fixed_cost||0]],$t=W.reduce((t,[,v])=>t+v,0),J=(e.asset_salary||0)-$t,ft=W.map(([t,v])=>`<tr><td>${d(t)}</td><td>${u(v)}</td>
       <td>${e.asset_salary?y(v/e.asset_salary,1):"-"}</td></tr>`).join("")+`<tr><td><b style="font-weight:600">\uC0DD\uD65C\uBE44 (\uC794\uC5EC)</b></td>
         <td><b style="font-weight:600">${u(J)}</b></td>
         <td>${e.asset_salary?y(J/e.asset_salary,1):"-"}</td></tr>`,kt=a.assets.map(t=>`<tr data-asset-id="${t.id}" class="clickable">
        <td><b style="font-weight:500">${d(t.name)}</b>
          <div class="cell-sub">${d(t.kind)}${t.memo?" \xB7 "+d(t.memo):""}</div></td>
        <td data-label="\uC608\uC0C1 \uD604\uC7AC \uC794\uC561">${u(t.est_balance)}<div class="cell-sub">\uAE30\uB85D ${u(t.balance)} \xB7 ${d(t.base_date||"-")} \uAE30\uC900</div></td>
        <td data-label="\uC6D4 \uB0A9\uC785">${u(t.monthly)}</td>
        <td data-label="\uB9CC\uAE30">${t.maturity?d(t.maturity):"-"}${t.maturity_est!=null?`<div class="cell-sub">\uB0A9\uC785 \uC6D0\uAE08 \uAE30\uC900 ${u(t.maturity_est)}</div>`:""}</td>
      </tr>`).join("")+`<tr data-stock-link="1" class="clickable">
        <td><b style="font-weight:500">\uC8FC\uC2DD \uD3EC\uD2B8\uD3F4\uB9AC\uC624</b>
          <div class="cell-sub">holdings \uC790\uB3D9 \uC5F0\uB3D9 \xB7 \uC8FC\uC2DD \uD654\uBA74\uC5D0\uC11C \uC218\uC815</div></td>
        <td data-label="\uC608\uC0C1 \uD604\uC7AC \uC794\uC561">${u(a.stock.total_eval_krw)}<div class="cell-sub">${a.stock.holdings_count}\uC885\uBAA9${a.stock.latest_report_date?" \xB7 "+d(a.stock.latest_report_date)+" \uB9AC\uD3EC\uD2B8":""}</div></td>
        <td data-label="\uC6D4 \uB0A9\uC785">${u(H)}<div class="cell-sub">ISA \uC790\uB3D9\uB9E4\uC218</div></td>
        <td data-label="\uB9CC\uAE30">-</td></tr>`,Q=e.asset_prescriptions||{},Y=_t(a.holdings,a.stock.total_eval_krw,U,C),Z=X.some(({key:t})=>U[t]),wt=Y.map(t=>{let v=Q[t.ticker]?t.ticker:t.name,R=Q[v]||{},Et=a.stock.total_eval_krw?(t.eval_krw||0)/a.stock.total_eval_krw:0;return`<tr data-rx-key="${d(v)}" class="clickable">
        <td><b style="font-weight:500">${d(t.name)}</b>
          <div class="cell-sub">${d(t.account||"")} \xB7 ${st(t.qty,4)}\uC8FC</div></td>
        <td data-label="\uD3C9\uAC00\uAE08">${u(t.eval_krw)}</td>
        <td data-label="\uBE44\uC911">${y(Et,1)}</td>
        <td data-label="\uC218\uC775\uB960" class="${z(t.return_rate)}">${y(t.return_rate)}</td>
        <td data-label="\uCC98\uBC29"><b style="font-weight:600">${d(R.action||"\u2014")}</b>
          ${R.memo?`<div class="cell-sub">${d(R.memo)}</div>`:""}</td></tr>`}).join(""),G=e.asset_checklist||[],xt=G.map((t,v)=>`
      <label class="check-row">
        <input type="checkbox" data-check-idx="${v}" ${t.done?"checked":""}>
        <span><b style="font-weight:500" class="${t.done?"check-done":""}">${d(t.label)}</b>
        ${t.detail?`<span class="cell-sub" style="display:block">${d(t.detail)}</span>`:""}</span>
      </label>`).join(""),tt=At(a.history,a.today,g),L=Ht(tt),St=g===0?"\uC5B4\uC81C \uB300\uBE44":g===1?"\uCD5C\uADFC \uD55C\uB2EC":g===12?"\uCD5C\uADFC 1\uB144":`\uCD5C\uADFC ${g}\uAC1C\uC6D4`,Mt=L?`<span class="${z(L.amount)}" style="font-weight:700">${L.amount>=0?"+":"\u2212"}${u(Math.abs(L.amount))} (${L.amount>=0?"+":"\u2212"}${y(Math.abs(L.rate),1)})</span>
         <span class="muted">\xB7 ${St} (${d(L.from)}\uBD80\uD130)</span>`:'<span class="muted">\uCD94\uC774 \uB370\uC774\uD130 \uBD80\uC871</span>';o.innerHTML=`
    ${rt("\uC790\uC0B0","\uC21C\uC790\uC0B0 \uCD94\uC774\uC640 \uC6D4 \uBC30\uBD84 \uACC4\uD68D")}
    <div class="card" style="margin-bottom:16px">
      <div class="tx-chart-head">
        <div>
          <h3 class="card-title">\uD604\uC7AC \uCD1D \uAE08\uC735 \uC21C\uC790\uC0B0</h3>
          <div class="stat-value">${u(a.totals.net_worth)}</div>
          <div class="stat-sub">${Mt}</div>
          <div class="stat-sub">\uC8FC\uC2DD ${p(a.stock.total_eval_krw)}\uC6D0 \xB7 \uD604\uAE08\uC131 ${p(a.totals.cash)}\uC6D0</div>
        </div>
        <div class="seg" id="trend-range-seg">
          ${[[0,"\uD558\uB8E8"],[1,"\uD55C\uB2EC"],[6,"6\uAC1C\uC6D4"],[12,"1\uB144"]].map(([t,v])=>`<button type="button" data-months="${t}" class="${g===t?"active":""}">${v}</button>`).join("")}
        </div>
      </div>
      ${V(tt.map(t=>({x:t.date.slice(5),y:t.total_krw,tip:`${t.date} \xB7 \uC8FC\uC2DD ${p(t.stock_krw)}\uC6D0 + \uD604\uAE08\uC131 ${p(t.cash_krw)}\uC6D0`})),{fmt:t=>p(t)+"\uC6D0",height:240})}
      <p class="tx-chart-note muted">\uC8FC\uC2DD \uB9AC\uD3EC\uD2B8 \uCD1D\uD3C9\uAC00 + \uC801\uAE08\xB7\uCCAD\uC57D \uC794\uC561 \uC5ED\uC0B0(\uC6D4 \uB0A9\uC785 \uAE30\uC900, \uC774\uC790 \uC81C\uC678) \uCD94\uC815
        ${a.history?.length?`\xB7 \uAE30\uB85D \uC2DC\uC791 ${d(a.history[0].date)}`:""}</p>
    </div>

    <div class="grid grid-3">
      ${j(`${d(e.asset_goal_name)} (${d(e.asset_goal_date)} \uB9CC\uAE30)`,u(l.cashPool),`\uBAA9\uD45C ${u(e.asset_goal_amount)} \uB300\uBE44 ${y(w,1)}`)}
      ${j(`${n}\uAC1C\uC6D4 \uB4A4 \uC608\uC0C1 \uCD1D\uC790\uC0B0`,u(c.total),`\uC8FC\uC2DD \uC5F0 ${y(b,0)} \uAC00\uC815 \xB7 \uD604\uAE08 \uD480 ${p(c.cashPool)}\uC6D0`)}
      ${j("\uC6D4 \uC801\uB9BD \uD569\uACC4",u(q),`\uC801\uAE08\xB7\uCCAD\uC57D ${p(a.totals.monthly_total)}\uC6D0 + ISA ${p(H)}\uC6D0`)}
    </div>

    <div class="grid grid-2 stack">
      ${F("\uC790\uC0B0 \uAD6C\uC131","\uC608\uC0C1 \uD604\uC7AC \uC794\uC561 \uAE30\uC900",it(Object.entries(a.totals.by_kind).map(([t,v])=>({label:t,value:v})),{centerLabel:"\uC21C\uC790\uC0B0",centerValue:p(a.totals.net_worth)+"\uC6D0"}))}
      <div class="card">
        <div class="card-head"><h3 class="card-title">${d(e.asset_goal_name)} \uBAA9\uD45C</h3>
          <p class="card-desc">\uD604\uC7AC \uD604\uAE08 \uD480(\uC801\uAE08 + \uD604\uAE08\uC131 \uC790\uC0B0 + \uC790\uC720\uC801\uAE08) \uAE30\uC900</p></div>
        <div class="stat-value">${u(I)}</div>
        <div class="stat-sub">\uBAA9\uD45C ${u(e.asset_goal_amount)} \xB7 ${d(e.asset_goal_date)}\uAE4C\uC9C0 \xB7 ${y(r,1)} \uB2EC\uC131</div>
        <div class="budget-track"><div class="budget-fill${r>1?" over":""}"
          style="transform:scaleX(${Math.min(r,1).toFixed(4)})"></div></div>
        <p class="muted" style="margin:12px 0 0">\uB9CC\uAE30 \uC2DC\uC810 \uC608\uC0C1 ${u(l.cashPool)} (${y(w,1)})
          \xB7 ${n}\uAC1C\uC6D4 \uC2DC\uC810 ${u(c.cashPool)}</p>
        <div style="margin-top:12px"><button class="btn" id="asset-goal-edit">\uBAA9\uD45C\xB7\uAC00\uC815\uAC12 \uC218\uC815</button></div>
      </div>
    </div>

    <h2 class="section-title">\uC790\uC0B0 \uC2DC\uBBAC\uB808\uC774\uC158</h2>
    <div class="card">
      <div class="filters" style="margin-bottom:12px">
        <span class="muted" style="font-size:13px">\uC8FC\uC2DD \uC5F0\uC218\uC775\uB960</span>
        <span style="flex:1"></span>
        <div class="seg" id="sim-return-seg">
          ${[0,.07,.1].map(t=>`<button type="button" data-ret="${t}" class="${b===t?"active":""}">${y(t,0)}</button>`).join("")}
        </div>
        <button class="btn" id="sim-all-toggle">${$?"\uB9C8\uC77C\uC2A4\uD1A4\uB9CC \uBCF4\uAE30":"\uC804\uCCB4 \uAC1C\uC6D4 \uBCF4\uAE30"}</button>
        <button class="btn" id="asset-assump-edit">\uAC00\uC815\uAC12 \uC218\uC815</button>
      </div>
      ${V(s.rows.map(t=>({x:`${t.month}\uAC1C\uC6D4`,y:t.total})),{fmt:t=>p(t)+"\uC6D0",height:240})}
      <p class="muted" style="margin:8px 0 12px">\uD604\uC7AC \uC2E4\uB370\uC774\uD130\uC5D0\uC11C \uCD9C\uBC1C \xB7 \uBBF8\uB798\uC801\uAE08 \uB9CC\uAE30 \uC218\uB839 ${u(e.asset_future_maturity_amount)},
        \uC790\uC720\uC801\uAE08 \uC138\uD6C4 \uC5F0 ${y(e.asset_free_rate_after_tax,2)}, \uCCAD\uC57D \uC5F0 ${y(e.asset_cheongyak_rate,1)},
        \uD604\uAE08\uC131 \uC790\uC0B0 \uD604\uC7AC \uD3C9\uAC00\uC561 \uACE0\uC815, ISA \uC6D4 ${u(H)} \uC801\uB9BD \uAC00\uC815</p>
      <div class="table-wrap" style="border:0;padding:0"><table>
        <thead><tr><th>\uD68C\uCC28</th><th>\uC801\uAE08</th><th>\uD604\uAE08\uC131 \uC790\uC0B0</th><th>\uC790\uC720\uC801\uAE08</th>
          <th>\uD604\uAE08 \uD480</th><th>\uCCAD\uC57D</th><th>\uC8FC\uC2DD</th><th>\uCD1D\uC790\uC0B0</th></tr></thead>
        <tbody>${gt}</tbody></table></div>
    </div>

    <h2 class="section-title">\uD604\uAE08 \uD480 \uC870\uB2EC \uAD6C\uC870</h2>
    <div class="grid grid-4">${yt}
      ${j("\uD569\uACC4 (\uB9CC\uAE30 \uC2DC\uC810)",u(l.cashPool),`\uBAA9\uD45C ${u(e.asset_goal_amount)} \uB300\uBE44 ${y(w,1)}`)}
    </div>

    <div class="grid grid-2 stack">
      <div>
        <h2 class="section-title flush">\uC6D4 \uD604\uAE08\uD750\uB984 \uBC30\uBD84</h2>
        ${F(`\uC6D4\uAE09 ${u(e.asset_salary)}`,"\uC0DD\uD65C\uBE44\uB294 \uC794\uC5EC\uB85C \uACC4\uC0B0",`<div class="table-wrap" style="border:0;padding:0"><table>
            <thead><tr><th>\uD56D\uBAA9</th><th>\uAE08\uC561</th><th>\uBE44\uC911</th></tr></thead>
            <tbody>${ft}</tbody></table></div>`)}
      </div>
      <div>
        <h2 class="section-title flush">\uACC4\uC88C</h2>
        <div class="filters" style="margin-bottom:10px">
          ${K(a.assets.length+1,{unit:"\uAC1C"})}
          <span style="flex:1"></span>
          <button class="btn" id="asset-snapshot">\uC2A4\uB0C5\uC0F7 \uAE30\uB85D</button>
          <button class="btn btn-primary" id="asset-add">\uACC4\uC88C \uCD94\uAC00</button>
        </div>
        <div class="table-wrap resp-table"><table>
          <thead><tr><th>\uACC4\uC88C</th><th>\uC608\uC0C1 \uD604\uC7AC \uC794\uC561</th><th>\uC6D4 \uB0A9\uC785</th><th>\uB9CC\uAE30</th></tr></thead>
          <tbody>${kt}</tbody></table></div>
        <p class="muted" style="margin:8px 0 0">\uC608\uC0C1 \uD604\uC7AC \uC794\uC561 = \uAE30\uB85D \uC794\uC561 + \uAE30\uC900\uC77C \uC774\uD6C4 \uACBD\uACFC \uAC1C\uC6D4 \xD7 \uC6D4 \uB0A9\uC785 (\uC774\uC790 \uC81C\uC678).
          \uC794\uC561\uC744 \uACE0\uCE58\uBA74 \uAE30\uC900\uC77C\uC774 \uADF8\uB0A0\uB85C \uAC31\uC2E0\uB429\uB2C8\uB2E4.</p>
      </div>
    </div>

    <h2 class="section-title">\uD3EC\uD2B8\uD3F4\uB9AC\uC624 \uCC98\uBC29\uC804</h2>
    ${K(Y.length,{label:Z?"\uD544\uD130 \uACB0\uACFC":"",unit:"\uC885\uBAA9"})}
    ${mt({filterColumns:X,sortColumns:pt,filters:U,sort:C,rows:a.holdings,filterAttr:"data-rx-filter",sortSelectAttr:"data-rx-sort-select",defaultSortLabel:"\uAE30\uBCF8 \uD3C9\uAC00\uAE08\uC21C",ariaLabel:"\uD3EC\uD2B8\uD3F4\uB9AC\uC624 \uCC98\uBC29\uC804 \uD544\uD130\uC640 \uC815\uB82C"})}
    <div class="table-wrap resp-table"><table>
      <thead><tr><th>\uC885\uBAA9</th>${pt.map(t=>ut(t,C,"data-rx-sort")).join("")}<th>\uCC98\uBC29 (\uB20C\uB7EC\uC11C \uC218\uC815)</th></tr></thead>
      <tbody>${wt||`<tr><td colspan="5" class="empty">${Z?"\uC870\uAC74\uC5D0 \uB9DE\uB294 \uC885\uBAA9\uC774 \uC5C6\uC2B5\uB2C8\uB2E4":"\uBCF4\uC720 \uC885\uBAA9\uC774 \uC5C6\uC2B5\uB2C8\uB2E4"}</td></tr>`}</tbody></table></div>

    <div class="stack">
      ${F("\uB9AC\uC2A4\uD06C \xB7 \uCCB4\uD06C\uB9AC\uC2A4\uD2B8",`${G.filter(t=>t.done).length}/${G.length} \uC644\uB8CC`,xt)}
    </div>`,ot(o),nt(o),M(s)},M=()=>{x("#trend-range-seg button",o).forEach(s=>{s.addEventListener("click",()=>{g=Number(s.dataset.months),h()})}),x("#sim-return-seg button",o).forEach(s=>{s.addEventListener("click",()=>{b=Number(s.dataset.ret),h()})}),m("#sim-all-toggle",o).addEventListener("click",()=>{$=!$,h()}),m("#asset-goal-edit",o).addEventListener("click",()=>E()),m("#asset-assump-edit",o).addEventListener("click",()=>E()),m("#asset-add",o).addEventListener("click",()=>k(null)),m("#asset-snapshot",o).addEventListener("click",async()=>{await S("/api/assets/snapshot","POST",{}),D()}),x("[data-asset-id]",o).forEach(s=>{s.addEventListener("click",()=>{let n=a.assets.find(l=>l.id===Number(s.dataset.assetId));n&&k(n)})}),m("[data-stock-link]",o)?.addEventListener("click",()=>et("stocks")),x("[data-rx-key]",o).forEach(s=>{s.addEventListener("click",()=>N(s.dataset.rxKey))}),x("[data-rx-filter]",o).forEach(s=>s.addEventListener("change",()=>{U[s.dataset.rxFilter]=s.value,h()})),x("[data-rx-sort]",o).forEach(s=>s.addEventListener("click",()=>{C=dt(C,s.dataset.rxSort),h()})),m("[data-rx-sort-select]",o)?.addEventListener("change",s=>{let[n,l]=s.target.value.split(":");C=n?{key:n,dir:l}:{key:null,dir:"asc"},h()}),x("[data-check-idx]",o).forEach(s=>{s.addEventListener("change",()=>{let n=e.asset_checklist,l=(e.asset_checklist||[]).map((c,r)=>r===Number(s.dataset.checkIdx)?{...c,done:s.checked}:c);e.asset_checklist=l,s.closest(".check-row")?.querySelector("b")?.classList.toggle("check-done",s.checked),S("/api/settings/asset_checklist","PUT",{value:l},{silent:!0}).catch(c=>{e.asset_checklist=n,s.checked=!s.checked,s.closest(".check-row")?.querySelector("b")?.classList.toggle("check-done",s.checked),T("\uCCB4\uD06C\uB9AC\uC2A4\uD2B8 \uC800\uC7A5 \uC2E4\uD328: "+P(c))})})})},k=s=>{let n=!s;B({title:n?"\uACC4\uC88C \uCD94\uAC00":"\uACC4\uC88C \uC218\uC815",bodyHtml:`
        <label class="field"><span>\uACC4\uC88C\uBA85</span>
          <input id="as-name" type="text" value="${d(s?.name||"")}"></label>
        <div class="field-row">
          <label class="field"><span>\uC885\uB958</span><select id="as-kind">
            ${Lt.map(l=>`<option ${s?.kind===l?"selected":""}>${l}</option>`).join("")}
          </select></label>
          <label class="field"><span>\uC794\uC561 (\uC6D0)</span>
            <input id="as-balance" type="number" inputmode="numeric" min="0" value="${s?.balance??""}"></label>
        </div>
        <div class="field-row">
          <label class="field"><span>\uC6D4 \uB0A9\uC785\uC561 (\uC6D0)</span>
            <input id="as-monthly" type="number" inputmode="numeric" min="0" value="${s?.monthly??""}"></label>
          <label class="field"><span>\uC794\uC561 \uAE30\uC900\uC77C</span>
            <input id="as-base" type="date" value="${d(s?.base_date||a.today)}"></label>
          <label class="field"><span>\uB9CC\uAE30\uC77C</span>
            <input id="as-maturity" type="date" value="${d(s?.maturity||"")}"></label>
        </div>
        <label class="field"><span>\uBA54\uBAA8</span>
          <input id="as-memo" type="text" value="${d(s?.memo||"")}"></label>`,onSave:async()=>{let l={name:m("#as-name").value.trim(),kind:m("#as-kind").value,balance:m("#as-balance").value===""?0:Number(m("#as-balance").value),monthly:m("#as-monthly").value===""?0:Number(m("#as-monthly").value),base_date:m("#as-base").value||a.today,maturity:m("#as-maturity").value||null,memo:m("#as-memo").value.trim()||null,sort:s?.sort??99};if(!l.name)throw new Error("\uACC4\uC88C\uBA85\uC744 \uC785\uB825\uD574\uC8FC\uC138\uC694.");if(n){let c={id:-Date.now(),...l,est_balance:l.balance,maturity_est:null};a.assets.push(c),h(),S("/api/assets","POST",l,{silent:!0}).then(()=>D()).catch(r=>{a.assets=a.assets.filter(w=>w!==c),h(),T("\uACC4\uC88C \uC800\uC7A5 \uC2E4\uD328: "+P(r))})}else{let c={...s};Object.assign(s,l,{est_balance:l.balance}),h(),S(`/api/assets/${s.id}`,"PUT",{...l,...s.version!=null?{expected_version:s.version}:{}},{silent:!0}).then(()=>D()).catch(r=>{Object.assign(s,c),h(),T("\uACC4\uC88C \uC800\uC7A5 \uC2E4\uD328: "+P(r))})}},onDelete:n?null:async()=>{let l=a.assets.findIndex(r=>r.id===s.id),c=l>=0?a.assets.splice(l,1)[0]:s;h(),S(`/api/assets/${s.id}`,"DELETE",null,{silent:!0}).then(()=>D()).catch(r=>{l>=0&&a.assets.splice(l,0,c),h(),T("\uACC4\uC88C \uC0AD\uC81C \uC2E4\uD328: "+P(r))})},deleteLabel:s?.name})},N=s=>{let n=(e.asset_prescriptions||{})[s]||{},l=a.holdings.find(c=>c.ticker===s||c.name===s);B({title:`\uCC98\uBC29 \uC218\uC815 \xB7 ${l?.name||s}`,bodyHtml:`
        <label class="field"><span>\uCC98\uBC29</span>
          <input id="rx-action" type="text" value="${d(n.action||"")}"></label>
        <label class="field"><span>\uBA54\uBAA8</span>
          <textarea id="rx-memo" rows="3">${d(n.memo||"")}</textarea></label>`,onSave:async()=>{let c={...e.asset_prescriptions||{},[s]:{action:m("#rx-action").value.trim(),memo:m("#rx-memo").value.trim()}},r=e.asset_prescriptions;e.asset_prescriptions=c,h(),S("/api/settings/asset_prescriptions","PUT",{value:c},{silent:!0}).catch(w=>{e.asset_prescriptions=r,h(),T("\uCC98\uBC29 \uC800\uC7A5 \uC2E4\uD328: "+P(w))})}})},E=()=>{let s=(n,l,c,r="any")=>`<label class="field"><span>${l}</span>
        <input id="${n}" type="number" inputmode="decimal" step="${r}" value="${c??""}"></label>`;B({title:"\uBAA9\uD45C \xB7 \uAC00\uC815\uAC12 \uC218\uC815",bodyHtml:`
        <label class="field"><span>\uBAA9\uD45C \uC774\uB984</span>
          <input id="ag-name" type="text" value="${d(e.asset_goal_name||"")}"></label>
        <div class="field-row">
          ${s("ag-amount","\uBAA9\uD45C\uC561 (\uC6D0)",e.asset_goal_amount)}
          <label class="field"><span>\uBAA9\uD45C\uC77C</span>
            <input id="ag-date" type="date" value="${d(e.asset_goal_date||"")}"></label>
        </div>
        <div class="field-row">
          ${s("ag-salary","\uC6D4\uAE09 (\uC6D0)",e.asset_salary)}
          ${s("ag-fixed","\uACE0\uC815\uC9C0\uCD9C (\uC6D0)",e.asset_fixed_cost)}
        </div>
        <div class="field-row">
          ${s("ag-isa-sp","ISA S&P500 \uC6D4 \uC801\uB9BD (\uC6D0)",e.asset_isa_sp500_monthly)}
          ${s("ag-isa-world","ISA \uD1A0\uD0C8\uC6D4\uB4DC \uC6D4 \uC801\uB9BD (\uC6D0)",e.asset_isa_world_monthly)}
        </div>
        <div class="field-row">
          ${s("ag-months","\uC2DC\uBBAC\uB808\uC774\uC158 \uAC1C\uC6D4",e.asset_sim_months,"1")}
          ${s("ag-ret","\uC8FC\uC2DD \uC5F0\uC218\uC775\uB960 (%)",(e.asset_sim_stock_return??0)*100)}
        </div>
        <div class="field-row">
          ${s("ag-future-amt","\uBBF8\uB798\uC801\uAE08 \uB9CC\uAE30 \uC218\uB839\uC561 (\uC6D0)",e.asset_future_maturity_amount)}
          ${s("ag-free-rate","\uC790\uC720\uC801\uAE08 \uC138\uD6C4 \uAE08\uB9AC (%)",(e.asset_free_rate_after_tax??0)*100)}
          ${s("ag-cheong-rate","\uCCAD\uC57D \uAE08\uB9AC (%)",(e.asset_cheongyak_rate??0)*100)}
        </div>
        <p class="muted" style="font-size:13px">\uC804\uBD80 DB(settings)\uC5D0 \uC800\uC7A5\uB418\uACE0 \uBCC0\uACBD \uAE30\uB85D\uC5D0 \uB0A8\uC2B5\uB2C8\uB2E4.</p>`,onSave:async()=>{let n=r=>Number(m("#"+r).value),l={asset_goal_name:m("#ag-name").value.trim()||e.asset_goal_name,asset_goal_amount:n("ag-amount"),asset_goal_date:m("#ag-date").value||e.asset_goal_date,asset_salary:n("ag-salary"),asset_fixed_cost:n("ag-fixed"),asset_isa_sp500_monthly:n("ag-isa-sp"),asset_isa_world_monthly:n("ag-isa-world"),asset_sim_months:Math.max(1,Math.round(n("ag-months"))),asset_sim_stock_return:n("ag-ret")/100,asset_future_maturity_amount:n("ag-future-amt"),asset_free_rate_after_tax:n("ag-free-rate")/100,asset_cheongyak_rate:n("ag-cheong-rate")/100};if(Object.values(l).some(r=>typeof r=="number"&&!Number.isFinite(r)))throw new Error("\uC22B\uC790 \uD56D\uBAA9\uC744 \uD655\uC778\uD574\uC8FC\uC138\uC694.");let c={};for(let r of Object.keys(l))c[r]=e[r];Object.assign(e,l),h(),S("/api/settings","PUT",l,{silent:!0}).then(()=>{lt(),D()}).catch(r=>{Object.assign(e,c),h(),T("\uAC00\uC815\uAC12 \uC800\uC7A5 \uC2E4\uD328: "+P(r))})}})};h()}export{At as filterTrend,Pt as fullMonthsBetween,D as renderAssets,Tt as simulateAssets,Ht as trendChange};
