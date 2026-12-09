# Figurinha do X

Cole o link de um post do X/Twitter com vídeo ou GIF e o site prepara uma figurinha animada para o WhatsApp: um MP4 cortado (com som) para o editor de figurinhas do app e um WebP 512×512 abaixo de 500 KB para o WhatsApp Web.

Tudo roda no navegador, sem servidor próprio:

- os dados do post vêm da API pública do [FxTwitter](https://github.com/FxEmbed/FxEmbed) (`api.fxtwitter.com`);
- o MP4 é baixado direto do `video.twimg.com` (sem `Referer`, senão o CDN responde 403);
- a conversão usa o [ffmpeg.wasm](https://github.com/ffmpegwasm/ffmpeg.wasm): o wrapper fica em `vendor/` e o núcleo (~30 MB) vem do unpkg na primeira conversão.

Se a figurinha passar de 500 KB, o site tenta de novo com menos qualidade e menos quadros por segundo.

## Como levar para o WhatsApp

O site gera duas coisas:

- **MP4 cortado, com o som original:** no celular, salve na galeria e use o editor de figurinhas do próprio WhatsApp (ícone de figurinha → Criar → escolher o vídeo). O editor aceita até 5 s e, nas contas que já receberam as figurinhas com áudio, mantém o som. É o único jeito de ter figurinha com som.
- **WebP animado 512×512, sem som:** no computador, arraste para uma conversa no WhatsApp Web ou desktop e ele chega como figurinha.

Compartilhar o `.webp` direto do celular não funciona: o WhatsApp do iPhone recebe como foto. O WhatsApp não deixa um site adicionar figurinhas direto na coleção; só um app nativo consegue.

## Rodar localmente

```bash
python3 -m http.server 8765
```
