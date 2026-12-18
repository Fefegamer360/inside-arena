# Inside Arena

**Inside Arena** es una mesa virtual en español para jugar partidas casuales de *Magic: The Gathering* a distancia. Está construida con HTML5, CSS3 y JavaScript usando ES Modules, sin proceso de compilación.

## Funciones

- **Mesa visual:** mano, biblioteca, campo de batalla y zonas de cementerio, exilio y comandante; control de vidas, veneno, energía, reserva de maná y Commander Tax; arrastrar cartas al campo, robar, mezclar, crear fichas, girar cartas y agregar contadores +1/+1.
- **Reglas activas en la mesa:** motor central con fases y pasos de turno, prioridad rotativa, pila LIFO, robo/enderezado/limpieza automáticos, Mulligan de Londres, restricción de velocidad para lanzar cartas, tierra por turno y cálculo de maná usando los colores que informa Scryfall. El combate detiene el avance para que se confirme su resolución manual.
- **Deck Builder:** búsqueda de cartas con sintaxis de Scryfall y nombres impresos en español, filtros rápidos, cantidad elegible antes de añadir y controles `+`/`−` en la lista, mazos guardados e importación/exportación `.txt` con listas en español o inglés.
- **Scanner:** OCR en inglés y español con Tesseract.js, recortes/contrastes alternativos, sugerencias de Scryfall que combinan varias lecturas y búsqueda manual. Opcionalmente, IA local TrOCR Small/Base con pesos cuantizados disponibles (Q4/Q8/FP16/FP32 según el modelo) ejecutada en un Web Worker.
- **Sala Online:** conexión PeerJS/WebRTC entre navegadores, invitaciones por enlace con conexión automática y sincronización del estado público, fases, prioridad y pila. Se pueden seleccionar oponentes conectados y consultar sus permanentes, cementerio, exilio y comandantes; las manos/bibliotecas siguen siendo privadas y no se revela la identidad de permanentes boca abajo.
- **Cuentas y amigos (Firebase):** registro e inicio de sesión con verificación de correo, código fijo de seis letras, solicitudes de amistad, estado online y partidas invitadas sin compartir el ID manualmente.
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

Las cuentas necesitan un proyecto gratuito de Firebase; el resto del sitio sigue funcionando si no se configura.

1. Crea un proyecto desde [Firebase Console](https://console.firebase.google.com/).
2. En **Authentication → Sign-in method**, habilita **Email/Password**. En **Authentication → Settings → Authorized domains**, añade `fefegamer360.github.io` y `localhost`.
3. En **Firestore Database**, crea la base de datos y publica las reglas de `firebase/firestore.rules`.
4. En **Realtime Database**, crea una base de datos y publica las reglas de `firebase/database.rules.json`.
5. En **Project settings → General**, registra una aplicación web (`</>`) y copia el objeto de configuración del SDK web a `js/firebase-config.js`, rellenando sus campos. El campo `databaseURL` aparece en la página de Realtime Database.
6. Recarga Inside Arena, crea la cuenta y confirma el correo antes de iniciar sesión. Firebase redirigirá el enlace de verificación de vuelta a la página.

La configuración web de Firebase se utiliza en el navegador y no es una clave de servicio. Las reglas de Firestore y Realtime Database son obligatorias: protegen perfiles, amistades, solicitudes, invitaciones y presencia. No publiques claves privadas de cuentas de servicio.
Las cuentas existentes de Supabase no se transfieren: cada persona deberá registrarse de nuevo con Firebase.

Después abre [http://localhost:8080](http://localhost:8080).

## Estructura

```text
index.html       Interfaz y pestañas
styles/main.css  Estilos de escritorio y móvil
js/app.js        Inicialización y navegación
js/tabletop.js   Estado y controles de la mesa
js/rules-engine.js Reglas serializables de turnos, prioridad y pila
tests/           Pruebas del motor de reglas
js/deckbuilder.js Constructor y persistencia de mazos
js/scryfall.js   Búsqueda y normalización de cartas
js/scanner.js    Cámara, OCR local y coincidencia de nombres
js/multiplayer.js  Conexión PeerJS/WebRTC
js/rules.js      Guía y glosario
```

## Persistencia y privacidad

Los mazos se guardan en `localStorage` del navegador. Las búsquedas y sugerencias de cartas se envían a Scryfall. Tesseract y TrOCR procesan la imagen dentro del navegador; al activar TrOCR por primera vez se descargan y guardan en la caché los pesos seleccionados. La sala online requiere conexión a internet para señalización PeerJS y comparte el estado público de mesa implementado por la app.

## Limitaciones actuales

La automatización aún es parcial: la pila mueve hechizos a sus zonas al resolverse, pero no interpreta efectos, objetivos, habilidades estáticas/disparadas/activadas ni acciones basadas en estado completas. El daño y las asignaciones de combate se confirman manualmente; primer golpe, arrollar, toque mortal, indestructible, vínculo vital y prevención no se resuelven automáticamente. El pago automático de maná elige una combinación válida determinista y todavía no pregunta por todas las decisiones estratégicas posibles.

La sala mantiene PeerJS por decisión del usuario: sincroniza propuestas de estado desde los clientes y no es autoritativa ni resistente a clientes manipulados. Tampoco implementa reconexión con recuperación de estado ni resolución de conflictos simultáneos. Hace falta un backend confiable para garantizar esas propiedades. La partida local no se restaura actualmente al recargar la página.

## Empaquetado nativo

La estructura está basada en tecnologías web y puede servir de punto de partida para Tauri o Capacitor. La configuración de empaquetado y distribución nativa aún no está incluida.
