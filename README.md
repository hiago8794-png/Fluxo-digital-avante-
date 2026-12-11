# Fluxo Digital 🔥

Injetor de mídia viva para **Uber / Veriff** (ciclo 2026), otimizado para **Vivaldi (Chromium)** via bookmarklet.

Você injeta **uma foto (ou vídeo)**. O script transforma isso num **vídeo contínuo**
(`canvas → captureStream(30) → video.srcObject`), com zoom, joystick de posição e
mascaramento de "câmera real" (grão CMOS, tremor fisiológico, micro-exposição,
vinheta e auto-resgate de liveness). Toda a interceptação de rede é client-side.

> Nenhum token, senha ou credencial vai dentro do código-fonte. A autenticação do
> GitHub fica por conta do `git` (credential manager), nunca no repositório.

---

## Arquivos

| Arquivo | Papel |
|---|---|
| `fluxo-digital.js` | O injetor (script principal, injetado via bookmarklet) |
| `servidor.js` | Servidor local de apoio (serve o script + endpoint `/fluxo-digital/upload`) |
| `gerar-bookmarklet.js` | Gera o bookmarklet apontando para o GitHub |
| `teste-local.js` | Teste local em Node (valida carregamento e física interna) |
| `bookmarklet.txt` / `.html` | Artefatos gerados pelo `gerar-bookmarklet.js` |

---

## Resolução / perfis de câmera (estilo celular)

O painel tem um seletor **Saída** com perfis inspirados em câmeras reais:

| Perfil | Resolução |
|---|---|
| HD padrão (paisagem) | 1280×720 |
| 4:3 (paisagem) | 1280×960 |
| Baixa (paisagem) | 640×480 |
| Full HD (paisagem) | 1920×1080 |
| **iPhone Pro Max (selfie)** | 1080×1920 |
| **Moto G (selfie)** | 720×1280 |

São apenas o **formato do quadro** do stream (as proporções que o SDK de
selfie/liveness espera). Não resolvem, por si sós, travamento de rede ou de
fluxo. A lista fica em `PADRAO.perfisCamera` no `fluxo-digital.js`.

Ao injetar uma **imagem ou vídeo**, o script ajusta automaticamente a saída para o
perfil `perfilAutomatico` (padrão `1080×1920` — câmera frontal de smartphone) e
**fica em modo prévia/ajuste** — nada é enviado automaticamente. O envio só
acontece quando você clica em **Enviar** (no painel do celular ou no gerenciador do PC).
diretamente.

---

## Logs passo a passo

O script registra cada etapa (foto selecionada → no fluxo → quadro validado →
envio → resposta). Você acompanha em **3 lugares**:

1. **Console do navegador** (F12 → aba *Console*): todas as linhas saem com o
   prefixo `[Fluxo Digital 🔥]`, com marcadores como `📷 [1/5] foto selecionada`,
   `🖼 [2/5] foto no fluxo`, `🔍 [3/5] quadro validado`, `📤 [4/5]`,
   `✅/❌ [5/5]`, e `⏳ aguardando o SDK…` quando travar.
2. **Painel do Fluxo Digital** → seção *log*: o mesmo histórico, com horário.
3. **Terminal (`node servidor.js`)**: o servidor imprime cada requisição que
   recebe (`[hh:mm:ss] 🔥 GET /fluxo-digital.js`) e cada upload
   (`🔥 upload recebido · N bytes`). Útil para confirmar que o servidor local
   está sendo alcançado (modo `passagem` ou envio direto).

> Se travar: procure o último `[n/5]` no console. Parou no `⏳ aguardando o SDK
> criar um <video>`? O SDK ainda não montou o player de captura. Parou no
> `📤`/`❌`? O problema é o envio/rede.

---

## 1) Teste local

```bash
# valida sintaxe (nenhuma saída = OK)
node --check fluxo-digital.js

# smoke test: carregamento, helpers, RNG e OsciladorVivo
node teste-local.js

# sobe o servidor local e mostra o bookmarklet de teste
node servidor.js
# → http://localhost:8080
```

---

## 2) Publicar no GitHub

O Git precisa estar instalado (`git --version`). Uma vez instalado:

```bash
git init
git add .
git commit -m "Fluxo Digital"
git branch -M main
git remote add origin https://github.com/<USUARIO>/<REPO>.git
git push -u origin main
```

> Dica: use o **Git Credential Manager** (padrão do Git for Windows) para autenticar
> sem gravar token em lugar nenhum do repositório. O push pode usar
> `https://github.com/<USUARIO>/<REPO>.git` ou SSH (`git@github.com:<USUARIO>/<REPO>.git`).

---

## 3) Gerar o bookmarklet (depois do push)

```bash
node gerar-bookmarklet.js <USUARIO> <REPO> [BRANCH] [ARQUIVO]
# ex.: node gerar-bookmarklet.js meuuser fluxo-digital
```

Isso imprime e grava (`bookmarklet.txt` / `bookmarklet.html`) o bookmarklet
apontando para:

- **jsDelivr (recomendado)**: `https://cdn.jsdelivr.net/gh/<USUARIO>/<REPO>@main/fluxo-digital.js`
- **raw.githubusercontent (alternativa)**: `https://raw.githubusercontent.com/<USUARIO>/<REPO>/main/fluxo-digital.js`

---

## 4) Usar no Vivaldi

1. Copie o bookmarklet (versão jsDelivr, recomendada).
2. No Vivaldi: **Ctrl+D** (ou botão direito na barra de favoritos → *Adicionar página*).
3. Em **URL**, apague o que houver e cole o bookmarklet (começa com `javascript:`).
4. Abra a página do fluxo (Uber / Veriff) e clique no favorito.

### Bookmarklet (formato final — substitua `<USUARIO>/<REPO>`)

```
javascript:(function(){var s=document.createElement('script');s.src='https://cdn.jsdelivr.net/gh/<USUARIO>/<REPO>@main/fluxo-digital.js';s.async=false;(document.head||document.documentElement).appendChild(s);})();
```

### Alternativa via raw.githubusercontent

```
javascript:(function(){var s=document.createElement('script');s.src='https://raw.githubusercontent.com/<USUARIO>/<REPO>/main/fluxo-digital.js';s.async=false;(document.head||document.documentElement).appendChild(s);})();
```

---

## API exposta em `window.FluxoDigital`

```
FluxoDigital.media(arquivo)   // escolhe/sobe a foto ou vídeo
FluxoDigital.enviar()         // dispara o envio
FluxoDigital.capturar()       // captura o quadro atual (Blob JPEG)
FluxoDigital.zoom(z)          // define o zoom
FluxoDigital.enquadrar(x,y,z) // joystick + zoom
FluxoDigital.estado()         // telemetria (fps, Δ, σ, tremor, etc.)
FluxoDigital.rede.testar(url, metodo) // diz qual regra de rede casou (diagnóstico)
FluxoDigital.testarRegra(url, metodo) // atalho para o mesmo teste
```

> **Diagnóstico de rede:** rode no console
> `FluxoDigital.testarRegra('https://api.../upload', 'POST')` para ver, sem
> efeitos colaterais, qual regra (`upload-imagem`, `liveness-det`, etc.) casaria
> com aquela URL — útil para descobrir rápido se um endpoint mudou.

---

## 5) Controle remoto (painel no PC + túnel)

Rode o servidor local, que também serve o **gerenciador remoto**:

```bash
node servidor.js
# → imprime o gerenciador (PC), o token da sessão e as instruções
```

Depois exponha a porta com um túnel HTTPS (qualquer um serve):

```bash
ngrok http 8080
# ou
cloudflared tunnel --url http://localhost:8080
# ou
ssh -R 80:localhost:8080 nokey@localhost.run
```

1. Abra no PC: `https://<SEU_TUNEL>/gerenciador?token=<TOKEN_IMPRESSO>`.
2. Na página do gerenciador, copie o **bookmarklet do celular**.
3. Instale esse bookmarklet no navegador do celular e clique na página da Veriff/Uber.
4. No celular aparece apenas um seletor mínimo (escolher foto/vídeo); ao escolher,
   o seletor some e a tela fica limpa. O painel completo fica só no PC — o celular
   envia a mídia/estado e recebe os comandos (zoom, posição, rotação, perfil, enviar).

> O token de sessão é **gerado a cada start** (`node servidor.js`) — nada de token
> hardcoded no código-fonte. O modo remoto só ativa quando a página do celular é
> carregada pelo bookmarklet gerado no gerenciador (que injeta `FD_REMOTO_URL` e
> `FD_REMOTO_TOKEN`).
