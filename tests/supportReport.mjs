// Standalone report. All data is generated locally by supportSweep.mjs.
export function supportReport(data) {
  return `<!doctype html><html lang="ru"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Энтропия · Опоры кладки</title>
<style>
*{box-sizing:border-box}body{margin:0;background:#101613;color:#f5f4ed;font:15px/1.5 system-ui;font-variant-numeric:tabular-nums}main{max-width:1400px;margin:auto;padding:30px 4vw}h1{font-size:clamp(25px,4vw,40px);margin:7px 0;letter-spacing:-.03em}p{margin:8px 0;color:#c0cec7}h2{font-size:20px;margin:0 0 12px}small,.hint{color:#aac0b6;font-size:13px}.eyebrow{letter-spacing:.14em;color:#9ecfba}strong{color:#ffd27b}button{font:inherit;cursor:pointer;color:inherit;border:1px solid #394d41;background:#202e27;border-radius:8px;padding:8px 10px}button:hover,button:focus-visible{border-color:#ffcf74}button[aria-pressed=true]{background:#ffd27b;color:#1b201c;border-color:#ffd27b;font-weight:700}#download{color:#ffc86d}table{width:100%;border-spacing:4px;text-align:right;font-size:14px;white-space:nowrap}th{font-weight:500;color:#afc4ba;padding:2px 6px}th:first-child{text-align:left}td button{width:100%;min-width:100px}td{padding:0}td button.raised{background:#453623;color:#ffce85;border-color:#725433}td button.raised[aria-pressed=true]{color:#1b201c;background:#ffd27b}.scroll{overflow:auto}article{background:#19231e;padding:20px;border:1px solid #314238;border-radius:15px;min-width:0}.grid{display:grid;grid-template-columns:1.04fr 1fr;gap:14px;margin:18px 0}.header{display:flex;justify-content:space-between;align-items:center;gap:12px;flex-wrap:wrap;margin-top:24px}#name{margin:0}.labels{display:flex;gap:16px;flex-wrap:wrap;margin-bottom:12px}.labels div{min-width:90px;display:grid}.labels b{font-size:21px;font-weight:600}svg{display:block;width:100%;height:auto;margin:8px 0}#wall{margin:14px 0}#forces{margin-top:8px}.force{display:flex;align-items:center;gap:12px;margin:7px 0}.force span{min-width:78px}.bar{height:8px;border-radius:4px;background:#334138;flex:1;overflow:hidden}.bar i{display:block;height:100%}.force b{text-align:right;font-size:14px;font-weight:500}.phase{padding:10px 0;border-top:1px solid #34463c;color:#c1d1c8}.phase b{color:#fff;font-size:14px}details{margin-top:14px;color:#c1d1c8}summary{cursor:pointer;color:#f5f4ed}#map{background:#131c17;border-radius:10px}svg text{font-family:system-ui;fill:#dce7df;text-anchor:middle;dominant-baseline:middle}.flag{color:#ffbd75}@media(max-width:850px){.grid{grid-template-columns:1fr}article{padding:13px}#cases th:first-child{position:sticky;left:0;background:#101613}main{padding:16px 3vw}}
</style>
<main><div class="eyebrow">ЭНТРОПИЯ　/　ПРОВЕРКА КЛАДКИ</div><h1>На что опирается верхний кирпич</h1>
<p id="intro"></p>
<div class="scroll"><table id="cases"></table></div>
<p class="hint">Выберите ячейку. Золотым отмечена высота над исходными 440 мм после обвала. Прочерк означает, что превышения больше 0,1 мм не было.</p>
<div class="header"><h2 id="name"></h2><button id="download">Скачать опыт JSON</button></div>
<div class="grid">
<article><h2>Положение в кладке</h2><div class="labels" id="values"></div>
<svg id="wall" viewBox="-530 -450 1060 460" aria-label="Исходная схема кладки"></svg>
<p class="hint">Исходная нумерация кирпичей. Золотой кирпич выбран для проверки. Цветные опоры соответствуют графику реакций.</p>
<h2 style="margin-top:18px">До потери связи</h2><div id="prior"></div></article>
<article><h2>Контакты после движения</h2><div id="caption"></div>
<svg id="map" viewBox="0 0 580 256" aria-label="Площадка опор в плане"></svg>
<div id="forces"></div><p id="balance"></p>
<p class="hint">Вид сверху. Крест обозначает проекцию центра массы, точки — контакты. Контур соединяет крайние точки опоры. Доли рассчитаны по вертикальным составляющим нормальных реакций за последний шаг контакта.</p></article>
</div>
<details><summary>Как читать этот опыт</summary>
<p>Во всех случаях раствор известковый. Столбцы различаются климатом и штукатуркой. Выборка включает шесть условий, в которых образец № 17465 ранее выступал над исходной высотой стены. Это контрольная серия, по ней нельзя судить о частоте таких случаев в природе.</p>
<p>Если в опыте было превышение, показан самый высокий конечный кадр. Иначе выбран самый высокий из верхних кирпичей, уже потерявших связь с кладкой, при наличии такого кадра. Схема слева показывает исходное положение, реальную позу можно открыть в локальной «Энтропии» через JSON.</p>
<p>До отрыва приводится расчёт веса и реакций швов, после него — последний зарегистрированный контакт. Их значения могут различаться из-за изменения массы, ускорения, трения и новых опор. Нормальные реакции не включают касательные силы. Положение центра относительно контура характеризует опору под собственным весом. Для заклинивания, бокового удержания и внешних нагрузок одной этой проверки недостаточно.</p>
</details>
</main><script>
const {seeds,scenarios,list,layout}=${JSON.stringify(data).replaceAll('<', '\\u003c')}
const fmt=(x,n=1)=>x==null?'—':x.toLocaleString('ru-RU',{maximumFractionDigits:n})
const el=k=>document.getElementById(k)
const colors=['#68d2bb','#9fb5ff','#e1a3e6','#e79969','#9ad87d']
const fill=i=>colors[i%colors.length]
const climate={mid:'Средняя полоса',sahara:'Сахара',tropics:'Влажные тропики'}
const coat={none:'без штукатурки',lime:'известь',cement:'цемент'}
const support=k=>k==null?'Грунт':k<0?'Пластина '+(-k-1):'№ '+Math.floor(k/65536)+(k%65536?'.'+k%65536:'')
const total=list.filter(d=>d.above>0).length
el('intro').innerHTML='Сравнение '+seeds.length+' образцов в '+scenarios.length+' условиях. В <strong>'+total+' из '+list.length+'</strong> опытов верхняя грань после движения оказалась выше исходной стены.'
el('cases').innerHTML='<thead><tr><th>Образец</th>'+scenarios.map(([c,p])=>'<th>'+climate[c]+'<br><small>'+coat[p]+'</small></th>').join('')+'</tr></thead><tbody>'+seeds.map((s,i)=>'<tr><th>№ '+s+'</th>'+scenarios.map((_,j)=>{
 const n=i*scenarios.length+j,r=list[n]
 return '<td><button class="'+(r.above?'raised':'')+'" data-n="'+n+'">'+(r.above?'+'+fmt(r.maximum-r.height,2)+' мм':'—')+'</button></td>'
}).join('')+'</tr>').join('')+'</tbody>'
const buttons=[...document.querySelectorAll('button[data-n]')]
const metric=(label,text)=>'<div><small>'+label+'</small><b>'+text+'</b></div>'
function draw(f){
 if(!f){el('map').innerHTML='<text x="290" y="130">Нет измеренного контакта</text>';return}
 const [x,z]=f.center
 const pts=f.reactions.flatMap(r=>r.points)
 const scale=Math.min(250/Math.max(1,...pts.map(p=>Math.abs(p[0]-x))),100/Math.max(1,...pts.map(p=>Math.abs(p[1]-z))))
 const px=p=>290+(p[0]-x)*scale,pz=p=>128+(p[1]-z)*scale
 el('map').innerHTML='<path d="M0 128H580 M290 0V256" stroke="#304039" stroke-dasharray="4 5"/><polygon points="'+f.polygon.map(p=>px(p)+','+pz(p)).join(' ')+'" fill="#aecbc521" stroke="#aecbc5" stroke-width="1.5"/>'+
 f.reactions.map((r,i)=>r.points.map(p=>'<circle cx="'+px(p)+'" cy="'+pz(p)+'" r="5" fill="'+fill(i)+'" stroke="#17231e"/>').join('')).join('')+'<path d="M280 128H300 M290 118V138" stroke="#ffcf72" stroke-width="4"/>'
}
function select(n){
 const d=list[n],e=d.event,f=e.footprint,rs=f?.reactions??[]
 buttons.forEach(b=>b.setAttribute('aria-pressed',+b.dataset.n===n))
 el('name').textContent='№ '+d.seed+'　·　'+d.config.name+'　·　'+coat[d.scenario[1]]+'　·　'+fmt(e.years,3)+' г.'
 el('values').innerHTML=metric('Кирпич','№ '+e.id+(e.part?'.'+e.part:''))+metric('Верх',fmt(e.top,2)+' мм')+metric('Наклон',fmt(e.tilt,2)+'°')
 el('wall').innerHTML=layout.map(b=>{
   const i=rs.findIndex(r=>r.key!=null&&r.key>=0&&Math.floor(r.key/65536)===b.id)
   const color=b.id===e.id?'#ffd27b':i>=0?fill(i):'#34463b'
   return '<rect x="'+(b.x-b.sx/2)+'" y="'+(-b.y-b.sy/2)+'" width="'+b.sx+'" height="'+b.sy+'" rx="6" fill="'+color+'"/><text x="'+b.x+'" y="'+(-b.y)+'" font-size="29" style="fill:'+(i>=0||b.id===e.id?'#0c1914':'#e6eee8')+'">'+b.id+'</text>'
 }).join('')
 el('prior').innerHTML=[d.initial,d.prior].filter(Boolean).map((a,i)=>'<div class="phase"><b>'+(i?'За сутки до отрыва · '+fmt(a.years,3)+' г.':'В начале')+'　'+fmt(a.load)+' Н</b><br>'+a.contacts.map(p=>'№ '+p.id+' · '+fmt(p.load)+' Н').join('　　 ')+'</div>').join('')
 el('caption').textContent=f?'Последний замер · '+fmt(f.years,3)+' г.　 Сумма · '+fmt(f.total,2)+' Н':'Для этого кадра нет данных о силе.'
 draw(f)
 el('forces').innerHTML=rs.map((r,i)=>'<div class="force"><span style="color:'+fill(i)+'">'+support(r.key)+'</span><div class="bar"><i style="width:'+100*r.share+'%;background:'+fill(i)+'"></i></div><b>'+fmt(r.force,2)+' Н　'+fmt(100*r.share)+'%</b></div>').join('')
 el('balance').textContent=!f?'':(f.margin>0?'Центр внутри контура. До края '+fmt(f.margin,2)+' мм.':f.margin<0?'Центр вне контура на '+fmt(-f.margin,2)+' мм. Проверьте боковые контакты.':'Проекция центра на границе опоры.')
 el('download').onclick=()=>{
  const a=document.createElement('a')
  a.href=URL.createObjectURL(new Blob([JSON.stringify({version:1,years:e.years,runs:[[{start:0,config:d.config}]]})],{type:'application/json'}))
  a.download='wall-'+d.seed+'-'+d.scenario.join('-')+'.json';a.click();setTimeout(()=>URL.revokeObjectURL(a.href),1000)
 }
}
buttons.forEach(b=>b.onclick=()=>select(+b.dataset.n))
select(list.findIndex(d=>d.seed===17465&&d.scenario.join()==='mid,lime'))
</script></html>`
}
