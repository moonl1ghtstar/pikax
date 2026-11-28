/**
 * OverlayRenderer.js - SVG overlay aligned to the verified game canvas.
 *
 * The renderer creates an independent, fixed-position SVG element. It never
 * draws on, wraps, clears, or reconfigures the game canvas, and it never scans
 * pixels. The SVG viewBox is the verified logical resolution (432x304), so
 * logical game coordinates map directly onto the canvas display box. Alignment
 * follows canvas.getBoundingClientRect() and is refreshed on window resize,
 * document scroll, and each render. destroy() removes the element and every
 * listener, so repeated module toggles cannot leak overlays.
 *
 * Rendering is settings-driven: boxes, tracer, distance, labels, colors, and
 * line width are read from the existing Settings store on every frame.
 */

export const LOGICAL_WIDTH = 432;
export const LOGICAL_HEIGHT = 304;
export const BALL_SIZE = 40;
export const PLAYER_SIZE = 64;

const SVG_NAMESPACE = 'http://www.w3.org/2000/svg';

/**
 * Fallbacks used when the renderer is constructed without a settings store or
 * when a schema key is missing. They mirror the EntityESP schema defaults.
 */
const DEFAULTS = Object.freeze({
  showBallBox: true,
  showPlayer1Box: true,
  showOpponentBox: true,
  showTracer: true,
  showDistance: true,
  showLabels: true,
  ballColor: '#A78BFA',
  player1Color: '#34D399',
  opponentColor: '#F4B860',
  tracerColor: '#34D399',
  selfOpponentTracerColor: '#F87171',
  lineWidth: 1.5,
});

/**
 * Returns true when an entity carries a usable center point.
 */
function hasCenter(entity) {
  return Boolean(entity) && Number.isFinite(entity.x) && Number.isFinite(entity.y);
}

/**
 * Returns a positive finite size or the fallback.
 */
function sizeOr(value, fallback) {
  return Number.isFinite(value) && value > 0 ? value : fallback;
}

export class OverlayRenderer {
  #document;
  #window;
  #canvas;
  #settings;
  #moduleId;
  #logger;

  #svg = null;
  #layer = null;
  #ballBox = null;
  #player1Box = null;
  #opponentBox = null;
  #selfBallTracer = null;
  #selfOpponentTracer = null;
  #ballLabel = null;
  #player1Label = null;
  #opponentLabel = null;
  #selfBallDistance = null;
  #selfOpponentDistance = null;

  #distance = null;
  #selfToBallDistance = null;
  #selfToOpponentDistance = null;

  #rectKey = null;
  #onResize = null;
  #onScroll = null;
  #destroyed = false;

  /**
   * @param {object} options
   * @param {HTMLCanvasElement} options.canvas Verified game canvas.
   * @param {Document} options.document Document used to create the overlay.
   * @param {Window} [options.window] Window used for resize listeners.
   * @param {import('../../core/Settings.js').Settings} [options.settings]
   * @param {string} [options.moduleId] Settings namespace.
   * @param {object} [options.logger]
   */
  constructor({
    canvas,
    document,
    window = null,
    settings = null,
    moduleId = 'entity-esp',
    logger = null,
  } = {}) {
    if (!document) {
      throw new TypeError('OverlayRenderer requires a document.');
    }

    this.#document = document;
    this.#window = window ?? document.defaultView ?? null;
    this.#canvas = canvas ?? null;
    this.#settings = settings;
    this.#moduleId = moduleId;
    this.#logger = logger;

    this.#onResize = () => this.#syncPosition();
    this.#onScroll = () => this.#syncPosition();
  }

  get mounted() {
    return this.#svg !== null;
  }

  getElement() {
    return this.#svg;
  }

  /**
   * Returns the most recent logical distance in game units, or null when the
   * overlay is hidden.
   */
  getDistance() {
    return this.#distance;
  }

  getSelfToBallDistance() {
    return this.#selfToBallDistance;
  }

  getSelfToOpponentDistance() {
    return this.#selfToOpponentDistance;
  }

  /**
   * Creates the overlay DOM once and attaches alignment listeners.
   */
  mount() {
    if (this.#svg || this.#destroyed) {
      return false;
    }

    const document = this.#document;
    const svg = document.createElementNS(SVG_NAMESPACE, 'svg');
    svg.setAttribute('viewBox', `0 0 ${LOGICAL_WIDTH} ${LOGICAL_HEIGHT}`);
    svg.setAttribute('preserveAspectRatio', 'none');
    svg.setAttribute('data-pikax-overlay', '');
    svg.setAttribute('aria-hidden', 'true');
    svg.style.position = 'fixed';
    svg.style.pointerEvents = 'none';
    svg.style.overflow = 'visible';
    svg.style.zIndex = '2147483000';
    svg.style.display = 'none';

    const layer = document.createElementNS(SVG_NAMESPACE, 'g');
    layer.setAttribute('data-role', 'layer');
    svg.append(layer);

    this.#ballBox = this.#create('rect', 'ball-box', layer);
    this.#player1Box = this.#create('rect', 'player1-box', layer);
    this.#opponentBox = this.#create('rect', 'opponent-box', layer);

    this.#selfBallTracer = this.#create('line', 'self-ball-tracer', layer);
    this.#selfOpponentTracer = this.#create('line', 'self-opponent-tracer', layer);

    this.#ballLabel = this.#create('text', 'ball-label', layer);
    this.#player1Label = this.#create('text', 'player1-label', layer);
    this.#opponentLabel = this.#create('text', 'opponent-label', layer);

    this.#selfBallDistance = this.#create('text', 'self-ball-distance', layer);
    this.#selfOpponentDistance = this.#create('text', 'self-opponent-distance', layer);

    this.#ballLabel.textContent = 'BALL';
    this.#player1Label.textContent = 'PLAYER 1';
    this.#opponentLabel.textContent = 'PLAYER 2';
    this.#selfBallDistance.textContent = '0 u';
    this.#selfOpponentDistance.textContent = '0 u';

    for (const element of [this.#ballBox, this.#player1Box, this.#opponentBox]) {
      element.setAttribute('fill', 'none');
      element.setAttribute('rx', '2');
    }
    this.#selfBallTracer.setAttribute('stroke-linecap', 'round');
    this.#selfOpponentTracer.setAttribute('stroke-linecap', 'round');

    for (const element of [
      this.#ballLabel,
      this.#player1Label,
      this.#opponentLabel,
      this.#selfBallDistance,
      this.#selfOpponentDistance,
    ]) {
      element.setAttribute('font-family', 'ui-monospace, SFMono-Regular, Menlo, monospace');
      element.setAttribute('font-size', '10');
      element.setAttribute('font-weight', '600');
      element.setAttribute('paint-order', 'stroke');
      element.setAttribute('stroke', '#17181D');
      element.setAttribute('stroke-width', '2.5');
      element.setAttribute('stroke-linejoin', 'round');
    }

    this.#svg = svg;
    this.#layer = layer;

    const parent = document.body ?? document.documentElement ?? null;
    parent?.append(svg);

    if (this.#window && typeof this.#window.addEventListener === 'function') {
      this.#window.addEventListener('resize', this.#onResize);
    }
    if (typeof document.addEventListener === 'function') {
      document.addEventListener('scroll', this.#onScroll, true);
    }

    this.#syncPosition();
    return true;
  }

  /**
   * Updates geometry from a normalized adapter snapshot and controlled player detection.
   *
   * @param {object} snapshot
   * @param {{ player: 'player1'|'player2'|null, source: string, confidence: string }} [detection]
   */
  render(snapshot, detection = { player: null, source: 'unknown', confidence: 'low' }) {
    if (!this.#svg) {
      return false;
    }

    if (!snapshot || snapshot.gameActive !== true) {
      this.clear();
      return false;
    }

    const ball = snapshot.ball;
    const player1 = snapshot.players?.player1 ?? null;
    const player2 = snapshot.players?.player2 ?? null;

    if (!hasCenter(ball) && !hasCenter(player1) && !hasCenter(player2)) {
      this.clear();
      return false;
    }

    const settings = this.#readSettings();
    const controlled = detection?.player ?? null;

    // 1. Ball Box
    if (hasCenter(ball)) {
      const ballWidth = sizeOr(ball.width, BALL_SIZE);
      const ballHeight = sizeOr(ball.height, BALL_SIZE);
      const ballBox = {
        x: ball.x - ballWidth / 2,
        y: ball.y - ballHeight / 2,
        width: ballWidth,
        height: ballHeight,
      };
      this.#applyRect(this.#ballBox, ballBox, settings.ballColor, settings.lineWidth);
      this.#ballBox.style.display = settings.showBallBox ? '' : 'none';

      this.#positionLabel(this.#ballLabel, ballBox.x, ballBox.y, settings.ballColor);
      this.#ballLabel.style.display = settings.showLabels ? '' : 'none';
    } else {
      this.#ballBox.style.display = 'none';
      this.#ballLabel.style.display = 'none';
    }

    // 2. Player 1 Box
    if (hasCenter(player1)) {
      const p1Width = sizeOr(player1.width, PLAYER_SIZE);
      const p1Height = sizeOr(player1.height, PLAYER_SIZE);
      const p1Box = {
        x: player1.x - p1Width / 2,
        y: player1.y - p1Height / 2,
        width: p1Width,
        height: p1Height,
      };
      this.#applyRect(this.#player1Box, p1Box, settings.player1Color, settings.lineWidth);
      this.#player1Box.style.display = settings.showPlayer1Box ? '' : 'none';

      this.#player1Label.textContent = controlled === 'player1' ? 'YOU · PLAYER 1' : 'PLAYER 1';
      this.#positionLabel(this.#player1Label, p1Box.x, p1Box.y, settings.player1Color);
      this.#player1Label.style.display = settings.showLabels ? '' : 'none';
    } else {
      this.#player1Box.style.display = 'none';
      this.#player1Label.style.display = 'none';
    }

    // 3. Player 2 Box (opponent-box)
    if (hasCenter(player2)) {
      const p2Width = sizeOr(player2.width, PLAYER_SIZE);
      const p2Height = sizeOr(player2.height, PLAYER_SIZE);
      const p2Box = {
        x: player2.x - p2Width / 2,
        y: player2.y - p2Height / 2,
        width: p2Width,
        height: p2Height,
      };
      this.#applyRect(this.#opponentBox, p2Box, settings.opponentColor, settings.lineWidth);
      this.#opponentBox.style.display = settings.showOpponentBox ? '' : 'none';

      this.#opponentLabel.textContent = controlled === 'player2' ? 'YOU · PLAYER 2' : 'PLAYER 2';
      this.#positionLabel(this.#opponentLabel, p2Box.x, p2Box.y, settings.opponentColor);
      this.#opponentLabel.style.display = settings.showLabels ? '' : 'none';
    } else {
      this.#opponentBox.style.display = 'none';
      this.#opponentLabel.style.display = 'none';
    }

    // Determine Controlled Player and Opponent Player entities
    let controlledEntity = null;
    let opponentEntity = null;

    if (controlled === 'player1' && hasCenter(player1)) {
      controlledEntity = player1;
      opponentEntity = hasCenter(player2) ? player2 : null;
    } else if (controlled === 'player2' && hasCenter(player2)) {
      controlledEntity = player2;
      opponentEntity = hasCenter(player1) ? player1 : null;
    }

    // 4. Tracers & Distances
    if (controlledEntity) {
      // Controlled -> Ball
      if (hasCenter(ball)) {
        const distBall = Math.hypot(controlledEntity.x - ball.x, controlledEntity.y - ball.y);
        this.#selfToBallDistance = distBall;
        this.#distance = distBall;

        const selfTracerColor =
          controlled === 'player1'
            ? settings.player1Color
            : (controlled === 'player2' ? settings.opponentColor : settings.tracerColor);

        if (settings.showTracer) {
          this.#selfBallTracer.setAttribute('x1', String(controlledEntity.x));
          this.#selfBallTracer.setAttribute('y1', String(controlledEntity.y));
          this.#selfBallTracer.setAttribute('x2', String(ball.x));
          this.#selfBallTracer.setAttribute('y2', String(ball.y));
          this.#selfBallTracer.setAttribute('stroke', selfTracerColor);
          this.#selfBallTracer.setAttribute('stroke-width', String(settings.lineWidth));
          this.#selfBallTracer.style.display = '';
        } else {
          this.#selfBallTracer.style.display = 'none';
        }

        if (settings.showDistance) {
          this.#selfBallDistance.textContent = `${Math.round(distBall)} u`;
          this.#selfBallDistance.setAttribute('x', String((controlledEntity.x + ball.x) / 2 + 8));
          this.#selfBallDistance.setAttribute('y', String((controlledEntity.y + ball.y) / 2 - 8));
          this.#selfBallDistance.setAttribute('fill', selfTracerColor);
          this.#selfBallDistance.style.display = '';
        } else {
          this.#selfBallDistance.style.display = 'none';
        }
      } else {
        this.#selfBallTracer.style.display = 'none';
        this.#selfBallDistance.style.display = 'none';
        this.#selfToBallDistance = null;
      }

      // Controlled -> Opponent
      if (opponentEntity) {
        const distOpp = Math.hypot(controlledEntity.x - opponentEntity.x, controlledEntity.y - opponentEntity.y);
        this.#selfToOpponentDistance = distOpp;

        if (settings.showTracer) {
          this.#selfOpponentTracer.setAttribute('x1', String(controlledEntity.x));
          this.#selfOpponentTracer.setAttribute('y1', String(controlledEntity.y));
          this.#selfOpponentTracer.setAttribute('x2', String(opponentEntity.x));
          this.#selfOpponentTracer.setAttribute('y2', String(opponentEntity.y));
          this.#selfOpponentTracer.setAttribute('stroke', settings.selfOpponentTracerColor);
          this.#selfOpponentTracer.setAttribute('stroke-width', String(settings.lineWidth));
          this.#selfOpponentTracer.style.display = '';
        } else {
          this.#selfOpponentTracer.style.display = 'none';
        }

        if (settings.showDistance) {
          this.#selfOpponentDistance.textContent = `${Math.round(distOpp)} u`;
          this.#selfOpponentDistance.setAttribute('x', String((controlledEntity.x + opponentEntity.x) / 2 + 8));
          this.#selfOpponentDistance.setAttribute('y', String((controlledEntity.y + opponentEntity.y) / 2 - 8));
          this.#selfOpponentDistance.setAttribute('fill', settings.selfOpponentTracerColor);
          this.#selfOpponentDistance.style.display = '';
        } else {
          this.#selfOpponentDistance.style.display = 'none';
        }
      } else {
        this.#selfOpponentTracer.style.display = 'none';
        this.#selfOpponentDistance.style.display = 'none';
        this.#selfToOpponentDistance = null;
      }
    } else {
      // Unknown controlled player: hide self-dependent tracers and distance labels
      this.#selfBallTracer.style.display = 'none';
      this.#selfOpponentTracer.style.display = 'none';
      this.#selfBallDistance.style.display = 'none';
      this.#selfOpponentDistance.style.display = 'none';
      this.#distance = null;
      this.#selfToBallDistance = null;
      this.#selfToOpponentDistance = null;
    }

    this.#syncPosition();
    this.#svg.style.display = 'block';
    return true;
  }

  /**
   * Hides the overlay without removing its DOM or listeners.
   */
  clear() {
    this.#distance = null;
    this.#selfToBallDistance = null;
    this.#selfToOpponentDistance = null;
    if (this.#svg) {
      this.#svg.style.display = 'none';
    }
  }

  /**
   * Removes the overlay, all listeners, and references. Idempotent.
   */
  destroy() {
    if (this.#destroyed) {
      return;
    }
    this.#destroyed = true;

    if (this.#window && typeof this.#window.removeEventListener === 'function') {
      this.#window.removeEventListener('resize', this.#onResize);
    }
    if (this.#document && typeof this.#document.removeEventListener === 'function') {
      this.#document.removeEventListener('scroll', this.#onScroll, true);
    }

    this.#svg?.remove();

    this.#svg = null;
    this.#layer = null;
    this.#ballBox = null;
    this.#player1Box = null;
    this.#opponentBox = null;
    this.#selfBallTracer = null;
    this.#selfOpponentTracer = null;
    this.#ballLabel = null;
    this.#player1Label = null;
    this.#opponentLabel = null;
    this.#selfBallDistance = null;
    this.#selfOpponentDistance = null;
    this.#distance = null;
    this.#selfToBallDistance = null;
    this.#selfToOpponentDistance = null;
    this.#rectKey = null;
    this.#canvas = null;
    this.#settings = null;
    this.#window = null;
    this.#document = null;
    this.#logger = null;
  }

  /**
   * Creates one namespaced SVG child and tags it for tests and cleanup.
   */
  #create(tag, role, parent) {
    const element = this.#document.createElementNS(SVG_NAMESPACE, tag);
    element.setAttribute('data-role', role);
    parent.append(element);
    return element;
  }

  /**
   * Reads validated settings with schema-independent fallbacks.
   */
  #readSettings() {
    const get = (key) => this.#settings?.get(this.#moduleId, key) ?? DEFAULTS[key];
    const color = (key) => {
      const value = get(key);
      return typeof value === 'string' && value.length > 0 ? value : DEFAULTS[key];
    };
    const lineWidth = Number(get('lineWidth'));

    return {
      showBallBox: Boolean(get('showBallBox')),
      showPlayer1Box: Boolean(get('showPlayer1Box')),
      showOpponentBox: Boolean(get('showOpponentBox')),
      showTracer: Boolean(get('showTracer')),
      showDistance: Boolean(get('showDistance')),
      showLabels: Boolean(get('showLabels')),
      ballColor: color('ballColor'),
      player1Color: color('player1Color'),
      opponentColor: color('opponentColor'),
      tracerColor: color('tracerColor'),
      selfOpponentTracerColor: color('selfOpponentTracerColor'),
      lineWidth:
        Number.isFinite(lineWidth) && lineWidth >= 0.5 && lineWidth <= 4
          ? lineWidth
          : DEFAULTS.lineWidth,
    };
  }

  /**
   * Applies geometry and stroke attributes to one rectangle.
   */
  #applyRect(element, box, color, lineWidth) {
    element.setAttribute('x', String(box.x));
    element.setAttribute('y', String(box.y));
    element.setAttribute('width', String(box.width));
    element.setAttribute('height', String(box.height));
    element.setAttribute('stroke', color);
    element.setAttribute('stroke-width', String(lineWidth));
  }

  /**
   * Places a label just above its box.
   */
  #positionLabel(element, x, y, color) {
    element.setAttribute('x', String(x));
    element.setAttribute('y', String(y - 4));
    element.setAttribute('fill', color);
  }

  /**
   * Aligns the fixed-position SVG with the canvas viewport rectangle. The
   * cached key avoids writing styles when nothing moved.
   */
  #syncPosition() {
    if (!this.#svg || !this.#canvas) {
      return;
    }
    if (typeof this.#canvas.getBoundingClientRect !== 'function') {
      return;
    }

    const rect = this.#canvas.getBoundingClientRect();
    if (!rect) {
      return;
    }

    const left = Number(rect.left) || 0;
    const top = Number(rect.top) || 0;
    const width = Number(rect.width) || 0;
    const height = Number(rect.height) || 0;
    const key = `${left}|${top}|${width}|${height}`;

    if (key === this.#rectKey) {
      return;
    }
    this.#rectKey = key;

    this.#svg.style.left = `${left}px`;
    this.#svg.style.top = `${top}px`;
    this.#svg.style.width = `${width}px`;
    this.#svg.style.height = `${height}px`;
  }
}
