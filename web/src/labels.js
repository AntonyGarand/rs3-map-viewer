// Names and events, written over the 3D picture as normal page text.

export class Labels {
  constructor(container) {
    this.container = container;
    this.pool = [];
    this.boxes = [];
    this.used = 0;
  }

  begin(view) {
    this.view = view;
    this.width = this.container.clientWidth;
    this.height = this.container.clientHeight;
    this.used = 0;
    this.boxes = [];
  }

  /**
   * Writes text at a place in the world, lifted by some pixels. An optional
   * label is left out when it would cover another one. Returns true if shown.
   */
  add(text, position, kind, lift = 0, optional = false) {
    const { eye, axes, lens } = this.view;
    const [deep, right, up] = axes.map((axis) => axis.reduce((sum, a, i) => sum + a * (position[i] - eye[i]), 0));
    const across = right * lens[0] / deep, high = up * lens[1] / deep;
    if (deep < 50 || Math.abs(across) > 1.1 || Math.abs(high) > 1.1) return false;
    const x = Math.round((across + 1) / 2 * this.width);
    const y = Math.round((1 - high) / 2 * this.height) - lift;
    const half = text.length * 3.6 + 4; // about the width of the text
    const covers = (b) => Math.abs(b.x - x) < b.half + half && Math.abs(b.y - y) < 15;
    if (optional && this.boxes.some(covers)) return false;
    this.boxes.push({ x, y, half });

    const element = this.pool[this.used] ??= this.container.appendChild(document.createElement("span"));
    this.used++;
    if (element.textContent !== text) element.textContent = text;
    element.className = kind;
    element.style.transform = `translate(${x}px, ${y}px) translate(-50%, -100%)`;
    element.hidden = false;
    return true;
  }

  finish() {
    for (let i = this.used; i < this.pool.length; i++) this.pool[i].hidden = true;
  }
}
