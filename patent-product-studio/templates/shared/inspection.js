/* Shared camera convention for the Y-up studio templates. */
window.studioOrbit = function (camera, target, yaw, pitch, radius) {
  const polar = Math.abs(pitch) === Math.PI / 2;
  const distance = polar ? 0 : Math.cos(pitch) * radius;
  const sign = Math.sign(pitch);
  camera.position.set(target.x + Math.sin(yaw) * distance,
    target.y + Math.sin(pitch) * radius, target.z + Math.cos(yaw) * distance);
  if (polar) camera.up.set(-sign * Math.sin(yaw), 0, -sign * Math.cos(yaw));
  else camera.up.set(0, 1, 0);
  camera.lookAt(target);
};

window.studioAxes = function (camera) {
  const view = camera.matrixWorldInverse.elements;
  return [0,4,8].map(i => [view[i], -view[i+1]]);
};

window.studioMaterialDrawable = function (object, materialIndex) {
  const material = object.material;
  if (material === undefined) return true;
  const visible = item => item && item.visible !== false && (!item.transparent || item.opacity > 0);
  if (!Array.isArray(material)) return Boolean(visible(material));
  return materialIndex === undefined ? material.some(visible) : Boolean(visible(material[materialIndex]));
};

window.studioPartFilter = function (root) {
  let isolate = new Set(), hide = new Set();
  const overridden = new Map();
  function visit(object, part, hidden, callback) {
    part = object.userData.part || part;
    hidden = hidden || hide.has(part);
    callback(object, part, hidden);
    for (const child of object.children) visit(child, part, hidden, callback);
  }
  const drawable = object => object.isMesh || object.isLine || object.isPoints || object.isSprite;
  return {
    set(options) {
      isolate = new Set(options.isolate);
      hide = new Set(options.hide);
    },
    restore() {
      for (const [object, visible] of overridden) object.visible = visible;
      overridden.clear();
    },
    apply() {
      if (!isolate.size && !hide.size) return;
      visit(root, null, false, (object, part, hidden) => {
        if (object.visible && drawable(object) && (hidden || (isolate.size && !isolate.has(part)))) {
          overridden.set(object, object.visible);
          object.visible = false;
        }
      });
    },
    summary() {
      const parts = Object.create(null);
      visit(root, null, false, (object, part) => {
        if (!part) return;
        parts[part] ??= false;
        if (!drawable(object) || !window.studioMaterialDrawable(object)) return;
        for (let ancestor = object; ancestor; ancestor = ancestor.parent) {
          if (ancestor.visible !== true) return;
        }
        parts[part] = true;
      });
      const unknownParts = [...new Set([...isolate, ...hide])].filter(id => !Object.hasOwn(parts, id));
      return {parts, isolate: [...isolate], hide: [...hide], unknownParts};
    }
  };
};
