import"./chunk-6DHFEWGX.js";function h(n,o){return n.toLocaleLowerCase(o).replace(/\u0307/g,"")}function F(n,o,l="en"){let _=new Intl.Locale(l).language,i=h(o,_).trim();if(!i)return n;let a=new WeakMap;return n.filter(e=>{let r=0;h(e.label,_).includes(i)&&(r+=10);for(let c of e.tags)h(c,_).includes(i)&&(r+=1);return r>0&&(a.set(e,r),!0)}).sort((e,r)=>(a.get(r)??0)-(a.get(e)??0))}var y={ar:()=>import("./ar-DPJDxCQI-YS3R75WE.js"),de:()=>import("./de-CakHBokE-MTY4RMVD.js"),en:()=>import("./en-BGdzE27X-PU7D7EA4.js"),es:()=>import("./es-VeBX6MEG-Y4Z3FPRD.js"),fa:()=>import("./fa-Dt7EYtKf-ZAOEUVCL.js"),fr:()=>import("./fr-DUhhjxrJ-QAJCL5G3.js"),he:()=>import("./he-BShJg1dK-ZPTDVBLJ.js"),hr:()=>import("./hr-BXtyqmwg-YBU6FTOI.js"),is:()=>import("./is-2Fb-0w_j-2OZQK3LL.js"),it:()=>import("./it-CiZtVb3Y-2SP73LJS.js"),ja:()=>import("./ja-CsxD3kEL-CWUY4B4E.js"),ko:()=>import("./ko-It6g03Cy-YJPVYJXJ.js"),nb:()=>import("./nb-CLao87La-4WQBSNWM.js"),nl:()=>import("./nl-JQSo8dht-QEPGE6B4.js"),pl:()=>import("./pl-DEMBgHEP-X6QMW774.js"),pt:()=>import("./pt-CBCdYAax-ZVPSS2HW.js"),ru:()=>import("./ru-BQk_9Q-L-F5N4YWTK.js"),sk:()=>import("./sk-kgB2DtDL-MZMIAKIR.js"),tr:()=>import("./tr-DkcSXX8f-YX66IQW5.js"),uk:()=>import("./uk-Bib-e6bV-KFCLWK5I.js"),uz:()=>import("./uz-B2jaKhJb-IIRL5QPX.js"),vi:()=>import("./vi-V_GFRxE8-SMVZRKV7.js"),zh:()=>import("./zh-jglyCmjs-MGDEJWXM.js"),"zh-hant":()=>import("./zh-hant-2ZrAkFnC-OQNM37JI.js")},v={no:"nb","zh-tw":"zh-hant"},d=new Map;function x(n){return{light:n(0),"medium-light":n(1),medium:n(2),"medium-dark":n(3),dark:n(4)}}function O(n){let[o,l,_,...i]=n.split(`
`),a="0,1,3,4,5,6,7,8,9".split(",").map(Number),e=`\u{1F600}	0	1		
\u{1F603}	0	0.6		
\u{1F604}	0	0.6		
\u{1F601}	0	0.6		
\u{1F606}	0	0.6		
\u{1F605}	0	0.6		
\u{1F923}	0	3		
\u{1F602}	0	0.6		
\u{1F642}	0	1		
\u{1F643}	0	1		
\u{1FAE0}	0	14		
\u{1F609}	0	0.6		
\u{1F60A}	0	0.6		
\u{1F607}	0	1		
\u{1F970}	0	11		
\u{1F60D}	0	0.6		
\u{1F929}	0	5		
\u{1F618}	0	0.6		
\u{1F617}	0	1		
\u263A\uFE0F	0	0.6		
\u{1F61A}	0	0.6		
\u{1F619}	0	1		
\u{1F972}	0	13		
\u{1F60B}	0	0.6		
\u{1F61B}	0	1		
\u{1F61C}	0	0.6		
\u{1F92A}	0	5		
\u{1F61D}	0	0.6		
\u{1F911}	0	1		
\u{1F917}	0	1		
\u{1F92D}	0	5		
\u{1FAE2}	0	14		
\u{1FAE3}	0	14		
\u{1F92B}	0	5		
\u{1F914}	0	1		
\u{1FAE1}	0	14		
\u{1F910}	0	1		
\u{1F928}	0	5		
\u{1F610}\uFE0F	0	0.7		
\u{1F611}	0	1		
\u{1F636}	0	1		
\u{1FAE5}	0	14		
\u{1F636}\u200D\u{1F32B}\uFE0F	0	13.1		
\u{1F60F}	0	0.6		
\u{1F612}	0	0.6		
\u{1F644}	0	1		
\u{1F62C}	0	1		
\u{1F62E}\u200D\u{1F4A8}	0	13.1		
\u{1F925}	0	3		
\u{1FAE8}	0	15		
\u{1F642}\u200D\u2194\uFE0F	0	15.1		
\u{1F642}\u200D\u2195\uFE0F	0	15.1		
\u{1F60C}	0	0.6		
\u{1F614}	0	0.6		
\u{1F62A}	0	0.6		
\u{1F924}	0	3		
\u{1F634}	0	1		
\u{1FAE9}	0	16		
\u{1F637}	0	0.6		
\u{1F912}	0	1		
\u{1F915}	0	1		
\u{1F922}	0	3		
\u{1F92E}	0	5		
\u{1F927}	0	3		
\u{1F975}	0	11		
\u{1F976}	0	11		
\u{1F974}	0	11		
\u{1F635}	0	0.6		
\u{1F635}\u200D\u{1F4AB}	0	13.1		
\u{1F92F}	0	5		
\u{1F920}	0	3		
\u{1F973}	0	11		
\u{1F978}	0	13		
\u{1F60E}	0	1		
\u{1F913}	0	1		
\u{1F9D0}	0	5		
\u{1F615}	0	1		
\u{1FAE4}	0	14		
\u{1F61F}	0	1		
\u{1F641}	0	1		
\u2639\uFE0F	0	0.7		
\u{1F62E}	0	1		
\u{1F62F}	0	1		
\u{1F632}	0	0.6		
\u{1F633}	0	0.6		
\u{1F97A}	0	11		
\u{1F979}	0	14		
\u{1F626}	0	1		
\u{1F627}	0	1		
\u{1F628}	0	0.6		
\u{1F630}	0	0.6		
\u{1F625}	0	0.6		
\u{1F622}	0	0.6		
\u{1F62D}	0	0.6		
\u{1F631}	0	0.6		
\u{1F616}	0	0.6		
\u{1F623}	0	0.6		
\u{1F61E}	0	0.6		
\u{1F613}	0	0.6		
\u{1F629}	0	0.6		
\u{1F62B}	0	0.6		
\u{1F971}	0	12		
\u{1F624}	0	0.6		
\u{1F621}	0	0.6		
\u{1F620}	0	0.6		
\u{1F92C}	0	5		
\u{1F608}	0	1		
\u{1F47F}	0	0.6		
\u{1F480}	0	0.6		
\u2620\uFE0F	0	1		
\u{1F4A9}	0	0.6		
\u{1F921}	0	3		
\u{1F479}	0	0.6		
\u{1F47A}	0	0.6		
\u{1F47B}	0	0.6		
\u{1F47D}\uFE0F	0	0.6		
\u{1F47E}	0	0.6		
\u{1F916}	0	1		
\u{1F63A}	0	0.6		
\u{1F638}	0	0.6		
\u{1F639}	0	0.6		
\u{1F63B}	0	0.6		
\u{1F63C}	0	0.6		
\u{1F63D}	0	0.6		
\u{1F640}	0	0.6		
\u{1F63F}	0	0.6		
\u{1F63E}	0	0.6		
\u{1F648}	0	0.6		
\u{1F649}	0	0.6		
\u{1F64A}	0	0.6		
\u{1F48C}	0	0.6		
\u{1F498}	0	0.6		
\u{1F49D}	0	0.6		
\u{1F496}	0	0.6		
\u{1F497}	0	0.6		
\u{1F493}	0	0.6		
\u{1F49E}	0	0.6		
\u{1F495}	0	0.6		
\u{1F49F}	0	0.6		
\u2763\uFE0F	0	1		
\u{1F494}	0	0.6		
\u2764\uFE0F\u200D\u{1F525}	0	13.1		
\u2764\uFE0F\u200D\u{1FA79}	0	13.1		
\u2764\uFE0F	0	0.6		
\u{1FA77}	0	15		
\u{1F9E1}	0	5		
\u{1F49B}	0	0.6		
\u{1F49A}	0	0.6		
\u{1F499}	0	0.6		
\u{1FA75}	0	15		
\u{1F49C}	0	0.6		
\u{1F90E}	0	12		
\u{1F5A4}	0	3		
\u{1FA76}	0	15		
\u{1F90D}	0	12		
\u{1F48B}	0	0.6		
\u{1F4AF}	0	0.6		
\u{1F4A2}	0	0.6		
\u{1F4A5}	0	0.6		
\u{1F4AB}	0	0.6		
\u{1F4A6}	0	0.6		
\u{1F4A8}	0	0.6		
\u{1F573}\uFE0F	0	0.7		
\u{1F4AC}	0	0.6		
\u{1F441}\uFE0F\u200D\u{1F5E8}\uFE0F	0	2		
\u{1F5E8}\uFE0F	0	2		
\u{1F5EF}\uFE0F	0	0.7		
\u{1F4AD}	0	1		
\u{1F4A4}	0	0.6		
\u{1F44B}	1	0.6		\u{1F44B}|
\u{1F91A}	1	3		\u{1F91A}|
\u{1F590}\uFE0F	1	0.7		\u{1F590}|
\u270B\uFE0F	1	0.6		\u270B|
\u{1F596}	1	1		\u{1F596}|
\u{1FAF1}	1	14		\u{1FAF1}|
\u{1FAF2}	1	14		\u{1FAF2}|
\u{1FAF3}	1	14		\u{1FAF3}|
\u{1FAF4}	1	14		\u{1FAF4}|
\u{1FAF7}	1	15		\u{1FAF7}|
\u{1FAF8}	1	15		\u{1FAF8}|
\u{1F44C}	1	0.6		\u{1F44C}|
\u{1F90C}	1	13		\u{1F90C}|
\u{1F90F}	1	12		\u{1F90F}|
\u270C\uFE0F	1	0.6		\u270C|
\u{1F91E}	1	3		\u{1F91E}|
\u{1FAF0}	1	14		\u{1FAF0}|
\u{1F91F}	1	5		\u{1F91F}|
\u{1F918}	1	1		\u{1F918}|
\u{1F919}	1	3		\u{1F919}|
\u{1F448}\uFE0F	1	0.6		\u{1F448}|
\u{1F449}\uFE0F	1	0.6		\u{1F449}|
\u{1F446}\uFE0F	1	0.6		\u{1F446}|
\u{1F595}	1	1		\u{1F595}|
\u{1F447}\uFE0F	1	0.6		\u{1F447}|
\u261D\uFE0F	1	0.6		\u261D|
\u{1FAF5}	1	14		\u{1FAF5}|
\u{1F44D}\uFE0F	1	0.6		\u{1F44D}|
\u{1F44E}\uFE0F	1	0.6		\u{1F44E}|
\u270A\uFE0F	1	0.6		\u270A|
\u{1F44A}	1	0.6		\u{1F44A}|
\u{1F91B}	1	3		\u{1F91B}|
\u{1F91C}	1	3		\u{1F91C}|
\u{1F44F}	1	0.6		\u{1F44F}|
\u{1F64C}	1	0.6		\u{1F64C}|
\u{1FAF6}	1	14		\u{1FAF6}|
\u{1F450}	1	0.6		\u{1F450}|
\u{1F932}	1	5		\u{1F932}|
\u{1F91D}	1	3		\u{1F91D}|
\u{1F64F}	1	0.6		\u{1F64F}|
\u270D\uFE0F	1	0.7		\u270D|
\u{1F485}	1	0.6		\u{1F485}|
\u{1F933}	1	3		\u{1F933}|
\u{1F4AA}	1	0.6		\u{1F4AA}|
\u{1F9BE}	1	12		
\u{1F9BF}	1	12		
\u{1F9B5}	1	11		\u{1F9B5}|
\u{1F9B6}	1	11		\u{1F9B6}|
\u{1F442}\uFE0F	1	0.6		\u{1F442}|
\u{1F9BB}	1	12		\u{1F9BB}|
\u{1F443}	1	0.6		\u{1F443}|
\u{1F9E0}	1	5		
\u{1FAC0}	1	13		
\u{1FAC1}	1	13		
\u{1F9B7}	1	11		
\u{1F9B4}	1	11		
\u{1F440}	1	0.6		
\u{1F441}\uFE0F	1	0.7		
\u{1F445}	1	0.6		
\u{1F444}	1	0.6		
\u{1FAE6}	1	14		
\u{1F476}	1	0.6		\u{1F476}|
\u{1F9D2}	1	5		\u{1F9D2}|
\u{1F466}	1	0.6		\u{1F466}|
\u{1F467}	1	0.6		\u{1F467}|
\u{1F9D1}	1	5		\u{1F9D1}|
\u{1F471}	1	0.6		\u{1F471}|
\u{1F468}	1	0.6		\u{1F468}|
\u{1F9D4}	1	5		\u{1F9D4}|
\u{1F9D4}\u200D\u2642\uFE0F	1	13.1		\u{1F9D4}|\u200D\u2642\uFE0F
\u{1F9D4}\u200D\u2640\uFE0F	1	13.1		\u{1F9D4}|\u200D\u2640\uFE0F
\u{1F468}\u200D\u{1F9B0}	1	11		\u{1F468}|\u200D\u{1F9B0}
\u{1F468}\u200D\u{1F9B1}	1	11		\u{1F468}|\u200D\u{1F9B1}
\u{1F468}\u200D\u{1F9B3}	1	11		\u{1F468}|\u200D\u{1F9B3}
\u{1F468}\u200D\u{1F9B2}	1	11		\u{1F468}|\u200D\u{1F9B2}
\u{1F469}	1	0.6		\u{1F469}|
\u{1F469}\u200D\u{1F9B0}	1	11		\u{1F469}|\u200D\u{1F9B0}
\u{1F9D1}\u200D\u{1F9B0}	1	12.1		\u{1F9D1}|\u200D\u{1F9B0}
\u{1F469}\u200D\u{1F9B1}	1	11		\u{1F469}|\u200D\u{1F9B1}
\u{1F9D1}\u200D\u{1F9B1}	1	12.1		\u{1F9D1}|\u200D\u{1F9B1}
\u{1F469}\u200D\u{1F9B3}	1	11		\u{1F469}|\u200D\u{1F9B3}
\u{1F9D1}\u200D\u{1F9B3}	1	12.1		\u{1F9D1}|\u200D\u{1F9B3}
\u{1F469}\u200D\u{1F9B2}	1	11		\u{1F469}|\u200D\u{1F9B2}
\u{1F9D1}\u200D\u{1F9B2}	1	12.1		\u{1F9D1}|\u200D\u{1F9B2}
\u{1F471}\u200D\u2640\uFE0F	1	4		\u{1F471}|\u200D\u2640\uFE0F
\u{1F471}\u200D\u2642\uFE0F	1	4		\u{1F471}|\u200D\u2642\uFE0F
\u{1F9D3}	1	5		\u{1F9D3}|
\u{1F474}	1	0.6		\u{1F474}|
\u{1F475}	1	0.6		\u{1F475}|
\u{1F64D}	1	0.6		\u{1F64D}|
\u{1F64D}\u200D\u2642\uFE0F	1	4		\u{1F64D}|\u200D\u2642\uFE0F
\u{1F64D}\u200D\u2640\uFE0F	1	4		\u{1F64D}|\u200D\u2640\uFE0F
\u{1F64E}	1	0.6		\u{1F64E}|
\u{1F64E}\u200D\u2642\uFE0F	1	4		\u{1F64E}|\u200D\u2642\uFE0F
\u{1F64E}\u200D\u2640\uFE0F	1	4		\u{1F64E}|\u200D\u2640\uFE0F
\u{1F645}	1	0.6		\u{1F645}|
\u{1F645}\u200D\u2642\uFE0F	1	4		\u{1F645}|\u200D\u2642\uFE0F
\u{1F645}\u200D\u2640\uFE0F	1	4		\u{1F645}|\u200D\u2640\uFE0F
\u{1F646}	1	0.6		\u{1F646}|
\u{1F646}\u200D\u2642\uFE0F	1	4		\u{1F646}|\u200D\u2642\uFE0F
\u{1F646}\u200D\u2640\uFE0F	1	4		\u{1F646}|\u200D\u2640\uFE0F
\u{1F481}	1	0.6		\u{1F481}|
\u{1F481}\u200D\u2642\uFE0F	1	4		\u{1F481}|\u200D\u2642\uFE0F
\u{1F481}\u200D\u2640\uFE0F	1	4		\u{1F481}|\u200D\u2640\uFE0F
\u{1F64B}	1	0.6		\u{1F64B}|
\u{1F64B}\u200D\u2642\uFE0F	1	4		\u{1F64B}|\u200D\u2642\uFE0F
\u{1F64B}\u200D\u2640\uFE0F	1	4		\u{1F64B}|\u200D\u2640\uFE0F
\u{1F9CF}	1	12		\u{1F9CF}|
\u{1F9CF}\u200D\u2642\uFE0F	1	12		\u{1F9CF}|\u200D\u2642\uFE0F
\u{1F9CF}\u200D\u2640\uFE0F	1	12		\u{1F9CF}|\u200D\u2640\uFE0F
\u{1F647}	1	0.6		\u{1F647}|
\u{1F647}\u200D\u2642\uFE0F	1	4		\u{1F647}|\u200D\u2642\uFE0F
\u{1F647}\u200D\u2640\uFE0F	1	4		\u{1F647}|\u200D\u2640\uFE0F
\u{1F926}	1	3		\u{1F926}|
\u{1F926}\u200D\u2642\uFE0F	1	4		\u{1F926}|\u200D\u2642\uFE0F
\u{1F926}\u200D\u2640\uFE0F	1	4		\u{1F926}|\u200D\u2640\uFE0F
\u{1F937}	1	3		\u{1F937}|
\u{1F937}\u200D\u2642\uFE0F	1	4		\u{1F937}|\u200D\u2642\uFE0F
\u{1F937}\u200D\u2640\uFE0F	1	4		\u{1F937}|\u200D\u2640\uFE0F
\u{1F9D1}\u200D\u2695\uFE0F	1	12.1		\u{1F9D1}|\u200D\u2695\uFE0F
\u{1F468}\u200D\u2695\uFE0F	1	4		\u{1F468}|\u200D\u2695\uFE0F
\u{1F469}\u200D\u2695\uFE0F	1	4		\u{1F469}|\u200D\u2695\uFE0F
\u{1F9D1}\u200D\u{1F393}	1	12.1		\u{1F9D1}|\u200D\u{1F393}
\u{1F468}\u200D\u{1F393}	1	4		\u{1F468}|\u200D\u{1F393}
\u{1F469}\u200D\u{1F393}	1	4		\u{1F469}|\u200D\u{1F393}
\u{1F9D1}\u200D\u{1F3EB}	1	12.1		\u{1F9D1}|\u200D\u{1F3EB}
\u{1F468}\u200D\u{1F3EB}	1	4		\u{1F468}|\u200D\u{1F3EB}
\u{1F469}\u200D\u{1F3EB}	1	4		\u{1F469}|\u200D\u{1F3EB}
\u{1F9D1}\u200D\u2696\uFE0F	1	12.1		\u{1F9D1}|\u200D\u2696\uFE0F
\u{1F468}\u200D\u2696\uFE0F	1	4		\u{1F468}|\u200D\u2696\uFE0F
\u{1F469}\u200D\u2696\uFE0F	1	4		\u{1F469}|\u200D\u2696\uFE0F
\u{1F9D1}\u200D\u{1F33E}	1	12.1		\u{1F9D1}|\u200D\u{1F33E}
\u{1F468}\u200D\u{1F33E}	1	4		\u{1F468}|\u200D\u{1F33E}
\u{1F469}\u200D\u{1F33E}	1	4		\u{1F469}|\u200D\u{1F33E}
\u{1F9D1}\u200D\u{1F373}	1	12.1		\u{1F9D1}|\u200D\u{1F373}
\u{1F468}\u200D\u{1F373}	1	4		\u{1F468}|\u200D\u{1F373}
\u{1F469}\u200D\u{1F373}	1	4		\u{1F469}|\u200D\u{1F373}
\u{1F9D1}\u200D\u{1F527}	1	12.1		\u{1F9D1}|\u200D\u{1F527}
\u{1F468}\u200D\u{1F527}	1	4		\u{1F468}|\u200D\u{1F527}
\u{1F469}\u200D\u{1F527}	1	4		\u{1F469}|\u200D\u{1F527}
\u{1F9D1}\u200D\u{1F3ED}	1	12.1		\u{1F9D1}|\u200D\u{1F3ED}
\u{1F468}\u200D\u{1F3ED}	1	4		\u{1F468}|\u200D\u{1F3ED}
\u{1F469}\u200D\u{1F3ED}	1	4		\u{1F469}|\u200D\u{1F3ED}
\u{1F9D1}\u200D\u{1F4BC}	1	12.1		\u{1F9D1}|\u200D\u{1F4BC}
\u{1F468}\u200D\u{1F4BC}	1	4		\u{1F468}|\u200D\u{1F4BC}
\u{1F469}\u200D\u{1F4BC}	1	4		\u{1F469}|\u200D\u{1F4BC}
\u{1F9D1}\u200D\u{1F52C}	1	12.1		\u{1F9D1}|\u200D\u{1F52C}
\u{1F468}\u200D\u{1F52C}	1	4		\u{1F468}|\u200D\u{1F52C}
\u{1F469}\u200D\u{1F52C}	1	4		\u{1F469}|\u200D\u{1F52C}
\u{1F9D1}\u200D\u{1F4BB}	1	12.1		\u{1F9D1}|\u200D\u{1F4BB}
\u{1F468}\u200D\u{1F4BB}	1	4		\u{1F468}|\u200D\u{1F4BB}
\u{1F469}\u200D\u{1F4BB}	1	4		\u{1F469}|\u200D\u{1F4BB}
\u{1F9D1}\u200D\u{1F3A4}	1	12.1		\u{1F9D1}|\u200D\u{1F3A4}
\u{1F468}\u200D\u{1F3A4}	1	4		\u{1F468}|\u200D\u{1F3A4}
\u{1F469}\u200D\u{1F3A4}	1	4		\u{1F469}|\u200D\u{1F3A4}
\u{1F9D1}\u200D\u{1F3A8}	1	12.1		\u{1F9D1}|\u200D\u{1F3A8}
\u{1F468}\u200D\u{1F3A8}	1	4		\u{1F468}|\u200D\u{1F3A8}
\u{1F469}\u200D\u{1F3A8}	1	4		\u{1F469}|\u200D\u{1F3A8}
\u{1F9D1}\u200D\u2708\uFE0F	1	12.1		\u{1F9D1}|\u200D\u2708\uFE0F
\u{1F468}\u200D\u2708\uFE0F	1	4		\u{1F468}|\u200D\u2708\uFE0F
\u{1F469}\u200D\u2708\uFE0F	1	4		\u{1F469}|\u200D\u2708\uFE0F
\u{1F9D1}\u200D\u{1F680}	1	12.1		\u{1F9D1}|\u200D\u{1F680}
\u{1F468}\u200D\u{1F680}	1	4		\u{1F468}|\u200D\u{1F680}
\u{1F469}\u200D\u{1F680}	1	4		\u{1F469}|\u200D\u{1F680}
\u{1F9D1}\u200D\u{1F692}	1	12.1		\u{1F9D1}|\u200D\u{1F692}
\u{1F468}\u200D\u{1F692}	1	4		\u{1F468}|\u200D\u{1F692}
\u{1F469}\u200D\u{1F692}	1	4		\u{1F469}|\u200D\u{1F692}
\u{1F46E}	1	0.6		\u{1F46E}|
\u{1F46E}\u200D\u2642\uFE0F	1	4		\u{1F46E}|\u200D\u2642\uFE0F
\u{1F46E}\u200D\u2640\uFE0F	1	4		\u{1F46E}|\u200D\u2640\uFE0F
\u{1F575}\uFE0F	1	0.7		\u{1F575}|
\u{1F575}\uFE0F\u200D\u2642\uFE0F	1	4		\u{1F575}|\u200D\u2642\uFE0F
\u{1F575}\uFE0F\u200D\u2640\uFE0F	1	4		\u{1F575}|\u200D\u2640\uFE0F
\u{1F482}	1	0.6		\u{1F482}|
\u{1F482}\u200D\u2642\uFE0F	1	4		\u{1F482}|\u200D\u2642\uFE0F
\u{1F482}\u200D\u2640\uFE0F	1	4		\u{1F482}|\u200D\u2640\uFE0F
\u{1F977}	1	13		\u{1F977}|
\u{1F477}	1	0.6		\u{1F477}|
\u{1F477}\u200D\u2642\uFE0F	1	4		\u{1F477}|\u200D\u2642\uFE0F
\u{1F477}\u200D\u2640\uFE0F	1	4		\u{1F477}|\u200D\u2640\uFE0F
\u{1FAC5}	1	14		\u{1FAC5}|
\u{1F934}	1	3		\u{1F934}|
\u{1F478}	1	0.6		\u{1F478}|
\u{1F473}	1	0.6		\u{1F473}|
\u{1F473}\u200D\u2642\uFE0F	1	4		\u{1F473}|\u200D\u2642\uFE0F
\u{1F473}\u200D\u2640\uFE0F	1	4		\u{1F473}|\u200D\u2640\uFE0F
\u{1F472}	1	0.6		\u{1F472}|
\u{1F9D5}	1	5		\u{1F9D5}|
\u{1F935}	1	3		\u{1F935}|
\u{1F935}\u200D\u2642\uFE0F	1	13		\u{1F935}|\u200D\u2642\uFE0F
\u{1F935}\u200D\u2640\uFE0F	1	13		\u{1F935}|\u200D\u2640\uFE0F
\u{1F470}	1	0.6		\u{1F470}|
\u{1F470}\u200D\u2642\uFE0F	1	13		\u{1F470}|\u200D\u2642\uFE0F
\u{1F470}\u200D\u2640\uFE0F	1	13		\u{1F470}|\u200D\u2640\uFE0F
\u{1F930}	1	3		\u{1F930}|
\u{1FAC3}	1	14		\u{1FAC3}|
\u{1FAC4}	1	14		\u{1FAC4}|
\u{1F931}	1	5		\u{1F931}|
\u{1F469}\u200D\u{1F37C}	1	13		\u{1F469}|\u200D\u{1F37C}
\u{1F468}\u200D\u{1F37C}	1	13		\u{1F468}|\u200D\u{1F37C}
\u{1F9D1}\u200D\u{1F37C}	1	13		\u{1F9D1}|\u200D\u{1F37C}
\u{1F47C}	1	0.6		\u{1F47C}|
\u{1F385}	1	0.6		\u{1F385}|
\u{1F936}	1	3		\u{1F936}|
\u{1F9D1}\u200D\u{1F384}	1	13		\u{1F9D1}|\u200D\u{1F384}
\u{1F9B8}	1	11		\u{1F9B8}|
\u{1F9B8}\u200D\u2642\uFE0F	1	11		\u{1F9B8}|\u200D\u2642\uFE0F
\u{1F9B8}\u200D\u2640\uFE0F	1	11		\u{1F9B8}|\u200D\u2640\uFE0F
\u{1F9B9}	1	11		\u{1F9B9}|
\u{1F9B9}\u200D\u2642\uFE0F	1	11		\u{1F9B9}|\u200D\u2642\uFE0F
\u{1F9B9}\u200D\u2640\uFE0F	1	11		\u{1F9B9}|\u200D\u2640\uFE0F
\u{1F9D9}	1	5		\u{1F9D9}|
\u{1F9D9}\u200D\u2642\uFE0F	1	5		\u{1F9D9}|\u200D\u2642\uFE0F
\u{1F9D9}\u200D\u2640\uFE0F	1	5		\u{1F9D9}|\u200D\u2640\uFE0F
\u{1F9DA}	1	5		\u{1F9DA}|
\u{1F9DA}\u200D\u2642\uFE0F	1	5		\u{1F9DA}|\u200D\u2642\uFE0F
\u{1F9DA}\u200D\u2640\uFE0F	1	5		\u{1F9DA}|\u200D\u2640\uFE0F
\u{1F9DB}	1	5		\u{1F9DB}|
\u{1F9DB}\u200D\u2642\uFE0F	1	5		\u{1F9DB}|\u200D\u2642\uFE0F
\u{1F9DB}\u200D\u2640\uFE0F	1	5		\u{1F9DB}|\u200D\u2640\uFE0F
\u{1F9DC}	1	5		\u{1F9DC}|
\u{1F9DC}\u200D\u2642\uFE0F	1	5		\u{1F9DC}|\u200D\u2642\uFE0F
\u{1F9DC}\u200D\u2640\uFE0F	1	5		\u{1F9DC}|\u200D\u2640\uFE0F
\u{1F9DD}	1	5		\u{1F9DD}|
\u{1F9DD}\u200D\u2642\uFE0F	1	5		\u{1F9DD}|\u200D\u2642\uFE0F
\u{1F9DD}\u200D\u2640\uFE0F	1	5		\u{1F9DD}|\u200D\u2640\uFE0F
\u{1F9DE}	1	5		
\u{1F9DE}\u200D\u2642\uFE0F	1	5		
\u{1F9DE}\u200D\u2640\uFE0F	1	5		
\u{1F9DF}	1	5		
\u{1F9DF}\u200D\u2642\uFE0F	1	5		
\u{1F9DF}\u200D\u2640\uFE0F	1	5		
\u{1F9CC}	1	14		
\u{1F486}	1	0.6		\u{1F486}|
\u{1F486}\u200D\u2642\uFE0F	1	4		\u{1F486}|\u200D\u2642\uFE0F
\u{1F486}\u200D\u2640\uFE0F	1	4		\u{1F486}|\u200D\u2640\uFE0F
\u{1F487}	1	0.6		\u{1F487}|
\u{1F487}\u200D\u2642\uFE0F	1	4		\u{1F487}|\u200D\u2642\uFE0F
\u{1F487}\u200D\u2640\uFE0F	1	4		\u{1F487}|\u200D\u2640\uFE0F
\u{1F6B6}	1	0.6		\u{1F6B6}|
\u{1F6B6}\u200D\u2642\uFE0F	1	4		\u{1F6B6}|\u200D\u2642\uFE0F
\u{1F6B6}\u200D\u2640\uFE0F	1	4		\u{1F6B6}|\u200D\u2640\uFE0F
\u{1F6B6}\u200D\u27A1\uFE0F	1	15.1		\u{1F6B6}|\u200D\u27A1\uFE0F
\u{1F6B6}\u200D\u2640\uFE0F\u200D\u27A1\uFE0F	1	15.1		\u{1F6B6}|\u200D\u2640\uFE0F\u200D\u27A1\uFE0F
\u{1F6B6}\u200D\u2642\uFE0F\u200D\u27A1\uFE0F	1	15.1		\u{1F6B6}|\u200D\u2642\uFE0F\u200D\u27A1\uFE0F
\u{1F9CD}	1	12		\u{1F9CD}|
\u{1F9CD}\u200D\u2642\uFE0F	1	12		\u{1F9CD}|\u200D\u2642\uFE0F
\u{1F9CD}\u200D\u2640\uFE0F	1	12		\u{1F9CD}|\u200D\u2640\uFE0F
\u{1F9CE}	1	12		\u{1F9CE}|
\u{1F9CE}\u200D\u2642\uFE0F	1	12		\u{1F9CE}|\u200D\u2642\uFE0F
\u{1F9CE}\u200D\u2640\uFE0F	1	12		\u{1F9CE}|\u200D\u2640\uFE0F
\u{1F9CE}\u200D\u27A1\uFE0F	1	15.1		\u{1F9CE}|\u200D\u27A1\uFE0F
\u{1F9CE}\u200D\u2640\uFE0F\u200D\u27A1\uFE0F	1	15.1		\u{1F9CE}|\u200D\u2640\uFE0F\u200D\u27A1\uFE0F
\u{1F9CE}\u200D\u2642\uFE0F\u200D\u27A1\uFE0F	1	15.1		\u{1F9CE}|\u200D\u2642\uFE0F\u200D\u27A1\uFE0F
\u{1F9D1}\u200D\u{1F9AF}	1	12.1		\u{1F9D1}|\u200D\u{1F9AF}
\u{1F9D1}\u200D\u{1F9AF}\u200D\u27A1\uFE0F	1	15.1		\u{1F9D1}|\u200D\u{1F9AF}\u200D\u27A1\uFE0F
\u{1F468}\u200D\u{1F9AF}	1	12		\u{1F468}|\u200D\u{1F9AF}
\u{1F468}\u200D\u{1F9AF}\u200D\u27A1\uFE0F	1	15.1		\u{1F468}|\u200D\u{1F9AF}\u200D\u27A1\uFE0F
\u{1F469}\u200D\u{1F9AF}	1	12		\u{1F469}|\u200D\u{1F9AF}
\u{1F469}\u200D\u{1F9AF}\u200D\u27A1\uFE0F	1	15.1		\u{1F469}|\u200D\u{1F9AF}\u200D\u27A1\uFE0F
\u{1F9D1}\u200D\u{1F9BC}	1	12.1		\u{1F9D1}|\u200D\u{1F9BC}
\u{1F9D1}\u200D\u{1F9BC}\u200D\u27A1\uFE0F	1	15.1		\u{1F9D1}|\u200D\u{1F9BC}\u200D\u27A1\uFE0F
\u{1F468}\u200D\u{1F9BC}	1	12		\u{1F468}|\u200D\u{1F9BC}
\u{1F468}\u200D\u{1F9BC}\u200D\u27A1\uFE0F	1	15.1		\u{1F468}|\u200D\u{1F9BC}\u200D\u27A1\uFE0F
\u{1F469}\u200D\u{1F9BC}	1	12		\u{1F469}|\u200D\u{1F9BC}
\u{1F469}\u200D\u{1F9BC}\u200D\u27A1\uFE0F	1	15.1		\u{1F469}|\u200D\u{1F9BC}\u200D\u27A1\uFE0F
\u{1F9D1}\u200D\u{1F9BD}	1	12.1		\u{1F9D1}|\u200D\u{1F9BD}
\u{1F9D1}\u200D\u{1F9BD}\u200D\u27A1\uFE0F	1	15.1		\u{1F9D1}|\u200D\u{1F9BD}\u200D\u27A1\uFE0F
\u{1F468}\u200D\u{1F9BD}	1	12		\u{1F468}|\u200D\u{1F9BD}
\u{1F468}\u200D\u{1F9BD}\u200D\u27A1\uFE0F	1	15.1		\u{1F468}|\u200D\u{1F9BD}\u200D\u27A1\uFE0F
\u{1F469}\u200D\u{1F9BD}	1	12		\u{1F469}|\u200D\u{1F9BD}
\u{1F469}\u200D\u{1F9BD}\u200D\u27A1\uFE0F	1	15.1		\u{1F469}|\u200D\u{1F9BD}\u200D\u27A1\uFE0F
\u{1F3C3}	1	0.6		\u{1F3C3}|
\u{1F3C3}\u200D\u2642\uFE0F	1	4		\u{1F3C3}|\u200D\u2642\uFE0F
\u{1F3C3}\u200D\u2640\uFE0F	1	4		\u{1F3C3}|\u200D\u2640\uFE0F
\u{1F3C3}\u200D\u27A1\uFE0F	1	15.1		\u{1F3C3}|\u200D\u27A1\uFE0F
\u{1F3C3}\u200D\u2640\uFE0F\u200D\u27A1\uFE0F	1	15.1		\u{1F3C3}|\u200D\u2640\uFE0F\u200D\u27A1\uFE0F
\u{1F3C3}\u200D\u2642\uFE0F\u200D\u27A1\uFE0F	1	15.1		\u{1F3C3}|\u200D\u2642\uFE0F\u200D\u27A1\uFE0F
\u{1F483}	1	0.6		\u{1F483}|
\u{1F57A}	1	3		\u{1F57A}|
\u{1F574}\uFE0F	1	0.7		\u{1F574}|
\u{1F46F}	1	0.6		
\u{1F46F}\u200D\u2642\uFE0F	1	4		
\u{1F46F}\u200D\u2640\uFE0F	1	4		
\u{1F9D6}	1	5		\u{1F9D6}|
\u{1F9D6}\u200D\u2642\uFE0F	1	5		\u{1F9D6}|\u200D\u2642\uFE0F
\u{1F9D6}\u200D\u2640\uFE0F	1	5		\u{1F9D6}|\u200D\u2640\uFE0F
\u{1F9D7}	1	5		\u{1F9D7}|
\u{1F9D7}\u200D\u2642\uFE0F	1	5		\u{1F9D7}|\u200D\u2642\uFE0F
\u{1F9D7}\u200D\u2640\uFE0F	1	5		\u{1F9D7}|\u200D\u2640\uFE0F
\u{1F93A}	1	3		
\u{1F3C7}	1	1		\u{1F3C7}|
\u26F7\uFE0F	1	0.7		
\u{1F3C2}\uFE0F	1	0.6		\u{1F3C2}|
\u{1F3CC}\uFE0F	1	0.7		\u{1F3CC}|
\u{1F3CC}\uFE0F\u200D\u2642\uFE0F	1	4		\u{1F3CC}|\u200D\u2642\uFE0F
\u{1F3CC}\uFE0F\u200D\u2640\uFE0F	1	4		\u{1F3CC}|\u200D\u2640\uFE0F
\u{1F3C4}\uFE0F	1	0.6		\u{1F3C4}|
\u{1F3C4}\u200D\u2642\uFE0F	1	4		\u{1F3C4}|\u200D\u2642\uFE0F
\u{1F3C4}\u200D\u2640\uFE0F	1	4		\u{1F3C4}|\u200D\u2640\uFE0F
\u{1F6A3}	1	1		\u{1F6A3}|
\u{1F6A3}\u200D\u2642\uFE0F	1	4		\u{1F6A3}|\u200D\u2642\uFE0F
\u{1F6A3}\u200D\u2640\uFE0F	1	4		\u{1F6A3}|\u200D\u2640\uFE0F
\u{1F3CA}\uFE0F	1	0.6		\u{1F3CA}|
\u{1F3CA}\u200D\u2642\uFE0F	1	4		\u{1F3CA}|\u200D\u2642\uFE0F
\u{1F3CA}\u200D\u2640\uFE0F	1	4		\u{1F3CA}|\u200D\u2640\uFE0F
\u26F9\uFE0F	1	0.7		\u26F9|
\u26F9\uFE0F\u200D\u2642\uFE0F	1	4		\u26F9|\u200D\u2642\uFE0F
\u26F9\uFE0F\u200D\u2640\uFE0F	1	4		\u26F9|\u200D\u2640\uFE0F
\u{1F3CB}\uFE0F	1	0.7		\u{1F3CB}|
\u{1F3CB}\uFE0F\u200D\u2642\uFE0F	1	4		\u{1F3CB}|\u200D\u2642\uFE0F
\u{1F3CB}\uFE0F\u200D\u2640\uFE0F	1	4		\u{1F3CB}|\u200D\u2640\uFE0F
\u{1F6B4}	1	1		\u{1F6B4}|
\u{1F6B4}\u200D\u2642\uFE0F	1	4		\u{1F6B4}|\u200D\u2642\uFE0F
\u{1F6B4}\u200D\u2640\uFE0F	1	4		\u{1F6B4}|\u200D\u2640\uFE0F
\u{1F6B5}	1	1		\u{1F6B5}|
\u{1F6B5}\u200D\u2642\uFE0F	1	4		\u{1F6B5}|\u200D\u2642\uFE0F
\u{1F6B5}\u200D\u2640\uFE0F	1	4		\u{1F6B5}|\u200D\u2640\uFE0F
\u{1F938}	1	3		\u{1F938}|
\u{1F938}\u200D\u2642\uFE0F	1	4		\u{1F938}|\u200D\u2642\uFE0F
\u{1F938}\u200D\u2640\uFE0F	1	4		\u{1F938}|\u200D\u2640\uFE0F
\u{1F93C}	1	3		
\u{1F93C}\u200D\u2642\uFE0F	1	4		
\u{1F93C}\u200D\u2640\uFE0F	1	4		
\u{1F93D}	1	3		\u{1F93D}|
\u{1F93D}\u200D\u2642\uFE0F	1	4		\u{1F93D}|\u200D\u2642\uFE0F
\u{1F93D}\u200D\u2640\uFE0F	1	4		\u{1F93D}|\u200D\u2640\uFE0F
\u{1F93E}	1	3		\u{1F93E}|
\u{1F93E}\u200D\u2642\uFE0F	1	4		\u{1F93E}|\u200D\u2642\uFE0F
\u{1F93E}\u200D\u2640\uFE0F	1	4		\u{1F93E}|\u200D\u2640\uFE0F
\u{1F939}	1	3		\u{1F939}|
\u{1F939}\u200D\u2642\uFE0F	1	4		\u{1F939}|\u200D\u2642\uFE0F
\u{1F939}\u200D\u2640\uFE0F	1	4		\u{1F939}|\u200D\u2640\uFE0F
\u{1F9D8}	1	5		\u{1F9D8}|
\u{1F9D8}\u200D\u2642\uFE0F	1	5		\u{1F9D8}|\u200D\u2642\uFE0F
\u{1F9D8}\u200D\u2640\uFE0F	1	5		\u{1F9D8}|\u200D\u2640\uFE0F
\u{1F6C0}	1	0.6		\u{1F6C0}|
\u{1F6CC}	1	1		\u{1F6CC}|
\u{1F9D1}\u200D\u{1F91D}\u200D\u{1F9D1}	1	12		\u{1F9D1}|\u200D\u{1F91D}\u200D\u{1F9D1}|
\u{1F46D}	1	1		\u{1F46D}|
\u{1F46B}	1	0.6		\u{1F46B}|
\u{1F46C}	1	1		\u{1F46C}|
\u{1F48F}	1	0.6		\u{1F48F}|
\u{1F469}\u200D\u2764\uFE0F\u200D\u{1F48B}\u200D\u{1F468}	1	2		\u{1F469}|\u200D\u2764\uFE0F\u200D\u{1F48B}\u200D\u{1F468}|
\u{1F468}\u200D\u2764\uFE0F\u200D\u{1F48B}\u200D\u{1F468}	1	2		\u{1F468}|\u200D\u2764\uFE0F\u200D\u{1F48B}\u200D\u{1F468}|
\u{1F469}\u200D\u2764\uFE0F\u200D\u{1F48B}\u200D\u{1F469}	1	2		\u{1F469}|\u200D\u2764\uFE0F\u200D\u{1F48B}\u200D\u{1F469}|
\u{1F491}	1	0.6		\u{1F491}|
\u{1F469}\u200D\u2764\uFE0F\u200D\u{1F468}	1	2		\u{1F469}|\u200D\u2764\uFE0F\u200D\u{1F468}|
\u{1F468}\u200D\u2764\uFE0F\u200D\u{1F468}	1	2		\u{1F468}|\u200D\u2764\uFE0F\u200D\u{1F468}|
\u{1F469}\u200D\u2764\uFE0F\u200D\u{1F469}	1	2		\u{1F469}|\u200D\u2764\uFE0F\u200D\u{1F469}|
\u{1F468}\u200D\u{1F469}\u200D\u{1F466}	1	2		
\u{1F468}\u200D\u{1F469}\u200D\u{1F467}	1	2		
\u{1F468}\u200D\u{1F469}\u200D\u{1F467}\u200D\u{1F466}	1	2		
\u{1F468}\u200D\u{1F469}\u200D\u{1F466}\u200D\u{1F466}	1	2		
\u{1F468}\u200D\u{1F469}\u200D\u{1F467}\u200D\u{1F467}	1	2		
\u{1F468}\u200D\u{1F468}\u200D\u{1F466}	1	2		
\u{1F468}\u200D\u{1F468}\u200D\u{1F467}	1	2		
\u{1F468}\u200D\u{1F468}\u200D\u{1F467}\u200D\u{1F466}	1	2		
\u{1F468}\u200D\u{1F468}\u200D\u{1F466}\u200D\u{1F466}	1	2		
\u{1F468}\u200D\u{1F468}\u200D\u{1F467}\u200D\u{1F467}	1	2		
\u{1F469}\u200D\u{1F469}\u200D\u{1F466}	1	2		
\u{1F469}\u200D\u{1F469}\u200D\u{1F467}	1	2		
\u{1F469}\u200D\u{1F469}\u200D\u{1F467}\u200D\u{1F466}	1	2		
\u{1F469}\u200D\u{1F469}\u200D\u{1F466}\u200D\u{1F466}	1	2		
\u{1F469}\u200D\u{1F469}\u200D\u{1F467}\u200D\u{1F467}	1	2		
\u{1F468}\u200D\u{1F466}	1	4		
\u{1F468}\u200D\u{1F466}\u200D\u{1F466}	1	4		
\u{1F468}\u200D\u{1F467}	1	4		
\u{1F468}\u200D\u{1F467}\u200D\u{1F466}	1	4		
\u{1F468}\u200D\u{1F467}\u200D\u{1F467}	1	4		
\u{1F469}\u200D\u{1F466}	1	4		
\u{1F469}\u200D\u{1F466}\u200D\u{1F466}	1	4		
\u{1F469}\u200D\u{1F467}	1	4		
\u{1F469}\u200D\u{1F467}\u200D\u{1F466}	1	4		
\u{1F469}\u200D\u{1F467}\u200D\u{1F467}	1	4		
\u{1F5E3}\uFE0F	1	0.7		
\u{1F464}	1	0.6		
\u{1F465}	1	1		
\u{1FAC2}	1	13		
\u{1F46A}\uFE0F	1	0.6		
\u{1F9D1}\u200D\u{1F9D1}\u200D\u{1F9D2}	1	15.1		
\u{1F9D1}\u200D\u{1F9D1}\u200D\u{1F9D2}\u200D\u{1F9D2}	1	15.1		
\u{1F9D1}\u200D\u{1F9D2}	1	15.1		
\u{1F9D1}\u200D\u{1F9D2}\u200D\u{1F9D2}	1	15.1		
\u{1F463}	1	0.6		
\u{1FAC6}	1	16		
\u{1F435}	3	0.6		
\u{1F412}	3	0.6		
\u{1F98D}	3	3		
\u{1F9A7}	3	12		
\u{1F436}	3	0.6		
\u{1F415}\uFE0F	3	0.7		
\u{1F9AE}	3	12		
\u{1F415}\u200D\u{1F9BA}	3	12		
\u{1F429}	3	0.6		
\u{1F43A}	3	0.6		
\u{1F98A}	3	3		
\u{1F99D}	3	11		
\u{1F431}	3	0.6		
\u{1F408}\uFE0F	3	0.7		
\u{1F408}\u200D\u2B1B	3	13		
\u{1F981}	3	1		
\u{1F42F}	3	0.6		
\u{1F405}	3	1		
\u{1F406}	3	1		
\u{1F434}	3	0.6		
\u{1FACE}	3	15		
\u{1FACF}	3	15		
\u{1F40E}	3	0.6		
\u{1F984}	3	1		
\u{1F993}	3	5		
\u{1F98C}	3	3		
\u{1F9AC}	3	13		
\u{1F42E}	3	0.6		
\u{1F402}	3	1		
\u{1F403}	3	1		
\u{1F404}	3	1		
\u{1F437}	3	0.6		
\u{1F416}	3	1		
\u{1F417}	3	0.6		
\u{1F43D}	3	0.6		
\u{1F40F}	3	1		
\u{1F411}	3	0.6		
\u{1F410}	3	1		
\u{1F42A}	3	1		
\u{1F42B}	3	0.6		
\u{1F999}	3	11		
\u{1F992}	3	5		
\u{1F418}	3	0.6		
\u{1F9A3}	3	13		
\u{1F98F}	3	3		
\u{1F99B}	3	11		
\u{1F42D}	3	0.6		
\u{1F401}	3	1		
\u{1F400}	3	1		
\u{1F439}	3	0.6		
\u{1F430}	3	0.6		
\u{1F407}	3	1		
\u{1F43F}\uFE0F	3	0.7		
\u{1F9AB}	3	13		
\u{1F994}	3	5		
\u{1F987}	3	3		
\u{1F43B}	3	0.6		
\u{1F43B}\u200D\u2744\uFE0F	3	13		
\u{1F428}	3	0.6		
\u{1F43C}	3	0.6		
\u{1F9A5}	3	12		
\u{1F9A6}	3	12		
\u{1F9A8}	3	12		
\u{1F998}	3	11		
\u{1F9A1}	3	11		
\u{1F43E}	3	0.6		
\u{1F983}	3	1		
\u{1F414}	3	0.6		
\u{1F413}	3	1		
\u{1F423}	3	0.6		
\u{1F424}	3	0.6		
\u{1F425}	3	0.6		
\u{1F426}\uFE0F	3	0.6		
\u{1F427}	3	0.6		
\u{1F54A}\uFE0F	3	0.7		
\u{1F985}	3	3		
\u{1F986}	3	3		
\u{1F9A2}	3	11		
\u{1F989}	3	3		
\u{1F9A4}	3	13		
\u{1FAB6}	3	13		
\u{1F9A9}	3	12		
\u{1F99A}	3	11		
\u{1F99C}	3	11		
\u{1FABD}	3	15		
\u{1F426}\u200D\u2B1B	3	15		
\u{1FABF}	3	15		
\u{1F426}\u200D\u{1F525}	3	15.1		
\u{1F438}	3	0.6		
\u{1F40A}	3	1		
\u{1F422}	3	0.6		
\u{1F98E}	3	3		
\u{1F40D}	3	0.6		
\u{1F432}	3	0.6		
\u{1F409}	3	1		
\u{1F995}	3	5		
\u{1F996}	3	5		
\u{1F433}	3	0.6		
\u{1F40B}	3	1		
\u{1F42C}	3	0.6		
\u{1F9AD}	3	13		
\u{1F41F}\uFE0F	3	0.6		
\u{1F420}	3	0.6		
\u{1F421}	3	0.6		
\u{1F988}	3	3		
\u{1F419}	3	0.6		
\u{1F41A}	3	0.6		
\u{1FAB8}	3	14		
\u{1FABC}	3	15		
\u{1F980}	3	1		
\u{1F99E}	3	11		
\u{1F990}	3	3		
\u{1F991}	3	3		
\u{1F9AA}	3	12		
\u{1F40C}	3	0.6		
\u{1F98B}	3	3		
\u{1F41B}	3	0.6		
\u{1F41C}	3	0.6		
\u{1F41D}	3	0.6		
\u{1FAB2}	3	13		
\u{1F41E}	3	0.6		
\u{1F997}	3	5		
\u{1FAB3}	3	13		
\u{1F577}\uFE0F	3	0.7		
\u{1F578}\uFE0F	3	0.7		
\u{1F982}	3	1		
\u{1F99F}	3	11		
\u{1FAB0}	3	13		
\u{1FAB1}	3	13		
\u{1F9A0}	3	11		
\u{1F490}	3	0.6		
\u{1F338}	3	0.6		
\u{1F4AE}	3	0.6		
\u{1FAB7}	3	14		
\u{1F3F5}\uFE0F	3	0.7		
\u{1F339}	3	0.6		
\u{1F940}	3	3		
\u{1F33A}	3	0.6		
\u{1F33B}	3	0.6		
\u{1F33C}	3	0.6		
\u{1F337}	3	0.6		
\u{1FABB}	3	15		
\u{1F331}	3	0.6		
\u{1FAB4}	3	13		
\u{1F332}	3	1		
\u{1F333}	3	1		
\u{1F334}	3	0.6		
\u{1F335}	3	0.6		
\u{1F33E}	3	0.6		
\u{1F33F}	3	0.6		
\u2618\uFE0F	3	1		
\u{1F340}	3	0.6		
\u{1F341}	3	0.6		
\u{1F342}	3	0.6		
\u{1F343}	3	0.6		
\u{1FAB9}	3	14		
\u{1FABA}	3	14		
\u{1F344}	3	0.6		
\u{1FABE}	3	16		
\u{1F347}	4	0.6		
\u{1F348}	4	0.6		
\u{1F349}	4	0.6		
\u{1F34A}	4	0.6		
\u{1F34B}	4	1		
\u{1F34B}\u200D\u{1F7E9}	4	15.1		
\u{1F34C}	4	0.6		
\u{1F34D}	4	0.6		
\u{1F96D}	4	11		
\u{1F34E}	4	0.6		
\u{1F34F}	4	0.6		
\u{1F350}	4	1		
\u{1F351}	4	0.6		
\u{1F352}	4	0.6		
\u{1F353}	4	0.6		
\u{1FAD0}	4	13		
\u{1F95D}	4	3		
\u{1F345}	4	0.6		
\u{1FAD2}	4	13		
\u{1F965}	4	5		
\u{1F951}	4	3		
\u{1F346}	4	0.6		
\u{1F954}	4	3		
\u{1F955}	4	3		
\u{1F33D}	4	0.6		
\u{1F336}\uFE0F	4	0.7		
\u{1FAD1}	4	13		
\u{1F952}	4	3		
\u{1F96C}	4	11		
\u{1F966}	4	5		
\u{1F9C4}	4	12		
\u{1F9C5}	4	12		
\u{1F95C}	4	3		
\u{1FAD8}	4	14		
\u{1F330}	4	0.6		
\u{1FADA}	4	15		
\u{1FADB}	4	15		
\u{1F344}\u200D\u{1F7EB}	4	15.1		
\u{1FADC}	4	16		
\u{1F35E}	4	0.6		
\u{1F950}	4	3		
\u{1F956}	4	3		
\u{1FAD3}	4	13		
\u{1F968}	4	5		
\u{1F96F}	4	11		
\u{1F95E}	4	3		
\u{1F9C7}	4	12		
\u{1F9C0}	4	1		
\u{1F356}	4	0.6		
\u{1F357}	4	0.6		
\u{1F969}	4	5		
\u{1F953}	4	3		
\u{1F354}	4	0.6		
\u{1F35F}	4	0.6		
\u{1F355}	4	0.6		
\u{1F32D}	4	1		
\u{1F96A}	4	5		
\u{1F32E}	4	1		
\u{1F32F}	4	1		
\u{1FAD4}	4	13		
\u{1F959}	4	3		
\u{1F9C6}	4	12		
\u{1F95A}	4	3		
\u{1F373}	4	0.6		
\u{1F958}	4	3		
\u{1F372}	4	0.6		
\u{1FAD5}	4	13		
\u{1F963}	4	5		
\u{1F957}	4	3		
\u{1F37F}	4	1		
\u{1F9C8}	4	12		
\u{1F9C2}	4	11		
\u{1F96B}	4	5		
\u{1F371}	4	0.6		
\u{1F358}	4	0.6		
\u{1F359}	4	0.6		
\u{1F35A}	4	0.6		
\u{1F35B}	4	0.6		
\u{1F35C}	4	0.6		
\u{1F35D}	4	0.6		
\u{1F360}	4	0.6		
\u{1F362}	4	0.6		
\u{1F363}	4	0.6		
\u{1F364}	4	0.6		
\u{1F365}	4	0.6		
\u{1F96E}	4	11		
\u{1F361}	4	0.6		
\u{1F95F}	4	5		
\u{1F960}	4	5		
\u{1F961}	4	5		
\u{1F366}	4	0.6		
\u{1F367}	4	0.6		
\u{1F368}	4	0.6		
\u{1F369}	4	0.6		
\u{1F36A}	4	0.6		
\u{1F382}	4	0.6		
\u{1F370}	4	0.6		
\u{1F9C1}	4	11		
\u{1F967}	4	5		
\u{1F36B}	4	0.6		
\u{1F36C}	4	0.6		
\u{1F36D}	4	0.6		
\u{1F36E}	4	0.6		
\u{1F36F}	4	0.6		
\u{1F37C}	4	1		
\u{1F95B}	4	3		
\u2615\uFE0F	4	0.6		
\u{1FAD6}	4	13		
\u{1F375}	4	0.6		
\u{1F376}	4	0.6		
\u{1F37E}	4	1		
\u{1F377}	4	0.6		
\u{1F378}\uFE0F	4	0.6		
\u{1F379}	4	0.6		
\u{1F37A}	4	0.6		
\u{1F37B}	4	0.6		
\u{1F942}	4	3		
\u{1F943}	4	3		
\u{1FAD7}	4	14		
\u{1F964}	4	5		
\u{1F9CB}	4	13		
\u{1F9C3}	4	12		
\u{1F9C9}	4	12		
\u{1F9CA}	4	12		
\u{1F962}	4	5		
\u{1F37D}\uFE0F	4	0.7		
\u{1F374}	4	0.6		
\u{1F944}	4	3		
\u{1F52A}	4	0.6		
\u{1FAD9}	4	14		
\u{1F3FA}	4	1		
\u{1F30D}\uFE0F	5	0.7		
\u{1F30E}\uFE0F	5	0.7		
\u{1F30F}\uFE0F	5	0.6		
\u{1F310}	5	1		
\u{1F5FA}\uFE0F	5	0.7		
\u{1F5FE}	5	0.6		
\u{1F9ED}	5	11		
\u{1F3D4}\uFE0F	5	0.7		
\u26F0\uFE0F	5	0.7		
\u{1F30B}	5	0.6		
\u{1F5FB}	5	0.6		
\u{1F3D5}\uFE0F	5	0.7		
\u{1F3D6}\uFE0F	5	0.7		
\u{1F3DC}\uFE0F	5	0.7		
\u{1F3DD}\uFE0F	5	0.7		
\u{1F3DE}\uFE0F	5	0.7		
\u{1F3DF}\uFE0F	5	0.7		
\u{1F3DB}\uFE0F	5	0.7		
\u{1F3D7}\uFE0F	5	0.7		
\u{1F9F1}	5	11		
\u{1FAA8}	5	13		
\u{1FAB5}	5	13		
\u{1F6D6}	5	13		
\u{1F3D8}\uFE0F	5	0.7		
\u{1F3DA}\uFE0F	5	0.7		
\u{1F3E0}\uFE0F	5	0.6		
\u{1F3E1}	5	0.6		
\u{1F3E2}	5	0.6		
\u{1F3E3}	5	0.6		
\u{1F3E4}	5	1		
\u{1F3E5}	5	0.6		
\u{1F3E6}	5	0.6		
\u{1F3E8}	5	0.6		
\u{1F3E9}	5	0.6		
\u{1F3EA}	5	0.6		
\u{1F3EB}	5	0.6		
\u{1F3EC}	5	0.6		
\u{1F3ED}\uFE0F	5	0.6		
\u{1F3EF}	5	0.6		
\u{1F3F0}	5	0.6		
\u{1F492}	5	0.6		
\u{1F5FC}	5	0.6		
\u{1F5FD}	5	0.6		
\u26EA\uFE0F	5	0.6		
\u{1F54C}	5	1		
\u{1F6D5}	5	12		
\u{1F54D}	5	1		
\u26E9\uFE0F	5	0.7		
\u{1F54B}	5	1		
\u26F2\uFE0F	5	0.6		
\u26FA\uFE0F	5	0.6		
\u{1F301}	5	0.6		
\u{1F303}	5	0.6		
\u{1F3D9}\uFE0F	5	0.7		
\u{1F304}	5	0.6		
\u{1F305}	5	0.6		
\u{1F306}	5	0.6		
\u{1F307}	5	0.6		
\u{1F309}	5	0.6		
\u2668\uFE0F	5	0.6		
\u{1F3A0}	5	0.6		
\u{1F6DD}	5	14		
\u{1F3A1}	5	0.6		
\u{1F3A2}	5	0.6		
\u{1F488}	5	0.6		
\u{1F3AA}	5	0.6		
\u{1F682}	5	1		
\u{1F683}	5	0.6		
\u{1F684}	5	0.6		
\u{1F685}	5	0.6		
\u{1F686}	5	1		
\u{1F687}\uFE0F	5	0.6		
\u{1F688}	5	1		
\u{1F689}	5	0.6		
\u{1F68A}	5	1		
\u{1F69D}	5	1		
\u{1F69E}	5	1		
\u{1F68B}	5	1		
\u{1F68C}	5	0.6		
\u{1F68D}\uFE0F	5	0.7		
\u{1F68E}	5	1		
\u{1F690}	5	1		
\u{1F691}\uFE0F	5	0.6		
\u{1F692}	5	0.6		
\u{1F693}	5	0.6		
\u{1F694}\uFE0F	5	0.7		
\u{1F695}	5	0.6		
\u{1F696}	5	1		
\u{1F697}	5	0.6		
\u{1F698}\uFE0F	5	0.7		
\u{1F699}	5	0.6		
\u{1F6FB}	5	13		
\u{1F69A}	5	0.6		
\u{1F69B}	5	1		
\u{1F69C}	5	1		
\u{1F3CE}\uFE0F	5	0.7		
\u{1F3CD}\uFE0F	5	0.7		
\u{1F6F5}	5	3		
\u{1F9BD}	5	12		
\u{1F9BC}	5	12		
\u{1F6FA}	5	12		
\u{1F6B2}\uFE0F	5	0.6		
\u{1F6F4}	5	3		
\u{1F6F9}	5	11		
\u{1F6FC}	5	13		
\u{1F68F}	5	0.6		
\u{1F6E3}\uFE0F	5	0.7		
\u{1F6E4}\uFE0F	5	0.7		
\u{1F6E2}\uFE0F	5	0.7		
\u26FD\uFE0F	5	0.6		
\u{1F6DE}	5	14		
\u{1F6A8}	5	0.6		
\u{1F6A5}	5	0.6		
\u{1F6A6}	5	1		
\u{1F6D1}	5	3		
\u{1F6A7}	5	0.6		
\u2693\uFE0F	5	0.6		
\u{1F6DF}	5	14		
\u26F5\uFE0F	5	0.6		
\u{1F6F6}	5	3		
\u{1F6A4}	5	0.6		
\u{1F6F3}\uFE0F	5	0.7		
\u26F4\uFE0F	5	0.7		
\u{1F6E5}\uFE0F	5	0.7		
\u{1F6A2}	5	0.6		
\u2708\uFE0F	5	0.6		
\u{1F6E9}\uFE0F	5	0.7		
\u{1F6EB}	5	1		
\u{1F6EC}	5	1		
\u{1FA82}	5	12		
\u{1F4BA}	5	0.6		
\u{1F681}	5	1		
\u{1F69F}	5	1		
\u{1F6A0}	5	1		
\u{1F6A1}	5	1		
\u{1F6F0}\uFE0F	5	0.7		
\u{1F680}	5	0.6		
\u{1F6F8}	5	5		
\u{1F6CE}\uFE0F	5	0.7		
\u{1F9F3}	5	11		
\u231B\uFE0F	5	0.6		
\u23F3\uFE0F	5	0.6		
\u231A\uFE0F	5	0.6		
\u23F0\uFE0F	5	0.6		
\u23F1\uFE0F	5	1		
\u23F2\uFE0F	5	1		
\u{1F570}\uFE0F	5	0.7		
\u{1F55B}\uFE0F	5	0.6		
\u{1F567}\uFE0F	5	0.7		
\u{1F550}\uFE0F	5	0.6		
\u{1F55C}\uFE0F	5	0.7		
\u{1F551}\uFE0F	5	0.6		
\u{1F55D}\uFE0F	5	0.7		
\u{1F552}\uFE0F	5	0.6		
\u{1F55E}\uFE0F	5	0.7		
\u{1F553}\uFE0F	5	0.6		
\u{1F55F}\uFE0F	5	0.7		
\u{1F554}\uFE0F	5	0.6		
\u{1F560}\uFE0F	5	0.7		
\u{1F555}\uFE0F	5	0.6		
\u{1F561}\uFE0F	5	0.7		
\u{1F556}\uFE0F	5	0.6		
\u{1F562}\uFE0F	5	0.7		
\u{1F557}\uFE0F	5	0.6		
\u{1F563}\uFE0F	5	0.7		
\u{1F558}\uFE0F	5	0.6		
\u{1F564}\uFE0F	5	0.7		
\u{1F559}\uFE0F	5	0.6		
\u{1F565}\uFE0F	5	0.7		
\u{1F55A}\uFE0F	5	0.6		
\u{1F566}\uFE0F	5	0.7		
\u{1F311}	5	0.6		
\u{1F312}	5	1		
\u{1F313}	5	0.6		
\u{1F314}	5	0.6		
\u{1F315}\uFE0F	5	0.6		
\u{1F316}	5	1		
\u{1F317}	5	1		
\u{1F318}	5	1		
\u{1F319}	5	0.6		
\u{1F31A}	5	1		
\u{1F31B}	5	0.6		
\u{1F31C}\uFE0F	5	0.7		
\u{1F321}\uFE0F	5	0.7		
\u2600\uFE0F	5	0.6		
\u{1F31D}	5	1		
\u{1F31E}	5	1		
\u{1FA90}	5	12		
\u2B50\uFE0F	5	0.6		
\u{1F31F}	5	0.6		
\u{1F320}	5	0.6		
\u{1F30C}	5	0.6		
\u2601\uFE0F	5	0.6		
\u26C5\uFE0F	5	0.6		
\u26C8\uFE0F	5	0.7		
\u{1F324}\uFE0F	5	0.7		
\u{1F325}\uFE0F	5	0.7		
\u{1F326}\uFE0F	5	0.7		
\u{1F327}\uFE0F	5	0.7		
\u{1F328}\uFE0F	5	0.7		
\u{1F329}\uFE0F	5	0.7		
\u{1F32A}\uFE0F	5	0.7		
\u{1F32B}\uFE0F	5	0.7		
\u{1F32C}\uFE0F	5	0.7		
\u{1F300}	5	0.6		
\u{1F308}	5	0.6		
\u{1F302}	5	0.6		
\u2602\uFE0F	5	0.7		
\u2614\uFE0F	5	0.6		
\u26F1\uFE0F	5	0.7		
\u26A1\uFE0F	5	0.6		
\u2744\uFE0F	5	0.6		
\u2603\uFE0F	5	0.7		
\u26C4\uFE0F	5	0.6		
\u2604\uFE0F	5	1		
\u{1F525}	5	0.6		
\u{1F4A7}	5	0.6		
\u{1F30A}	5	0.6		
\u{1F383}	6	0.6		
\u{1F384}	6	0.6		
\u{1F386}	6	0.6		
\u{1F387}	6	0.6		
\u{1F9E8}	6	11		
\u2728\uFE0F	6	0.6		
\u{1F388}	6	0.6		
\u{1F389}	6	0.6		
\u{1F38A}	6	0.6		
\u{1F38B}	6	0.6		
\u{1F38D}	6	0.6		
\u{1F38E}	6	0.6		
\u{1F38F}	6	0.6		
\u{1F390}	6	0.6		
\u{1F391}	6	0.6		
\u{1F9E7}	6	11		
\u{1F380}	6	0.6		
\u{1F381}	6	0.6		
\u{1F397}\uFE0F	6	0.7		
\u{1F39F}\uFE0F	6	0.7		
\u{1F3AB}	6	0.6		
\u{1F396}\uFE0F	6	0.7		
\u{1F3C6}\uFE0F	6	0.6		
\u{1F3C5}	6	1		
\u{1F947}	6	3		
\u{1F948}	6	3		
\u{1F949}	6	3		
\u26BD\uFE0F	6	0.6		
\u26BE\uFE0F	6	0.6		
\u{1F94E}	6	11		
\u{1F3C0}	6	0.6		
\u{1F3D0}	6	1		
\u{1F3C8}	6	0.6		
\u{1F3C9}	6	1		
\u{1F3BE}	6	0.6		
\u{1F94F}	6	11		
\u{1F3B3}	6	0.6		
\u{1F3CF}	6	1		
\u{1F3D1}	6	1		
\u{1F3D2}	6	1		
\u{1F94D}	6	11		
\u{1F3D3}	6	1		
\u{1F3F8}	6	1		
\u{1F94A}	6	3		
\u{1F94B}	6	3		
\u{1F945}	6	3		
\u26F3\uFE0F	6	0.6		
\u26F8\uFE0F	6	0.7		
\u{1F3A3}	6	0.6		
\u{1F93F}	6	12		
\u{1F3BD}	6	0.6		
\u{1F3BF}	6	0.6		
\u{1F6F7}	6	5		
\u{1F94C}	6	5		
\u{1F3AF}	6	0.6		
\u{1FA80}	6	12		
\u{1FA81}	6	12		
\u{1F52B}	6	0.6		
\u{1F3B1}	6	0.6		
\u{1F52E}	6	0.6		
\u{1FA84}	6	13		
\u{1F3AE}\uFE0F	6	0.6		
\u{1F579}\uFE0F	6	0.7		
\u{1F3B0}	6	0.6		
\u{1F3B2}	6	0.6		
\u{1F9E9}	6	11		
\u{1F9F8}	6	11		
\u{1FA85}	6	13		
\u{1FAA9}	6	14		
\u{1FA86}	6	13		
\u2660\uFE0F	6	0.6		
\u2665\uFE0F	6	0.6		
\u2666\uFE0F	6	0.6		
\u2663\uFE0F	6	0.6		
\u265F\uFE0F	6	11		
\u{1F0CF}	6	0.6		
\u{1F004}\uFE0F	6	0.6		
\u{1F3B4}	6	0.6		
\u{1F3AD}\uFE0F	6	0.6		
\u{1F5BC}\uFE0F	6	0.7		
\u{1F3A8}	6	0.6		
\u{1F9F5}	6	11		
\u{1FAA1}	6	13		
\u{1F9F6}	6	11		
\u{1FAA2}	6	13		
\u{1F453}\uFE0F	7	0.6		
\u{1F576}\uFE0F	7	0.7		
\u{1F97D}	7	11		
\u{1F97C}	7	11		
\u{1F9BA}	7	12		
\u{1F454}	7	0.6		
\u{1F455}	7	0.6		
\u{1F456}	7	0.6		
\u{1F9E3}	7	5		
\u{1F9E4}	7	5		
\u{1F9E5}	7	5		
\u{1F9E6}	7	5		
\u{1F457}	7	0.6		
\u{1F458}	7	0.6		
\u{1F97B}	7	12		
\u{1FA71}	7	12		
\u{1FA72}	7	12		
\u{1FA73}	7	12		
\u{1F459}	7	0.6		
\u{1F45A}	7	0.6		
\u{1FAAD}	7	15		
\u{1F45B}	7	0.6		
\u{1F45C}	7	0.6		
\u{1F45D}	7	0.6		
\u{1F6CD}\uFE0F	7	0.7		
\u{1F392}	7	0.6		
\u{1FA74}	7	13		
\u{1F45E}	7	0.6		
\u{1F45F}	7	0.6		
\u{1F97E}	7	11		
\u{1F97F}	7	11		
\u{1F460}	7	0.6		
\u{1F461}	7	0.6		
\u{1FA70}	7	12		
\u{1F462}	7	0.6		
\u{1FAAE}	7	15		
\u{1F451}	7	0.6		
\u{1F452}	7	0.6		
\u{1F3A9}	7	0.6		
\u{1F393}\uFE0F	7	0.6		
\u{1F9E2}	7	5		
\u{1FA96}	7	13		
\u26D1\uFE0F	7	0.7		
\u{1F4FF}	7	1		
\u{1F484}	7	0.6		
\u{1F48D}	7	0.6		
\u{1F48E}	7	0.6		
\u{1F507}	7	1		
\u{1F508}\uFE0F	7	0.7		
\u{1F509}	7	1		
\u{1F50A}	7	0.6		
\u{1F4E2}	7	0.6		
\u{1F4E3}	7	0.6		
\u{1F4EF}	7	1		
\u{1F514}	7	0.6		
\u{1F515}	7	1		
\u{1F3BC}	7	0.6		
\u{1F3B5}	7	0.6		
\u{1F3B6}	7	0.6		
\u{1F399}\uFE0F	7	0.7		
\u{1F39A}\uFE0F	7	0.7		
\u{1F39B}\uFE0F	7	0.7		
\u{1F3A4}	7	0.6		
\u{1F3A7}\uFE0F	7	0.6		
\u{1F4FB}\uFE0F	7	0.6		
\u{1F3B7}	7	0.6		
\u{1FA97}	7	13		
\u{1F3B8}	7	0.6		
\u{1F3B9}	7	0.6		
\u{1F3BA}	7	0.6		
\u{1F3BB}	7	0.6		
\u{1FA95}	7	12		
\u{1F941}	7	3		
\u{1FA98}	7	13		
\u{1FA87}	7	15		
\u{1FA88}	7	15		
\u{1FA89}	7	16		
\u{1F4F1}	7	0.6		
\u{1F4F2}	7	0.6		
\u260E\uFE0F	7	0.6		
\u{1F4DE}	7	0.6		
\u{1F4DF}\uFE0F	7	0.6		
\u{1F4E0}	7	0.6		
\u{1F50B}	7	0.6		
\u{1FAAB}	7	14		
\u{1F50C}	7	0.6		
\u{1F4BB}\uFE0F	7	0.6		
\u{1F5A5}\uFE0F	7	0.7		
\u{1F5A8}\uFE0F	7	0.7		
\u2328\uFE0F	7	1		
\u{1F5B1}\uFE0F	7	0.7		
\u{1F5B2}\uFE0F	7	0.7		
\u{1F4BD}	7	0.6		
\u{1F4BE}	7	0.6		
\u{1F4BF}\uFE0F	7	0.6		
\u{1F4C0}	7	0.6		
\u{1F9EE}	7	11		
\u{1F3A5}	7	0.6		
\u{1F39E}\uFE0F	7	0.7		
\u{1F4FD}\uFE0F	7	0.7		
\u{1F3AC}\uFE0F	7	0.6		
\u{1F4FA}\uFE0F	7	0.6		
\u{1F4F7}\uFE0F	7	0.6		
\u{1F4F8}	7	1		
\u{1F4F9}\uFE0F	7	0.6		
\u{1F4FC}	7	0.6		
\u{1F50D}\uFE0F	7	0.6		
\u{1F50E}	7	0.6		
\u{1F56F}\uFE0F	7	0.7		
\u{1F4A1}	7	0.6		
\u{1F526}	7	0.6		
\u{1F3EE}	7	0.6		
\u{1FA94}	7	12		
\u{1F4D4}	7	0.6		
\u{1F4D5}	7	0.6		
\u{1F4D6}	7	0.6		
\u{1F4D7}	7	0.6		
\u{1F4D8}	7	0.6		
\u{1F4D9}	7	0.6		
\u{1F4DA}\uFE0F	7	0.6		
\u{1F4D3}	7	0.6		
\u{1F4D2}	7	0.6		
\u{1F4C3}	7	0.6		
\u{1F4DC}	7	0.6		
\u{1F4C4}	7	0.6		
\u{1F4F0}	7	0.6		
\u{1F5DE}\uFE0F	7	0.7		
\u{1F4D1}	7	0.6		
\u{1F516}	7	0.6		
\u{1F3F7}\uFE0F	7	0.7		
\u{1F4B0}\uFE0F	7	0.6		
\u{1FA99}	7	13		
\u{1F4B4}	7	0.6		
\u{1F4B5}	7	0.6		
\u{1F4B6}	7	1		
\u{1F4B7}	7	1		
\u{1F4B8}	7	0.6		
\u{1F4B3}\uFE0F	7	0.6		
\u{1F9FE}	7	11		
\u{1F4B9}	7	0.6		
\u2709\uFE0F	7	0.6		
\u{1F4E7}	7	0.6		
\u{1F4E8}	7	0.6		
\u{1F4E9}	7	0.6		
\u{1F4E4}\uFE0F	7	0.6		
\u{1F4E5}\uFE0F	7	0.6		
\u{1F4E6}\uFE0F	7	0.6		
\u{1F4EB}\uFE0F	7	0.6		
\u{1F4EA}\uFE0F	7	0.6		
\u{1F4EC}\uFE0F	7	0.7		
\u{1F4ED}\uFE0F	7	0.7		
\u{1F4EE}	7	0.6		
\u{1F5F3}\uFE0F	7	0.7		
\u270F\uFE0F	7	0.6		
\u2712\uFE0F	7	0.6		
\u{1F58B}\uFE0F	7	0.7		
\u{1F58A}\uFE0F	7	0.7		
\u{1F58C}\uFE0F	7	0.7		
\u{1F58D}\uFE0F	7	0.7		
\u{1F4DD}	7	0.6		
\u{1F4BC}	7	0.6		
\u{1F4C1}	7	0.6		
\u{1F4C2}	7	0.6		
\u{1F5C2}\uFE0F	7	0.7		
\u{1F4C5}	7	0.6		
\u{1F4C6}	7	0.6		
\u{1F5D2}\uFE0F	7	0.7		
\u{1F5D3}\uFE0F	7	0.7		
\u{1F4C7}	7	0.6		
\u{1F4C8}	7	0.6		
\u{1F4C9}	7	0.6		
\u{1F4CA}	7	0.6		
\u{1F4CB}\uFE0F	7	0.6		
\u{1F4CC}	7	0.6		
\u{1F4CD}	7	0.6		
\u{1F4CE}	7	0.6		
\u{1F587}\uFE0F	7	0.7		
\u{1F4CF}	7	0.6		
\u{1F4D0}	7	0.6		
\u2702\uFE0F	7	0.6		
\u{1F5C3}\uFE0F	7	0.7		
\u{1F5C4}\uFE0F	7	0.7		
\u{1F5D1}\uFE0F	7	0.7		
\u{1F512}\uFE0F	7	0.6		
\u{1F513}\uFE0F	7	0.6		
\u{1F50F}	7	0.6		
\u{1F510}	7	0.6		
\u{1F511}	7	0.6		
\u{1F5DD}\uFE0F	7	0.7		
\u{1F528}	7	0.6		
\u{1FA93}	7	12		
\u26CF\uFE0F	7	0.7		
\u2692\uFE0F	7	1		
\u{1F6E0}\uFE0F	7	0.7		
\u{1F5E1}\uFE0F	7	0.7		
\u2694\uFE0F	7	1		
\u{1F4A3}\uFE0F	7	0.6		
\u{1FA83}	7	13		
\u{1F3F9}	7	1		
\u{1F6E1}\uFE0F	7	0.7		
\u{1FA9A}	7	13		
\u{1F527}	7	0.6		
\u{1FA9B}	7	13		
\u{1F529}	7	0.6		
\u2699\uFE0F	7	1		
\u{1F5DC}\uFE0F	7	0.7		
\u2696\uFE0F	7	1		
\u{1F9AF}	7	12		
\u{1F517}	7	0.6		
\u26D3\uFE0F\u200D\u{1F4A5}	7	15.1		
\u26D3\uFE0F	7	0.7		
\u{1FA9D}	7	13		
\u{1F9F0}	7	11		
\u{1F9F2}	7	11		
\u{1FA9C}	7	13		
\u{1FA8F}	7	16		
\u2697\uFE0F	7	1		
\u{1F9EA}	7	11		
\u{1F9EB}	7	11		
\u{1F9EC}	7	11		
\u{1F52C}	7	1		
\u{1F52D}	7	1		
\u{1F4E1}	7	0.6		
\u{1F489}	7	0.6		
\u{1FA78}	7	12		
\u{1F48A}	7	0.6		
\u{1FA79}	7	12		
\u{1FA7C}	7	14		
\u{1FA7A}	7	12		
\u{1FA7B}	7	14		
\u{1F6AA}	7	0.6		
\u{1F6D7}	7	13		
\u{1FA9E}	7	13		
\u{1FA9F}	7	13		
\u{1F6CF}\uFE0F	7	0.7		
\u{1F6CB}\uFE0F	7	0.7		
\u{1FA91}	7	12		
\u{1F6BD}	7	0.6		
\u{1FAA0}	7	13		
\u{1F6BF}	7	1		
\u{1F6C1}	7	1		
\u{1FAA4}	7	13		
\u{1FA92}	7	12		
\u{1F9F4}	7	11		
\u{1F9F7}	7	11		
\u{1F9F9}	7	11		
\u{1F9FA}	7	11		
\u{1F9FB}	7	11		
\u{1FAA3}	7	13		
\u{1F9FC}	7	11		
\u{1FAE7}	7	14		
\u{1FAA5}	7	13		
\u{1F9FD}	7	11		
\u{1F9EF}	7	11		
\u{1F6D2}	7	3		
\u{1F6AC}	7	0.6		
\u26B0\uFE0F	7	1		
\u{1FAA6}	7	13		
\u26B1\uFE0F	7	1		
\u{1F9FF}	7	11		
\u{1FAAC}	7	14		
\u{1F5FF}	7	0.6		
\u{1FAA7}	7	13		
\u{1FAAA}	7	14		
\u{1F3E7}	8	0.6		
\u{1F6AE}	8	1		
\u{1F6B0}	8	1		
\u267F\uFE0F	8	0.6		
\u{1F6B9}\uFE0F	8	0.6		
\u{1F6BA}\uFE0F	8	0.6		
\u{1F6BB}	8	0.6		
\u{1F6BC}\uFE0F	8	0.6		
\u{1F6BE}	8	0.6		
\u{1F6C2}	8	1		
\u{1F6C3}	8	1		
\u{1F6C4}	8	1		
\u{1F6C5}	8	1		
\u26A0\uFE0F	8	0.6		
\u{1F6B8}	8	1		
\u26D4\uFE0F	8	0.6		
\u{1F6AB}	8	0.6		
\u{1F6B3}	8	1		
\u{1F6AD}\uFE0F	8	0.6		
\u{1F6AF}	8	1		
\u{1F6B1}	8	1		
\u{1F6B7}	8	1		
\u{1F4F5}	8	1		
\u{1F51E}	8	0.6		
\u2622\uFE0F	8	1		
\u2623\uFE0F	8	1		
\u2B06\uFE0F	8	0.6		
\u2197\uFE0F	8	0.6		
\u27A1\uFE0F	8	0.6		
\u2198\uFE0F	8	0.6		
\u2B07\uFE0F	8	0.6		
\u2199\uFE0F	8	0.6		
\u2B05\uFE0F	8	0.6		
\u2196\uFE0F	8	0.6		
\u2195\uFE0F	8	0.6		
\u2194\uFE0F	8	0.6		
\u21A9\uFE0F	8	0.6		
\u21AA\uFE0F	8	0.6		
\u2934\uFE0F	8	0.6		
\u2935\uFE0F	8	0.6		
\u{1F503}	8	0.6		
\u{1F504}	8	1		
\u{1F519}	8	0.6		
\u{1F51A}	8	0.6		
\u{1F51B}	8	0.6		
\u{1F51C}	8	0.6		
\u{1F51D}	8	0.6		
\u{1F6D0}	8	1		
\u269B\uFE0F	8	1		
\u{1F549}\uFE0F	8	0.7		
\u2721\uFE0F	8	0.7		
\u2638\uFE0F	8	0.7		
\u262F\uFE0F	8	0.7		
\u271D\uFE0F	8	0.7		
\u2626\uFE0F	8	1		
\u262A\uFE0F	8	0.7		
\u262E\uFE0F	8	1		
\u{1F54E}	8	1		
\u{1F52F}	8	0.6		
\u{1FAAF}	8	15		
\u2648\uFE0F	8	0.6		
\u2649\uFE0F	8	0.6		
\u264A\uFE0F	8	0.6		
\u264B\uFE0F	8	0.6		
\u264C\uFE0F	8	0.6		
\u264D\uFE0F	8	0.6		
\u264E\uFE0F	8	0.6		
\u264F\uFE0F	8	0.6		
\u2650\uFE0F	8	0.6		
\u2651\uFE0F	8	0.6		
\u2652\uFE0F	8	0.6		
\u2653\uFE0F	8	0.6		
\u26CE\uFE0F	8	0.6		
\u{1F500}	8	1		
\u{1F501}	8	1		
\u{1F502}	8	1		
\u25B6\uFE0F	8	0.6		
\u23E9\uFE0F	8	0.6		
\u23ED\uFE0F	8	0.7		
\u23EF\uFE0F	8	1		
\u25C0\uFE0F	8	0.6		
\u23EA\uFE0F	8	0.6		
\u23EE\uFE0F	8	0.7		
\u{1F53C}	8	0.6		
\u23EB\uFE0F	8	0.6		
\u{1F53D}	8	0.6		
\u23EC\uFE0F	8	0.6		
\u23F8\uFE0F	8	0.7		
\u23F9\uFE0F	8	0.7		
\u23FA\uFE0F	8	0.7		
\u23CF\uFE0F	8	1		
\u{1F3A6}	8	0.6		
\u{1F505}	8	1		
\u{1F506}	8	1		
\u{1F4F6}	8	0.6		
\u{1F6DC}	8	15		
\u{1F4F3}	8	0.6		
\u{1F4F4}	8	0.6		
\u2640\uFE0F	8	4		
\u2642\uFE0F	8	4		
\u26A7\uFE0F	8	13		
\u2716\uFE0F	8	0.6		
\u2795\uFE0F	8	0.6		
\u2796\uFE0F	8	0.6		
\u2797\uFE0F	8	0.6		
\u{1F7F0}	8	14		
\u267E\uFE0F	8	11		
\u203C\uFE0F	8	0.6		
\u2049\uFE0F	8	0.6		
\u2753\uFE0F	8	0.6		
\u2754\uFE0F	8	0.6		
\u2755\uFE0F	8	0.6		
\u2757\uFE0F	8	0.6		
\u3030\uFE0F	8	0.6		
\u{1F4B1}	8	0.6		
\u{1F4B2}	8	0.6		
\u2695\uFE0F	8	4		
\u267B\uFE0F	8	0.6		
\u269C\uFE0F	8	1		
\u{1F531}	8	0.6		
\u{1F4DB}	8	0.6		
\u{1F530}	8	0.6		
\u2B55\uFE0F	8	0.6		
\u2705\uFE0F	8	0.6		
\u2611\uFE0F	8	0.6		
\u2714\uFE0F	8	0.6		
\u274C\uFE0F	8	0.6		
\u274E\uFE0F	8	0.6		
\u27B0\uFE0F	8	0.6		
\u27BF\uFE0F	8	1		
\u303D\uFE0F	8	0.6		
\u2733\uFE0F	8	0.6		
\u2734\uFE0F	8	0.6		
\u2747\uFE0F	8	0.6		
\xA9\uFE0F	8	0.6		
\xAE\uFE0F	8	0.6		
\u2122\uFE0F	8	0.6		
\u{1FADF}	8	16		
#\uFE0F\u20E3	8	0.6		
*\uFE0F\u20E3	8	2		
0\uFE0F\u20E3	8	0.6		
1\uFE0F\u20E3	8	0.6		
2\uFE0F\u20E3	8	0.6		
3\uFE0F\u20E3	8	0.6		
4\uFE0F\u20E3	8	0.6		
5\uFE0F\u20E3	8	0.6		
6\uFE0F\u20E3	8	0.6		
7\uFE0F\u20E3	8	0.6		
8\uFE0F\u20E3	8	0.6		
9\uFE0F\u20E3	8	0.6		
\u{1F51F}	8	0.6		
\u{1F520}	8	0.6		
\u{1F521}	8	0.6		
\u{1F522}	8	0.6		
\u{1F523}	8	0.6		
\u{1F524}	8	0.6		
\u{1F170}\uFE0F	8	0.6		
\u{1F18E}	8	0.6		
\u{1F171}\uFE0F	8	0.6		
\u{1F191}	8	0.6		
\u{1F192}	8	0.6		
\u{1F193}	8	0.6		
\u2139\uFE0F	8	0.6		
\u{1F194}	8	0.6		
\u24C2\uFE0F	8	0.6		
\u{1F195}	8	0.6		
\u{1F196}	8	0.6		
\u{1F17E}\uFE0F	8	0.6		
\u{1F197}	8	0.6		
\u{1F17F}\uFE0F	8	0.6		
\u{1F198}	8	0.6		
\u{1F199}	8	0.6		
\u{1F19A}	8	0.6		
\u{1F201}	8	0.6		
\u{1F202}\uFE0F	8	0.6		
\u{1F237}\uFE0F	8	0.6		
\u{1F236}	8	0.6		
\u{1F22F}\uFE0F	8	0.6		
\u{1F250}	8	0.6		
\u{1F239}	8	0.6		
\u{1F21A}\uFE0F	8	0.6		
\u{1F232}	8	0.6		
\u{1F251}	8	0.6		
\u{1F238}	8	0.6		
\u{1F234}	8	0.6		
\u{1F233}	8	0.6		
\u3297\uFE0F	8	0.6		
\u3299\uFE0F	8	0.6		
\u{1F23A}	8	0.6		
\u{1F235}	8	0.6		
\u{1F534}	8	0.6		
\u{1F7E0}	8	12		
\u{1F7E1}	8	12		
\u{1F7E2}	8	12		
\u{1F535}	8	0.6		
\u{1F7E3}	8	12		
\u{1F7E4}	8	12		
\u26AB\uFE0F	8	0.6		
\u26AA\uFE0F	8	0.6		
\u{1F7E5}	8	12		
\u{1F7E7}	8	12		
\u{1F7E8}	8	12		
\u{1F7E9}	8	12		
\u{1F7E6}	8	12		
\u{1F7EA}	8	12		
\u{1F7EB}	8	12		
\u2B1B\uFE0F	8	0.6		
\u2B1C\uFE0F	8	0.6		
\u25FC\uFE0F	8	0.6		
\u25FB\uFE0F	8	0.6		
\u25FE\uFE0F	8	0.6		
\u25FD\uFE0F	8	0.6		
\u25AA\uFE0F	8	0.6		
\u25AB\uFE0F	8	0.6		
\u{1F536}	8	0.6		
\u{1F537}	8	0.6		
\u{1F538}	8	0.6		
\u{1F539}	8	0.6		
\u{1F53A}	8	0.6		
\u{1F53B}	8	0.6		
\u{1F4A0}	8	0.6		
\u{1F518}	8	0.6		
\u{1F533}	8	0.6		
\u{1F532}	8	0.6		
\u{1F3C1}	9	0.6		
\u{1F6A9}	9	0.6		
\u{1F38C}	9	0.6		
\u{1F3F4}	9	1		
\u{1F3F3}\uFE0F	9	0.7		
\u{1F3F3}\uFE0F\u200D\u{1F308}	9	4		
\u{1F3F3}\uFE0F\u200D\u26A7\uFE0F	9	13		
\u{1F3F4}\u200D\u2620\uFE0F	9	11		
\u{1F1E6}\u{1F1E8}	9	2	1	
\u{1F1E6}\u{1F1E9}	9	2	1	
\u{1F1E6}\u{1F1EA}	9	2	1	
\u{1F1E6}\u{1F1EB}	9	2	1	
\u{1F1E6}\u{1F1EC}	9	2	1	
\u{1F1E6}\u{1F1EE}	9	2	1	
\u{1F1E6}\u{1F1F1}	9	2	1	
\u{1F1E6}\u{1F1F2}	9	2	1	
\u{1F1E6}\u{1F1F4}	9	2	1	
\u{1F1E6}\u{1F1F6}	9	2	1	
\u{1F1E6}\u{1F1F7}	9	2	1	
\u{1F1E6}\u{1F1F8}	9	2	1	
\u{1F1E6}\u{1F1F9}	9	2	1	
\u{1F1E6}\u{1F1FA}	9	2	1	
\u{1F1E6}\u{1F1FC}	9	2	1	
\u{1F1E6}\u{1F1FD}	9	2	1	
\u{1F1E6}\u{1F1FF}	9	2	1	
\u{1F1E7}\u{1F1E6}	9	2	1	
\u{1F1E7}\u{1F1E7}	9	2	1	
\u{1F1E7}\u{1F1E9}	9	2	1	
\u{1F1E7}\u{1F1EA}	9	2	1	
\u{1F1E7}\u{1F1EB}	9	2	1	
\u{1F1E7}\u{1F1EC}	9	2	1	
\u{1F1E7}\u{1F1ED}	9	2	1	
\u{1F1E7}\u{1F1EE}	9	2	1	
\u{1F1E7}\u{1F1EF}	9	2	1	
\u{1F1E7}\u{1F1F1}	9	2	1	
\u{1F1E7}\u{1F1F2}	9	2	1	
\u{1F1E7}\u{1F1F3}	9	2	1	
\u{1F1E7}\u{1F1F4}	9	2	1	
\u{1F1E7}\u{1F1F6}	9	2	1	
\u{1F1E7}\u{1F1F7}	9	2	1	
\u{1F1E7}\u{1F1F8}	9	2	1	
\u{1F1E7}\u{1F1F9}	9	2	1	
\u{1F1E7}\u{1F1FB}	9	2	1	
\u{1F1E7}\u{1F1FC}	9	2	1	
\u{1F1E7}\u{1F1FE}	9	2	1	
\u{1F1E7}\u{1F1FF}	9	2	1	
\u{1F1E8}\u{1F1E6}	9	2	1	
\u{1F1E8}\u{1F1E8}	9	2	1	
\u{1F1E8}\u{1F1E9}	9	2	1	
\u{1F1E8}\u{1F1EB}	9	2	1	
\u{1F1E8}\u{1F1EC}	9	2	1	
\u{1F1E8}\u{1F1ED}	9	2	1	
\u{1F1E8}\u{1F1EE}	9	2	1	
\u{1F1E8}\u{1F1F0}	9	2	1	
\u{1F1E8}\u{1F1F1}	9	2	1	
\u{1F1E8}\u{1F1F2}	9	2	1	
\u{1F1E8}\u{1F1F3}	9	0.6	1	
\u{1F1E8}\u{1F1F4}	9	2	1	
\u{1F1E8}\u{1F1F5}	9	2	1	
\u{1F1E8}\u{1F1F6}	9	16	1	
\u{1F1E8}\u{1F1F7}	9	2	1	
\u{1F1E8}\u{1F1FA}	9	2	1	
\u{1F1E8}\u{1F1FB}	9	2	1	
\u{1F1E8}\u{1F1FC}	9	2	1	
\u{1F1E8}\u{1F1FD}	9	2	1	
\u{1F1E8}\u{1F1FE}	9	2	1	
\u{1F1E8}\u{1F1FF}	9	2	1	
\u{1F1E9}\u{1F1EA}	9	0.6	1	
\u{1F1E9}\u{1F1EC}	9	2	1	
\u{1F1E9}\u{1F1EF}	9	2	1	
\u{1F1E9}\u{1F1F0}	9	2	1	
\u{1F1E9}\u{1F1F2}	9	2	1	
\u{1F1E9}\u{1F1F4}	9	2	1	
\u{1F1E9}\u{1F1FF}	9	2	1	
\u{1F1EA}\u{1F1E6}	9	2	1	
\u{1F1EA}\u{1F1E8}	9	2	1	
\u{1F1EA}\u{1F1EA}	9	2	1	
\u{1F1EA}\u{1F1EC}	9	2	1	
\u{1F1EA}\u{1F1ED}	9	2	1	
\u{1F1EA}\u{1F1F7}	9	2	1	
\u{1F1EA}\u{1F1F8}	9	0.6	1	
\u{1F1EA}\u{1F1F9}	9	2	1	
\u{1F1EA}\u{1F1FA}	9	2	1	
\u{1F1EB}\u{1F1EE}	9	2	1	
\u{1F1EB}\u{1F1EF}	9	2	1	
\u{1F1EB}\u{1F1F0}	9	2	1	
\u{1F1EB}\u{1F1F2}	9	2	1	
\u{1F1EB}\u{1F1F4}	9	2	1	
\u{1F1EB}\u{1F1F7}	9	0.6	1	
\u{1F1EC}\u{1F1E6}	9	2	1	
\u{1F1EC}\u{1F1E7}	9	0.6	1	
\u{1F1EC}\u{1F1E9}	9	2	1	
\u{1F1EC}\u{1F1EA}	9	2	1	
\u{1F1EC}\u{1F1EB}	9	2	1	
\u{1F1EC}\u{1F1EC}	9	2	1	
\u{1F1EC}\u{1F1ED}	9	2	1	
\u{1F1EC}\u{1F1EE}	9	2	1	
\u{1F1EC}\u{1F1F1}	9	2	1	
\u{1F1EC}\u{1F1F2}	9	2	1	
\u{1F1EC}\u{1F1F3}	9	2	1	
\u{1F1EC}\u{1F1F5}	9	2	1	
\u{1F1EC}\u{1F1F6}	9	2	1	
\u{1F1EC}\u{1F1F7}	9	2	1	
\u{1F1EC}\u{1F1F8}	9	2	1	
\u{1F1EC}\u{1F1F9}	9	2	1	
\u{1F1EC}\u{1F1FA}	9	2	1	
\u{1F1EC}\u{1F1FC}	9	2	1	
\u{1F1EC}\u{1F1FE}	9	2	1	
\u{1F1ED}\u{1F1F0}	9	2	1	
\u{1F1ED}\u{1F1F2}	9	2	1	
\u{1F1ED}\u{1F1F3}	9	2	1	
\u{1F1ED}\u{1F1F7}	9	2	1	
\u{1F1ED}\u{1F1F9}	9	2	1	
\u{1F1ED}\u{1F1FA}	9	2	1	
\u{1F1EE}\u{1F1E8}	9	2	1	
\u{1F1EE}\u{1F1E9}	9	2	1	
\u{1F1EE}\u{1F1EA}	9	2	1	
\u{1F1EE}\u{1F1F1}	9	2	1	
\u{1F1EE}\u{1F1F2}	9	2	1	
\u{1F1EE}\u{1F1F3}	9	2	1	
\u{1F1EE}\u{1F1F4}	9	2	1	
\u{1F1EE}\u{1F1F6}	9	2	1	
\u{1F1EE}\u{1F1F7}	9	2	1	
\u{1F1EE}\u{1F1F8}	9	2	1	
\u{1F1EE}\u{1F1F9}	9	0.6	1	
\u{1F1EF}\u{1F1EA}	9	2	1	
\u{1F1EF}\u{1F1F2}	9	2	1	
\u{1F1EF}\u{1F1F4}	9	2	1	
\u{1F1EF}\u{1F1F5}	9	0.6	1	
\u{1F1F0}\u{1F1EA}	9	2	1	
\u{1F1F0}\u{1F1EC}	9	2	1	
\u{1F1F0}\u{1F1ED}	9	2	1	
\u{1F1F0}\u{1F1EE}	9	2	1	
\u{1F1F0}\u{1F1F2}	9	2	1	
\u{1F1F0}\u{1F1F3}	9	2	1	
\u{1F1F0}\u{1F1F5}	9	2	1	
\u{1F1F0}\u{1F1F7}	9	0.6	1	
\u{1F1F0}\u{1F1FC}	9	2	1	
\u{1F1F0}\u{1F1FE}	9	2	1	
\u{1F1F0}\u{1F1FF}	9	2	1	
\u{1F1F1}\u{1F1E6}	9	2	1	
\u{1F1F1}\u{1F1E7}	9	2	1	
\u{1F1F1}\u{1F1E8}	9	2	1	
\u{1F1F1}\u{1F1EE}	9	2	1	
\u{1F1F1}\u{1F1F0}	9	2	1	
\u{1F1F1}\u{1F1F7}	9	2	1	
\u{1F1F1}\u{1F1F8}	9	2	1	
\u{1F1F1}\u{1F1F9}	9	2	1	
\u{1F1F1}\u{1F1FA}	9	2	1	
\u{1F1F1}\u{1F1FB}	9	2	1	
\u{1F1F1}\u{1F1FE}	9	2	1	
\u{1F1F2}\u{1F1E6}	9	2	1	
\u{1F1F2}\u{1F1E8}	9	2	1	
\u{1F1F2}\u{1F1E9}	9	2	1	
\u{1F1F2}\u{1F1EA}	9	2	1	
\u{1F1F2}\u{1F1EB}	9	2	1	
\u{1F1F2}\u{1F1EC}	9	2	1	
\u{1F1F2}\u{1F1ED}	9	2	1	
\u{1F1F2}\u{1F1F0}	9	2	1	
\u{1F1F2}\u{1F1F1}	9	2	1	
\u{1F1F2}\u{1F1F2}	9	2	1	
\u{1F1F2}\u{1F1F3}	9	2	1	
\u{1F1F2}\u{1F1F4}	9	2	1	
\u{1F1F2}\u{1F1F5}	9	2	1	
\u{1F1F2}\u{1F1F6}	9	2	1	
\u{1F1F2}\u{1F1F7}	9	2	1	
\u{1F1F2}\u{1F1F8}	9	2	1	
\u{1F1F2}\u{1F1F9}	9	2	1	
\u{1F1F2}\u{1F1FA}	9	2	1	
\u{1F1F2}\u{1F1FB}	9	2	1	
\u{1F1F2}\u{1F1FC}	9	2	1	
\u{1F1F2}\u{1F1FD}	9	2	1	
\u{1F1F2}\u{1F1FE}	9	2	1	
\u{1F1F2}\u{1F1FF}	9	2	1	
\u{1F1F3}\u{1F1E6}	9	2	1	
\u{1F1F3}\u{1F1E8}	9	2	1	
\u{1F1F3}\u{1F1EA}	9	2	1	
\u{1F1F3}\u{1F1EB}	9	2	1	
\u{1F1F3}\u{1F1EC}	9	2	1	
\u{1F1F3}\u{1F1EE}	9	2	1	
\u{1F1F3}\u{1F1F1}	9	2	1	
\u{1F1F3}\u{1F1F4}	9	2	1	
\u{1F1F3}\u{1F1F5}	9	2	1	
\u{1F1F3}\u{1F1F7}	9	2	1	
\u{1F1F3}\u{1F1FA}	9	2	1	
\u{1F1F3}\u{1F1FF}	9	2	1	
\u{1F1F4}\u{1F1F2}	9	2	1	
\u{1F1F5}\u{1F1E6}	9	2	1	
\u{1F1F5}\u{1F1EA}	9	2	1	
\u{1F1F5}\u{1F1EB}	9	2	1	
\u{1F1F5}\u{1F1EC}	9	2	1	
\u{1F1F5}\u{1F1ED}	9	2	1	
\u{1F1F5}\u{1F1F0}	9	2	1	
\u{1F1F5}\u{1F1F1}	9	2	1	
\u{1F1F5}\u{1F1F2}	9	2	1	
\u{1F1F5}\u{1F1F3}	9	2	1	
\u{1F1F5}\u{1F1F7}	9	2	1	
\u{1F1F5}\u{1F1F8}	9	2	1	
\u{1F1F5}\u{1F1F9}	9	2	1	
\u{1F1F5}\u{1F1FC}	9	2	1	
\u{1F1F5}\u{1F1FE}	9	2	1	
\u{1F1F6}\u{1F1E6}	9	2	1	
\u{1F1F7}\u{1F1EA}	9	2	1	
\u{1F1F7}\u{1F1F4}	9	2	1	
\u{1F1F7}\u{1F1F8}	9	2	1	
\u{1F1F7}\u{1F1FA}	9	0.6	1	
\u{1F1F7}\u{1F1FC}	9	2	1	
\u{1F1F8}\u{1F1E6}	9	2	1	
\u{1F1F8}\u{1F1E7}	9	2	1	
\u{1F1F8}\u{1F1E8}	9	2	1	
\u{1F1F8}\u{1F1E9}	9	2	1	
\u{1F1F8}\u{1F1EA}	9	2	1	
\u{1F1F8}\u{1F1EC}	9	2	1	
\u{1F1F8}\u{1F1ED}	9	2	1	
\u{1F1F8}\u{1F1EE}	9	2	1	
\u{1F1F8}\u{1F1EF}	9	2	1	
\u{1F1F8}\u{1F1F0}	9	2	1	
\u{1F1F8}\u{1F1F1}	9	2	1	
\u{1F1F8}\u{1F1F2}	9	2	1	
\u{1F1F8}\u{1F1F3}	9	2	1	
\u{1F1F8}\u{1F1F4}	9	2	1	
\u{1F1F8}\u{1F1F7}	9	2	1	
\u{1F1F8}\u{1F1F8}	9	2	1	
\u{1F1F8}\u{1F1F9}	9	2	1	
\u{1F1F8}\u{1F1FB}	9	2	1	
\u{1F1F8}\u{1F1FD}	9	2	1	
\u{1F1F8}\u{1F1FE}	9	2	1	
\u{1F1F8}\u{1F1FF}	9	2	1	
\u{1F1F9}\u{1F1E6}	9	2	1	
\u{1F1F9}\u{1F1E8}	9	2	1	
\u{1F1F9}\u{1F1E9}	9	2	1	
\u{1F1F9}\u{1F1EB}	9	2	1	
\u{1F1F9}\u{1F1EC}	9	2	1	
\u{1F1F9}\u{1F1ED}	9	2	1	
\u{1F1F9}\u{1F1EF}	9	2	1	
\u{1F1F9}\u{1F1F0}	9	2	1	
\u{1F1F9}\u{1F1F1}	9	2	1	
\u{1F1F9}\u{1F1F2}	9	2	1	
\u{1F1F9}\u{1F1F3}	9	2	1	
\u{1F1F9}\u{1F1F4}	9	2	1	
\u{1F1F9}\u{1F1F7}	9	2	1	
\u{1F1F9}\u{1F1F9}	9	2	1	
\u{1F1F9}\u{1F1FB}	9	2	1	
\u{1F1F9}\u{1F1FC}	9	2	1	
\u{1F1F9}\u{1F1FF}	9	2	1	
\u{1F1FA}\u{1F1E6}	9	2	1	
\u{1F1FA}\u{1F1EC}	9	2	1	
\u{1F1FA}\u{1F1F2}	9	2	1	
\u{1F1FA}\u{1F1F3}	9	4	1	
\u{1F1FA}\u{1F1F8}	9	0.6	1	
\u{1F1FA}\u{1F1FE}	9	2	1	
\u{1F1FA}\u{1F1FF}	9	2	1	
\u{1F1FB}\u{1F1E6}	9	2	1	
\u{1F1FB}\u{1F1E8}	9	2	1	
\u{1F1FB}\u{1F1EA}	9	2	1	
\u{1F1FB}\u{1F1EC}	9	2	1	
\u{1F1FB}\u{1F1EE}	9	2	1	
\u{1F1FB}\u{1F1F3}	9	2	1	
\u{1F1FB}\u{1F1FA}	9	2	1	
\u{1F1FC}\u{1F1EB}	9	2	1	
\u{1F1FC}\u{1F1F8}	9	2	1	
\u{1F1FD}\u{1F1F0}	9	2	1	
\u{1F1FE}\u{1F1EA}	9	2	1	
\u{1F1FE}\u{1F1F9}	9	2	1	
\u{1F1FF}\u{1F1E6}	9	2	1	
\u{1F1FF}\u{1F1F2}	9	2	1	
\u{1F1FF}\u{1F1FC}	9	2	1	
\u{1F3F4}\u{E0067}\u{E0062}\u{E0065}\u{E006E}\u{E0067}\u{E007F}	9	5	1	
\u{1F3F4}\u{E0067}\u{E0062}\u{E0073}\u{E0063}\u{E0074}\u{E007F}	9	5	1	
\u{1F3F4}\u{E0067}\u{E0062}\u{E0077}\u{E006C}\u{E0073}\u{E007F}	9	5	1	`.split(`
`),r=`grinning
smiley
smile
grin
laughing|satisfied
sweat_smile
rolling_on_the_floor_laughing
joy
slightly_smiling_face
upside_down_face
melting_face
wink
blush
innocent
smiling_face_with_3_hearts
heart_eyes
star-struck|grinning_face_with_star_eyes
kissing_heart
kissing
relaxed
kissing_closed_eyes
kissing_smiling_eyes
smiling_face_with_tear
yum
stuck_out_tongue
stuck_out_tongue_winking_eye
zany_face|grinning_face_with_one_large_and_one_small_eye
stuck_out_tongue_closed_eyes
money_mouth_face
hugging_face
face_with_hand_over_mouth|smiling_face_with_smiling_eyes_and_hand_covering_mouth
face_with_open_eyes_and_hand_over_mouth
face_with_peeking_eye
shushing_face|face_with_finger_covering_closed_lips
thinking_face
saluting_face
zipper_mouth_face
face_with_raised_eyebrow|face_with_one_eyebrow_raised
neutral_face
expressionless
no_mouth
dotted_line_face
face_in_clouds
smirk
unamused
face_with_rolling_eyes
grimacing
face_exhaling
lying_face
shaking_face
head_shaking_horizontally
head_shaking_vertically
relieved
pensive
sleepy
drooling_face
sleeping

mask
face_with_thermometer
face_with_head_bandage
nauseated_face
face_vomiting|face_with_open_mouth_vomiting
sneezing_face
hot_face
cold_face
woozy_face
dizzy_face
face_with_spiral_eyes
exploding_head|shocked_face_with_exploding_head
face_with_cowboy_hat
partying_face
disguised_face
sunglasses
nerd_face
face_with_monocle
confused
face_with_diagonal_mouth
worried
slightly_frowning_face
white_frowning_face
open_mouth
hushed
astonished
flushed
pleading_face
face_holding_back_tears
frowning
anguished
fearful
cold_sweat
disappointed_relieved
cry
sob
scream
confounded
persevere
disappointed
sweat
weary
tired_face
yawning_face
triumph
rage
angry
face_with_symbols_on_mouth|serious_face_with_symbols_covering_mouth
smiling_imp
imp
skull
skull_and_crossbones
hankey|poop|shit
clown_face
japanese_ogre
japanese_goblin
ghost
alien
space_invader
robot_face
smiley_cat
smile_cat
joy_cat
heart_eyes_cat
smirk_cat
kissing_cat
scream_cat
crying_cat_face
pouting_cat
see_no_evil
hear_no_evil
speak_no_evil
love_letter
cupid
gift_heart
sparkling_heart
heartpulse
heartbeat
revolving_hearts
two_hearts
heart_decoration
heavy_heart_exclamation_mark_ornament
broken_heart
heart_on_fire
mending_heart
heart
pink_heart
orange_heart
yellow_heart
green_heart
blue_heart
light_blue_heart
purple_heart
brown_heart
black_heart
grey_heart
white_heart
kiss
100
anger
boom|collision
dizzy
sweat_drops
dash
hole
speech_balloon
eye-in-speech-bubble
left_speech_bubble
right_anger_bubble
thought_balloon
zzz
wave
raised_back_of_hand
raised_hand_with_fingers_splayed
hand|raised_hand
spock-hand
rightwards_hand
leftwards_hand
palm_down_hand
palm_up_hand
leftwards_pushing_hand
rightwards_pushing_hand
ok_hand
pinched_fingers
pinching_hand
v
crossed_fingers|hand_with_index_and_middle_fingers_crossed
hand_with_index_finger_and_thumb_crossed
i_love_you_hand_sign
the_horns|sign_of_the_horns
call_me_hand
point_left
point_right
point_up_2
middle_finger|reversed_hand_with_middle_finger_extended
point_down
point_up
index_pointing_at_the_viewer
+1|thumbsup
-1|thumbsdown
fist
facepunch|punch
left-facing_fist
right-facing_fist
clap
raised_hands
heart_hands
open_hands
palms_up_together
handshake
pray
writing_hand
nail_care
selfie
muscle
mechanical_arm
mechanical_leg
leg
foot
ear
ear_with_hearing_aid
nose
brain
anatomical_heart
lungs
tooth
bone
eyes
eye
tongue
lips
biting_lip
baby
child
boy
girl
adult
person_with_blond_hair
man
bearded_person
man_with_beard
woman_with_beard
red_haired_man
curly_haired_man
white_haired_man
bald_man
woman
red_haired_woman
red_haired_person
curly_haired_woman
curly_haired_person
white_haired_woman
white_haired_person
bald_woman
bald_person
blond-haired-woman
blond-haired-man
older_adult
older_man
older_woman
person_frowning
man-frowning
woman-frowning
person_with_pouting_face
man-pouting
woman-pouting
no_good
man-gesturing-no
woman-gesturing-no
ok_woman
man-gesturing-ok
woman-gesturing-ok
information_desk_person
man-tipping-hand
woman-tipping-hand
raising_hand
man-raising-hand
woman-raising-hand
deaf_person
deaf_man
deaf_woman
bow
man-bowing
woman-bowing
face_palm
man-facepalming
woman-facepalming
shrug
man-shrugging
woman-shrugging
health_worker
male-doctor
female-doctor
student
male-student
female-student
teacher
male-teacher
female-teacher
judge
male-judge
female-judge
farmer
male-farmer
female-farmer
cook
male-cook
female-cook
mechanic
male-mechanic
female-mechanic
factory_worker
male-factory-worker
female-factory-worker
office_worker
male-office-worker
female-office-worker
scientist
male-scientist
female-scientist
technologist
male-technologist
female-technologist
singer
male-singer
female-singer
artist
male-artist
female-artist
pilot
male-pilot
female-pilot
astronaut
male-astronaut
female-astronaut
firefighter
male-firefighter
female-firefighter
cop
male-police-officer
female-police-officer
sleuth_or_spy
male-detective
female-detective
guardsman
male-guard
female-guard
ninja
construction_worker
male-construction-worker
female-construction-worker
person_with_crown
prince
princess
man_with_turban
man-wearing-turban
woman-wearing-turban
man_with_gua_pi_mao
person_with_headscarf
person_in_tuxedo
man_in_tuxedo
woman_in_tuxedo
bride_with_veil
man_with_veil
woman_with_veil
pregnant_woman
pregnant_man
pregnant_person
breast-feeding
woman_feeding_baby
man_feeding_baby
person_feeding_baby
angel
santa
mrs_claus|mother_christmas
mx_claus
superhero
male_superhero
female_superhero
supervillain
male_supervillain
female_supervillain
mage
male_mage
female_mage
fairy
male_fairy
female_fairy
vampire
male_vampire
female_vampire
merperson
merman
mermaid
elf
male_elf
female_elf
genie
male_genie
female_genie
zombie
male_zombie
female_zombie
troll
massage
man-getting-massage
woman-getting-massage
haircut
man-getting-haircut
woman-getting-haircut
walking
man-walking
woman-walking
person_walking_facing_right
woman_walking_facing_right
man_walking_facing_right
standing_person
man_standing
woman_standing
kneeling_person
man_kneeling
woman_kneeling
person_kneeling_facing_right
woman_kneeling_facing_right
man_kneeling_facing_right
person_with_probing_cane
person_with_white_cane_facing_right
man_with_probing_cane
man_with_white_cane_facing_right
woman_with_probing_cane
woman_with_white_cane_facing_right
person_in_motorized_wheelchair
person_in_motorized_wheelchair_facing_right
man_in_motorized_wheelchair
man_in_motorized_wheelchair_facing_right
woman_in_motorized_wheelchair
woman_in_motorized_wheelchair_facing_right
person_in_manual_wheelchair
person_in_manual_wheelchair_facing_right
man_in_manual_wheelchair
man_in_manual_wheelchair_facing_right
woman_in_manual_wheelchair
woman_in_manual_wheelchair_facing_right
runner|running
man-running
woman-running
person_running_facing_right
woman_running_facing_right
man_running_facing_right
dancer
man_dancing
man_in_business_suit_levitating
dancers
men-with-bunny-ears-partying|man-with-bunny-ears-partying
women-with-bunny-ears-partying|woman-with-bunny-ears-partying
person_in_steamy_room
man_in_steamy_room
woman_in_steamy_room
person_climbing
man_climbing
woman_climbing
fencer
horse_racing
skier
snowboarder
golfer
man-golfing
woman-golfing
surfer
man-surfing
woman-surfing
rowboat
man-rowing-boat
woman-rowing-boat
swimmer
man-swimming
woman-swimming
person_with_ball
man-bouncing-ball
woman-bouncing-ball
weight_lifter
man-lifting-weights
woman-lifting-weights
bicyclist
man-biking
woman-biking
mountain_bicyclist
man-mountain-biking
woman-mountain-biking
person_doing_cartwheel
man-cartwheeling
woman-cartwheeling
wrestlers
man-wrestling
woman-wrestling
water_polo
man-playing-water-polo
woman-playing-water-polo
handball
man-playing-handball
woman-playing-handball
juggling
man-juggling
woman-juggling
person_in_lotus_position
man_in_lotus_position
woman_in_lotus_position
bath
sleeping_accommodation
people_holding_hands
two_women_holding_hands|women_holding_hands
man_and_woman_holding_hands|woman_and_man_holding_hands|couple
two_men_holding_hands|men_holding_hands
couplekiss
woman-kiss-man
man-kiss-man
woman-kiss-woman
couple_with_heart
woman-heart-man
man-heart-man
woman-heart-woman
man-woman-boy
man-woman-girl
man-woman-girl-boy
man-woman-boy-boy
man-woman-girl-girl
man-man-boy
man-man-girl
man-man-girl-boy
man-man-boy-boy
man-man-girl-girl
woman-woman-boy
woman-woman-girl
woman-woman-girl-boy
woman-woman-boy-boy
woman-woman-girl-girl
man-boy
man-boy-boy
man-girl
man-girl-boy
man-girl-girl
woman-boy
woman-boy-boy
woman-girl
woman-girl-boy
woman-girl-girl
speaking_head_in_silhouette
bust_in_silhouette
busts_in_silhouette
people_hugging
family
family_adult_adult_child
family_adult_adult_child_child
family_adult_child
family_adult_child_child
footprints

monkey_face
monkey
gorilla
orangutan
dog
dog2
guide_dog
service_dog
poodle
wolf
fox_face
raccoon
cat
cat2
black_cat
lion_face
tiger
tiger2
leopard
horse
moose
donkey
racehorse
unicorn_face
zebra_face
deer
bison
cow
ox
water_buffalo
cow2
pig
pig2
boar
pig_nose
ram
sheep
goat
dromedary_camel
camel
llama
giraffe_face
elephant
mammoth
rhinoceros
hippopotamus
mouse
mouse2
rat
hamster
rabbit
rabbit2
chipmunk
beaver
hedgehog
bat
bear
polar_bear
koala
panda_face
sloth
otter
skunk
kangaroo
badger
feet|paw_prints
turkey
chicken
rooster
hatching_chick
baby_chick
hatched_chick
bird
penguin
dove_of_peace
eagle
duck
swan
owl
dodo
feather
flamingo
peacock
parrot
wing
black_bird
goose
phoenix
frog
crocodile
turtle
lizard
snake
dragon_face
dragon
sauropod
t-rex
whale
whale2
dolphin|flipper
seal
fish
tropical_fish
blowfish
shark
octopus
shell
coral
jellyfish
crab
lobster
shrimp
squid
oyster
snail
butterfly
bug
ant
bee|honeybee
beetle
ladybug|lady_beetle
cricket
cockroach
spider
spider_web
scorpion
mosquito
fly
worm
microbe
bouquet
cherry_blossom
white_flower
lotus
rosette
rose
wilted_flower
hibiscus
sunflower
blossom
tulip
hyacinth
seedling
potted_plant
evergreen_tree
deciduous_tree
palm_tree
cactus
ear_of_rice
herb
shamrock
four_leaf_clover
maple_leaf
fallen_leaf
leaves
empty_nest
nest_with_eggs
mushroom

grapes
melon
watermelon
tangerine
lemon
lime
banana
pineapple
mango
apple
green_apple
pear
peach
cherries
strawberry
blueberries
kiwifruit
tomato
olive
coconut
avocado
eggplant
potato
carrot
corn
hot_pepper
bell_pepper
cucumber
leafy_green
broccoli
garlic
onion
peanuts
beans
chestnut
ginger_root
pea_pod
brown_mushroom

bread
croissant
baguette_bread
flatbread
pretzel
bagel
pancakes
waffle
cheese_wedge
meat_on_bone
poultry_leg
cut_of_meat
bacon
hamburger
fries
pizza
hotdog
sandwich
taco
burrito
tamale
stuffed_flatbread
falafel
egg
fried_egg|cooking
shallow_pan_of_food
stew
fondue
bowl_with_spoon
green_salad
popcorn
butter
salt
canned_food
bento
rice_cracker
rice_ball
rice
curry
ramen
spaghetti
sweet_potato
oden
sushi
fried_shrimp
fish_cake
moon_cake
dango
dumpling
fortune_cookie
takeout_box
icecream
shaved_ice
ice_cream
doughnut
cookie
birthday
cake
cupcake
pie
chocolate_bar
candy
lollipop
custard
honey_pot
baby_bottle
glass_of_milk
coffee
teapot
tea
sake
champagne
wine_glass
cocktail
tropical_drink
beer
beers
clinking_glasses
tumbler_glass
pouring_liquid
cup_with_straw
bubble_tea
beverage_box
mate_drink
ice_cube
chopsticks
knife_fork_plate
fork_and_knife
spoon
hocho|knife
jar
amphora
earth_africa
earth_americas
earth_asia
globe_with_meridians
world_map
japan
compass
snow_capped_mountain
mountain
volcano
mount_fuji
camping
beach_with_umbrella
desert
desert_island
national_park
stadium
classical_building
building_construction
bricks
rock
wood
hut
house_buildings
derelict_house_building
house
house_with_garden
office
post_office
european_post_office
hospital
bank
hotel
love_hotel
convenience_store
school
department_store
factory
japanese_castle
european_castle
wedding
tokyo_tower
statue_of_liberty
church
mosque
hindu_temple
synagogue
shinto_shrine
kaaba
fountain
tent
foggy
night_with_stars
cityscape
sunrise_over_mountains
sunrise
city_sunset
city_sunrise
bridge_at_night
hotsprings
carousel_horse
playground_slide
ferris_wheel
roller_coaster
barber
circus_tent
steam_locomotive
railway_car
bullettrain_side
bullettrain_front
train2
metro
light_rail
station
tram
monorail
mountain_railway
train
bus
oncoming_bus
trolleybus
minibus
ambulance
fire_engine
police_car
oncoming_police_car
taxi
oncoming_taxi
car|red_car
oncoming_automobile
blue_car
pickup_truck
truck
articulated_lorry
tractor
racing_car
racing_motorcycle
motor_scooter
manual_wheelchair
motorized_wheelchair
auto_rickshaw
bike
scooter
skateboard
roller_skate
busstop
motorway
railway_track
oil_drum
fuelpump
wheel
rotating_light
traffic_light
vertical_traffic_light
octagonal_sign
construction
anchor
ring_buoy
boat|sailboat
canoe
speedboat
passenger_ship
ferry
motor_boat
ship
airplane
small_airplane
airplane_departure
airplane_arriving
parachute
seat
helicopter
suspension_railway
mountain_cableway
aerial_tramway
satellite
rocket
flying_saucer
bellhop_bell
luggage
hourglass
hourglass_flowing_sand
watch
alarm_clock
stopwatch
timer_clock
mantelpiece_clock
clock12
clock1230
clock1
clock130
clock2
clock230
clock3
clock330
clock4
clock430
clock5
clock530
clock6
clock630
clock7
clock730
clock8
clock830
clock9
clock930
clock10
clock1030
clock11
clock1130
new_moon
waxing_crescent_moon
first_quarter_moon
moon|waxing_gibbous_moon
full_moon
waning_gibbous_moon
last_quarter_moon
waning_crescent_moon
crescent_moon
new_moon_with_face
first_quarter_moon_with_face
last_quarter_moon_with_face
thermometer
sunny
full_moon_with_face
sun_with_face
ringed_planet
star
star2
stars
milky_way
cloud
partly_sunny
thunder_cloud_and_rain
mostly_sunny|sun_small_cloud
barely_sunny|sun_behind_cloud
partly_sunny_rain|sun_behind_rain_cloud
rain_cloud
snow_cloud
lightning|lightning_cloud
tornado|tornado_cloud
fog
wind_blowing_face
cyclone
rainbow
closed_umbrella
umbrella
umbrella_with_rain_drops
umbrella_on_ground
zap
snowflake
snowman
snowman_without_snow
comet
fire
droplet
ocean
jack_o_lantern
christmas_tree
fireworks
sparkler
firecracker
sparkles
balloon
tada
confetti_ball
tanabata_tree
bamboo
dolls
flags
wind_chime
rice_scene
red_envelope
ribbon
gift
reminder_ribbon
admission_tickets
ticket
medal
trophy
sports_medal
first_place_medal
second_place_medal
third_place_medal
soccer
baseball
softball
basketball
volleyball
football
rugby_football
tennis
flying_disc
bowling
cricket_bat_and_ball
field_hockey_stick_and_ball
ice_hockey_stick_and_puck
lacrosse
table_tennis_paddle_and_ball
badminton_racquet_and_shuttlecock
boxing_glove
martial_arts_uniform
goal_net
golf
ice_skate
fishing_pole_and_fish
diving_mask
running_shirt_with_sash
ski
sled
curling_stone
dart
yo-yo
kite
gun
8ball
crystal_ball
magic_wand
video_game
joystick
slot_machine
game_die
jigsaw
teddy_bear
pinata
mirror_ball
nesting_dolls
spades
hearts
diamonds
clubs
chess_pawn
black_joker
mahjong
flower_playing_cards
performing_arts
frame_with_picture
art
thread
sewing_needle
yarn
knot
eyeglasses
dark_sunglasses
goggles
lab_coat
safety_vest
necktie
shirt|tshirt
jeans
scarf
gloves
coat
socks
dress
kimono
sari
one-piece_swimsuit
briefs
shorts
bikini
womans_clothes
folding_hand_fan
purse
handbag
pouch
shopping_bags
school_satchel
thong_sandal
mans_shoe|shoe
athletic_shoe
hiking_boot
womans_flat_shoe
high_heel
sandal
ballet_shoes
boot
hair_pick
crown
womans_hat
tophat
mortar_board
billed_cap
military_helmet
helmet_with_white_cross
prayer_beads
lipstick
ring
gem
mute
speaker
sound
loud_sound
loudspeaker
mega
postal_horn
bell
no_bell
musical_score
musical_note
notes
studio_microphone
level_slider
control_knobs
microphone
headphones
radio
saxophone
accordion
guitar
musical_keyboard
trumpet
violin
banjo
drum_with_drumsticks
long_drum
maracas
flute

iphone
calling
phone|telephone
telephone_receiver
pager
fax
battery
low_battery
electric_plug
computer
desktop_computer
printer
keyboard
three_button_mouse
trackball
minidisc
floppy_disk
cd
dvd
abacus
movie_camera
film_frames
film_projector
clapper
tv
camera
camera_with_flash
video_camera
vhs
mag
mag_right
candle
bulb
flashlight
izakaya_lantern|lantern
diya_lamp
notebook_with_decorative_cover
closed_book
book|open_book
green_book
blue_book
orange_book
books
notebook
ledger
page_with_curl
scroll
page_facing_up
newspaper
rolled_up_newspaper
bookmark_tabs
bookmark
label
moneybag
coin
yen
dollar
euro
pound
money_with_wings
credit_card
receipt
chart
email|envelope
e-mail
incoming_envelope
envelope_with_arrow
outbox_tray
inbox_tray
package
mailbox
mailbox_closed
mailbox_with_mail
mailbox_with_no_mail
postbox
ballot_box_with_ballot
pencil2
black_nib
lower_left_fountain_pen
lower_left_ballpoint_pen
lower_left_paintbrush
lower_left_crayon
memo|pencil
briefcase
file_folder
open_file_folder
card_index_dividers
date
calendar
spiral_note_pad
spiral_calendar_pad
card_index
chart_with_upwards_trend
chart_with_downwards_trend
bar_chart
clipboard
pushpin
round_pushpin
paperclip
linked_paperclips
straight_ruler
triangular_ruler
scissors
card_file_box
file_cabinet
wastebasket
lock
unlock
lock_with_ink_pen
closed_lock_with_key
key
old_key
hammer
axe
pick
hammer_and_pick
hammer_and_wrench
dagger_knife
crossed_swords
bomb
boomerang
bow_and_arrow
shield
carpentry_saw
wrench
screwdriver
nut_and_bolt
gear
compression
scales
probing_cane
link
broken_chain
chains
hook
toolbox
magnet
ladder

alembic
test_tube
petri_dish
dna
microscope
telescope
satellite_antenna
syringe
drop_of_blood
pill
adhesive_bandage
crutch
stethoscope
x-ray
door
elevator
mirror
window
bed
couch_and_lamp
chair
toilet
plunger
shower
bathtub
mouse_trap
razor
lotion_bottle
safety_pin
broom
basket
roll_of_paper
bucket
soap
bubbles
toothbrush
sponge
fire_extinguisher
shopping_trolley
smoking
coffin
headstone
funeral_urn
nazar_amulet
hamsa
moyai
placard
identification_card
atm
put_litter_in_its_place
potable_water
wheelchair
mens
womens
restroom
baby_symbol
wc
passport_control
customs
baggage_claim
left_luggage
warning
children_crossing
no_entry
no_entry_sign
no_bicycles
no_smoking
do_not_litter
non-potable_water
no_pedestrians
no_mobile_phones
underage
radioactive_sign
biohazard_sign
arrow_up
arrow_upper_right
arrow_right
arrow_lower_right
arrow_down
arrow_lower_left
arrow_left
arrow_upper_left
arrow_up_down
left_right_arrow
leftwards_arrow_with_hook
arrow_right_hook
arrow_heading_up
arrow_heading_down
arrows_clockwise
arrows_counterclockwise
back
end
on
soon
top
place_of_worship
atom_symbol
om_symbol
star_of_david
wheel_of_dharma
yin_yang
latin_cross
orthodox_cross
star_and_crescent
peace_symbol
menorah_with_nine_branches
six_pointed_star
khanda
aries
taurus
gemini
cancer
leo
virgo
libra
scorpius
sagittarius
capricorn
aquarius
pisces
ophiuchus
twisted_rightwards_arrows
repeat
repeat_one
arrow_forward
fast_forward
black_right_pointing_double_triangle_with_vertical_bar
black_right_pointing_triangle_with_double_vertical_bar
arrow_backward
rewind
black_left_pointing_double_triangle_with_vertical_bar
arrow_up_small
arrow_double_up
arrow_down_small
arrow_double_down
double_vertical_bar
black_square_for_stop
black_circle_for_record
eject
cinema
low_brightness
high_brightness
signal_strength
wireless
vibration_mode
mobile_phone_off
female_sign
male_sign
transgender_symbol
heavy_multiplication_x
heavy_plus_sign
heavy_minus_sign
heavy_division_sign
heavy_equals_sign
infinity
bangbang
interrobang
question
grey_question
grey_exclamation
exclamation|heavy_exclamation_mark
wavy_dash
currency_exchange
heavy_dollar_sign
medical_symbol|staff_of_aesculapius
recycle
fleur_de_lis
trident
name_badge
beginner
o
white_check_mark
ballot_box_with_check
heavy_check_mark
x
negative_squared_cross_mark
curly_loop
loop
part_alternation_mark
eight_spoked_asterisk
eight_pointed_black_star
sparkle
copyright
registered
tm

hash
keycap_star
zero
one
two
three
four
five
six
seven
eight
nine
keycap_ten
capital_abcd
abcd
1234
symbols
abc
a
ab
b
cl
cool
free
information_source
id
m
new
ng
o2
ok
parking
sos
up
vs
koko
sa
u6708
u6709
u6307
ideograph_advantage
u5272
u7121
u7981
accept
u7533
u5408
u7a7a
congratulations
secret
u55b6
u6e80
red_circle
large_orange_circle
large_yellow_circle
large_green_circle
large_blue_circle
large_purple_circle
large_brown_circle
black_circle
white_circle
large_red_square
large_orange_square
large_yellow_square
large_green_square
large_blue_square
large_purple_square
large_brown_square
black_large_square
white_large_square
black_medium_square
white_medium_square
black_medium_small_square
white_medium_small_square
black_small_square
white_small_square
large_orange_diamond
large_blue_diamond
small_orange_diamond
small_blue_diamond
small_red_triangle
small_red_triangle_down
diamond_shape_with_a_dot_inside
radio_button
white_square_button
black_square_button
checkered_flag
triangular_flag_on_post
crossed_flags
waving_black_flag
waving_white_flag
rainbow-flag
transgender_flag
pirate_flag
flag-ac
flag-ad
flag-ae
flag-af
flag-ag
flag-ai
flag-al
flag-am
flag-ao
flag-aq
flag-ar
flag-as
flag-at
flag-au
flag-aw
flag-ax
flag-az
flag-ba
flag-bb
flag-bd
flag-be
flag-bf
flag-bg
flag-bh
flag-bi
flag-bj
flag-bl
flag-bm
flag-bn
flag-bo
flag-bq
flag-br
flag-bs
flag-bt
flag-bv
flag-bw
flag-by
flag-bz
flag-ca
flag-cc
flag-cd
flag-cf
flag-cg
flag-ch
flag-ci
flag-ck
flag-cl
flag-cm
cn|flag-cn
flag-co
flag-cp

flag-cr
flag-cu
flag-cv
flag-cw
flag-cx
flag-cy
flag-cz
de|flag-de
flag-dg
flag-dj
flag-dk
flag-dm
flag-do
flag-dz
flag-ea
flag-ec
flag-ee
flag-eg
flag-eh
flag-er
es|flag-es
flag-et
flag-eu
flag-fi
flag-fj
flag-fk
flag-fm
flag-fo
fr|flag-fr
flag-ga
gb|uk|flag-gb
flag-gd
flag-ge
flag-gf
flag-gg
flag-gh
flag-gi
flag-gl
flag-gm
flag-gn
flag-gp
flag-gq
flag-gr
flag-gs
flag-gt
flag-gu
flag-gw
flag-gy
flag-hk
flag-hm
flag-hn
flag-hr
flag-ht
flag-hu
flag-ic
flag-id
flag-ie
flag-il
flag-im
flag-in
flag-io
flag-iq
flag-ir
flag-is
it|flag-it
flag-je
flag-jm
flag-jo
jp|flag-jp
flag-ke
flag-kg
flag-kh
flag-ki
flag-km
flag-kn
flag-kp
kr|flag-kr
flag-kw
flag-ky
flag-kz
flag-la
flag-lb
flag-lc
flag-li
flag-lk
flag-lr
flag-ls
flag-lt
flag-lu
flag-lv
flag-ly
flag-ma
flag-mc
flag-md
flag-me
flag-mf
flag-mg
flag-mh
flag-mk
flag-ml
flag-mm
flag-mn
flag-mo
flag-mp
flag-mq
flag-mr
flag-ms
flag-mt
flag-mu
flag-mv
flag-mw
flag-mx
flag-my
flag-mz
flag-na
flag-nc
flag-ne
flag-nf
flag-ng
flag-ni
flag-nl
flag-no
flag-np
flag-nr
flag-nu
flag-nz
flag-om
flag-pa
flag-pe
flag-pf
flag-pg
flag-ph
flag-pk
flag-pl
flag-pm
flag-pn
flag-pr
flag-ps
flag-pt
flag-pw
flag-py
flag-qa
flag-re
flag-ro
flag-rs
ru|flag-ru
flag-rw
flag-sa
flag-sb
flag-sc
flag-sd
flag-se
flag-sg
flag-sh
flag-si
flag-sj
flag-sk
flag-sl
flag-sm
flag-sn
flag-so
flag-sr
flag-ss
flag-st
flag-sv
flag-sx
flag-sy
flag-sz
flag-ta
flag-tc
flag-td
flag-tf
flag-tg
flag-th
flag-tj
flag-tk
flag-tl
flag-tm
flag-tn
flag-to
flag-tr
flag-tt
flag-tv
flag-tw
flag-tz
flag-ua
flag-ug
flag-um
flag-un
us|flag-us
flag-uy
flag-uz
flag-va
flag-vc
flag-ve
flag-vg
flag-vi
flag-vn
flag-vu
flag-wf
flag-ws
flag-xk
flag-ye
flag-yt
flag-za
flag-zm
flag-zw
flag-england
flag-scotland
flag-wales`.split(`
`);if(i.length!==e.length||r.length!==e.length)throw Error(`Invalid Frimousse data for locale ${o}`);let c=_.split("|");return{locale:o,categories:l.split("|").map((s,g)=>({index:a[g],label:s})),skinTones:x(s=>c[s]),emojis:e.map((s,g)=>{let[z,j,q,L,u]=s.split("	"),[p,w]=i[g].split("	"),m=w?w.split("|"):[],b=new Set(m.map(t=>t.toLowerCase())),C=p.toLowerCase();for(let t of r[g].split("|")){let f=t.toLowerCase();!b.has(f)&&!C.includes(f)&&(m.push(t),b.add(f))}let k=u?x(t=>u.replaceAll("|",String.fromCodePoint(127995+t))):void 0;return{emoji:z,category:Number(j),version:Number(q),label:p,tags:m,...L?{countryFlag:!0}:{},...k?{skins:k}:{}}})}}async function N(n){let o=n.toLowerCase().split("-"),l="en";for(;o.length>0;){let a=o.join("-"),e=Object.hasOwn(v,a)?v[a]:a;if(Object.hasOwn(y,e)){l=e;break}o.pop()}let _=d.get(l);if(_)return _;let i=y[l]().then(a=>O(a.default)).catch(a=>{throw d.delete(l),a});return d.set(l,i),i}export{N as loadFrimousseData,F as searchEmojis};
