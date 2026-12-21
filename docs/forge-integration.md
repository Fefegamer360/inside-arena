# Integración de Forge — revisión inicial

## Arquitectura existente

La aplicación utiliza HTML, CSS y módulos JavaScript sin React ni bundler. `js/app.js` conecta navegación, cuentas Firebase, constructor de mazos, mesa y salas. `js/deckbuilder.js` guarda mazos en localStorage como entradas {card, qty}. `js/scryfall.js` normaliza cartas. `js/tabletop.js` administra la mesa y utiliza `js/rules-engine.js`, `js/combat-engine.js` y `js/oracle-effects.js`. `js/multiplayer.js` utiliza PeerJS; actualmente no hay servidor autoritativo de partidas. El servidor existente de inteligencia de cartas es independiente. La compilación web copia archivos estáticos a dist.

## Opciones

La documentación de ManaBrew describe un motor Rust experimental portado desde Forge y un protocolo compartido. El paquete separado @manabrew/forge-wasm ejecuta Forge compilado a WASM en un worker Node o navegador. El relay transporta mensajes y no ejecuta reglas. Se prefiere el worker Node para evitar requisitos de aislamiento del navegador y mantener el motor fuera del cliente. El paquete ofrece startMultiplayerGame y vistas por asiento. Su API es anterior a 1.0 y se debe fijar la versión.

El registro npm consultado publica 0.2.0 como última versión de forge-wasm. La documentación de la rama principal menciona 0.3.0, que npm devolvió como inexistente en esta consulta. Los archivos del spike mencionados no están en el árbol clonado ni en C:/IA.

## Licencias y distribución

Fuentes consultadas: https://github.com/Card-Forge/forge/blob/master/LICENSE , https://github.com/witchesofthehill/manabrew , https://www.npmjs.com/package/@manabrew/forge-wasm , https://www.npmjs.com/package/@manabrew/protocol y https://docs.manabrew.app/protocol/ .

Forge incluye GPLv3. El paquete WASM 0.2.0 incluye LICENSE AGPLv3 y declara AGPL-3.0-or-later. El protocolo npm declara AGPL-3.0-or-later. La API no elimina las obligaciones aplicables. La distribución de binarios requiere revisar la entrega del código fuente correspondiente y avisos. Las modificaciones de un programa AGPL accesible por red pueden activar la obligación de ofrecer su fuente correspondiente a usuarios remotos. Una implementación independiente del protocolo requiere evaluar la procedencia del código utilizado. La separación de procesos por sí sola no determina si existe una obra combinada.

Antes de publicar, revisar con asesoría jurídica la combinación concreta, licencias de cada dependencia transitiva, procedencia de scripts y derechos de marcas e imágenes. Conservar avisos y preparar una oferta de código fuente correspondiente si aplica. No se ha aprobado distribución ni despliegue público. El paquete no se incluye en la compilación web estática.

## Referencias técnicas

https://docs.manabrew.app/protocol/
https://docs.manabrew.app/protocol/deck/
https://github.com/witchesofthehill/manabrew/tree/main/packages/forge-wasm

## Mapa de dependencias

- `index.html`, `styles/main.css` y `js/app.js` controlan la presentación y navegación.
- `js/tabletop.js` conecta controles, estado visual, reglas locales y combate.
- `js/deckbuilder.js` persiste mazos en localStorage y consulta `js/scryfall.js`.
- `js/multiplayer.js` transporta estados entre pares mediante PeerJS.
- `js/accounts.js` utiliza Firebase para cuentas y amistades. Las configuraciones y reglas de Firebase están en `js/firebase-config.js` y `firebase/`.
- `server/card-intelligence-api.mjs` sirve el análisis experimental de cartas.

## Trabajo realizado

- `server/forge-deck.mjs` convierte cantidades y datos de impresión en una copia de ejecución y conserva el mazo original.
- `server/forge-game-session.mjs` administra una instancia WASM y sus decisiones por asiento.
- `js/forge-table-projection.js` proyecta vistas de Forge y conserva posiciones por identificador de objeto.
- `js/forge-prompt-response.js` construye respuestas del protocolo a partir de elecciones explícitas.
- `js/scryfall.js` conserva set y número de colección al normalizar cartas.
- `scripts/forge-smoke.mjs` inicia una partida real, responde decisiones, juega tierras y comprueba el avance de turnos.
- `tests/forge-adapters.test.mjs` comprueba conversión, proyección y respuestas.

## Estado de compatibilidad

| Área | Estado |
| --- | --- |
| Inicio WASM en Node, dos y cuatro asientos | Probado con partidas automatizadas hasta su final |
| Mulligan, tierras, pila, objetivos, pago, ataques, bloqueos y daño | Probado en partidas automatizadas |
| Scripts de cartas ausentes | Comprobación del conjunto de scripts seleccionado por Forge |
| Identidad de impresión | Pruebas de resolución por set y número; ambigüedades por nombre quedan sin resolver |
| Habilidades y efectos complejos | Pruebas exploratorias parciales |
| Mesa visual | Inicio, mano y juego de tierra comprobados en navegador |
| Controles de combate y decisiones complejas | Implementados parcialmente; falta regresión visual exhaustiva |
| Salas alojadas, reconexión y despliegue en Pages | Pendiente |
| Rendimiento concurrente | Medición local de dos sesiones |

Las pruebas de partidas utilizan robos aleatorios. La aparición de una palabra clave en la vista confirma su presencia y no certifica cada interacción de reglas. Una ejecución inicial de cuatro jugadores superó el límite de 180 segundos. La ejecución ampliada terminó correctamente.

## Pruebas reales y mediciones

```powershell
node --test tests/*.test.mjs
node scripts/forge-smoke.mjs
node scripts/forge-gameplay-test.mjs
node scripts/forge-gameplay-test.mjs --four
node scripts/forge-keywords-test.mjs
node scripts/forge-mechanics-test.mjs
node scripts/forge-benchmark.mjs
```

La partida de cuatro asientos terminó en el turno 100 en una ejecución. Las pruebas de palabras clave observaron vuelo, vigilancia, toque mortal, vínculo vital, dañar primero, dañar dos veces, indestructible y protección contra rojo. Otra partida observó antimaleficio y una ficha de trasgo. Estos resultados describen las cartas observadas, no verificaciones independientes de cada efecto.

En este equipo, dos sesiones simultáneas alcanzaron el turno 3 en unos 4,1 segundos. El incremento de RSS del proceso fue de aproximadamente 1.016 MiB y el consumo acumulado de CPU fue de 10,3 segundos. Los tiempos de respuesta del script miden la construcción y entrega local de la respuesta, sin tráfico de red. El tamaño de estados registrado es JSON serializado en memoria. Las cifras incluyen la inicialización y no representan una capacidad garantizada de producción.

## Desarrollo local

Requiere Node.js 20 o posterior. Desde la raíz del repositorio

```powershell
npm ci
node --test tests/*.test.mjs
node scripts/forge-smoke.mjs
node scripts/build-web.mjs
```

Para servir la interfaz existente

```powershell
python -m http.server 8080
```

La salida estática se genera en `dist/`. El worker de Forge se ejecuta en Node desde el adaptador de servidor y aún carece de un servicio de partidas conectado a la aplicación. No hay un procedimiento de despliegue de partidas Forge listo para producción.

## Puente local experimental

Para probar Forge contra la IA desde la mesa existente

```powershell
npm ci
node server/forge-local.mjs
```

Abrí http://127.0.0.1:8080/?engine=forge . Guardá un mazo en el constructor y cargalo en la mesa. El rival usa una copia del mismo mazo. Las acciones disponibles proceden de Forge. Se puede jugar una carta desde la mano y pasar prioridad desde los controles de la mesa. Algunas decisiones complejas utilizan el modal existente y otras siguen pendientes.

Se comprobó visualmente el arranque, la mano inicial y una acción de tierra. El servidor local mantiene una sola partida compartida por las pestañas de esa instancia. No proporciona un servicio de partidas alojadas. El puente es experimental y carece de cobertura completa de prompts, imágenes de fichas, combate y regresión visual.

GitHub Pages puede alojar los archivos estáticos, pero esta vía requiere el proceso Node local. El despliegue de partidas remotas y la integración de salas siguen pendientes. No hay un despliegue de producción disponible.


## Partida local con varios jugadores

El modo local permite compartir una computadora entre dos a cuatro jugadores.
Iniciá el servidor con `node server/forge-local.mjs` y abrí
`http://127.0.0.1:8080/?engine=forge&mode=hotseat`. Guardá los mazos,
cargá uno desde la mesa y elegí el mazo de cada participante. La pantalla
de cambio de jugador indica cuándo pasar la computadora. Para jugar contra
la IA, usá `http://127.0.0.1:8080/?engine=forge`.

`server/forge-match.mjs` mantiene las vistas y decisiones de cada asiento
sobre una instancia del motor. La versión local admite una partida por
proceso. Al recargar la página se recupera la sesión mientras el proceso
siga en ejecución. Reiniciar el proceso termina la partida. Para cambiar
el puerto, definí `PORT` antes de iniciar Node. Se utilizan 20 vidas
iniciales. En una prueba, el motor WASM 0.2.0 no aplicó 25 vidas.

## Comprobaciones locales adicionales

```powershell
node scripts/forge-local-smoke.mjs
node scripts/forge-match-smoke.mjs
node scripts/forge-match-smoke.mjs --four
node scripts/forge-hotseat-smoke.mjs
node scripts/forge-hotseat-smoke.mjs --four
npm run build:web
```

Las pruebas de partida local ejercitan decisiones reales y avance de turnos.
La prueba de recuperación consulta la misma sesión después de volver a
solicitar su estado. Las pruebas automatizadas no sustituyen una regresión
visual completa ni certifican todas las interacciones de cartas.

## Alcance de publicación

GitHub Pages sirve la interfaz estática. El motor Node requiere un proceso
independiente y no se ejecuta dentro de Pages. El modo local se usa abriendo
la dirección de Node indicada arriba. Las salas remotas de Forge, la
recuperación tras reiniciar el servidor, la cobertura completa de decisiones
y la preparación de producción siguen pendientes. La rama de integración
se mantiene separada de la versión principal.
