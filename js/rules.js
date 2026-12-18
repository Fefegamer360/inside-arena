const RULES_SECTIONS = [
  {
    id: 'comenzar',
    title: '1. Comenzar el juego',
    html: `
      <h2>Comenzar</h2>
      <ul>
        <li><strong>Mazo (Biblioteca):</strong> Cada jugador necesita un mazo de al menos 60 cartas.</li>
        <li><strong>Mano inicial:</strong> Baraja tu mazo y roba 7 cartas. Si no tienes al menos 2 tierras en tu primer juego, puedes barajar y robar una nueva mano (o hacer <em>mulligan</em>: barajar y robar una carta menos).</li>
        <li><strong>Vidas:</strong> Cada jugador comienza con 20 vidas (o 40 en Commander). Reduce las vidas de tu oponente a 0 para ganar.</li>
      </ul>
    `,
  },
  {
    id: 'tipos',
    title: '2. Tipos de cartas',
    html: `
      <h2>Tipos de cartas</h2>
      <h4>Tierras</h4>
      <p>Proporcionan el maná que la mesa usa para pagar cartas. Puedes jugar <strong>una tierra por turno</strong>; las tierras usadas para pagar se giran automáticamente y se enderezan al comenzar tu próximo turno.</p>
      <ul>
        <li><strong>Llanura:</strong> Maná blanco (W)</li>
        <li><strong>Isla:</strong> Maná azul (U)</li>
        <li><strong>Pantano:</strong> Maná negro (B)</li>
        <li><strong>Montaña:</strong> Maná rojo (R)</li>
        <li><strong>Bosque:</strong> Maná verde (G)</li>
      </ul>
      <h4>Hechizos y Permanentes</h4>
      <ul>
        <li><strong>Criaturas:</strong> Permanentes que pueden atacar y bloquear.</li>
        <li><strong>Artefactos y Encantamientos:</strong> Permanentes con efectos propios.</li>
        <li><strong>Conjuros e instantáneos:</strong> Hechizos de un solo uso que van al cementerio al jugarse.</li>
        <li><strong>Planeswalkers:</strong> Poderosos aliados con habilidades de lealtad que luchan a tu lado.</li>
      </ul>
      <p>En esta mesa simplificada, todas las cartas se juegan durante tu turno y solo si tienes tierras enderezadas suficientes para pagar su coste.</p>
    `,
  },
  {
    id: 'turno',
    title: '3. Partes de un turno',
    html: `
      <h2>Turnos simplificados</h2>
      <ul>
        <li>Al comenzar tu turno, tus permanentes se enderezan y robas una carta. El jugador inicial no roba en su primer turno.</li>
        <li>Puedes jugar una tierra y luego jugar cartas en cualquier orden; la mesa gira automáticamente las tierras enderezadas necesarias para pagar.</li>
        <li>Si juegas una tierra después de haber jugado otra carta, no podrás realizar más acciones ese turno.</li>
        <li>Usa <strong>Terminar turno</strong> para pasar directamente al siguiente jugador.</li>
      </ul>
      <p>La mesa no usa fases generales. Los hechizos y habilidades compatibles van a la pila; el jugador con prioridad puede pasar o responder con un instantáneo compatible, y todos deben pasar para resolver el objeto superior. Inicia el combate durante tu turno, selecciona y confirma atacantes; luego el defensor declara sus bloqueadoras y tú asignas el daño antes de resolverlo. Se admiten criaturas con fuerza y resistencia numéricas, prisa, vigilancia, defensor, vuelo y alcance; otras habilidades de combate todavía no se aplican.</p>
    `,
  },
  {
    id: 'pila',
    title: '4. Responder y la Pila',
    html: `
      <h2>Responder y la Pila</h2>
      <p>La pila admite <em>Counter target spell</em>, el modificador exacto de criatura hasta fin de turno y la habilidad de búsqueda básica de Evolving Wilds. Los objetos se resuelven cuando todos pasan prioridad consecutivamente. Los demás efectos Oracle se rechazan antes de pagar su coste; aún no existe resolución manual interactiva.</p>
    `,
  },
  {
    id: 'glosario',
    title: '5. Glosario de habilidades',
    glossary: [
      ['Alcance', 'Puede bloquear a criaturas con la habilidad de volar (y a criaturas sin ella).'],
      ['Antimaleficio', 'No puede ser objetivo de hechizos o habilidades que controla tu oponente.'],
      ['Arrollar', 'Si asigna suficiente daño a sus bloqueadores para destruirlos, el resto del daño pasa al jugador o planeswalker atacado.'],
      ['Dañar primero', 'Hace su daño de combate antes que las criaturas sin esta habilidad.'],
      ['Dañar dos veces', 'Hace daño dos veces en cada combate: primero y luego normalmente.'],
      ['Defensor', 'Una criatura con defensor no puede atacar.'],
      ['Destello', 'Puedes lanzar este hechizo en cualquier momento en que pudieras lanzar un instantáneo.'],
      ['Equipar', 'Paga su coste para anexar el equipo a una de tus criaturas. Si la criatura deja el campo, el equipo permanece.'],
      ['Exiliar', 'Remueve la carta del campo de batalla y la pone aparte (no va al cementerio).'],
      ['Indestructible', 'No puede ser destruido por daño ni por efectos que digan "destruye". Sí puede ser sacrificado, exiliado o morir por resistencia 0 o menos.'],
      ['Intimidar', 'No puede ser bloqueada excepto por criaturas artefacto y/o criaturas que compartan un color con ella.'],
      ['Luchar', 'Dos criaturas se hacen daño igual a su fuerza mutuamente (fuera del combate).'],
      ['Mulligan', 'Al inicio del juego, baraja tu mano en el mazo y roba una nueva mano con una carta menos.'],
      ['Prisa', 'Puede atacar y activar habilidades de girar (T) tan pronto como entra bajo tu control.'],
      ['Protección', 'Contra un color: no puede ser bloqueada, hecha objetivo, recibir daño ni estar encantada por nada de ese color.'],
      ['Regenerar', 'Impide que la criatura sea destruida: en su lugar se gira, se remueve del combate y se cura todo su daño.'],
      ['Toque mortal', 'Cualquier criatura que reciba daño de una criatura con toque mortal es destruida.'],
      ['Vigilancia', 'No se gira al atacar.'],
      ['Vínculo vital', 'Cuando hace daño, su controlador gana esa misma cantidad de vidas.'],
      ['Volar', 'Solo puede ser bloqueada por criaturas con volar o alcance.'],
    ],
  },
];

export class RulesViewer {
  constructor() {
    this.navEl = document.getElementById('rules-sections');
    this.contentEl = document.getElementById('rules-content');
    this.searchEl = document.getElementById('rules-search');
    this.activeId = RULES_SECTIONS[0].id;

    this.renderNav();
    this.renderSection(this.activeId);

    this.searchEl.addEventListener('input', () => {
      const q = this.searchEl.value.trim().toLowerCase();
      if (!q) {
        this.renderSection(this.activeId);
        return;
      }
      this.renderSearch(q);
    });
  }

  renderNav() {
    this.navEl.innerHTML = '';
    RULES_SECTIONS.forEach((sec) => {
      const btn = document.createElement('button');
      btn.className = `rules-sec-btn ${sec.id === this.activeId ? 'active' : ''}`;
      btn.textContent = sec.title;
      btn.addEventListener('click', () => {
        this.activeId = sec.id;
        this.searchEl.value = '';
        this.renderNav();
        this.renderSection(sec.id);
      });
      this.navEl.appendChild(btn);
    });
  }

  renderSection(id) {
    const sec = RULES_SECTIONS.find((s) => s.id === id);
    if (!sec) return;
    if (sec.html) {
      this.contentEl.innerHTML = sec.html;
    } else if (sec.glossary) {
      this.contentEl.innerHTML =
        '<h2>Glosario de Habilidades</h2>' +
        sec.glossary
          .map(
            ([term, desc]) =>
              `<div class="rules-glossary-item"><strong>${term}:</strong> ${desc}</div>`
          )
          .join('');
    }
  }

  renderSearch(q) {
    const glossary = RULES_SECTIONS.find((s) => s.glossary).glossary;
    const matches = glossary.filter(
      ([term, desc]) => term.toLowerCase().includes(q) || desc.toLowerCase().includes(q)
    );
    if (!matches.length) {
      this.contentEl.innerHTML = `<p class="muted">No se encontraron resultados para "${q}".</p>`;
      return;
    }
    this.contentEl.innerHTML =
      `<h2>Resultados para "${q}"</h2>` +
      matches
        .map(
          ([term, desc]) =>
            `<div class="rules-glossary-item"><strong>${term}:</strong> ${desc}</div>`
        )
        .join('');
  }
}
