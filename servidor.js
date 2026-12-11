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
const crypto = require('crypto');
const { URL } = require('url');

const PORTA = Number(process.env.PORT) || 8080;
const HOST = process.env.HOST || '0.0.0.0';
const RAIZ = __dirname;
const ARQUIVO_PRINCIPAL = 'fluxo-digital.js';

/* Token de sessão do controle remoto: gerado a cada start, nunca hardcoded. */
const REMOTO_TOKEN = crypto.randomBytes(18).toString('hex');

/* Estado compartilhado entre o painel do PC (gerenciador) e a aba do celular. */
const remoto = {
  estado: null,
  comandos: [],
  proxId: 1,
  midia: null,
  proxMidiaId: 1
};

function lerCorpo(req, limite, cb) {
  const pedacos = [];
  let total = 0;
  req.on('data', (c) => {
    total += c.length;
    if (total > limite) { req.destroy(); return cb(new Error('corpo grande demais')); }
    pedacos.push(c);
  });
  req.on('end', () => cb(null, Buffer.concat(pedacos)));
  req.on('error', cb);
}

function respJSON(res, status, obj, resumo) {
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'access-control-allow-origin': '*'
  });
  if (resumo) res.fdResumo = resumo;
  res.end(JSON.stringify(obj));
}

function tokenOK(url) {
  try {
    const u = new URL(url, 'http://localhost');
    return u.searchParams.get('token') === REMOTO_TOKEN;
  } catch (e) { return false; }
}

function agora() {
  const d = new Date();
  const p = (n) => String(n).padStart(2, '0');
  return p(d.getHours()) + ':' + p(d.getMinutes()) + ':' + p(d.getSeconds());
}

/* ── log estruturado com agregação de requisições repetidas ──
   Pontos ruidosos (polling contínuo do PC e do celular) são agregados numa
   janela curta e exibidos como "… ×N"; o restante (comando, upload, estático,
   erros) é impresso imediatamente. */
const PONTOS_RUIDOSOS = new Set([
  'GET /fluxo-digital/remoto/estado',
  'POST /fluxo-digital/remoto/estado',
  'GET /fluxo-digital/remoto/comandos'
]);
const pendentes = new Map();
function flushPendentes() {
  for (const p of pendentes.values()) {
    console.log(p.linha + (p.n > 1 ? '  ×' + p.n : ''));
  }
  pendentes.clear();
}
function registrarLog(sig, linha) {
  if (PONTOS_RUIDOSOS.has(sig)) {
    const p = pendentes.get(sig);
    if (p) { p.n++; p.linha = linha; }
    else pendentes.set(sig, { linha: linha, n: 1 });
    return;
  }
  flushPendentes();
  console.log(linha);
}
setInterval(flushPendentes, 3000).unref();

function linhaReq(req, res, caminho) {
  const st = res.statusCode || 0;
  const resumo = res.fdResumo || http.STATUS_CODES[st] || '';
  return '[' + agora() + '] ' + req.method + ' ' + caminho + ' → ' + st + (resumo ? ' · ' + resumo : '');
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
    res.fdResumo = 'aceito · ' + total + ' bytes';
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

  res.on('finish', () => {
    registrarLog(req.method + ' ' + caminho, linhaReq(req, res, caminho));
  });

  /* endpoint de envio (POST e GET respondem OK) */
  if (caminho === '/fluxo-digital/upload' || caminho === '/upload') {
    if (req.method === 'POST') return responderUpload(req, res);
    res.fdResumo = 'aceito (GET)';
    res.writeHead(200, { 'content-type': 'application/json; charset=utf-8' });
    return res.end(JSON.stringify({ ok: true, status: 'ok', data: { accepted: true } }));
  }

  /* ── gerenciador remoto (painel web do PC) ── */
  if (caminho === '/' || caminho === '/gerenciador' || caminho === '/gerenciador.html') {
    const arquivoGer = path.normalize(path.join(RAIZ, 'gerenciador.html'));
    return fs.readFile(arquivoGer, (erro, dados) => {
      if (erro) { res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' }); return res.end('404 · gerenciador.html não encontrado'); }
      res.fdResumo = 'painel (HTML)';
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' });
      res.end(dados);
    });
  }

  /* ── estado do celular (POST envia, GET lê) ── */
  if (caminho === '/fluxo-digital/remoto/estado') {
    if (!tokenOK(req.url)) return respJSON(res, 401, { ok: false, erro: 'token inválido' }, 'não autorizado');
    if (req.method === 'POST') {
      return lerCorpo(req, 2 * 1024 * 1024, (erro, buf) => {
        if (erro) return respJSON(res, 413, { ok: false, erro: 'estado grande demais' }, 'corpo grande demais');
        try { remoto.estado = JSON.parse(buf.toString('utf8')); }
        catch (e) { return respJSON(res, 400, { ok: false, erro: 'json inválido' }, 'json inválido'); }
        respJSON(res, 200, { ok: true }, 'estado salvo');
      });
    }
    return respJSON(res, 200, { ok: true, estado: remoto.estado }, 'estado do celular');
  }

  /* ── fila de comandos (o celular consome) ── */
  if (caminho === '/fluxo-digital/remoto/comandos') {
    if (!tokenOK(req.url)) return respJSON(res, 401, { ok: false, erro: 'token inválido' });
    const desde = Number(new URL(req.url, 'http://localhost').searchParams.get('desde')) || 0;
    const pendentes = remoto.comandos.filter((c) => c.id > desde);
    return respJSON(res, 200, { ok: true, comandos: pendentes, ultimoId: remoto.proxId - 1 }, pendentes.length + ' comando(s) pendente(s)');
  }

  /* ── o PC enfileira um comando ── */
  if (caminho === '/fluxo-digital/remoto/comando') {
    if (!tokenOK(req.url)) return respJSON(res, 401, { ok: false, erro: 'token inválido' });
    return lerCorpo(req, 64 * 1024, (erro, buf) => {
      if (erro) return respJSON(res, 413, { ok: false, erro: 'comando grande demais' });
      let cmd;
      try { cmd = JSON.parse(buf.toString('utf8')); }
      catch (e) { return respJSON(res, 400, { ok: false, erro: 'json inválido' }); }
      cmd.id = remoto.proxId++;
      cmd.em = Date.now();
      remoto.comandos.push(cmd);
      if (remoto.comandos.length > 200) remoto.comandos.shift();
      respJSON(res, 200, { ok: true, id: cmd.id }, 'comando ' + (cmd.acao || '?') + ' → id ' + cmd.id);
    });
  }

  /* ── mídia injetada pelo PC (o celular baixa e usa) ── */
  if (caminho === '/fluxo-digital/remoto/midia') {
    if (!tokenOK(req.url)) return respJSON(res, 401, { ok: false, erro: 'token inválido' }, 'não autorizado');
    if (req.method === 'POST') {
      return lerCorpo(req, 60 * 1024 * 1024, (erro, buf) => {
        if (erro) return respJSON(res, 413, { ok: false, erro: 'mídia grande demais' }, 'mídia grande demais');
        if (!buf || !buf.length) return respJSON(res, 400, { ok: false, erro: 'mídia vazia' }, 'mídia vazia');
        let nome = 'midia-remota';
        try {
          const u = new URL(req.url, 'http://localhost');
          const n = u.searchParams.get('nome');
          if (n) nome = String(n).slice(0, 120);
        } catch (e) {}
        const tipo = String(req.headers['content-type'] || 'application/octet-stream').split(';')[0].trim() || 'application/octet-stream';
        const id = 'm' + remoto.proxMidiaId++;
        remoto.midia = { id: id, nome: nome, tipo: tipo, bytes: buf, criado: Date.now() };
        respJSON(res, 200, { ok: true, id: id, nome: nome, tipo: tipo, bytes: buf.length }, 'mídia salva · ' + nome + ' · ' + buf.length + ' bytes');
      });
    }
    const m = remoto.midia;
    if (!m) return respJSON(res, 404, { ok: false, erro: 'nenhuma mídia disponível' }, 'sem mídia');
    res.fdResumo = 'mídia ' + m.nome + ' · ' + m.bytes.length + ' bytes';
    res.writeHead(200, {
      'content-type': m.tipo,
      'content-length': m.bytes.length,
      'cache-control': 'no-store',
      'x-fluxo-digital-midia': '1',
      'access-control-allow-origin': '*',
      'access-control-expose-headers': '*'
    });
    return res.end(m.bytes);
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
    res.fdResumo = mime(arquivo).split(';')[0] + ' · ' + dados.length + ' bytes';
    res.writeHead(200, { 'content-type': mime(arquivo), 'cache-control': 'no-store' });
    res.end(dados);
  });
});

server.listen(PORTA, HOST, () => {
  console.log('══════════════════════════════════════════════════════');
  const local = 'http://localhost:' + PORTA;
  console.log('  Fluxo Digital 🔥 · servidor local + gerenciador remoto');
  console.log('══════════════════════════════════════════════════════');
  console.log('  gerenciador (PC) : ' + local + '/gerenciador?token=' + REMOTO_TOKEN);
  console.log('  script           : ' + local + '/' + ARQUIVO_PRINCIPAL);
  console.log('  upload           : ' + local + '/fluxo-digital/upload (POST)');
  console.log('  token remoto     : ' + REMOTO_TOKEN);
  console.log('  Para testar no celular (via tunel HTTPS):');
  console.log('  1. Exponha a porta ' + PORTA + ' com um tunel, ex.:');
  console.log('       ngrok http ' + PORTA);
  console.log('       cloudflared tunnel --url http://localhost:' + PORTA);
  console.log('       ssh -R 80:localhost:' + PORTA + ' nokey@localhost.run');
  console.log('  2. Abra no PC: https://<SEU_TUNEL>/gerenciador?token=' + REMOTO_TOKEN);
  console.log('  3. Copie o bookmarklet exibido no gerenciador e instale no celular.');
  console.log('  4. Abra a pagina da Veriff/Uber no celular e clique no favorito.');
  console.log('  (dica) o bookmarklet do celular é gerado na página do gerenciador.');
  console.log('══════════════════════════════════════════════════════');
});
