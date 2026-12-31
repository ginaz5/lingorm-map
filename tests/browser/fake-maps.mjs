// Minimal map SDK stand-ins, served in place of the real scripts. They run in
// the page, so they are plain source text. `window.__markers()` returns the
// markers currently drawn on the Google map, `window.__zoom` the last zoom set.

export const FAKE_GOOGLE_MAPS = `(() => {
  const all = new Set();
  class Map {
    addListener() { return { remove() {} }; }
    getProjection() { return {}; }
    getCenter() { return { lat: () => 13.8, lng: () => 100.5 }; }
    getZoom() { return 11; }
    setCenter() {} setZoom(zoom) { window.__zoom = zoom; } panBy() {} fitBounds() {} getBounds() { return null; }
  }
  // The real SDK calls onAdd once the overlay is attached to a map.
  function OverlayView() {}
  Object.assign(OverlayView.prototype, {
    setMap(map) { this.__map = map; if (map) this.onAdd?.(); else this.onRemove?.(); },
    getMap() { return this.__map; },
    getProjection() { return {}; },
  });
  class LatLng {
    constructor(value, lng) {
      const point = value instanceof LatLng ? value.toJSON() : typeof value === 'object' ? value : { lat: value, lng };
      this.y = point.lat;
      this.x = point.lng;
    }
    lat() { return this.y; } lng() { return this.x; }
    toJSON() { return { lat: this.y, lng: this.x }; }
  }
  class LatLngBounds {
    constructor() { this.points = []; }
    extend(point) { this.points.push(new LatLng(point)); return this; }
    getCenter() {
      const mean = values => values.reduce((sum, value) => sum + value, 0) / values.length;
      return new LatLng(mean(this.points.map(p => p.y)), mean(this.points.map(p => p.x)));
    }
  }
  class AdvancedMarkerElement {
    constructor(options) { Object.assign(this, options); all.add(this); }
    addListener() { return { remove() {} }; }
  }
  window.google = { maps: {
    Map, OverlayView,
    ControlPosition: { RIGHT_BOTTOM: 1 },
    event: { trigger() {}, removeListener() {} },
    Marker: class {}, LatLng, LatLngBounds,
    marker: { AdvancedMarkerElement },
  } };
  window.__markers = () => [...all].filter(marker => marker.map).map(marker => marker.content.textContent);
  window.initMapCallback();
})();`;

export const FAKE_HERE_MAPS = `(() => {
  const control = { setVisibility() {} };
  class HereMap {
    static EngineType = { HARP: 'harp' };
    getZoom() { return 11; } getCenter() { return { lat: 13.8, lng: 100.5 }; }
    setCenter() {} setZoom() {} setBaseLayer() {}
    addEventListener() {} addObject() {} removeObject() {} addLayer() {} removeLayer() {}
    getViewPort() { return { resize() {} }; }
    getViewModel() { return { setLookAtData() {} }; }
  }
  window.H = {
    Map: HereMap,
    service: { Platform: class { createDefaultLayers() { return { raster: { normal: { map: {}, mapnight: {} } } }; } } },
    mapevents: { Behavior: class {}, MapEvents: class {} },
    ui: { UI: { createDefault: () => ({ getControl: () => control }) } },
    geo: { Rect: class {} },
    clustering: { DataPoint: class {}, Provider: class { addEventListener() {} } },
    map: { layer: { ObjectLayer: class {} }, DomIcon: class {}, DomMarker: class { setData() {} } },
  };
})();`;
