# Inside Arena

**Inside Arena** es una mesa virtual en español para jugar partidas casuales de *Magic: The Gathering* a distancia. Está construida con HTML5, CSS3 y JavaScript usando ES Modules, sin proceso de compilación.

## Funciones

- **Mesa visual:** mano, biblioteca, campo de batalla y zonas de cementerio, exilio y comandante; control de vidas, veneno, energía, reserva de maná y Commander Tax; arrastrar cartas al campo, robar, mezclar, crear fichas, girar cartas y agregar contadores +1/+1.
- **Reglas activas en la mesa:** preparación de mano inicial con Mulligan (baraja la mano y roba una carta menos por intento), turnos y fases, una tierra por turno, producción automática de maná al girar tierras básicas, pago de costes de maná, un robo por paso de robar (sin robo en el primer turno del jugador inicial y sin avanzar del paso sin resolverlo), fin de turno durante limpieza, limpieza de mano a siete, enfermedad de invocación, prisa, defensor, vigilancia, atacantes/bloqueadoras y acciones básicas basadas en estado.
- **Deck Builder:** búsqueda de cartas con sintaxis de Scryfall y nombres impresos en español, filtros rápidos, cantidad elegible antes de añadir y controles `+`/`−` en la lista, mazos guardados e importación/exportación `.txt` con listas en español o inglés.
- **Scanner:** OCR en inglés y español con Tesseract.js, recortes/contrastes alternativos, sugerencias de Scryfall que combinan varias lecturas y búsqueda manual. Opcionalmente, IA local TrOCR Small/Base con pesos cuantizados disponibles (Q4/Q8/FP16/FP32 según el modelo) ejecutada en un Web Worker.
- **Sala Online:** conexión PeerJS/WebRTC entre navegadores, invitaciones por enlace con conexión automática y sincronización del estado público. Se pueden seleccionar oponentes conectados y consultar sus permanentes, cementerio, exilio y comandantes; nunca se envían las cartas de mano/biblioteca ni se revela la identidad de permanentes boca abajo.
- **Cuentas y amigos (Supabase):** registro e inicio de sesión, código fijo de seis letras, solicitudes de amistad, estado online y partidas invitadas sin compartir el ID manualmente.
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

## Configurar cuentas y amigos

Las cuentas necesitan un proyecto de Supabase; el resto del sitio sigue funcionando si no se configura.

1. Crea un proyecto en Supabase y abre **SQL Editor**.
2. Ejecuta el contenido de `supabase/schema.sql`.
3. En **Project Settings → API**, copia el Project URL y la clave pública (`anon` o `publishable`) en `js/supabase-config.js`.
4. En **Authentication → URL Configuration**, añade la URL del sitio a **Site URL** y a **Redirect URLs**. Para desarrollo local, añade también `http://localhost:8080/**`.
5. Si la confirmación de correo está habilitada, confirma la dirección antes de iniciar sesión.

La clave pública se usa en el navegador y no debe tener permisos de servicio. No pegues la clave `service_role` en el frontend. Las tablas y funciones del esquema aplican Row Level Security para limitar perfiles, solicitudes, amistades, presencia e invitaciones.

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
