# Inside Arena

**Inside Arena** es una mesa virtual en español para jugar partidas casuales de *Magic: The Gathering* a distancia. Está construida con HTML5, CSS3 y JavaScript usando ES Modules, sin proceso de compilación.

## Funciones

- **Mesa visual:** mano, biblioteca, campo de batalla y zonas de cementerio, exilio y comandante; control de vidas, veneno, energía, reserva de maná y Commander Tax; arrastrar cartas al campo, robar, mezclar, crear fichas, girar cartas y agregar contadores +1/+1.
- **Reglas activas en la mesa:** turnos y fases, una tierra por turno, producción automática de maná al girar tierras básicas, pago de costes de maná, un robo por paso de robar (sin robo en el primer turno del jugador inicial y sin avanzar del paso sin resolverlo), fin de turno durante limpieza, limpieza de mano a siete, enfermedad de invocación, prisa, defensor, vigilancia, atacantes/bloqueadoras y acciones básicas basadas en estado.
- **Deck Builder:** búsqueda de cartas con sintaxis de Scryfall y nombres impresos en español, filtros rápidos, cantidad elegible antes de añadir y controles `+`/`−` en la lista, mazos guardados e importación/exportación `.txt` con listas en español o inglés.
- **Scanner:** OCR en inglés y español con Tesseract.js, recortes/contrastes alternativos, sugerencias de Scryfall que combinan varias lecturas y búsqueda manual. Opcionalmente, IA local TrOCR Small/Base con pesos cuantizados disponibles (Q4/Q8/FP16/FP32 según el modelo) ejecutada en un Web Worker.
- **Sala Online:** conexión PeerJS/WebRTC entre navegadores, invitaciones por enlace con conexión automática y sincronización del estado público. Se pueden seleccionar oponentes conectados y consultar sus permanentes, cementerio, exilio y comandantes; nunca se envían las cartas de mano/biblioteca ni se revela la identidad de permanentes boca abajo.
- **Reglas:** guía introductoria y glosario de habilidades.
- **Interfaz adaptable:** diseño oscuro, navegación móvil y dock inferior con efecto de vidrio.

## Requisitos

- Navegador moderno con soporte para JavaScript ES Modules.
- Conexión a internet para Scryfall, PeerJS y la descarga de Tesseract.js. La captura en vivo requiere permiso de cámara y un contexto seguro (HTTPS o `localhost`).
- El OCR usa Tesseract.js en el dispositivo; el nombre reconocido se consulta en Scryfall para identificar la carta.

## Ejecutar localmente

Los módulos ES deben servirse desde HTTP; no abras `index.html` directamente con `file://`.

Con Python:

```bash
python -m http.server 8080
```

O con Node.js:

```bash
npx serve .
```

Después abre [http://localhost:8080](http://localhost:8080).

## Estructura

```text
index.html       Interfaz y pestañas
styles/main.css  Estilos de escritorio y móvil
js/app.js        Inicialización y navegación
js/tabletop.js   Estado y controles de la mesa
js/deckbuilder.js Constructor y persistencia de mazos
js/scryfall.js   Búsqueda y normalización de cartas
js/scanner.js    Cámara, OCR local y coincidencia de nombres
js/multiplayer.js  Conexión PeerJS/WebRTC
js/rules.js      Guía y glosario
```

## Persistencia y privacidad

Los mazos se guardan en `localStorage` del navegador. Las búsquedas y sugerencias de cartas se envían a Scryfall. Tesseract y TrOCR procesan la imagen dentro del navegador; al activar TrOCR por primera vez se descargan y guardan en la caché los pesos seleccionados. La sala online requiere conexión a internet para señalización PeerJS y comparte el estado público de mesa implementado por la app.

## Limitaciones actuales

Inside Arena es una herramienta casual de mesa y no aplica automáticamente las reglas completas de Magic. La sala P2P sincroniza una vista pública básica, pero todavía no implementa gestión completa de turnos, validación de estado, reconexión ni resolución de conflictos. La partida local no se restaura actualmente al recargar la página.

## Empaquetado nativo

La estructura está basada en tecnologías web y puede servir de punto de partida para Tauri o Capacitor. La configuración de empaquetado y distribución nativa aún no está incluida.
