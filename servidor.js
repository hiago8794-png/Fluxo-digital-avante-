'use strict';
/* ══════════════════════════════════════════════════════════════════════════
 *  FLUXO DIGITAL · servidor local de apoio (sem dependências)
 * ──────────────────────────────────────────────────────────────────────────
 *  Serve o fluxo-digital.js com o MIME correto e responde o endpoint
 *  /fluxo-digital/upload usado pelo CONFIG.endpointEnvio (fallback caso
 *  alguma requisição escape da interceptação client-side).
 *
 *  Uso:
 *    node servidor.js                 → http://localhost:8080
 *    PORT=9000 node servidor.js       → troca a porta
 *
 *  Este servidor é opcional: a interceptação de rede do fluxo-digital.js é
 *  100% client-side. Ele existe só para testar localmente e para o caso de
 *  algum POST real chegar ao backend.
 * ══════════════════════════════════════════════════════════════════════════ */

const http = require('http');
const fs = require('fs');
const path = require('path');
const { URL } = require('url');

const PORTA = Number(process.env.PORT) || 8080;
const HOST = process.env.HOST || '0.0.0.0';
const RAIZ = __dirname;
const ARQUIVO_PRINCIPAL = 'fluxo-digital.js';

function agora() {
  const d = new Date();
  const p = (n) => String(n).padStart(2, '0');
  return p(d.getHours()) + ':' + p(d.getMinutes()) + ':' + p(d.getSeconds());
}

const MIMES = {
  '.js':   'application/javascript; charset=utf-8',
  '.mjs':  'application/javascript; charset=utf-8',
  '.html': 'text/html; charset=utf-8',
  '.css':  'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.txt':  'text/plain; charset=utf-8',
  '.md':   'text/plain; charset=utf-8',
  '.svg':  'image/svg+xml',
  '.png':  'image/png',
  '.jpg':  'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.ico':  'image/x-icon',
  '.woff2': 'font/woff2'
};

function mime(arquivo) {
  return MIMES[path.extname(arquivo).toLowerCase()] || 'application/octet-stream';
}

/* ── POST /fluxo-digital/upload : eco de confirmação ── */
function responderUpload(req, res) {
  const pedacos = [];
  req.on('data', (c) => pedacos.push(c));
  req.on('end', () => {
    const total = Buffer.concat(pedacos).length;
    res.writeHead(200, {
      'content-type': 'application/json; charset=utf-8',
      'x-fluxo-digital': '1',
      'access-control-allow-origin': '*'
    });
    console.log('[' + agora() + '] 🔥 upload recebido · ' + total + ' bytes · respondido {ok:true}');
    res.end(JSON.stringify({
      ok: true,
      status: 'ok',
      code: 200,
      data: { accepted: true, received: new Date().toISOString(), bytes: total }
    }));
  });
}

const server = http.createServer((req, res) => {
  res.setHeader('access-control-allow-origin', '*');
  res.setHeader('access-control-allow-methods', 'GET,POST,OPTIONS');
  res.setHeader('access-control-allow-headers', '*');
  if (req.method === 'OPTIONS') { res.writeHead(204); return res.end(); }

  let caminho;
  try {
    caminho = decodeURIComponent(new URL(req.url, 'http://localhost').pathname);
  } catch (e) {
    res.writeHead(400); return res.end('400');
  }

  console.log('[' + agora() + '] 🔥 ' + req.method + ' ' + caminho);

  /* endpoint de envio (POST e GET respondem OK) */
  if (caminho === '/fluxo-digital/upload' || caminho === '/upload') {
    if (req.method === 'POST') return responderUpload(req, res);
    res.writeHead(200, { 'content-type': 'application/json; charset=utf-8' });
    return res.end(JSON.stringify({ ok: true, status: 'ok', data: { accepted: true } }));
  }

  /* estático — nunca sai da raiz */
  const alvo = caminho === '/' ? '/index.html' : caminho;
  const arquivo = path.normalize(path.join(RAIZ, alvo));
  if (!arquivo.startsWith(RAIZ)) { res.writeHead(403); return res.end('403'); }

  fs.readFile(arquivo, (erro, dados) => {
    if (erro) {
      res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' });
      return res.end('404 · não encontrado');
    }
    res.writeHead(200, { 'content-type': mime(arquivo) });
    res.end(dados);
  });
});

server.listen(PORTA, HOST, () => {
  console.log('══════════════════════════════════════════════════════');
  console.log('  Fluxo Digital 🔥 · servidor local no ar');
  console.log('══════════════════════════════════════════════════════');
  console.log('  local     : http://localhost:' + PORTA + '/');
  console.log('  script    : http://localhost:' + PORTA + '/' + ARQUIVO_PRINCIPAL);
  console.log('  upload    : http://localhost:' + PORTA + '/fluxo-digital/upload (POST)');
  console.log('  bookmarklet (teste local):');
  console.log("  javascript:(function(){var s=document.createElement('script');s.src='http://localhost:" + PORTA + '/' + ARQUIVO_PRINCIPAL + "';document.head.appendChild(s);})();");
  console.log('══════════════════════════════════════════════════════');
});
