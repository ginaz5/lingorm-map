// Minimal DOM for the map-first layout: full-bleed #map under a floating
// #map-top bar, with #panel as the mobile bottom sheet or desktop side panel.
export function element(extra = {}) {
  const target = new EventTarget();
  const attributes = new Map();
  const classes = new Set();
  return Object.assign(target, {
    dataset: {},
    hidden: false,
    innerHTML: '',
    children: [],
    parentNode: null,
    tabIndex: 0,
    inert: false,
    scrollTop: 0,
    textContent: '',
    style: { values: {}, setProperty(name, value) { this.values[name] = value; } },
    classList: {
      toggle(name, force) {
        const on = force ?? !classes.has(name);
        if (on) classes.add(name); else classes.delete(name);
        return on;
      },
      add(name) { classes.add(name); },
      remove(name) { classes.delete(name); },
      contains(name) { return classes.has(name); },
    },
    setAttribute(name, value) { attributes.set(name, String(value)); },
    getAttribute(name) { return attributes.get(name) ?? null; },
    append(...nodes) {
      this.children.push(...nodes);
      nodes.forEach(node => { node.parentNode = this; });
    },
    contains(node) { return node === this || this.children.some(child => child.contains?.(node)); },
    getClientRects() { return [{}]; },
    focus() {},
  }, extra);
}

/**
 * @param {{ width?: number, height?: number, mapTopBottom?: number }} [options]
 */
export function makeMapFirstDom({ width = 390, height = 800, mapTopBottom = 112 } = {}) {
  const mobile = width <= 700;
  const peek = 112;
  const mapHeight = mobile ? height - peek : height;
  const mapLeft = mobile ? 0 : 408;
  const elements = {
    map: element({
      clientWidth: width - mapLeft,
      clientHeight: mapHeight,
      getBoundingClientRect: () => ({ top: 0, left: mapLeft, bottom: mapHeight, right: width }),
    }),
    'map-fabs': element(),
    'map-top': element({ getBoundingClientRect: () => ({ top: 12, bottom: mapTopBottom }) }),
    'app-body': element(),
    panel: element({ offsetLeft: 0, offsetWidth: mobile ? width : 408 }),
    'sheet-handle': element(),
    'panel-toggle': element(),
    'panel-results': element(),
    'panel-head': element(),
    'result-meta': element(),
    'loc-list': element(),
    'place-detail': element({ hidden: true }),
    'place-detail-body': element(),
    'place-detail-title': element({ tabIndex: -1 }),
  };
  const mediaQuery = Object.assign(new EventTarget(), { matches: mobile });
  const view = Object.assign(new EventTarget(), {
    innerWidth: width,
    innerHeight: height,
    matchMedia: query => query.includes('max-width: 700px') ? mediaQuery : { matches: false, addEventListener() {} },
  });
  const documentRoot = Object.assign(new EventTarget(), {
    defaultView: view,
    documentElement: element(),
    getElementById: id => elements[id] ?? null,
    querySelectorAll: () => [],
    querySelector: () => null,
    createElement: () => element(),
  });
  for (const [id, node] of Object.entries(elements)) {
    node.id = id;
    node.focus = options => { documentRoot.activeElement = node; node.focusOptions = options; };
  }
  elements.panel.append(elements['sheet-handle'], elements['panel-results'], elements['place-detail'], elements['panel-toggle']);
  elements['panel-results'].append(elements['panel-head'], elements['result-meta'], elements['loc-list']);
  elements['place-detail'].append(elements['place-detail-body']);
  elements['place-detail-body'].append(elements['place-detail-title']);
  return { elements, view, documentRoot, mediaQuery };
}
