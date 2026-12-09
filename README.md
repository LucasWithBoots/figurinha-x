# Figurinha do X

Cole o link de um post do X/Twitter com vídeo ou GIF e o site gera uma figurinha animada para o WhatsApp (WebP 512×512, até 8 s, abaixo de 500 KB).

Tudo roda no navegador, sem servidor próprio:

- os dados do post vêm da API pública do [FxTwitter](https://github.com/FxEmbed/FxEmbed) (`api.fxtwitter.com`);
- o MP4 é baixado direto do `video.twimg.com` (sem `Referer`, senão o CDN responde 403);
- a conversão usa o [ffmpeg.wasm](https://github.com/ffmpegwasm/ffmpeg.wasm): o wrapper fica em `vendor/` e o núcleo (~30 MB) vem do unpkg na primeira conversão.

Se a figurinha passar de 500 KB, o site tenta de novo com menos qualidade e menos quadros por segundo.

## Como levar para o WhatsApp

- **Celular:** o botão “Enviar pro WhatsApp” abre o compartilhamento do sistema. Mande para alguém (ou para você), toque na figurinha e adicione aos favoritos.
- **Computador:** baixe o `.webp` e arraste para uma conversa no WhatsApp Web ou desktop.

O WhatsApp não deixa um site adicionar figurinhas direto na coleção; isso só é possível com um app nativo.

## Rodar localmente

```bash
python3 -m http.server 8765
```
