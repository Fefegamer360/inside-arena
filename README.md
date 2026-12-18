# Inside Arena

**Inside Arena** es una mesa virtual en español para jugar partidas casuales de *Magic: The Gathering* a distancia. Está construida con HTML5, CSS3 y JavaScript usando ES Modules, sin proceso de compilación.

## Funciones

- **Mesa visual:** mano, biblioteca, campo de batalla y zonas de cementerio, exilio y comandante; control de vidas, veneno, energía y Commander Tax; arrastrar cartas al campo, robar, mezclar, crear fichas, girar cartas y agregar contadores +1/+1.
- **Reglas simplificadas:** no hay fases ni reserva visible de maná; cada turno tiene un único botón para terminarlo. Los costes se pagan girando fuentes compatibles (incluidas habilidades de maná `{T}: Add {G}`) y el robo/enderezado del próximo turno son automáticos.
- **Pila inicial:** prioridad para el jugador correspondiente, pases consecutivos y resolución LIFO; soporta permanentes con habilidades reconocidas, `Counter target spell.`, modificaciones exactas de criatura hasta fin de turno y la búsqueda de tierra de `Evolving Wilds`.
- **Deck Builder:** búsqueda de cartas con sintaxis de Scryfall y nombres impresos en español, filtros rápidos, cantidad elegible antes de añadir y controles `+`/`−` en la lista, mazos guardados e importación/exportación `.txt` con listas en español o inglés.
- **Sala Online:** conexión PeerJS/WebRTC entre navegadores, invitaciones por enlace con conexión automática y sincronización del turno, la pila y el estado público. Se pueden seleccionar oponentes conectados y consultar sus permanentes, cementerio, exilio y comandantes; las cartas de mano no se envían en el estado público y no se revela la identidad de permanentes boca abajo.
- **Cuentas y amigos (Firebase):** registro e inicio de sesión con verificación de correo, código fijo de seis letras, solicitudes de amistad, estado online y partidas invitadas sin compartir el ID manualmente.
- **Ajustes:** modo rendimiento para desactivar vidrio líquido y sombras decorativas, además de reducción de animaciones. Las preferencias se guardan en el dispositivo.
- **Interfaz adaptable:** diseño oscuro, navegación móvil y dock inferior con efecto de vidrio.

## Requisitos

- Navegador moderno con soporte para JavaScript ES Modules.
- Conexión a internet para Scryfall y PeerJS.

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
js/rules-engine.js Reglas serializables de turnos simplificados y acciones
js/combat-engine.js Validación y resolución de daño de combate básico
js/oracle-effects.js Reconocimiento exacto y auditoría individual de habilidades Oracle soportadas
js/card-intelligence.js Esquema versionado y validador cerrado de interpretaciones
server/card-intelligence-api.mjs API opcional para análisis aislado y caché validada
data/card-compatibility.json Registro inicial; los datos Oracle/IDs reales siguen pendientes de Scryfall
tests/           Pruebas del motor de reglas
js/deckbuilder.js Constructor y persistencia de mazos
js/scryfall.js   Búsqueda y normalización de cartas
js/multiplayer.js  Conexión PeerJS/WebRTC
```

## Persistencia y privacidad

Los mazos se guardan en `localStorage` del navegador. Las búsquedas de cartas se envían a Scryfall. La sala online requiere conexión a internet para señalización PeerJS y comparte el estado público de mesa implementado por la app.

## Limitaciones actuales

La mesa usa un flujo deliberadamente simplificado, no las reglas completas de Magic: no hay fases generales ni disparadores. La pila admite `Counter target spell.` y `Target creature gets +N/+N until end of turn.`; `Evolving Wilds` pone su habilidad de búsqueda en la pila. Permanentes con texto Oracle desconocido y hechizos con efectos no compatibles se rechazan antes de pagarse; todavía no hay interfaz de resolución manual. El combate numérico soporta prisa, vigilancia, defensor, vuelo y alcance; otras habilidades de combate no se aplican. El registro de compatibilidad distingue pruebas de fixtures de auditorías con datos Scryfall, que siguen pendientes cuando no se pueden obtener esos datos.

La sala mantiene PeerJS por decisión del usuario: sincroniza propuestas de estado desde los clientes; durante el combate, el atacante calcula el resultado y el defensor comprueba la declaración confirmada antes de aplicarlo. No es autoritativa ni resistente a clientes manipulados. Reintenta conexiones pendientes y restablece la señalización PeerJS, pero todavía no recupera el estado tras perder una sesión ni resuelve conflictos simultáneos. Hace falta un backend confiable para garantizar esas propiedades. La partida local no se restaura actualmente al recargar la página.

## Card Intelligence Engine (experimental)

El analizador está separado del motor de partida. `js/card-intelligence.js` define un AST versionado para habilidades, costes, objetivos, condiciones, decisiones, duración y secuencias; no evalúa código ni modifica el estado del juego. Una interpretación solo queda `VALIDATED` si coincide exactamente con una habilidad que `oracle-effects.js` ya reconoce y que el motor actual puede resolver. Las demás quedan `PARTIAL` o `UNSUPPORTED` y no se ejecuta ninguna parte de esa interpretación. La generación del modelo no es prueba de compatibilidad.

La API opcional se ejecuta fuera de GitHub Pages:

```bash
CARD_AI_ENDPOINT="https://proveedor.example/v1/chat/completions" \
CARD_AI_API_KEY="..." \
CARD_AI_MODEL="modelo-configurado" \
CARD_AI_ALLOWED_ORIGINS="https://fefegamer360.github.io,http://localhost:8080" \
npm run serve:card-intelligence
```

`CARD_AI_API_KEY` permanece en el servidor; el endpoint recibe únicamente campos públicos de Scryfall, nunca estado de partida. La API limita el tamaño de entrada, el origen, las solicitudes por minuto y el tiempo de espera. Solo persiste respuestas `VALIDATED`; la caché local queda en `.cache/` y se invalida al cambiar el identificador, texto Oracle o versiones de esquema/intérprete. El adaptador incluido usa el formato de chat-completions compatible; se puede reemplazar por un adaptador de proveedor sin acoplarlo a `RulesEngine`.

El límite de solicitudes es local al proceso y CORS no autentica clientes. Antes de exponer la API públicamente, colócala detrás de un gateway con límites de coste y tráfico; no la publiques directamente como endpoint anónimo.

La app desplegada en GitHub Pages no ejecuta esta API automáticamente. Hace falta alojarla por separado y configurar un origen de API antes de integrar su cliente en la interfaz. No hay proveedor seleccionado ni credenciales configuradas: la comparación actual de precio, latencia, contexto y disponibilidad no pudo verificarse porque el entorno no resolvió DNS. El sistema todavía no amplía la ejecución de cartas, no tiene disparadores generales, ni cuenta con una batería de 20 cartas validadas con un modelo real. El estado multijugador sigue siendo entre clientes y no autoritativo; las interpretaciones no participan en la sincronización de partidas.

## Aplicaciones Android y Windows

Las releases pueden incluir un APK Android firmado y un instalador Windows `.exe`. El flujo de GitHub Actions `Build Android and Windows apps` compila ambos al publicar un tag `v*` o al ejecutarlo manualmente desde la pestaña **Actions**.

Para firmar APK con la misma identidad en futuras actualizaciones, configura estos *repository secrets* en **Settings → Secrets and variables → Actions**: `ANDROID_KEYSTORE_BASE64`, `ANDROID_KEYSTORE_PASSWORD`, `ANDROID_KEY_ALIAS` y `ANDROID_KEY_PASSWORD`. El keystore debe ser el mismo para cada versión; guárdalo fuera del repositorio y conserva una copia segura. Sin esos secretos el flujo falla antes de producir el APK.

El APK se ejecuta en Android WebView y el instalador Windows usa WebView2 mediante Tauri. Ambas aplicaciones requieren internet para Scryfall, Firebase y PeerJS.
