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
