(() => {
  'use strict';
  if (window.StudioPins) return;
  function create(container, viewport = container) {
    let labels = [];
    function draw(markers, project) {
      const names = markers.map(([name]) => String(name));
      if (labels.length !== names.length || labels.some((name, i) => name !== names[i])) {
        const elements = names.map(name => {
          const marker = document.createElement('div'), text = document.createElement('span');
          marker.className = 'marker';
          text.textContent = name;
          marker.append(document.createElement('i'), document.createElement('b'), text);
          return marker;
        });
        container.replaceChildren(...elements);
        labels = names;
      }
      const {clientWidth: w, clientHeight: h} = viewport, used = [];
      markers.forEach(([, point], i) => {
        const marker = container.children[i], text = marker.lastChild, leader = marker.children[1];
        const [x, y] = project(point);
        if (!Number.isFinite(x) || !Number.isFinite(y)) {
          marker.style.visibility = 'hidden';
          return;
        }
        const width = marker.offsetWidth, height = marker.offsetHeight;
        const left = x + width > w - 2 && x >= width;
        let center = y;
        for (const base of used) if (Math.abs(center - base) < height + 2) center = base + height + 3;
        used.push(center);
        marker.classList.toggle('left', left);
        marker.style.left = x + 'px';
        marker.style.top = (y - height / 2) + 'px';
        const shift = center - y;
        text.style.transform = 'translateY(' + shift + 'px)';
        leader.style.transformOrigin = left ? 'right' : 'left';
        leader.style.transform = 'skewY(' + Math.atan2(left ? -shift : shift, Math.max(1, leader.offsetWidth)) + 'rad)';
        const outside = x < 2 || x > w - 2 || (x + width > w - 2 && x < width) ||
          center < height / 2 || center > h - height / 2;
        marker.style.visibility = outside ? 'hidden' : 'visible';
      });
    }

    function audit() {
      const shown = [], overlappingPins = [];
      let hiddenCount = 0;
      const bounds = viewport.getBoundingClientRect();
      for (let index = 0; index < container.children.length; index++) {
        const marker = container.children[index], box = marker.lastChild.getBoundingClientRect();
        if (marker.style.visibility === 'hidden' || box.width === 0 || box.height === 0) {
          hiddenCount++;
          continue;
        }
        if (box.left < bounds.left - 1 || box.right > bounds.right + 1 ||
            box.top < bounds.top - 1 || box.bottom > bounds.bottom + 1) hiddenCount++;
        const pin = {index, label: labels[index]};
        for (const other of shown) {
          if (box.left < other.box.right && box.right > other.box.left &&
              box.top < other.box.bottom && box.bottom > other.box.top) {
            overlappingPins.push([other.pin, pin]);
          }
        }
        shown.push({box, pin});
      }
      return {pinCount: labels.length, hiddenCount, overlappingPins};
    }

    return {draw, audit};
  }

  window.StudioPins = {create};
})();
