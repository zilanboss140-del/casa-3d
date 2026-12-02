# Residência Contemporânea — Visita Virtual 3D

Modelo 3D interactivo (Three.js/WebGL) de uma moradia T3 de 12 × 14 m, reconstruído a partir da planta aprovada.

**Ver online:** https://zilanboss140-del.github.io/casa-3d/
**Página de apresentação com QR Code:** https://zilanboss140-del.github.io/casa-3d/apresentacao.html

## Funcionalidades
- Vistas: exterior (órbita 360°), interior em corte (cutaway / planta 3D), vista superior, passeio em 1.ª pessoa e visita guiada automática.
- Câmaras arquitectónicas: fachada principal, laterais, posterior, perspectiva 3/4 e aérea.
- Menu de compartimentos e mini-mapa clicável para saltar para qualquer divisão.
- Iluminação: hora do dia (sol e sombras dinâmicas), luzes interiores e exteriores.
- Materiais: pavimento (porcelanato, mármore, madeira), cor da pintura interior e cor de destaque da fachada.
- Colisões com paredes e mobiliário, portas transitáveis, altura de olhos 1,62 m e velocidade de passeio realista.
- Telemóvel: joystick virtual, olhar com o dedo, giroscópio (com pedido de permissão no iPhone), saltar, voltar ao início.
- WebXR: botão VR aparece automaticamente em dispositivos compatíveis (com locomoção pelo comando).

## Controlos
| Computador | Telemóvel |
|---|---|
| Clique no ecrã → controlar com o rato | Joystick (esquerda) → andar |
| WASD / setas → andar, Shift → correr | Arrastar o ecrã → olhar |
| Espaço → saltar, R → início, Esc → soltar o rato | Giroscópio → virar o telemóvel para olhar |

## Desenvolvimento
```
npm install
npm run build   # gera app.js
npm run serve   # http://localhost:5181
npm run qr      # gera qr/ (PNG e SVG) a partir do endereço publicado
```

Código: `src/house.js` (arquitectura, mobiliário e exterior), `src/materials.js` (texturas procedimentais), `src/main.js` (interface, câmaras, controlos).

Visualização de conceito: a construção requer projecto licenciado por arquitecto/engenheiro.

## Comando por movimento — versão ONLINE (recomendada, sem programa no PC)
1. No PC abra https://zilanboss140-del.github.io/casa-3d/ e carregue em **Comando por movimento** (aparece um QR).
2. Leia o QR com o telemóvel e toque uma vez (câmara + sensores). O telemóvel mostra a casa e o PC acompanha.

- A sala e a chave ficam guardadas no navegador do PC (o QR é sempre o mesmo nesse PC; "Gerar QR novo" troca-o) ou podem vir no link do PC (`#sala=…&chave=…`, que a página apaga da barra de endereços).
- Transporte: canal directo WebRTC pelo Wi-Fi (poucos ms) e, como recurso, mensagens cifradas AES-256-GCM por dois servidores MQTT públicos (HiveMQ e Mosquitto, ~250 ms). A chave só existe no QR; sem ela não se lê nem se envia nada.
- O PC envia a posição oficial 5×/s e o telemóvel corrige qualquer diferença; colisões iguais nos dois e sem ficar preso a móveis.

## Comando por movimento — versão local (reserva)
O telemóvel funciona como dispositivo de rastreamento e **também mostra a casa em 3D** (janela mágica): caminha fisicamente e a personagem acompanha no telemóvel e no monitor do PC, sempre na mesma posição. O hub arranca com o Windows (escondido) e abre a casa no PC sozinho quando o telemóvel se liga. Sem PC, o QR oferece "Ver a casa só no telemóvel". Diagnóstico gravado em `hub/logs`. Parar: `Parar-Comando.cmd`.

1. No PC, abra **Casa 3D - Comando** (atalho no ambiente de trabalho, ou `Iniciar-Comando.cmd`).
2. Leia o **QR permanente** com o telemóvel (serve sempre, mesmo após reiniciar o PC: abre `ligar.html`, que encontra o endereço actual do PC sozinho). Toque uma vez no ecrã para autorizar câmara e sensores.
3. Segure o telemóvel à frente do peito, câmara traseira para a frente, e caminhe.

| Telemóvel | Tecnologia | O que é medido |
|---|---|---|
| Android com ARCore (Chrome) | WebXR `immersive-ar` — odometria visual-inercial do ARCore | Posição X/Y/Z real em metros + rotação (6DoF) |
| iPhone / sem WebXR | Fluxo óptico da câmara com a rotação do giroscópio subtraída + pedómetro | Direcção de cada passo (frente/trás/esquerda/direita) + rotação; distância por passo ≈ 0,65 m (precisão reduzida, sinalizada) |

- Comunicação: canal directo WebRTC pelo Wi-Fi (P2P, sem reenvios — a pose mais recente chega em poucos ms) quando a rede o permite; senão WebSocket. O hub (`hub/server.mjs`) abre um túnel HTTPS gratuito da Cloudflare (`cloudflared`) para o telemóvel ter certificado válido; sem Internet usa a rede local (`https://IP:8443`, aceitar o aviso de certificado).
- Segurança: código de 6 dígitos de uso único (expira em 10 min) + token de sessão para reconexão automática; o ecrã e o código só são acessíveis no próprio PC; bloqueio após 5 tentativas erradas.
- Resposta rápida: filtros One Euro afinados para seguir movimentos rápidos, estabilização de ~18 ms no PC e previsão da rotação que compensa a latência da Internet. No iPhone o andar é contínuo (velocidade pela cadência, comprimento do passo pela intensidade da passada).
- O PC aplica só deslocamentos detectados (rotação ≠ deslocamento), com filtro One Euro, estabilização e colisões com paredes e mobiliário. Se o rastreamento se perde, a personagem pára e aparece o aviso para recalibrar.
- Teclado e rato continuam activos ao mesmo tempo (interruptor "Controlo pelo telemóvel" no painel).

Testes: `npm test` (sensores/filtros/fluxo óptico + hub: emparelhamento, segurança, latência, rede instável, reconexão).
