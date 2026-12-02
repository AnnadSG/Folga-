// Testes do motor de cálculo com valores reais de recibos.  Uso: node frontend/tests/engine.test.js
const assert = require('assert');
const E = require('../src/engine.js');
const V = require('../src/verify.js');

E.at('2025-10-01');
// BlockPay maio/2025: 8,50 h acima do Limite 1 com VB 8.368,75 → 2.134,03 €
assert.strictEqual(E.payPlafond({ vb: 8368.75, fleetGroup: 'WB' }, (65 + 8.5) * 60, 0, 30).total, 2134.03);
// Plafonds exatos da tabela 3.1
assert.strictEqual(E.fmtHM(E.payPlafond({ vb: 1, fleetGroup: 'WB' }, 0, 0, 28).duty.L2), '119:30');
// 13.ª-B: 10 h em folga + 1 folga com VB 8.878,41
const s = E.simulateInvite({ vb: 8878.41, pdA: 300, pdB: 180, holiday: 425 }, [{ planned: 'OFF', act: 'FLIGHT', duty: '10:00' }]);
assert.strictEqual(s.hoursAmt, 4439.21);
assert.strictEqual(s.daysSure, 887.84);
// Versões: a regra certa por data
E.setRulesets([
  { valid_from: '2024-01-01', valid_to: '2026-12-31', data: E.DEFAULT_RULES },
  { valid_from: '2027-01-01', valid_to: null, data: { ...E.DEFAULT_RULES, max_folgas_ano: 10 } },
]);
E.at('2027-02-01'); assert.strictEqual(E.limits([], 2027).capDays, 10);
E.at('2026-05-01'); assert.strictEqual(E.limits([], 2026).capDays, 8);
// Verificador de recibos: outubro/2025 certo; horas de folga a 3% detetadas
const L = (code, description, qty, amount) => ({ code, description, qty, amount, type: 'abono' });
const ok = V.verify({ lines: [L('1001', 'Vencimento base', null, 8368.75), L('2182', 'Venc. horário folgas', 9.78, 4092.32), L('2171', 'Med. Compens. PNT-Folgas', 2, 1673.75), L('2407', 'Limite 1 BlockPay VB/H', 4.67, 1172.46)] }, { vb: 8368.75, pdA: 300, pdB: 180, holiday: 425 });
assert.strictEqual(ok.bad, 0);
const bad = V.verify({ lines: [L('1001', 'Vencimento base', null, 8368.75), L('2182', 'Venc. horário folgas', 15.48, 3886.45)] }, { vb: 8368.75, pdA: 300, pdB: 180, holiday: 425 });
assert.strictEqual(bad.missing, 2590.96);
console.log('Todos os testes do motor passaram ✓');
