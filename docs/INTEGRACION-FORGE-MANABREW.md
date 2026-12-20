# Inside Arena — Auditoría e integración con ManaBrew / Forge

## 1. Estado actual de Inside Arena (verificado en el código)
- JavaScript vanilla con ES Modules, sin build. ~7.250 líneas (`tabletop.js` 2.653).
- Mesa virtual con reglas **simplificadas** (sin fases, sin reserva de maná). Motor propio parcial: `rules-engine.js`, `combat-engine.js`, `oracle-effects.js`.
- Cuentas: Firebase Auth + Firestore + Realtime DB (`accounts.js`), amigos y presencia.
- Multijugador: PeerJS/WebRTC entre navegadores (`multiplayer.js`), sin servidor autoritativo.
- Mazos: `deckbuilder.js` con Scryfall; import/export .txt.
- Tests: 84, todos pasan. `node --test tests/` falla solo por cómo se invoca; se agrega `npm test`.
- `data/card-compatibility.json`: todas las cartas figuran `PENDING_ORACLE_DATA` (ninguna verificada).
- No hay archivo LICENSE.

## 2. ManaBrew (verificado)
- Licencia AGPL-3.0-or-later; Forge (submódulo, fork) es GPL-3.0-or-later.
- El motor Rust propio está **deprecado**; el juego real corre sobre Forge (Java): `forge-harness` → WASM en navegador (`packages/forge-wasm`, requiere COOP/COEP y SharedArrayBuffer), host nativo (Tauri) o nodo hosteado.
- Cartas: scripts de Forge (`forge/forge-gui/res/cardsfolder`), no código por carta.
- UI: React + TypeScript + Pixi. Relay (Rust) y Hub propio con cuentas, mazos y OAuth.

## 3. Decisión técnica recomendada
Usar **Forge vía ManaBrew** como motor autoritativo y mantener Firebase como cuentas/mazos de Inside Arena.
- Reescribir un motor completo propio es inviable y no compatible con "no programar cada carta".
- Puente de identidad: el relay de ManaBrew acepta tokens de identidad; hay que validar si admite un emisor propio (spike pendiente).
- Los mazos siguen en Firestore; se exportan a lista de texto al iniciar partida.
- Requiere agregar un pipeline de build (Vite) o montar el cliente de ManaBrew como app separada embebida.

## 4. Bloqueo legal — decisión del dueño del proyecto
Antes de incorporar o distribuir código de ManaBrew/Forge, hay que revisar las obligaciones de AGPL-3.0-or-later / GPL-3.0-or-later para la arquitectura y distribución concretas. En particular, debe determinarse qué código fuente habría que ofrecer a usuarios de red y cómo se cumpliría esa obligación. No añadir una licencia al proyecto ni integrar código de terceros hasta que el dueño autorice expresamente esa estrategia. La evaluación de compatibilidad de licencias debe confirmarse con asesoramiento adecuado; este documento no sustituye una revisión legal.

## 5. Plan por módulos (una rama cada uno)
1. `chore/tests-license`: `npm test`; decidir licencia propia de Inside Arena por separado.
2. `spike/forge-wasm`: probar Forge WASM aislado con un mazo de prueba, sin fusionar todavía código de Forge al proyecto.
3. `feat/identity-bridge`: validar Firebase → token aceptado por el relay, sin exponer credenciales.
4. `feat/decks-to-forge`: exportar mazos de la cuenta al motor + validación de formato.
5. `feat/match-ui`: interfaz de partida inspirada en ManaBrew, adaptada a la identidad visual.
6. `feat/card-verification`: marcar cartas como verificadas solo con prueba ejecutada.

## 6. Criterios de aceptación
- No marcar compatibilidad de una carta por inferencia del texto Oracle o por respuesta de IA.
- No sustituir el motor de partida actual hasta que una prueba end-to-end confirme inicialización, mulligan/robo inicial, turnos, lanzamiento de hechizos, pila, combate y final de partida.
- Mantener la mesa actual funcional mientras el spike se ejecuta en una ruta separada.
- Registrar dependencias, licencias, requisitos de hosting/COOP/COEP y límites de seguridad antes de integrar.
