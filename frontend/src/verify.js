// ===== Verificador de recibos (RRRGS) =====
const Verify = (() => {
  const r2 = (x) => Math.round((x + Number.EPSILON) * 100) / 100;
  const norm = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');

  // Ordem importa: a primeira regra que corresponde vence
  const RULES = [
    { k: 'VB',    codes: ['1001'], re: /vencimento base|venc\.? base/ },
    { k: 'VE',    codes: ['1062'], re: /anuidade/ },
    { k: 'VS',    codes: ['1091'], re: /senior/ },
    { k: 'BP2',   codes: [],       re: /limite\s*2/ },
    { k: 'BP1',   codes: ['2407'], re: /limite\s*1|block\s*pay|blockpay/ },
    { k: 'FOLGA_H', codes: ['2182'], re: /hor[aá]?r?i?o?.*folga|venc.*hor.*folg/ },
    { k: 'FOLGA_D', codes: ['2171'], re: /compens.*folga/ },
    { k: 'FERIAS_C', codes: ['2172'], re: /compens.*ferias/ },
    { k: 'FERIADO', codes: ['2419'], re: /feriado/ },
    { k: 'PD_A',  codes: ['2375', '2449'], re: /per\s*diem\s*a\b|\bpd\s*a\b/ },
    { k: 'PD_B',  codes: ['2369'], re: /per\s*diem\s*b\b|\bpd\s*b\b/ },
  ];
  const LABEL = {
    VB: 'Vencimento base', VE: 'Anuidades técnicas (VE)', VS: 'Senioridade (VS)',
    BP1: 'BlockPay/DutyPay Limite 1', BP2: 'BlockPay/DutyPay Limite 2',
    FOLGA_H: 'Horas em folga', FOLGA_D: 'Folgas disponibilizadas',
    FERIAS_C: 'Férias cedidas', FERIADO: 'Feriado', PD_A: 'Per Diem A', PD_B: 'Per Diem B',
  };

  function classify(line) {
    const code = String(line.code || '').replace(/\D/g, '');
    const d = norm(line.description);
    const retro = /regulari|retroat|\breg\b|acerto|dif\.?\s/.test(d);
    for (const r of RULES) {
      if ((code && r.codes.includes(code)) || r.re.test(d)) return { kind: r.k, retro };
    }
    return { kind: null, retro };
  }

  // profile: {vb, pdA, pdB, holiday}; slip: {month,year, lines:[{code,description,period,qty,amount,type}], totals}
  function verify(slip, profile, opts = {}) {
    const RR = opts.rules || { limite1_pct: 0.03, limite2_pct: 0.06, folga_hora_pct: 0.05, folga_dia_pct: 0.10, ferias_cedidas_pct: 0.25, senioridade_pct: 0.015 };
    const pctTxt = (x) => String(Math.round(x * 1000) / 10).replace('.', ',') + '%';
    const lines = (slip.lines || []).map((l) => ({
      ...l, qty: l.qty === '' || l.qty == null ? null : Number(l.qty), amount: Number(l.amount) || 0,
    }));
    const vbLine = lines.find((l) => classify(l).kind === 'VB' && !classify(l).retro && l.amount > 0);
    const vb = vbLine ? vbLine.amount : profile.vb;
    const vbAlt = opts.vbPrev && opts.vbPrev !== vb ? opts.vbPrev : null; // VB anterior, para rubricas do mês anterior
    const tol = (q) => Math.max(0.05, 0.006 * (q || 1));

    const res = lines.map((l) => {
      const { kind, retro } = classify(l);
      const out = { ...l, kind, label: kind ? LABEL[kind] : null, status: 'info', expected: null, note: '' };
      if (l.type === 'desconto') { out.status = 'info'; out.note = 'Desconto'; return out; }
      if (!kind) { out.note = 'Rubrica sem regra automática'; return out; }
      if (retro) { out.note = 'Regularização/retroativo — confere o mês a que se refere'; return out; }
      const q = l.qty;
      const check = (expected, note, tolerance) => {
        out.expected = r2(expected);
        const diff = r2(l.amount - expected);
        out.diff = diff;
        const t = tolerance ?? tol(q);
        out.status = Math.abs(diff) <= t ? 'ok' : diff < 0 ? 'bad' : 'more';
        out.note = note;
      };
      const pct = { BP1: RR.limite1_pct, BP2: RR.limite2_pct, FOLGA_H: RR.folga_hora_pct, FOLGA_D: RR.folga_dia_pct, FERIAS_C: RR.ferias_cedidas_pct }[kind];
      if (kind === 'VB') {
        out.status = profile.vb && l.amount > profile.vb + 0.01 ? 'warn' : 'ok';
        out.note = out.status === 'warn' ? `Maior que o VB do perfil (${profile.vb}) — atualiza o perfil` : 'Base de cálculo das percentagens deste recibo';
      } else if (kind === 'VE') {
        out.status = 'info'; out.note = 'Depende do escalão de anuidades — compara com o mês anterior';
      } else if (kind === 'VS') {
        if (q) check(q * RR.senioridade_pct * vb, `${q} × ${pctTxt(RR.senioridade_pct)} × VB`, 0.5);
        else out.note = 'Sem QT de senioridade';
      } else if (pct) {
        if (q == null) { out.note = 'Falta a quantidade (QT)'; return out; }
        check(q * pct * vb, `${q} × ${pctTxt(pct)} × ${vb.toFixed(2)}`);
        if (out.status !== 'ok' && vbAlt) {
          const alt = r2(q * pct * vbAlt);
          if (Math.abs(l.amount - alt) <= tol(q)) { out.status = 'ok'; out.expected = alt; out.note += ' (com o VB anterior — rubrica do mês anterior)'; }
        }
      } else if (kind === 'PD_A' || kind === 'PD_B' || kind === 'FERIADO') {
        const unit = kind === 'PD_A' ? profile.pdA : kind === 'PD_B' ? profile.pdB : profile.holiday;
        if (q == null) { out.note = 'Falta a quantidade (QT)'; return out; }
        check(q * unit, `${q} × ${unit}`, 0.02);
      }
      return out;
    });

    // Auto-verificação da leitura: soma dos abonos = total de abonos
    const sumAb = r2(lines.filter((l) => l.type !== 'desconto').reduce((s, l) => s + l.amount, 0));
    const sumDesc = r2(lines.filter((l) => l.type === 'desconto').reduce((s, l) => s + Math.abs(l.amount), 0));
    const t = slip.totals || {};
    const readCheck = {
      sumAb, sumDesc,
      abOk: t.abonos == null ? null : Math.abs(sumAb - Number(t.abonos)) <= 0.05,
      descOk: t.descontos == null ? null : Math.abs(sumDesc - Number(t.descontos)) <= 0.05,
      netOk: t.abonos == null || t.descontos == null || t.liquido == null ? null :
        Math.abs(Number(t.abonos) - Number(t.descontos) - Number(t.liquido)) <= 0.05,
    };
    const bad = res.filter((x) => x.status === 'bad');
    const missing = r2(bad.reduce((s, x) => s - x.diff, 0));
    const checked = res.filter((x) => ['ok', 'bad', 'more'].includes(x.status)).length;
    return { vb, lines: res, readCheck, missing, bad: bad.length, checked };
  }

  // Liga um recibo aos convites registados cujo pagamento cai neste mês
  function matchInvites(result, invites, ym) {
    const due = invites.filter((i) => i.payMonth === ym);
    const sum = (k) => r2(result.lines.filter((l) => l.kind === k && !classify(l).retro).reduce((s, l) => s + l.amount, 0));
    const qty = (k) => result.lines.filter((l) => l.kind === k).reduce((s, l) => s + (Number(l.qty) || 0), 0);
    const paid = { hours: sum('FOLGA_H'), days: sum('FOLGA_D'), hoursQty: qty('FOLGA_H'), daysQty: qty('FOLGA_D'), vac: sum('FERIAS_C') };
    const expDays = due.reduce((s, i) => s + (i.offDaysWithDuty || 0), 0);
    const expDaysMax = expDays + due.reduce((s, i) => s + (i.offLayover || 0), 0);
    const expHours = due.reduce((s, i) => s + (i.dutyMin || 0), 0) / 60;
    return { due, paid, expDays, expDaysMax, expHours: r2(expHours),
      daysOk: !due.length || (paid.daysQty >= expDays - 0.001),
      hoursOk: !due.length || (paid.hoursQty >= expHours - 0.02) };
  }

  return { classify, verify, matchInvites, LABEL };
})();
if (typeof module !== 'undefined') module.exports = Verify;
