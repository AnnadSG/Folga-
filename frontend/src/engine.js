// ===== Motor de cálculo (RRRGS / AE TAP–SPAC) =====
const Engine = (() => {
  const r2 = (x) => Math.round((x + Number.EPSILON) * 100) / 100;

  // ---- Regras versionadas (vindas do servidor; estes são os valores de origem do RRRGS 30 OCT 23) ----
  const DEFAULT_RULES = {
    folga_hora_pct: 0.05, folga_dia_pct: 0.10, ferias_cedidas_pct: 0.25,
    limite1_pct: 0.03, limite2_pct: 0.06, senioridade_pct: 0.015,
    max_folgas_ano: 8, max_convites_trimestre: 2, max_ferias_cedidas_ano: 4, feriado_valor: 425,
    per_diem: {
      CTE: { WB: { A: 300, B: 180 }, 'NB-LC': { A: 300, B: 180 }, 'NB-MC': { A: 270, B: 180 } },
      OP: { WB: { A: 225, B: 135 }, 'NB-LC': { A: 225, B: 135 }, 'NB-MC': { A: 202.5, B: 135 } },
    },
    plafonds: {
      NB: { duty: { 28: ['89:40', '112:00'], 29: ['92:50', '116:00'], 30: ['96:00', '120:00'], 31: ['99:10', '124:00'] },
            block: { 28: ['56:00', '70:00'], 29: ['58:00', '72:30'], 30: ['60:00', '75:00'], 31: ['62:00', '77:30'] } },
      WB: { duty: { 28: ['97:00', '119:30'], 29: ['100:30', '123:45'], 30: ['104:00', '128:00'], 31: ['107:30', '132:15'] },
            block: { 28: ['60:40', '74:40'], 29: ['62:50', '77:20'], 30: ['65:00', '80:00'], 31: ['67:10', '82:40'] } },
    },
  };
  let RULESETS = [{ id: 0, name: 'RRRGS 13.ª-B (valores de origem)', valid_from: '2024-01-01', valid_to: null, data: DEFAULT_RULES }];
  let CUR = RULESETS[0];
  function setRulesets(list) {
    if (Array.isArray(list) && list.length) { RULESETS = list.slice().sort((a, b) => a.valid_from.localeCompare(b.valid_from)); CUR = RULESETS[RULESETS.length - 1]; }
  }
  // Escolhe a versão em vigor numa data (AAAA-MM-DD)
  function at(day) {
    day = day || new Date().toISOString().slice(0, 10);
    const ok = RULESETS.filter((r) => r.valid_from <= day && (!r.valid_to || r.valid_to >= day));
    CUR = ok.length ? ok[ok.length - 1] : RULESETS[0];
    return CUR.data;
  }
  const R = () => CUR.data;
  const ruleset = () => CUR;

  // "11:30" -> 690 min ; "11.5" ou "11,5" -> horas decimais
  function parseHM(s) {
    if (s === undefined || s === null) return 0;
    s = String(s).trim();
    if (!s) return 0;
    if (s.includes(':')) {
      const [h, m] = s.split(':');
      const hh = parseInt(h || '0', 10) || 0;
      const mm = parseInt(m || '0', 10) || 0;
      return hh * 60 + mm;
    }
    const v = parseFloat(s.replace(',', '.'));
    return isNaN(v) ? 0 : Math.round(v * 60);
  }
  const fmtHM = (min) => {
    const sign = min < 0 ? '-' : '';
    min = Math.abs(Math.round(min));
    return sign + Math.floor(min / 60) + ':' + String(min % 60).padStart(2, '0');
  };

  function rb(p) {
    const vs = p.vsAuto ? r2(p.vb * R().senioridade_pct * (p.seniority || 0)) : (p.vs || 0);
    return { vb: p.vb, ve: p.ve || 0, vs, rb: r2(p.vb + (p.ve || 0) + vs) };
  }

  // days: [{date, planned:'OFF'|'WORK', act:'FLIGHT'|'XCREW'|'LAYOVER'|'NONE', duty:'HH:MM', holiday:bool}]
  function simulateInvite(p, days) {
    const hourly = p.vb * R().folga_hora_pct, dayAdd = p.vb * R().folga_dia_pct;
    let offDutyMin = 0, offDaysWithDuty = 0, offLayover = 0, offTotal = 0;
    let pdA = 0, pdB = 0, holidays = 0;
    const rows = days.map((d) => {
      const duty = (d.act === 'FLIGHT' || d.act === 'XCREW') ? parseHM(d.duty) : 0;
      const off = d.planned === 'OFF';
      let pd = '';
      if (d.act === 'FLIGHT' || d.act === 'XCREW') { pdA++; pd = 'A'; }
      else if (d.act === 'LAYOVER') { pdB++; pd = 'B'; }
      if (d.holiday && d.act !== 'NONE') holidays++;
      if (off) {
        offTotal++;
        if (duty > 0) { offDutyMin += duty; offDaysWithDuty++; }
        else if (d.act === 'LAYOVER') offLayover++;
      }
      return {
        ...d, dutyMin: duty, off, pd,
        hoursAmt: off ? r2((duty / 60) * hourly) : 0,
        dayAmt: off && (duty > 0) ? r2(dayAdd) : 0,
        dayAmtIfLayover: off && duty === 0 && d.act === 'LAYOVER' ? r2(dayAdd) : 0,
      };
    });
    const hoursAmt = r2((offDutyMin / 60) * hourly);
    const daysSure = r2(offDaysWithDuty * dayAdd);
    const daysLayover = r2(offLayover * dayAdd);
    const perDiem = r2(pdA * p.pdA + pdB * p.pdB);
    const hol = r2(holidays * p.holiday);
    const min = r2(hoursAmt + daysSure + perDiem + hol);
    const max = r2(min + daysLayover);
    return {
      rows, hourly: r2(hourly), dayAdd: r2(dayAdd),
      offDutyMin, offDaysWithDuty, offLayover, offTotal,
      pdA, pdB, holidays,
      hoursAmt, daysSure, daysLayover, perDiem, hol, min, max,
    };
  }

  // RRRGS 13.ª-B n.º6: 2 convites aceites por trimestre; pagamento máx. de 8 dias de folga/ano
  // (horas pagas só as realizadas nesses 8 dias); férias cedidas máx. 4/ano.
  function limits(invites, year, newInvite) {
    const inYear = invites.filter((i) => i.year === year);
    const dutyDays = inYear.reduce((s, i) => s + (i.offDaysWithDuty || 0), 0);
    const layDays = inYear.reduce((s, i) => s + (i.offLayover || 0), 0);
    const vacDays = inYear.reduce((s, i) => s + (i.vacationDays || 0), 0);
    let invQ = 0, quarter = null;
    const ref = newInvite && newInvite.start ? new Date(newInvite.start + 'T12:00:00') : new Date();
    quarter = Math.floor(ref.getMonth() / 3) + 1;
    invQ = invites.filter((i) => i.kind === 'INVITE' && i.start && (i.offDaysWithDuty || i.offLayover) &&
      new Date(i.start + 'T12:00:00').getFullYear() === ref.getFullYear() &&
      Math.floor(new Date(i.start + 'T12:00:00').getMonth() / 3) + 1 === quarter).length;
    const rr = R();
    return { dutyDays, layDays, vacDays, invQ, quarter, capDays: rr.max_folgas_ano, capInv: rr.max_convites_trimestre, capVac: rr.max_ferias_cedidas_ano };
  }

  // reduceDays: dias de indisponibilidade (ex.: férias) — cada um reduz os limites na quota diária da tabela
  function payPlafond(p, blockMin, dutyMin, daysInMonth, reduceDays = 0) {
    const f = R().plafonds[p.fleetGroup || 'WB'];
    const calc = (min, tab) => {
      const [B1, B2] = tab[daysInMonth].map(parseHM);
      const [d1, d2] = tab[30].map(parseHM).map((x) => x / 30);
      const L1 = Math.max(0, Math.round(B1 - reduceDays * d1)), L2 = Math.max(0, Math.round(B2 - reduceDays * d2));
      const over1 = Math.max(0, Math.min(min, L2) - L1), over2 = Math.max(0, min - L2);
      const a1 = r2((over1 / 60) * p.vb * R().limite1_pct), a2 = r2((over2 / 60) * p.vb * R().limite2_pct);
      return { L1, L2, over1, over2, a1, a2, total: r2(a1 + a2) };
    };
    const b = calc(blockMin, f.block), d = calc(dutyMin, f.duty);
    return { block: b, duty: d, best: d.total > b.total ? 'duty' : 'block', total: Math.max(b.total, d.total) };
  }


  // ---- Estimativa de um mês a partir da escala ----
  // days: [{date:'AAAA-MM-DD', type:'FLIGHT'|'XCREW'|'LAYOVER'|'OFF'|'STBY'|'VAC'|'TRAIN'|'NONE', duty:'hh:mm', block:'hh:mm', offOriginal:bool, holiday:bool}]
  // totals: {block:'hh:mm', duty:'hh:mm'} lidos da escala (opcional; senão soma os dias)
  function estimateMonth(p, year, month, days, totals = {}) {
    const dim = new Date(year, month, 0).getDate();
    const work = (t) => t === 'FLIGHT' || t === 'XCREW';
    let pdA = 0, pdB = 0, hol = 0, vac = 0, sumBlock = 0, sumDuty = 0, offBlock = 0, offDuty = 0;
    const offRows = [];
    days.forEach((d) => {
      const duty = parseHM(d.duty), block = parseHM(d.block);
      if (work(d.type)) pdA++; else if (d.type === 'LAYOVER') pdB++;
      if (d.type === 'VAC') vac++;
      if (d.holiday && (work(d.type) || d.type === 'LAYOVER' || d.type === 'STBY' || d.type === 'TRAIN')) hol++;
      sumBlock += block; sumDuty += duty;
      if (d.offOriginal && (work(d.type) || d.type === 'LAYOVER')) {
        offRows.push({ planned: 'OFF', act: d.type, duty: d.duty || '' });
        offBlock += block; offDuty += duty;
      }
    });
    const blockTotal = totals.block ? parseHM(totals.block) : sumBlock;
    const dutyTotal = totals.duty ? parseHM(totals.duty) : sumDuty;
    // As horas pagas pela 13.ª-B não contam para os plafonds (n.º 5). Os totais "credit" do Portal DOV
    // já as excluem; só se retiram quando o total é a soma dos dias.
    const blockCredit = totals.block ? blockTotal : Math.max(0, blockTotal - offBlock);
    const dutyCredit = totals.duty ? dutyTotal : Math.max(0, dutyTotal - offDuty);
    const pay = payPlafond(p, blockCredit, dutyCredit, dim, vac);
    const inv = simulateInvite(p, offRows);
    const rb0 = rb(p);
    const perDiem = r2(pdA * p.pdA + pdB * p.pdB);
    const holAmt = r2(hol * p.holiday);
    const varMin = r2(perDiem + pay.total + inv.hoursAmt + inv.daysSure + holAmt);
    return {
      dim, rb: rb0, pdA, pdB, perDiem, hol, holAmt, vac, pay, inv,
      blockTotal, dutyTotal, blockCredit, dutyCredit, offRows: offRows.length,
      varMin, varMax: r2(varMin + inv.daysLayover),
    };
  }

  return { r2, parseHM, fmtHM, rb, payPlafond, simulateInvite, estimateMonth, limits, setRulesets, at, R, ruleset, DEFAULT_RULES };
})();
if (typeof module !== 'undefined') module.exports = Engine;
