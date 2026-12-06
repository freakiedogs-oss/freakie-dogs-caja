// Prueba (6-dic-2026, Cesar): 4 opciones para integrar Freak City al menú, con selector.
(()=>{
const css=`
/* la barrita de la rifa no tapa las pestañas */
body.fo-baron .mp-tabs-wrap{top:52px !important}
/* ---- 1 · Modo noche ---- */
body.fo-1 .mp-header,body.fo-1 .mp-tabs-wrap{background:#140626 !important}
body.fo-1 .mp-header{padding-bottom:22px}
body.fo-1 .mp-header-nombre,body.fo-1 .mp-header-info,body.fo-1 .mp-info-row,body.fo-1 .mp-consumo-min{color:#e9dcff !important}
body.fo-1 .mp-tabs-wrap{border-bottom:1px solid #ff3fb4 !important;box-shadow:0 4px 18px rgba(255,63,180,.35)}
body.fo-1 .mp-tab{color:#9b8bbf !important}
body.fo-1 .mp-tab.active{color:#ffd54a !important;border-bottom-color:#ffd54a !important}
body.fo-1 .mp-tabs-wrap:after{display:none}
/* ---- 2 · Pestañas neón ---- */
body.fo-2 .mp-tab.active{color:#ff3fb4 !important;border-bottom-color:#ff3fb4 !important;text-shadow:0 0 6px #ff3fb4,0 0 14px rgba(255,63,180,.7)}
body.fo-2.fo-1 .mp-tab.active{color:#ffd54a !important;border-bottom-color:#ffd54a !important;text-shadow:0 0 6px #ffd54a,0 0 14px rgba(255,213,74,.7)}
body.fo-2 .mp-tab.fo-flick{animation:foflick .7s linear}
@keyframes foflick{0%{opacity:.15}12%{opacity:1}20%{opacity:.25}32%{opacity:1}44%{opacity:.4}56%,100%{opacity:1}}
/* ---- 3 · Cupón que se imprime ---- */
.fo-fab{position:fixed;left:50%;transform:translateX(-50%);bottom:64px;width:min(92%,480px);height:62px;border-radius:16px;background:#E24B4A;color:#fff;display:none;align-items:center;gap:12px;padding:0 14px 0 10px;box-shadow:0 8px 20px rgba(0,0,0,.35);z-index:58;font-family:inherit}
body.fo-3 .fo-fab{display:flex}
.fo-tk{position:relative;width:64px;height:42px;flex:none;border-radius:6px;background:rgba(255,255,255,.18);overflow:hidden;border:2px dashed rgba(255,255,255,.55)}
.fo-tk i{position:absolute;left:0;top:0;bottom:0;width:0;background:linear-gradient(135deg,#fff3b0,#ffd54a 40%,#f5a400);transition:width .8s cubic-bezier(.3,1.3,.5,1)}
.fo-tk b{position:absolute;inset:0;display:flex;align-items:center;justify-content:center;font-size:10px;font-weight:900;color:#7a3b00;letter-spacing:.5px}
.fo-tk.ok{border:2px solid #ffd54a;box-shadow:0 0 14px #ffd54a}
.fo-tk.ok:after{content:'';position:absolute;top:0;bottom:0;width:24px;left:-30px;background:linear-gradient(100deg,transparent,#fff,transparent);transform:skewX(-20deg);animation:fosh 1.6s ease-in-out infinite}
@keyframes fosh{to{left:80px}}
.fo-fab .t{flex:1;font-size:12.5px;line-height:1.25}.fo-fab .t b{display:block;font-size:15px}.fo-fab .p{font-weight:900;font-size:16px}
/* ---- 4 · Pedido confirmado ---- */
.fo-conf{position:fixed;inset:0;z-index:90;background:radial-gradient(circle at 50% 30%,#3b1270,#140626 70%);display:none;flex-direction:column;align-items:center;justify-content:center;color:#fff;text-align:center;padding:24px;font-family:inherit}
.fo-conf.on{display:flex}
.fo-conf .ok{font-style:italic;font-weight:900;font-size:40px;line-height:1;color:#ffd54a;text-shadow:3px 3px 0 #b5121b,0 0 26px rgba(255,213,74,.5);opacity:0;transform:scale(.6)}
.fo-conf.on .ok{animation:foin .6s .1s cubic-bezier(.2,1.6,.4,1) forwards}
.fo-conf .sub{margin-top:10px;color:#e9dcff;font-size:15px;opacity:0}.fo-conf.on .sub{animation:fofd .4s .5s forwards}
.fo-cup{margin-top:26px;width:290px;height:120px;border-radius:14px;background:linear-gradient(135deg,#fff3b0,#ffd54a 35%,#f5a400 70%,#ffe680);color:#5a2a00;display:flex;flex-direction:column;justify-content:center;border:3px solid #7a4a00;box-shadow:0 0 30px rgba(255,213,74,.6);position:relative;overflow:hidden;transform:translateY(-260px) rotate(-8deg);opacity:0}
.fo-conf.on .fo-cup{animation:fodrop .8s .8s cubic-bezier(.2,1.4,.4,1) forwards}
.fo-cup:after{content:'';position:absolute;top:0;bottom:0;width:50px;left:-70px;background:linear-gradient(100deg,transparent,rgba(255,255,255,.9),transparent);transform:skewX(-20deg);animation:fosh2 2.4s 1.8s ease-in-out infinite}
@keyframes fosh2{60%,100%{left:340px}}
.fo-cup .a{font-size:12px;font-weight:900;letter-spacing:3px;color:#b5121b}.fo-cup .n{font-size:40px;font-weight:900;letter-spacing:2px}.fo-cup .s{font-size:12px;font-weight:800}
.fo-conf .x{margin-top:26px;background:#ff3fb4;border:3px solid #1a0b2e;border-radius:999px;padding:10px 22px;font-weight:900;color:#fff;box-shadow:0 4px 0 #1a0b2e;opacity:0;font-family:inherit}
.fo-conf.on .x{animation:fofd .4s 1.6s forwards}
.fo-conf .cdx{margin-top:16px;font-size:13px;color:#9feaff;letter-spacing:1px;font-weight:800;opacity:0}.fo-conf.on .cdx{animation:fofd .4s 1.4s forwards}
@keyframes foin{to{opacity:1;transform:none}}@keyframes fofd{to{opacity:1}}
@keyframes fodrop{to{opacity:1;transform:none}}
/* ---- selector de la prueba ---- */
.fo-sel{position:fixed;left:50%;transform:translateX(-50%);bottom:10px;z-index:95;display:flex;gap:4px;background:rgba(20,6,40,.92);border:1px solid #ff3fb4;border-radius:999px;padding:4px;font-family:inherit;box-shadow:0 4px 14px rgba(0,0,0,.4)}
.fo-sel button{border:0;background:transparent;color:#cbb8ec;font-weight:800;font-size:12px;padding:7px 10px;border-radius:999px;font-family:inherit}
.fo-sel button.on{background:#ffd54a;color:#1a0b2e}`;
const st=document.createElement('style');st.textContent=css;document.head.appendChild(st);
const B=document.body;
// barrita: correr pestañas
setInterval(()=>{B.classList.toggle('fo-baron',!!document.querySelector('.rf-bar.on'))},200);
// 2: parpadeo al cambiar pestaña
let last=null;new MutationObserver(()=>{const a=document.querySelector('.mp-tab.active');if(a&&a!==last){last=a;if(B.classList.contains('fo-2')){a.classList.remove('fo-flick');void a.offsetWidth;a.classList.add('fo-flick')}}}).observe(document.body,{subtree:true,attributes:true,attributeFilter:['class']});
// 3: carrito de ejemplo
const fab=document.createElement('div');fab.className='fo-fab';fab.innerHTML='<div class="fo-tk"><i></i><b>CUPÓN</b></div><div class="t"><b>Ver mi pedido · <span class="q">1</span></b><span class="m">Te faltan $6.02 para tu cupón</span></div><div class="p">$3.99</div>';
B.appendChild(fab);
const pasos=[[3.99,1],[7.98,2],[11.97,3]];let k=0;
function paso(){const [v,q]=pasos[k];const pct=Math.min(1,v/10);fab.querySelector('i').style.width=(pct*100)+'%';const tk=fab.querySelector('.fo-tk');tk.classList.toggle('ok',v>10);fab.querySelector('.q').textContent=q;fab.querySelector('.p').textContent='$'+v.toFixed(2);fab.querySelector('.m').textContent=v>10?'🎟 ¡Tu pedido gana 1 cupón para la rifa!':'Te faltan $'+(10.01-v).toFixed(2)+' para tu cupón';k=(k+1)%pasos.length}
paso();setInterval(paso,2200);
// 4: pantalla confirmado
const conf=document.createElement('div');conf.className='fo-conf';conf.innerHTML='<div class="ok">¡PEDIDO<br>CONFIRMADO!</div><div class="sub">Tu pedido WEB-ACF56587 ya está en cocina 🔥</div><div class="fo-cup"><div class="a">★ FREAK CITY · RIFA ★</div><div class="n">N° 0153</div><div class="s">Tu cupón para el PS5 + GTA 6 + Pantalla 65"</div></div><div class="cdx">LA RIFA ES EN 6 DÍAS · ¡SUERTE!</div><button class="x">Ver mi pedido →</button>';
conf.querySelector('.x').onclick=()=>{conf.classList.remove('on');sel(-1)};B.appendChild(conf);
// selector
const box=document.createElement('div');box.className='fo-sel';
const ops=[['1 Noche','fo-1'],['2 Neón','fo-2'],['3 Cupón','fo-3'],['4 Confirmado','fo-4'],['Todas','all']];
box.innerHTML=ops.map((o,i)=>'<button data-i="'+i+'">'+o[0]+'</button>').join('');B.appendChild(box);
function sel(i){['fo-1','fo-2','fo-3'].forEach(c=>B.classList.remove(c));conf.classList.remove('on');box.querySelectorAll('button').forEach((b,j)=>b.classList.toggle('on',j===i));
 if(i<0)return;const c=ops[i][1];
 if(c==='all'){B.classList.add('fo-1','fo-2','fo-3')}else if(c==='fo-4'){void conf.offsetWidth;conf.classList.add('on')}else B.classList.add(c);
 if(c==='fo-2'||c==='all'){const a=document.querySelector('.mp-tab.active');if(a){a.classList.remove('fo-flick');void a.offsetWidth;a.classList.add('fo-flick')}}}
box.onclick=e=>{const b=e.target.closest('button');if(b)sel(+b.dataset.i)};
sel(0);
})();
