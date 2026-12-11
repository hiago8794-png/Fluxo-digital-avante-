'use strict';
/* ══════════════════════════════════════════════════════════════════════════
 *  FLUXO DIGITAL · teste local (Node, sem navegador)
 * ──────────────────────────────────────────────────────────────────────────
 *  Valida o carregamento do módulo, os exports, os helpers numéricos, o RNG
 *  determinístico e a física do OsciladorVivo (amplitude 8–20 px e
 *  micro-exposição 0.01–0.03, conforme o briefing).
 *
 *  Uso:  node teste-local.js
 * ══════════════════════════════════════════════════════════════════════════ */

const m = require('./fluxo-digital.js');

let falhas = 0;
function ok(cond, nome) {
  if (cond) console.log('  \u2714 ' + nome);
  else { console.error('  \u2718 ' + nome); falhas++; }
}

console.log('Fluxo Digital · teste local\n');

console.log('Carregamento / exports:');
ok(Array.isArray(m.REGRAS) && m.REGRAS.length > 0, 'REGRAS de rede presentes');
ok(typeof m.MotorCMOS === 'function', 'MotorCMOS exportado');
ok(typeof m.OsciladorVivo === 'function', 'OsciladorVivo exportado');
ok(typeof m.criarResposta === 'function', 'criarResposta exportada');
ok(typeof m.Rede === 'object' && typeof m.Rede.decidir === 'function', 'Rede.decidir presente');
ok(m.PADRAO.fps === 30 && m.CONFIG.fps === 30, 'fps padrão = 30');

console.log('Integridade da config (sem undefined):');
const chaves = ['fps', 'largura', 'altura', 'grain', 'tremorMin', 'tremorMax',
  'exposicaoMin', 'exposicaoMax', 'vinheta', 'margemPan',
  'perfilAutomatico', 'envioAutomatico', 'envioAtrasoMs', 'qualidadeAutomatica'];
let semUndefined = true;
for (let i = 0; i < chaves.length; i++) {
  const k = chaves[i];
  if (m.CONFIG[k] === undefined || m.PADRAO[k] === undefined) {
    console.error('  \u2718 ' + k + ' est\u00e1 undefined');
    semUndefined = false;
  }
}
ok(semUndefined, 'CONFIG/PADRAO sem valores undefined');
ok(m.REGRAS.every(function (r) { return r.re instanceof RegExp; }), 'todas as REGRAS t\u00eam regex v\u00e1lida');

console.log('Diagn\u00f3stico de rede:');
ok(typeof m.Rede.testar === 'function', 'Rede.testar exposto');
const tr = m.Rede.testar('https://api.example.com/upload', 'POST');
ok(tr && tr.nome === 'upload-imagem', 'testar(/upload) \u2192 regra "upload-imagem" (' + (tr && tr.nome) + ')');

console.log('Helpers numéricos:');
ok(m.clamp(5, 0, 3) === 3 && m.clamp(-1, 0, 3) === 0, 'clamp');
ok(m.lerp(0, 10, 0.5) === 5, 'lerp');

console.log('RNG determinístico:');
const r1 = m.criarRng(12345), r2 = m.criarRng(12345);
ok(r1() === r2() && r1() === r2(), 'mesma semente → mesma sequência');

console.log('OsciladorVivo (1 passo a 30 fps):');
const osc = new m.OsciladorVivo(999);
osc.passo(1 / 30);
ok(osc.amplitude >= 8 && osc.amplitude <= 20, 'amplitude 8–20 px (' + osc.amplitude.toFixed(2) + ')');
ok(osc.alpha >= 0.01 && osc.alpha <= 0.03, 'micro-exposição 0.01–0.03 (' + osc.alpha.toFixed(4) + ')');
ok(Math.abs(osc.x) <= 30 && Math.abs(osc.y) <= 30, 'tremor x/y plausível (' + osc.x.toFixed(2) + ',' + osc.y.toFixed(2) + ')');

console.log('Estabilidade (5 s de simulação):');
let maxAmp = 0;
for (let i = 0; i < 150; i++) { osc.passo(1 / 30); maxAmp = Math.max(maxAmp, osc.amplitude); }
ok(maxAmp >= 8 && maxAmp <= (20 * 1.45 + 1), 'amplitude estável (' + maxAmp.toFixed(2) + ' px)');

console.log('');
if (falhas) { console.error('FALHOU: ' + falhas + ' verificação(ões).'); process.exit(1); }
console.log('Tudo certo. O fluxo-digital.js carrega e a física interna responde como esperado.');
