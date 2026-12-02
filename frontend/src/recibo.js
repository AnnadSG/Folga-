// ================= RECIBO =================
const ymOf=(m,y)=>y+'-'+String(m).padStart(2,'0');
let curSlip=null, sampleFn=null, imgLimits=null, readCtl=null;
(async()=>{ try{ if(!window.claude||!claude.use) return; sampleFn=await claude.use('sample'); if(sampleFn){ imgLimits=(await sampleFn.limits().catch(()=>null))?.images||null; } }catch(e){} })();

const SLIP_PROMPT=`Estás a ler um recibo de vencimento de um piloto da TAP (Portugal), em português.
Extrai TODAS as linhas de abonos e de descontos e os totais. Responde só com JSON, neste formato:
{"month":10,"year":2025,"lines":[{"code":"1001","description":"Vencimento base","period":"09/2025","qty":23,"amount":8368.75,"type":"abono"}],"totals":{"abonos":31234.50,"descontos":12345.67,"liquido":18888.83}}
Regras:
- month/year: mês e ano de processamento do recibo (não o PER. das linhas).
- code: código da rubrica tal como impresso (só dígitos). description: texto da rubrica.
- period: coluna PER./período se existir (formato MM/AAAA), senão null.
- qty: coluna QT/quantidade como número decimal (ex.: 15,48 -> 15.48), ou null se vazia.
- amount: valor da linha como número positivo com ponto decimal e sem separador de milhares (8.368,75 -> 8368.75).
- type: "abono" para abonos/remunerações, "desconto" para descontos (IRS, Segurança Social, seguros, sindicato…).
- Copia os valores exatamente como impressos. Se um valor estiver ilegível usa null — nunca inventes.
- Não incluas linhas de informação fiscal (titulares, dependentes, taxa) nem acumulados anuais.`;

function setRead(html){ $('readState').innerHTML=html; }
async function fileToImages(file){
  const bmp=await createImageBitmap(file,{imageOrientation:'from-image'}).catch(()=>createImageBitmap(file));
  const W=bmp.width,H=bmp.height; const maxN=imgLimits?.maxCount||1;
  const cut=(y0,y1)=>{const c=document.createElement('canvas');c.width=W;c.height=y1-y0;c.getContext('2d').drawImage(bmp,0,y0,W,y1-y0,0,0,W,y1-y0);return c;};
  const parts=[];
  // Recibo em pé: duas metades com sobreposição para manter a resolução dos números pequenos
  if(H>W*1.15 && maxN>=2){ parts.push(cut(0,Math.round(H*0.55)), cut(Math.round(H*0.45),H)); }
  else parts.push(cut(0,H));
  return Promise.all(parts.map(c=>new Promise(r=>c.toBlob(r,'image/jpeg',0.92))));
}
let pdfjs=null;
async function loadPdf(){ if(pdfjs) return pdfjs; pdfjs=await import('./pdf.min.mjs'); pdfjs.GlobalWorkerOptions.workerSrc='./pdf.worker.min.mjs'; return pdfjs; }
async function pdfToTextOrImages(file){
  const lib=await loadPdf(); const doc=await lib.getDocument({data:await file.arrayBuffer()}).promise;
  let text=''; const imgs=[];
  for(let p=1;p<=Math.min(doc.numPages,3);p++){
    const page=await doc.getPage(p); const tc=await page.getTextContent();
    const rows={};
    tc.items.forEach(it=>{ if(!it.str.trim()) return; const y=Math.round(it.transform[5]/3)*3; (rows[y]=rows[y]||[]).push(it); });
    Object.keys(rows).map(Number).sort((a,b)=>b-a).forEach(y=>{
      const its=rows[y].sort((a,b)=>a.transform[4]-b.transform[4]); let line='',lastX=0;
      its.forEach(it=>{const x=it.transform[4]; line+=(line?' '.repeat(Math.max(1,Math.round((x-lastX)/6))):'')+it.str; lastX=x+(it.width||0);});
      text+=line+'\n';
    });
    text+='\n';
    if(tc.items.length<15){ // PDF digitalizado (sem texto): converte a página em imagem
      const vp=page.getViewport({scale:2.2}); const c=document.createElement('canvas'); c.width=vp.width;c.height=vp.height;
      await page.render({canvasContext:c.getContext('2d'),viewport:vp}).promise;
      const blob=await new Promise(r=>c.toBlob(r,'image/jpeg',0.92));
      imgs.push(...await fileToImages(blob));
    }
  }
  return {text:text.trim().length>200?text:'',imgs};
}

const READ_ERR={cancelled:'Leitura cancelada.',not_granted:'Não foi dada autorização para o Claude ler o recibo.',rate_limited:'Limite de utilização atingido — tenta mais tarde.',image_rejected:'Imagem não aceite — tenta outra foto (JPEG/PNG).',images_unavailable:'Esta vista não consegue enviar imagens. Usa o PDF do recibo ou introduz à mão.',invalid_json:'Não consegui ler o recibo com segurança. Tenta uma foto mais nítida, direita e com boa luz.',session_expired:'A sessão expirou — inicia sessão novamente no claude.ai.'};
async function handleFiles(files){
  files=[...files]; if(!files.length) return;
  $('thumbs').innerHTML=files.filter(f=>f.type.startsWith('image/')).map(f=>`<img src="${URL.createObjectURL(f)}">`).join('');
  if(!sampleFn){
    if(HOSTED && serverReader) return readOnServer(files);
    setRead(`<div class="alert warn">A leitura automática não está ativa${HOSTED?' neste servidor':' aqui (abre a app no claude.ai com sessão iniciada)'}. Podes <a href="#" onclick="startManual();return false">introduzir as linhas à mão</a>.</div>`); return; }
  readCtl=new AbortController();
  setRead(`<div class="alert info" style="display:flex;gap:10px;align-items:center"><span class="spin"></span><span style="flex:1">A ler o recibo… pode demorar até um minuto.</span><button class="btn ghost sm" id="stopRead">Parar</button></div>`);
  $('stopRead').onclick=()=>readCtl.abort();
  try{
    let text='', imgs=[];
    for(const f of files){
      if(f.type==='application/pdf'||/\.pdf$/i.test(f.name)){ const r=await pdfToTextOrImages(f); text+=r.text; imgs.push(...r.imgs); }
      else imgs.push(...await fileToImages(f));
    }
    let prompt=SLIP_PROMPT; const opts={signal:readCtl.signal};
    if(text){ prompt+='\n\nTexto extraído do PDF do recibo (colunas separadas por espaços):\n<<<\n'+text.slice(0,60000)+'\n>>>'; }
    else {
      if(!imgLimits) throw {code:'images_unavailable'};
      imgs=imgs.slice(0,imgLimits.maxCount);
      prompt+=imgs.length>1?`\n\nAs ${imgs.length} imagens são partes da MESMA página, de cima para baixo, com sobreposição: uma linha que apareça em duas imagens conta só uma vez.`:'\n\nA imagem é uma fotografia do recibo.';
      opts.images=imgs;
    }
    const data=await sampleFn.json(prompt,opts);
    if(!data||!Array.isArray(data.lines)) throw {code:'invalid_json'};
    curSlip={month:+data.month||null,year:+data.year||null,
      lines:data.lines.map(l=>({code:String(l.code??'').replace(/\D/g,''),description:String(l.description??''),period:l.period??null,qty:l.qty==null||l.qty===''?null:Number(l.qty),amount:Math.abs(Number(l.amount))||0,type:l.type==='desconto'?'desconto':'abono'})),
      totals:data.totals||{},source:text?'pdf':'foto'};
    setRead(''); renderSlip();
  }catch(e){
    const c=e&&e.code;
    setRead(`<div class="alert ${c==='cancelled'?'info':'bad'}">${READ_ERR[c]||'Ocorreu um erro na leitura. Tenta novamente.'} <a href="#" onclick="startManual();return false">Introduzir à mão</a></div>`);
  }
}
// Leitura pelo servidor (versão alojada): fotos em duas metades; PDF enviado tal como está
async function readOnServer(files){
  readCtl=new AbortController();
  setRead(`<div class="alert info" style="display:flex;gap:10px;align-items:center"><span class="spin"></span><span style="flex:1">A ler o recibo… pode demorar até um minuto.</span><button class="btn ghost sm" id="stopRead">Parar</button></div>`);
  $('stopRead').onclick=()=>readCtl.abort();
  try{
    imgLimits=imgLimits||{maxCount:2};
    const fd=new FormData(); let n=0; let isPdf=false;
    for(const f of files){
      if(f.type==='application/pdf'||/\.pdf$/i.test(f.name)){ fd.append('files',f,f.name||'recibo.pdf'); n++; isPdf=true; }
      else for(const b of await fileToImages(f)){ if(n<3){ fd.append('files',b,`parte${n+1}.jpg`); n++; } }
    }
    const r=await fetch(API+'/api/v1/payslip/read',{method:'POST',body:fd,signal:readCtl.signal});
    const j=await r.json().catch(()=>({}));
    if(!r.ok) throw {msg:j.detail||'Erro na leitura.'};
    curSlip={month:+j.month||null,year:+j.year||null,lines:j.lines||[],totals:j.totals||{},source:isPdf?'pdf':'foto'};
    setRead(''); renderSlip();
  }catch(e){
    const msg=e&&e.name==='AbortError'?'Leitura cancelada.':(e&&e.msg)||'Sem ligação ao servidor. Tenta novamente.';
    setRead(`<div class="alert bad">${msg} <a href="#" onclick="startManual();return false">Introduzir à mão</a></div>`);
  }
}
$('camIn').onchange=e=>{handleFiles(e.target.files);e.target.value='';};
$('fileIn').onchange=e=>{handleFiles(e.target.files);e.target.value='';};
function startManual(){ const d=new Date(); curSlip={month:d.getMonth()+1,year:d.getFullYear(),lines:[{code:'1001',description:'Vencimento base',qty:null,amount:S.profile.vb,type:'abono'}],totals:{},source:'manual'}; setRead(''); renderSlip(); }
$('manualSlip').onclick=e=>{e.preventDefault();startManual();};
$('demoSlip').onclick=e=>{e.preventDefault();
  // Valores reais de outubro/2025 (VB 8.368,75) com um erro propositado nas horas em folga (3% em vez de 5%)
  curSlip={month:10,year:2025,source:'exemplo',totals:{},lines:[
    {code:'1001',description:'Vencimento base',qty:null,amount:8368.75,type:'abono'},
    {code:'1062',description:'Anuidades técnicas',qty:null,amount:3468.61,type:'abono'},
    {code:'1062',description:'Anuidades técnicas Reg.',period:'09/2025',qty:null,amount:167.38,type:'abono'},
    {code:'1091',description:'Venc. seniorid. PNT',qty:23,amount:2887.19,type:'abono'},
    {code:'2171',description:'Med. Compens. PNT-Folgas',period:'09/2025',qty:2,amount:1673.75,type:'abono'},
    {code:'2182',description:'Venc. horário folgas',period:'09/2025',qty:9.78,amount:2455.39,type:'abono'},
    {code:'2407',description:'Limite 1 BlockPay VB/H',period:'09/2025',qty:4.67,amount:1172.46,type:'abono'},
    {code:'2375',description:'Per Diem A',period:'09/2025',qty:15,amount:4500,type:'abono'},
    {code:'2369',description:'Per Diem B',period:'09/2025',qty:3,amount:540,type:'abono'},
    {code:'',description:'Segurança Social',qty:null,amount:2793.37,type:'desconto'}]};
  renderSlip(); toast('Exemplo com um erro nas horas em folga');
};

const ST={ok:['ok','certo'],bad:['b','a menos'],more:['ok','a mais'],warn:['w','verificar'],info:['','']};
const dec=(x)=>String(x).replace('.',',');
function renderSlip(){
  if(!curSlip){ $('slipOut').innerHTML=''; return; }
  const ym=curSlip.month&&curSlip.year?ymOf(curSlip.month,curSlip.year):null;
  const prevYm=ym?(()=>{const d=new Date(curSlip.year,curSlip.month-2,1);return ymOf(d.getMonth()+1,d.getFullYear());})():null;
  const prev=S.slips.find(x=>x.ym===prevYm);
  E.at(curSlip.year&&curSlip.month?`${curSlip.year}-${String(curSlip.month).padStart(2,'0')}-15`:undefined);
  const p=profileEng();
  const v=Verify.verify(curSlip,{vb:p.vb,pdA:p.pdA,pdB:p.pdB,holiday:p.holiday},{vbPrev:prev?.vb,rules:E.R()});
  const mi=ym?Verify.matchInvites(v,S.invites,ym):null;
  curSlip._v=v;
  const rc=v.readCheck; const alerts=[];
  if(rc.abOk===false) alerts.push(['warn',`A soma dos abonos lidos (${fe(rc.sumAb)}) não bate com o total do recibo (${fe(curSlip.totals.abonos)}). Pode faltar ou estar mal lida alguma linha — toca numa linha para corrigir.`]);
  if(rc.abOk===true) alerts.push(['ok','Leitura confirmada: a soma das linhas bate com o total de abonos do recibo.']);
  if(mi&&mi.due.length){
    if(!mi.daysOk||!mi.hoursOk) alerts.push(['bad',`<b>Convites com pagamento previsto neste recibo:</b> esperava ${mi.expDays}${mi.expDaysMax>mi.expDays?`–${mi.expDaysMax}`:''} folga(s) e ${dec(mi.expHours)} h; o recibo tem ${mi.paid.daysQty} folga(s) (2171) e ${dec(mi.paid.hoursQty)} h (2182). Confirma se o resto vem no mês seguinte ou reclama.`]);
    else alerts.push(['ok',`Os convites registados com pagamento neste mês estão no recibo: ${mi.paid.daysQty} folga(s) e ${dec(mi.paid.hoursQty)} h.`]);
  }
  const head=v.bad
    ?`<div class="small" style="color:#ffd0d4">Possível pagamento a menos</div><div class="big mono">${fe(v.missing)}</div><div class="range">${v.bad} rubrica(s) abaixo do valor das regras</div>`
    :`<div class="small" style="color:#bff0d9">${v.checked?'Tudo certo nas rubricas verificáveis':'Sem rubricas verificáveis'}</div><div class="big">${v.checked?'✓ Pago certo':'—'}</div><div class="range">${v.checked} rubrica(s) conferidas com as regras · VB base ${fe(v.vb)}</div>`;
  $('slipOut').innerHTML=`
  <div class="card total" style="background:${v.bad?'linear-gradient(160deg,#5a1119,#8a1f28)':'linear-gradient(160deg,#0b3a2a,#13704d)'}">${head}</div>
  ${alerts.map(([c,t])=>`<div class="alert ${c}">${t}</div>`).join('')}
  <div class="card">
    <div class="row sp"><h2>Recibo de</h2><div class="row" style="gap:6px"><select id="sm" style="width:auto;padding:6px 8px;font-size:14px">${MONTHS.map((m,i)=>`<option value="${i+1}" ${curSlip.month===i+1?'selected':''}>${m}</option>`).join('')}</select><input id="sy" type="number" value="${curSlip.year||''}" style="width:84px;padding:6px 8px;font-size:14px"></div></div>
    <p class="small" style="margin:4px 0 8px">Toca numa linha para corrigir a leitura.</p>
    <div>${v.lines.map((l,i)=>{const st=ST[l.status]||ST.info;
      return `<div class="sl ${l.type==='desconto'?'desc':''}" data-i="${i}"><div class="d"><span class="code">${l.code||'—'}</span>${l.description||''}${l.period?` <span class="small">PER. ${l.period}</span>`:''}</div><div class="a">${l.type==='desconto'?'−':''}${fe(l.amount)}</div>
      <div class="n">${l.qty!=null?`<span class="mono">QT ${dec(l.qty)}</span>·`:''}${st[1]?`<span class="tag ${st[0]}">${st[1]}</span>`:''}${l.expected!=null?`<span>esperado <b class="mono">${fe(l.expected)}</b>${l.diff&&Math.abs(l.diff)>0.05?` (${l.diff>0?'+':''}${fe(l.diff)})`:''}</span>`:''}<span>${l.note||''}</span></div></div>`;}).join('')}</div>
    <div class="row" style="margin-top:12px"><button class="btn ghost sm" id="addLine">+ Linha</button></div>
  </div>
  ${curSlip.source==='exemplo'?'<p class="small" style="text-align:center">Exemplo — não é guardado.</p>':`<div class="card"><button class="btn green" id="saveSlip">Guardar recibo${mi&&mi.due.length?' e marcar convites como pagos':''}</button></div>`}`;
  $('sm').onchange=e=>{curSlip.month=+e.target.value;renderSlip();};
  $('sy').onchange=e=>{curSlip.year=+e.target.value;renderSlip();};
  document.querySelectorAll('#slipOut .sl').forEach(el=>el.onclick=()=>editLine(+el.dataset.i));
  $('addLine').onclick=()=>{curSlip.lines.push({code:'',description:'',qty:null,amount:0,type:'abono'});editLine(curSlip.lines.length-1);};
  if($('saveSlip')) $('saveSlip').onclick=saveSlip;
}
function esc(s){return String(s??'').replace(/&/g,'&amp;').replace(/"/g,'&quot;').replace(/</g,'&lt;');}
function editLine(i){
  const l=curSlip.lines[i];
  modal(`<h2 style="margin:0 0 6px">Linha do recibo</h2>
   <div class="grid2"><div><label class="f">Código</label><input id="e_c" value="${esc(l.code)}" inputmode="numeric"></div><div><label class="f">Tipo</label><select id="e_t"><option value="abono" ${l.type!=='desconto'?'selected':''}>Abono</option><option value="desconto" ${l.type==='desconto'?'selected':''}>Desconto</option></select></div></div>
   <label class="f">Descrição</label><input id="e_d" value="${esc(l.description)}">
   <div class="grid3"><div><label class="f">PER.</label><input id="e_p" value="${esc(l.period||'')}" placeholder="MM/AAAA"></div><div><label class="f">QT</label><input id="e_q" value="${l.qty==null?'':dec(l.qty)}" inputmode="decimal"></div><div><label class="f">Valor €</label><input id="e_a" value="${dec(l.amount)}" inputmode="decimal"></div></div>
   <div class="grid2" style="margin-top:14px"><button class="btn" id="e_ok">Guardar</button><button class="btn ghost" id="e_del" style="color:var(--bad)">Remover</button></div>`);
  $('e_ok').onclick=()=>{Object.assign(l,{code:$('e_c').value.trim(),type:$('e_t').value,description:$('e_d').value,period:$('e_p').value||null,qty:$('e_q').value.trim()===''?null:num($('e_q').value),amount:num($('e_a').value)});closeModal();renderSlip();};
  $('e_del').onclick=()=>{curSlip.lines.splice(i,1);closeModal();renderSlip();};
}
function saveSlip(){
  if(!curSlip.month||!curSlip.year){toast('Indica o mês do recibo');return;}
  const ym=ymOf(curSlip.month,curSlip.year); const v=curSlip._v;
  const lines=curSlip.lines.map(({code,description,period,qty,amount,type})=>({code,description,period:period||null,qty,amount,type}));
  S.slips=S.slips.filter(x=>x.ym!==ym);
  S.slips.push({ym,vb:v.vb,lines,totals:curSlip.totals||{},missing:v.missing,bad:v.bad,checked:v.checked,source:curSlip.source,saved:new Date().toISOString()});
  const mi=Verify.matchInvites(v,S.invites,ym);
  if(mi.due.length && (mi.paid.daysQty>0||mi.paid.hoursQty>0)){
    const amt=E.r2(mi.paid.hours+mi.paid.days+mi.paid.vac);
    mi.due.forEach(i=>{i.paid=true; i.paidAmt=dec(E.r2(amt/mi.due.length));});
  }
  persist(); toast('Recibo guardado'); renderSlipHist(); updateBadge();
}
function renderSlipHist(){
  const list=[...(S.slips||[])].sort((a,b)=>b.ym.localeCompare(a.ym));
  $('slipHist').innerHTML=list.length?list.map(x=>{const [y,m]=x.ym.split('-');
    return `<div class="sl" data-ym="${x.ym}"><div class="d"><b>${MONTHS[+m-1]} ${y}</b></div><div class="a">${x.bad?`<span class="tag b">−${fe(x.missing)}</span>`:'<span class="tag ok">certo</span>'}</div><div class="n">${x.checked} rubricas conferidas · ${{foto:'foto',pdf:'PDF',manual:'manual',exemplo:'exemplo'}[x.source]||''}</div></div>`;}).join('')
    :'<p class="small">Ainda não conferiste nenhum recibo.</p>';
  document.querySelectorAll('#slipHist .sl').forEach(el=>el.onclick=()=>{const x=S.slips.find(s=>s.ym===el.dataset.ym);const [y,m]=x.ym.split('-');curSlip={month:+m,year:+y,lines:JSON.parse(JSON.stringify(x.lines)),totals:x.totals||{},source:x.source};renderSlip();window.scrollTo(0,0);});
}
