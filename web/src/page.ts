// Small helpers for the elements of a page.

/** The element with this id, which the page must have. */
export function find<Kind extends Element>(id: string, kind: new () => Kind): Kind {
  const element = document.querySelector(`#${id}`);
  if (!(element instanceof kind)) {
    throw new TypeError(`The page has no ${kind.name} "${id}".`);
  }
  return element;
}

export function makeButton(...content: ReadonlyArray<Node | string>): HTMLButtonElement {
  const button = document.createElement("button");
  button.type = "button";
  button.append(...content);
  return button;
}

/** An element with a text in it. */
export function makeText(tag: keyof HTMLElementTagNameMap, text: string): HTMLElement {
  const element = document.createElement(tag);
  element.textContent = text;
  return element;
}

export function makeItem(content: Node): HTMLLIElement {
  const item = document.createElement("li");
  item.append(content);
  return item;
}

/** Whether an event is for something that a selector describes. */
export function isFor(event: Event, selector: string): boolean {
  return event.target instanceof Element && event.target.closest(selector) !== null;
}

export function hasModifier(event: KeyboardEvent): boolean {
  return event.ctrlKey || event.metaKey || event.altKey;
}

export function wantsLessMotion(): MediaQueryList {
  return matchMedia("(prefers-reduced-motion: reduce)");
}

/** Phones and tablets have less memory and slower connections. */
export function isPhone(): boolean {
  return matchMedia("(pointer: coarse)").matches;
}

let quiet = 0;

/** Shows a message, for some milliseconds or until the next one. */
export function say(text: string, lasting = Number.POSITIVE_INFINITY): void {
  const message = find("message", HTMLElement);
  clearTimeout(quiet);
  message.textContent = text;
  if (Number.isFinite(lasting)) {
    quiet = globalThis.setTimeout(() => {
      message.textContent = "";
    }, lasting);
  }
}
