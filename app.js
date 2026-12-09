import { FFmpeg } from "./vendor/ffmpeg/index.js";
import { fetchFile, toBlobURL } from "./vendor/util/index.js";

const CORE_BASE = "https://unpkg.com/@ffmpeg/core@0.12.10/dist/esm";
const LIMITE_BYTES = 500 * 1024; // limite do WhatsApp para figurinha animada
const DURACAO_MAX = 8;

// Tentativas do mais bonito para o mais leve, até caber no limite.
const TENTATIVAS = [
  { fps: 15, q: 85 },
  { fps: 15, q: 70 },
  { fps: 15, q: 50 },
  { fps: 12, q: 40 },
  { fps: 10, q: 30 },
  { fps: 10, q: 15 },
  { fps: 8, q: 5 },
];

const $ = (id) => document.getElementById(id);
const el = {
  form: $("form-link"), link: $("link"), buscar: $("btn-buscar"), arquivo: $("arquivo"),
  status: $("status"), editor: $("editor"), escolha: $("escolha-video"), video: $("video"),
  inicio: $("inicio"), duracao: $("duracao"), outInicio: $("out-inicio"), outDuracao: $("out-duracao"),
  gerar: $("btn-gerar"), resultado: $("resultado"), figurinha: $("figurinha"), info: $("info"),
  baixar: $("btn-baixar"), videoPronto: $("video-pronto"), infoVideo: $("info-video"),
  salvarVideo: $("btn-salvar-video"), baixarVideo: $("btn-baixar-video"),
};

let videoBlob = null;
let videoURL = null;
let figurinhaURL = null;
let videoProntoFile = null;
let videoProntoURL = null;
let ffmpeg = null;
let carregandoFFmpeg = null;

const seg = (n) => `${n.toFixed(1).replace(".", ",")} s`;
const kb = (n) => `${Math.round(n / 1024)} KB`;

function status(msg, erro = false) {
  el.status.textContent = msg;
  el.status.classList.toggle("erro", erro);
}

// ---------- Busca do vídeo ----------

function idDoPost(texto) {
  const t = texto.trim();
  const m = t.match(/status(?:es)?\/(\d+)/) || t.match(/^(\d{5,})$/);
  return m ? m[1] : null;
}

function dimensoes(f) {
  if (f.width && f.height) return [f.width, f.height];
  const m = (f.url || "").match(/\/(\d+)x(\d+)\//);
  return m ? [+m[1], +m[2]] : [0, 0];
}

// Menor arquivo que ainda tenha resolução boa para 512×512.
function melhorFormato(video) {
  const mp4 = (video.formats || []).filter((f) => /\.mp4/.test(f.url || "") || f.container === "mp4");
  if (!mp4.length) return video.url;
  const ordenados = mp4
    .map((f) => ({ url: f.url, lado: Math.max(...dimensoes(f)), bitrate: f.bitrate || 0 }))
    .sort((a, b) => a.bitrate - b.bitrate);
  return (ordenados.find((f) => f.lado >= 640) || ordenados[ordenados.length - 1]).url;
}

async function buscarPost(id) {
  const r = await fetch(`https://api.fxtwitter.com/i/status/${id}`);
  if (r.status === 404) throw new Error("Não achei esse post. Ele pode ter sido apagado ou ser de conta privada.");
  if (!r.ok) throw new Error(`O serviço que lê o X respondeu com erro (${r.status}). Tente de novo em instantes.`);
  const dados = await r.json();
  const videos = dados?.tweet?.media?.videos || [];
  if (!videos.length) throw new Error("Esse post não tem vídeo nem GIF.");
  return videos;
}

async function baixarVideo(url) {
  status("Baixando o vídeo…");
  // O CDN do X recusa (403) pedidos com Referer de outro site.
  const r = await fetch(url, { referrerPolicy: "no-referrer" });
  if (!r.ok) throw new Error(`Não consegui baixar o vídeo (${r.status}).`);
  return r.blob();
}

function mostrarEscolha(videos) {
  el.escolha.replaceChildren();
  el.escolha.hidden = videos.length < 2;
  videos.forEach((v, i) => {
    const b = document.createElement("button");
    b.type = "button";
    b.textContent = `${v.type === "gif" ? "GIF" : "Vídeo"} ${i + 1}`;
    b.setAttribute("aria-pressed", i === 0 ? "true" : "false");
    b.onclick = async () => {
      el.escolha.querySelectorAll("button").forEach((x) => x.setAttribute("aria-pressed", "false"));
      b.setAttribute("aria-pressed", "true");
      try { await abrirVideo(await baixarVideo(melhorFormato(v))); } catch (e) { status(e.message, true); }
    };
    el.escolha.append(b);
  });
}

async function abrirVideo(blob) {
  videoBlob = blob;
  if (videoURL) URL.revokeObjectURL(videoURL);
  videoURL = URL.createObjectURL(blob);
  el.video.src = videoURL;
  el.resultado.hidden = true;
  await new Promise((ok, falha) => {
    el.video.onloadedmetadata = ok;
    el.video.onerror = () => falha(new Error("Esse arquivo não parece ser um vídeo que o navegador abre."));
  });
  ajustarSliders(true);
  el.editor.hidden = false;
  resetCorte();
  aplicarModo();
  el.video.play().catch(() => {});
  status("Escolha o trecho e toque em “Gerar figurinha”.");
  prepararFFmpeg().catch(() => {}); // já vai baixando o conversor
}

el.form.addEventListener("submit", async (ev) => {
  ev.preventDefault();
  const id = idDoPost(el.link.value);
  if (!id) return status("Esse link não parece de um post do X. Ele precisa ter “/status/” e um número.", true);
  el.buscar.disabled = true;
  try {
    status("Procurando o vídeo no post…");
    const videos = await buscarPost(id);
    mostrarEscolha(videos);
    await abrirVideo(await baixarVideo(melhorFormato(videos[0])));
  } catch (e) {
    status(e instanceof TypeError ? "Falha de rede ao falar com o X. Confira a conexão e tente de novo." : e.message, true);
  } finally {
    el.buscar.disabled = false;
  }
});

el.arquivo.addEventListener("change", async () => {
  const f = el.arquivo.files?.[0];
  if (!f) return;
  el.escolha.hidden = true;
  try { await abrirVideo(f); } catch (e) { status(e.message, true); }
});

// ---------- Trecho ----------

function ajustarSliders(reset = false) {
  const total = el.video.duration || 0;
  if (reset) {
    el.inicio.value = 0;
    el.duracao.value = Math.min(3, total);
  }
  el.inicio.max = Math.max(0, total - 0.3).toFixed(1);
  const inicio = +el.inicio.value;
  const maxDur = Math.max(0.3, Math.min(DURACAO_MAX, total - inicio));
  el.duracao.max = maxDur.toFixed(1);
  if (+el.duracao.value > maxDur) el.duracao.value = maxDur;
  el.outInicio.textContent = seg(inicio);
  el.outDuracao.textContent = seg(+el.duracao.value);
}

el.inicio.addEventListener("input", () => {
  ajustarSliders();
  el.video.currentTime = +el.inicio.value;
});
el.duracao.addEventListener("input", () => ajustarSliders());

// A prévia fica repetindo só o trecho escolhido.
el.video.addEventListener("timeupdate", () => {
  const ini = +el.inicio.value;
  const fim = ini + +el.duracao.value;
  if (el.video.currentTime >= fim || el.video.currentTime < ini - 0.25) el.video.currentTime = ini;
});

// ---------- Recorte (dimensão) ----------
// O recorte fica guardado em pixels do vídeo original; a caixa na tela é só a escala dele.

const camada = $("camada");
const caixa = $("caixa");
const opcoesRecorte = $("opcoes-recorte");
const quadrado = $("quadrado");
const LADO_MIN = 32;
let corte = { x: 0, y: 0, w: 0, h: 0 };
let escala = 1;
let arrasto = null;

const modoAtual = () => document.querySelector('input[name="modo"]:checked').value;
const vw = () => el.video.videoWidth || 1;
const vh = () => el.video.videoHeight || 1;
const limitar = (n, min, max) => Math.min(max, Math.max(min, n));

function resetCorte() {
  if (quadrado.checked) {
    const lado = Math.min(vw(), vh());
    corte = { x: (vw() - lado) / 2, y: (vh() - lado) / 2, w: lado, h: lado };
  } else {
    corte = { x: 0, y: 0, w: vw(), h: vh() };
  }
  desenharCorte();
}

function filtroRecorte() {
  const r = Math.round;
  return `crop=${r(corte.w)}:${r(corte.h)}:${r(corte.x)}:${r(corte.y)},`;
}

// Posiciona a camada exatamente sobre a imagem (o <video> pode ter faixas pretas em volta).
function desenharCorte() {
  const ew = el.video.clientWidth;
  const eh = el.video.clientHeight;
  if (!ew || !eh) return;
  escala = Math.min(ew / vw(), eh / vh());
  const cw = vw() * escala;
  const ch = vh() * escala;
  Object.assign(camada.style, {
    left: `${el.video.offsetLeft + (ew - cw) / 2}px`, top: `${el.video.offsetTop + (eh - ch) / 2}px`,
    width: `${cw}px`, height: `${ch}px`,
  });
  Object.assign(caixa.style, {
    left: `${corte.x * escala}px`, top: `${corte.y * escala}px`,
    width: `${corte.w * escala}px`, height: `${corte.h * escala}px`,
  });
}

function aplicarModo() {
  const recortar = modoAtual() === "recortar";
  camada.hidden = !recortar;
  opcoesRecorte.hidden = !recortar;
  el.video.controls = !recortar; // os controles do vídeo ficariam embaixo da caixa
  if (recortar) {
    el.video.play().catch(() => {});
    desenharCorte();
  }
}

document.querySelectorAll('input[name="modo"]').forEach((r) => r.addEventListener("change", aplicarModo));
$("btn-reset-corte").addEventListener("click", resetCorte);
quadrado.addEventListener("change", () => {
  if (!quadrado.checked) return;
  // Vira quadrado mantendo o centro da caixa atual.
  const lado = Math.min(corte.w, corte.h);
  corte = { x: corte.x + (corte.w - lado) / 2, y: corte.y + (corte.h - lado) / 2, w: lado, h: lado };
  desenharCorte();
});
new ResizeObserver(desenharCorte).observe(el.video);

caixa.addEventListener("pointerdown", (ev) => {
  ev.preventDefault();
  caixa.setPointerCapture(ev.pointerId);
  arrasto = { canto: ev.target.dataset.c || null, px: ev.clientX, py: ev.clientY, inicial: { ...corte } };
});

caixa.addEventListener("pointermove", (ev) => {
  if (!arrasto) return;
  const dx = (ev.clientX - arrasto.px) / escala;
  const dy = (ev.clientY - arrasto.py) / escala;
  const c0 = arrasto.inicial;

  if (!arrasto.canto) {
    corte = { ...c0, x: limitar(c0.x + dx, 0, vw() - c0.w), y: limitar(c0.y + dy, 0, vh() - c0.h) };
    return desenharCorte();
  }

  // O canto oposto fica parado; o canto arrastado define o novo tamanho.
  const sx = arrasto.canto.includes("w") ? -1 : 1;
  const sy = arrasto.canto.includes("n") ? -1 : 1;
  const ax = sx > 0 ? c0.x : c0.x + c0.w;
  const ay = sy > 0 ? c0.y : c0.y + c0.h;
  const maxW = sx > 0 ? vw() - ax : ax;
  const maxH = sy > 0 ? vh() - ay : ay;
  let w = c0.w + sx * dx;
  let h = c0.h + sy * dy;
  if (quadrado.checked) {
    const lado = Math.abs(dx) > Math.abs(dy) ? w : h;
    w = h = limitar(lado, LADO_MIN, Math.min(maxW, maxH));
  } else {
    w = limitar(w, LADO_MIN, maxW);
    h = limitar(h, LADO_MIN, maxH);
  }
  corte = { x: sx > 0 ? ax : ax - w, y: sy > 0 ? ay : ay - h, w, h };
  desenharCorte();
});

const soltar = () => { arrasto = null; };
caixa.addEventListener("pointerup", soltar);
caixa.addEventListener("pointercancel", soltar);

// ---------- Conversão ----------

function prepararFFmpeg() {
  if (carregandoFFmpeg) return carregandoFFmpeg;
  carregandoFFmpeg = (async () => {
    const f = new FFmpeg();
    await f.load({
      coreURL: await toBlobURL(`${CORE_BASE}/ffmpeg-core.js`, "text/javascript"),
      wasmURL: await toBlobURL(`${CORE_BASE}/ffmpeg-core.wasm`, "application/wasm"),
    });
    ffmpeg = f;
    return f;
  })();
  carregandoFFmpeg.catch(() => { carregandoFFmpeg = null; });
  return carregandoFFmpeg;
}

// "recorte" é um filtro crop=… já pronto, ou "" para usar o quadro inteiro.
// Depois do recorte, a imagem é encaixada em 512×512 com bordas transparentes.
function filtro(fps, recorte) {
  return `${recorte}fps=${fps},scale=512:512:force_original_aspect_ratio=decrease:flags=lanczos,` +
    "format=yuva420p,pad=512:512:(ow-iw)/2:(oh-ih)/2:color=black@0";
}

async function converter(f, { fps, q }, ini, dur, recorte) {
  const args = [
    "-ss", ini.toFixed(2), "-t", dur.toFixed(2), "-i", "entrada",
    "-vf", filtro(fps, recorte), "-an",
    "-c:v", "libwebp_anim", "-lossless", "0", "-quality", String(q),
    "-compression_level", "4", "-loop", "0", "-y", "saida.webp",
  ];
  const codigo = await f.exec(args);
  if (codigo !== 0) throw new Error(`O conversor falhou (código ${codigo}).`);
  return f.readFile("saida.webp");
}

// Trecho em MP4 com o som original, para o editor de figurinhas do próprio WhatsApp.
async function cortarVideo(f, ini, dur, recorte) {
  // O lado maior vira 720 px: amplia recortes pequenos (zoom) e reduz os grandes. Lados sempre pares.
  const vf = `${recorte}scale='trunc(iw*720/max(iw,ih)/2)*2':-2:flags=lanczos`;
  const args = [
    "-ss", ini.toFixed(2), "-t", dur.toFixed(2), "-i", "entrada",
    "-map", "0:v:0", "-map", "0:a:0?", "-vf", vf,
    "-c:v", "libx264", "-preset", "veryfast", "-crf", "23", "-pix_fmt", "yuv420p",
    "-c:a", "aac", "-b:a", "128k", "-movflags", "+faststart", "-y", "saida.mp4",
  ];
  const codigo = await f.exec(args);
  if (codigo !== 0) throw new Error(`Não consegui cortar o vídeo (código ${codigo}).`);
  return f.readFile("saida.mp4");
}

el.gerar.addEventListener("click", async () => {
  if (!videoBlob) return;
  el.gerar.disabled = true;
  const ini = +el.inicio.value;
  const dur = +el.duracao.value;
  const recorte = modoAtual() === "recortar" ? filtroRecorte() : "";
  let progresso = null;
  try {
    if (!ffmpeg) status("Carregando o conversor (uns 30 MB, só na primeira vez)…");
    const f = await prepararFFmpeg();
    await f.writeFile("entrada", await fetchFile(videoBlob));

    let etapa = "Cortando o vídeo";
    progresso = ({ progress }) => {
      const p = Math.max(0, Math.min(100, Math.round(progress * 100)));
      status(`${etapa}… ${p}%`);
    };
    f.on("progress", progresso);
    status(`${etapa}…`);
    const mp4 = await cortarVideo(f, ini, dur, recorte);

    let dados = null;
    for (let tentativa = 0; tentativa < TENTATIVAS.length; tentativa++) {
      etapa = tentativa === 0 ? "Gerando a figurinha" : `Deixando a figurinha mais leve (${tentativa + 1}/${TENTATIVAS.length})`;
      status(`${etapa}…`);
      dados = await converter(f, TENTATIVAS[tentativa], ini, dur, recorte);
      if (dados.byteLength <= LIMITE_BYTES) break;
    }
    mostrarResultado(dados, mp4, dur);
  } catch (e) {
    console.error(e);
    status(e.message || "Algo deu errado na conversão.", true);
  } finally {
    if (progresso && ffmpeg) ffmpeg.off("progress", progresso);
    el.gerar.disabled = false;
  }
});

function mostrarResultado(dados, mp4, dur) {
  const blobMp4 = new Blob([mp4.buffer], { type: "video/mp4" });
  videoProntoFile = new File([blobMp4], "figurinha.mp4", { type: "video/mp4" });
  if (videoProntoURL) URL.revokeObjectURL(videoProntoURL);
  videoProntoURL = URL.createObjectURL(blobMp4);
  el.videoPronto.src = videoProntoURL;
  el.baixarVideo.href = videoProntoURL;
  el.infoVideo.textContent = `${seg(dur)} · ${kb(blobMp4.size)}` +
    (dur > 5 ? " · o editor do WhatsApp usa até 5 s, você escolhe o pedaço lá" : "");
  const podeCompartilhar = !!(navigator.canShare && navigator.canShare({ files: [videoProntoFile] }));
  el.salvarVideo.hidden = !podeCompartilhar;
  el.baixarVideo.hidden = podeCompartilhar;

  const blob = new Blob([dados.buffer], { type: "image/webp" });
  if (figurinhaURL) URL.revokeObjectURL(figurinhaURL);
  figurinhaURL = URL.createObjectURL(blob);
  el.figurinha.src = figurinhaURL;
  el.baixar.href = figurinhaURL;
  const grande = blob.size > LIMITE_BYTES;
  el.info.textContent = `512×512 · ${seg(dur)} · ${kb(blob.size)}` +
    (grande ? " · passou de 500 KB: encurte o trecho para o WhatsApp aceitar" : "");
  el.resultado.hidden = false;
  status("Pronto! Veja abaixo como colocar no WhatsApp.");
  el.resultado.scrollIntoView({ behavior: "smooth", block: "start" });
}

el.salvarVideo.addEventListener("click", async () => {
  try {
    await navigator.share({ files: [videoProntoFile] });
  } catch (e) {
    if (e.name !== "AbortError") {
      el.baixarVideo.hidden = false;
      status("Não deu para abrir o menu de compartilhar. Use o botão Baixar vídeo.", true);
    }
  }
});
