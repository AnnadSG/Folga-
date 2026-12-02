// ================= ESCALA (mês completo) =================
const DTYPES=[['FLIGHT','Voo'],['XCREW','Extra-crew / posic.'],['LAYOVER','Estadia'],['OFF','Folga'],['STBY','Assistência'],['VAC','Férias'],['TRAIN','Formação / sim.'],['NONE','Sem serviço']];
const DTYPE=Object.fromEntries(DTYPES);
const DSHORT={FLIGHT:'Voo',XCREW:'Extra-crew',LAYOVER:'Estadia',OFF:'Folga',STBY:'Assistência',VAC:'Férias',TRAIN:'Formação',NONE:'—'};
const DCOLOR={FLIGHT:'#0b1f3a',XCREW:'#13305a',LAYOVER:'#5d6b80',OFF:'#13a36e',STBY:'#c77700',VAC:'#7a4ab0',TRAIN:'#2b6cb0',NONE:'#b9c4d4'};
let rosterYM=null, rosterCtl=null;

const ROSTER_PROMPT=`Estás a ler o planeamento mensal (escala) de um piloto da TAP, exportado do Portal DOV ou fotografado. Extrai CADA dia do mês e os totais. Responde só com JSON, neste formato:
{"month":11,"year":2026,"days":[{"date":"2026-11-20","type":"XCREW","route":"LIS-OPO","start":"10:15","end":"12:05","duty":"1:50","block":"0:55","offOriginal":false,"notes":""}],"totals":{"block":"78:10","duty":"120:30","block_credit":null,"duty_credit":null}}
Tipos de dia (type):
- FLIGHT: voo em que opera (comandante ou oficial).
- XCREW: extra-crew, dead-head, posicionamento ou manning.
- LAYOVER: dia em estadia fora da base sem voar.
- OFF: folga (OFF, DO, folga semanal). STBY: assistência / standby / reserva (ex.: H24).
- VAC: férias. TRAIN: formação, simulador, e-learning, exames médicos. NONE: dia sem serviço nem folga indicada.
Regras:
- duty: tempo de serviço do dia (apresentação até ao fim do serviço) em hh:mm. block: tempo de voo do dia em hh:mm. Se não aparecerem, usa null — não calcules a partir de horas de fusos diferentes.
- Num dia com vários setores, soma-os e lista a rota completa (ex.: "LIS-OPO-GRU").
- offOriginal: true só se a escala indicar explicitamente que o dia era folga e foi trocado por serviço (convite, folga trabalhada). Caso contrário false.
- totals: copia os totais de Block e Duty (e Block/Duty credit) se a escala os mostrar; senão null.
- Copia exatamente o que está escrito; se algo estiver ilegível usa null. Nunca inventes dias.`;

function ymNow(){const d=new Date();return {y:d.getFullYear(),m:d.getMonth()+1};}
function curRoster(){
  if(!S.rosters) S.rosters={};
  if(!rosterYM){const n=ymNow(); rosterYM=ymOf(n.m,n.y);}
  if(!S.rosters[rosterYM]){const [y,m]=rosterYM.split('-').map(Number); S.rosters[rosterYM]={year:y,month:m,days:{},totals:{},source:'manual'};}
  return S.rosters[rosterYM];
}
function setRosterRead(html){ $('rosterRead').innerHTML=html; }

function renderRoster(){
  const r=curRoster(); const dim=new Date(r.year,r.month,0).getDate();
  $('rosterMonth').innerHTML=MONTHS.map((m,i)=>`<option value="${i+1}" ${r.month===i+1?'selected':''}>${m}</option>`).join('');
  $('rosterYear').value=r.year;
  let rows='';
  for(let d=1; d<=dim; d++){
    const iso=`${r.year}-${String(r.month).padStart(2,'0')}-${String(d).padStart(2,'0')}`;
    const x=r.days[iso]||{type:'NONE'}; const dt=new Date(iso+'T12:00:00');
    const hrs=[x.duty?`duty ${x.duty}`:'',x.block?`block ${x.block}`:''].filter(Boolean).join(' · ');
    rows+=`<div class="sl rday" data-d="${iso}" style="grid-template-columns:58px 1fr">
      <div class="d" style="font-weight:600">${WD[dt.getDay()]} ${d}</div>
      <div class="d" style="display:flex;flex-wrap:wrap;gap:6px;align-items:center"><span class="tag" style="background:${DCOLOR[x.type]}1f;color:${DCOLOR[x.type]}">${DSHORT[x.type]||x.type}</span>${x.route?`<span class="mono" style="font-size:13px;white-space:nowrap">${esc(x.route)}</span>`:''}${x.offOriginal?'<span class="tag ok">era OFF</span>':''}${x.holiday?'<span class="tag w">feriado</span>':''}</div>
      ${hrs?`<div class="n" style="padding-left:68px">${hrs}</div>`:''}</div>`;
  }
  $('rosterDays').innerHTML=rows;
  $('rosterBlock').value=r.totals.block||''; $('rosterDuty').value=r.totals.duty||'';
  document.querySelectorAll('#rosterDays .rday').forEach(el=>el.onclick=()=>editRosterDay(el.dataset.d));
  renderRosterResult();
}

function renderRosterResult(){
  const r=curRoster(); E.at(`${r.year}-${String(r.month).padStart(2,'0')}-15`); const RR=E.R(); const p=profileEng();
  const days=Object.entries(r.days).map(([date,x])=>({date,...x}));
  const est=E.estimateMonth(p,r.year,r.month,days,r.totals);
  const nm=new Date(r.year,r.month,1); const payTxt=`${MONTHS[nm.getMonth()]} ${nm.getFullYear()}`;
  const lim=E.limits(S.invites.filter(i=>i.source!=='escala:'+rosterYM),r.year,{start:`${r.year}-${String(r.month).padStart(2,'0')}-01`});
  const alerts=[];
  if(!days.length) alerts.push(['info','Ainda sem dias. Lê a escala por foto/PDF, carrega o exemplo ou toca num dia para o preencher.']);
  if(days.length && !r.totals.block && !r.totals.duty) alerts.push(['warn','A escala não trouxe totais de Block/Duty: o BlockPay/DutyPay usa a soma dos dias. Se o Portal DOV mostrar os totais (credit), escreve-os em baixo.']);
  if(est.inv.offDaysWithDuty && lim.dutyDays+est.inv.offDaysWithDuty>lim.capDays) alerts.push(['bad',`Os dias OFF com serviço deste mês levam o ano a ${lim.dutyDays+est.inv.offDaysWithDuty} de ${lim.capDays} folgas pagas — acima do máximo; os dias a mais não são pagos pela 13.ª-B.`]);
  if(days.some(d=>d.offOriginal&&(d.type==='FLIGHT'||d.type==='XCREW')&&!E.parseHM(d.duty))) alerts.push(['warn','Há dias "era OFF" com serviço sem duty: as horas a '+pc(RR.folga_hora_pct)+' estão subestimadas.']);
  if(est.inv.daysLayover) alerts.push(['warn',`${est.inv.offLayover} dia(s) "era OFF" em estadia: os ${pc(RR.folga_dia_pct)} por folga podem ou não ser contados — o máximo inclui-os.`]);
  const x=est.pay[est.pay.best]; const payName=est.pay.best==='duty'?'DutyPay':'BlockPay';
  const totMin=E.r2(est.rb.rb+est.varMin), totMax=E.r2(est.rb.rb+est.varMax);
  $('rosterResult').innerHTML=`
  <div class="card total">
    <div class="small" style="color:#cfd8e6">Bruto estimado no recibo de ${payTxt}</div>
    <div class="big mono">${fe(totMin)}</div>
    <div class="range">${totMax>totMin?`até <b class="mono">${fe(totMax)}</b> · `:''}RB ${fe(est.rb.rb)} + variáveis de ${MONTHS[r.month-1]} ${fe(est.varMin)}</div>
  </div>
  ${alerts.map(([c,t])=>`<div class="alert ${c}">${t}</div>`).join('')}
  <div class="card">
    <h2>Variáveis de ${MONTHS[r.month-1]}</h2>
    <p class="sub">Pagos no recibo de ${payTxt}. Estimativa a partir do planeado — atrasos e alterações mudam os valores.</p>
    ${line('Per Diem A · 2375',`${est.pdA} dia(s) com voo/extra-crew × ${fe(p.pdA)}`,fe(est.pdA*p.pdA))}
    ${line('Per Diem B · 2369',`${est.pdB} dia(s) de estadia × ${fe(p.pdB)}`,fe(est.pdB*p.pdB))}
    ${line(`${payName} · 2407`,`Block ${E.fmtHM(est.blockCredit)} · Duty ${E.fmtHM(est.dutyCredit)} contra L1 ${E.fmtHM(x.L1)} / L2 ${E.fmtHM(x.L2)} (${p.fleetGroup}, ${est.dim} dias${est.vac?`, −${est.vac} dia(s) de férias`:''}) — ${E.fmtHM(x.over1)} a ${pc(RR.limite1_pct)}${x.over2?` + ${E.fmtHM(x.over2)} a ${pc(RR.limite2_pct)}`:''}`,fe(est.pay.total))}
    ${est.offRows?line(`Horas em folga · 2182 · ${pc(RR.folga_hora_pct)} VB`,`${E.fmtHM(est.inv.offDutyMin)} de duty em dias que eram OFF`,fe(est.inv.hoursAmt)):''}
    ${est.offRows?line(`Folgas disponibilizadas · 2171 · ${pc(RR.folga_dia_pct)} VB`,`${est.inv.offDaysWithDuty} dia(s) × ${fe(est.inv.dayAdd)}${est.inv.offLayover?` (+${est.inv.offLayover} em estadia a confirmar)`:''}`,fe(est.inv.daysSure)):''}
    ${est.hol?line('Feriados · 2419',`${est.hol} × ${fe(p.holiday)}`,fe(est.holAmt)):''}
    ${line('<b>Total variáveis</b>','',fe(est.varMin))}
  </div>
  <div class="card">
    <h2>Fixo do mês</h2>
    ${line('VB + VE + VS','Remuneração base mensal (RB)',fe(est.rb.rb))}
    <p class="small" style="margin:8px 0 0">Valores brutos. IRS, Segurança Social e outros descontos não incluídos.</p>
  </div>
  ${est.inv.offDaysWithDuty?`<div class="card"><button class="btn green" id="rosterSaveInv">Guardar dias "era OFF" no registo de folgas</button><p class="small" style="margin:8px 0 0">Conta para o limite anual e fica pronto para conferir no recibo.</p></div>`:''}`;
  if($('rosterSaveInv')) $('rosterSaveInv').onclick=()=>saveRosterInvite(days,est);
}

function saveRosterInvite(days,est){
  const r=curRoster(); const off=days.filter(d=>d.offOriginal).map(d=>d.date).sort();
  const nm=new Date(r.year,r.month,1); E.at(off[0]);
  S.invites=S.invites.filter(i=>i.source!=='escala:'+rosterYM);
  S.invites.push({id:Date.now().toString(36),kind:'INVITE',source:'escala:'+rosterYM,year:r.year,start:off[0],end:off[off.length-1],
    offDaysWithDuty:est.inv.offDaysWithDuty,offLayover:est.inv.offLayover,dutyMin:est.inv.offDutyMin,vacationDays:0,
    expectedMin:E.r2(est.inv.hoursAmt+est.inv.daysSure),expectedMax:E.r2(est.inv.hoursAmt+est.inv.daysSure+est.inv.daysLayover),
    perDiem:0,payMonth:nm.getFullYear()+'-'+String(nm.getMonth()+1).padStart(2,'0'),paid:null,paidAmt:''});
  persist(); toast('Guardado no registo de folgas'); updateBadge();
}

function editRosterDay(iso){
  const r=curRoster(); const x=r.days[iso]||{type:'NONE'}; const dt=new Date(iso+'T12:00:00');
  modal(`<h2 style="margin:0 0 6px">${WD[dt.getDay()]} ${dt.getDate()} ${MONTHS[dt.getMonth()]}</h2>
   <label class="f">Tipo</label><select id="r_t">${DTYPES.map(([k,l])=>`<option value="${k}" ${x.type===k?'selected':''}>${l}</option>`).join('')}</select>
   <label class="f">Rota / notas</label><input id="r_r" value="${esc(x.route||'')}" placeholder="ex.: OPO-GRU">
   <div class="grid2"><div><label class="f">Duty (hh:mm)</label><input id="r_d" value="${esc(x.duty||'')}" inputmode="decimal" placeholder="11:30"></div><div><label class="f">Block (hh:mm)</label><input id="r_b" value="${esc(x.block||'')}" inputmode="decimal" placeholder="10:05"></div></div>
   <div class="toggle"><span class="small"><b>Era OFF no planeamento publicado</b><br>Trabalho em folga (13.ª-B)</span><input type="checkbox" id="r_o" ${x.offOriginal?'checked':''}></div>
   <div class="toggle"><span class="small"><b>Feriado</b></span><input type="checkbox" id="r_h" ${x.holiday?'checked':''}></div>
   <div class="grid2" style="margin-top:12px"><button class="btn" id="r_ok">Guardar</button><button class="btn ghost" id="r_x">Limpar dia</button></div>`);
  $('r_ok').onclick=()=>{ r.days[iso]={type:$('r_t').value,route:$('r_r').value.trim(),duty:$('r_d').value.trim(),block:$('r_b').value.trim(),offOriginal:$('r_o').checked,holiday:$('r_h').checked}; persist(); closeModal(); renderRoster(); };
  $('r_x').onclick=()=>{ delete r.days[iso]; persist(); closeModal(); renderRoster(); };
}

async function readRoster(files){
  files=[...files]; if(!files.length) return;
  if(!sampleFn){ setRosterRead(`<div class="alert warn">A leitura automática da escala não está disponível aqui${HOSTED?' (só na versão claude.ai, por agora)':' (abre a app no claude.ai com sessão iniciada)'}. Toca em cada dia para o preencher.</div>`); return; }
  rosterCtl=new AbortController();
  setRosterRead(`<div class="alert info" style="display:flex;gap:10px;align-items:center"><span class="spin"></span><span style="flex:1">A ler a escala… pode demorar até um minuto.</span><button class="btn ghost sm" id="stopRoster">Parar</button></div>`);
  $('stopRoster').onclick=()=>rosterCtl.abort();
  try{
    let text='', imgs=[];
    for(const f of files){
      if(f.type==='application/pdf'||/\.pdf$/i.test(f.name)){ const o=await pdfToTextOrImages(f); text+=o.text; imgs.push(...o.imgs); }
      else imgs.push(...await fileToImages(f));
    }
    let prompt=ROSTER_PROMPT; const opts={signal:rosterCtl.signal,modelTier:'complex'};
    if(text) prompt+='\n\nTexto extraído do PDF da escala:\n<<<\n'+text.slice(0,80000)+'\n>>>';
    else {
      if(!imgLimits) throw {code:'images_unavailable'};
      imgs=imgs.slice(0,imgLimits.maxCount);
      prompt+=imgs.length>1?`\n\nAs ${imgs.length} imagens são partes da mesma escala, por ordem, com sobreposição: um dia que apareça em duas imagens conta só uma vez.`:'\n\nA imagem é uma captura ou fotografia da escala.';
      opts.images=imgs;
    }
    const data=await sampleFn.json(prompt,opts);
    if(!data||!Array.isArray(data.days)) throw {code:'invalid_json'};
    const y=+data.year||curRoster().year, m=+data.month||curRoster().month;
    rosterYM=ymOf(m,y);
    const okT=new Set(DTYPES.map(t=>t[0])); const days={};
    data.days.forEach(d=>{ if(!d||!/^\d{4}-\d{2}-\d{2}$/.test(d.date||'')) return; days[d.date]={type:okT.has(d.type)?d.type:'NONE',route:String(d.route||''),duty:d.duty||'',block:d.block||'',offOriginal:!!d.offOriginal,holiday:false}; });
    const t=data.totals||{};
    S.rosters[rosterYM]={year:y,month:m,days,totals:{block:t.block_credit||t.block||'',duty:t.duty_credit||t.duty||''},source:text?'pdf':'foto'};
    persist(); setRosterRead(`<div class="alert ok">Escala de ${MONTHS[m-1]} ${y} lida: ${Object.keys(days).length} dias. Confere os dias e marca os que <b>eram OFF</b> no planeamento publicado.</div>`); renderRoster();
  }catch(e){
    const c=e&&e.code;
    setRosterRead(`<div class="alert ${c==='cancelled'?'info':'bad'}">${(READ_ERR[c]||'Ocorreu um erro na leitura. Tenta novamente.').replace('o recibo','a escala')} Podes preencher os dias à mão.</div>`);
  }
}

function demoRoster(){
  rosterYM='2026-11';
  const D=(type,route,duty,block,o)=>({type,route,duty,block,offOriginal:!!o,holiday:false});
  S.rosters[rosterYM]={year:2026,month:11,source:'exemplo',totals:{block:'',duty:''},days:{
    '2026-11-01':D('OFF'),'2026-11-02':D('OFF'),
    '2026-11-03':D('FLIGHT','LIS-EWR','11:40','8:25'),'2026-11-04':D('LAYOVER','EWR'),'2026-11-05':D('FLIGHT','EWR-LIS','9:50','7:05'),
    '2026-11-06':D('OFF'),'2026-11-07':D('OFF'),'2026-11-08':D('OFF'),
    '2026-11-09':D('STBY','H24'),'2026-11-10':D('TRAIN','SIM','4:00',''),
    '2026-11-11':D('FLIGHT','LIS-GIG','12:10','9:40'),'2026-11-12':D('LAYOVER','GIG'),'2026-11-13':D('LAYOVER','GIG'),'2026-11-14':D('FLIGHT','GIG-LIS','11:20','9:05'),
    '2026-11-15':D('OFF'),'2026-11-16':D('OFF'),'2026-11-17':D('OFF'),'2026-11-18':D('OFF'),'2026-11-19':D('OFF'),
    '2026-11-20':D('XCREW','LIS-OPO','1:30','0:55',1),'2026-11-21':D('FLIGHT','OPO-GRU','11:30','10:05',1),
    '2026-11-22':D('LAYOVER','GRU','','',1),'2026-11-23':D('LAYOVER','GRU','','',1),'2026-11-24':D('LAYOVER','GRU','','',1),
    '2026-11-25':D('FLIGHT','GRU-OPO','11:46','9:31',1),'2026-11-26':D('XCREW','OPO-LIS','3:00','0:55',1),
    '2026-11-27':D('OFF'),'2026-11-28':D('OFF'),'2026-11-29':D('FLIGHT','LIS-LAD','9:30','7:40'),'2026-11-30':D('LAYOVER','LAD')}};
  persist(); renderRoster(); toast('Exemplo: novembro com uma rotação em folga');
}

// ---- modo do ecrã Simular ----
function setSimMode(m,save=true){
  if(save&&S.simMode!==m){ S.simMode=m; persist(); }
  document.querySelectorAll('#simMode .chip').forEach(c=>c.classList.toggle('on',c.dataset.m===m));
  $('simInvite').style.display=m==='invite'?'':'none';
  $('simMonth').style.display=m==='month'?'':'none';
  if(m==='month') renderRoster();
}
document.querySelectorAll('#simMode .chip').forEach(c=>c.onclick=()=>setSimMode(c.dataset.m));
$('rosterMonth').onchange=()=>{ rosterYM=ymOf(+$('rosterMonth').value,+$('rosterYear').value); renderRoster(); };
$('rosterYear').onchange=$('rosterMonth').onchange;
$('rosterBlock').oninput=e=>{ curRoster().totals.block=e.target.value; persist(); renderRosterResult(); };
$('rosterDuty').oninput=e=>{ curRoster().totals.duty=e.target.value; persist(); renderRosterResult(); };
$('rosterCam').onchange=e=>{ readRoster(e.target.files); e.target.value=''; };
$('rosterFile').onchange=e=>{ readRoster(e.target.files); e.target.value=''; };
$('rosterDemo').onclick=e=>{ e.preventDefault(); demoRoster(); };
$('rosterClear').onclick=e=>{ e.preventDefault(); const r=curRoster(); r.days={}; r.totals={}; persist(); renderRoster(); };
