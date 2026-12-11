'use strict';
/* ══════════════════════════════════════════════════════════════════════════
 *  FLUXO DIGITAL · gerador de bookmarklet (aponta para o repositório GitHub)
 * ──────────────────────────────────────────────────────────────────────────
 *  Gera o bookmarklet que injeta o fluxo-digital.js direto do GitHub no
 *  navegador (Vivaldi). Nenhum token/segredo entra no código-fonte.
 *
 *  Uso:
 *    node gerar-bookmarklet.js <USUARIO> <REPO> [BRANCH|COMMIT] [ARQUIVO]
 *
 *  Exemplos:
 *    node gerar-bookmarklet.js meuuser fluxo-digital
 *    node gerar-bookmarklet.js meuuser fluxo-digital main fluxo-digital.js
 *    node gerar-bookmarklet.js meuuser fluxo-digital 894b0e0   # pinado no commit
 *
 *  Dica: para não pegar cache antigo do CDN, passe o HASH do commit (pinado).
 *  Purge manual do jsDelivr:
 *    https://purge.jsdelivr.net/gh/<USUARIO>/<REPO>@<BRANCH>/<ARQUIVO>
 *
 *  Saída:
 *    · imprime o bookmarklet (versão legível + versão codificada)
 *    · grava bookmarklet.txt e bookmarklet.html na pasta
 * ══════════════════════════════════════════════════════════════════════════ */

const fs = require('fs');
const path = require('path');

const usuario = process.argv[2];
const repo    = process.argv[3];
const branch  = process.argv[4] || 'main';
const arquivo = process.argv[5] || 'fluxo-digital.js';

if (!usuario || !repo) {
  console.error('Uso: node gerar-bookmarklet.js <USUARIO> <REPO> [BRANCH] [ARQUIVO]');
  console.error('Ex.:  node gerar-bookmarklet.js meuuser fluxo-digital');
  process.exit(1);
}

/* ── URLs de distribuição ── */
// jsDelivr: MIME application/javascript correto + cache CDN (recomendado)
const urlJsdelivr = 'https://cdn.jsdelivr.net/gh/' + usuario + '/' + repo + '@' + branch + '/' + arquivo;
// raw.githubusercontent.com: NÃO funciona para <script src> — envia
// X-Content-Type-Options: nosniff (o navegador bloqueia text/plain). Mantido só p/ referência.
const urlRaw = 'https://raw.githubusercontent.com/' + usuario + '/' + repo + '/' + branch + '/' + arquivo;

/* ── corpo do bookmarklet (a parte depois de "javascript:") ── */
function corpo(url) {
  // Nota: não usamos s.async=false — em script injetado dinamicamente isso NÃO
  // torna o carregamento síncrono; o boot() do próprio fluxo-digital.js já
  // aguarda o DOM (DOMContentLoaded). Mantemos só a injeção direta.
  return "(function(){var s=document.createElement('script');s.src='" + url +
         "';(document.head||document.documentElement).appendChild(s);})();";
}

const bkJsdelivr = 'javascript:' + corpo(urlJsdelivr);
const bkRaw      = 'javascript:' + corpo(urlRaw);

/* versão totalmente codificada (à prova de qualquer navegador) */
const bkJsdelivrEnc = 'javascript:' + encodeURIComponent(corpo(urlJsdelivr));

/* ── grava artefatos ── */
const txt =
  '# FLUXO DIGITAL · bookmarklet\n' +
  '# Repositório: https://github.com/' + usuario + '/' + repo + '\n\n' +
  '# (recomendado · jsDelivr)\n' + bkJsdelivr + '\n\n' +
  '# (alternativa · raw.githubusercontent)\n' + bkRaw + '\n\n' +
  '# (codificado · jsDelivr)\n' + bkJsdelivrEnc + '\n';

fs.writeFileSync(path.join(__dirname, 'bookmarklet.txt'), txt, 'utf8');

const html =
  '<!doctype html><html lang="pt-BR"><head><meta charset="utf-8">' +
  '<title>Fluxo Digital · bookmarklet</title>' +
  '<style>body{font:15px/1.6 system-ui,sans-serif;max-width:720px;margin:40px auto;padding:0 20px;color:#e8eef7;background:#0f141c}' +
  'code,pre{font:12px/1.5 ui-monospace,Menlo,monospace;background:#151c27;padding:2px 6px;border-radius:6px;word-break:break-all}' +
  'a.drag{display:inline-block;margin:12px 0;padding:10px 16px;background:#1f6feb;color:#fff;border-radius:8px;text-decoration:none}' +
  'h2{margin-top:32px}</style></head><body>' +
  '<h1>Fluxo Digital · bookmarklet</h1>' +
  '<p><b>Arraste este botão para a barra de favoritos do Vivaldi</b> (ou crie um favorito e cole o código abaixo no campo de URL):</p>' +
  '<a class="drag" href="' + bkJsdelivrEnc + '">Fluxo Digital</a>' +
  '<h2>Bookmarklet (jsDelivr · recomendado)</h2>' +
  '<pre>' + bkJsdelivr + '</pre>' +
  '<h2>Alternativa (raw.githubusercontent)</h2>' +
  '<pre>' + bkRaw + '</pre>' +
  '</body></html>\n';

fs.writeFileSync(path.join(__dirname, 'bookmarklet.html'), html, 'utf8');

/* ── console ── */
console.log('══════════════════════════════════════════════════════════');
console.log('  Fluxo Digital · bookmarklet gerado');
console.log('  repositório: https://github.com/' + usuario + '/' + repo);
console.log('  script     : ' + urlJsdelivr);
console.log('══════════════════════════════════════════════════════════');
console.log('\n[recomendado · jsDelivr]\n' + bkJsdelivr);
console.log('\n[NAO USE · raw.githubusercontent (nosniff bloqueia a injecao)]\n' + bkRaw);
console.log('\n[codificado · jsDelivr]\n' + bkJsdelivrEnc);
console.log('\nArtefatos gravados: bookmarklet.txt · bookmarklet.html');
