/* Shared camera and draw geometry conventions for the Y-up studio templates. */
(() => {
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

const isDrawableMat = mat => Boolean(mat && mat.visible !== false && mat.colorWrite !== false &&
  (!mat.transparent || mat.opacity > 0) &&
  !(Number.isFinite(mat.alphaTest) && mat.alphaTest > 0 && mat.opacity < mat.alphaTest));
const isDrawableObject = object => object.isMesh || object.isLine || object.isPoints || object.isSprite;
const validRange = (start, count) => Number.isInteger(start) && start >= 0 &&
  (count === Infinity || Number.isInteger(count) && count >= 0);
const finite = point => Number.isFinite(point.x) && Number.isFinite(point.y) && Number.isFinite(point.z);

function hierarchyVisible(object) {
  for (let item = object; item; item = item.parent) if (item.visible !== true) return false;
  return true;
}

function description(object, accepts = isDrawableMat) {
  const {geometry, material} = object;
  if (!isDrawableObject(object) || !material || !hierarchyVisible(object) ||
      object.isMesh && typeof object.getVertexPosition!=='function') return null;
  if (object.isInstancedMesh && (!Number.isInteger(object.count) || object.count<1 ||
      object.count>object.instanceMatrix.count)) return null;
  const position = geometry?.getAttribute('position'), index = geometry?.index;
  if (!Number.isInteger(position?.count) || position.count < 1 || position.isGLBufferAttribute) return null;
  const total = index?.count ?? position.count;
  const {start, count} = geometry.drawRange;
  if (!Number.isInteger(total) || index && typeof index.getX!=='function' || !validRange(start, count)) return null;
  const end = Math.min(total, start + count);
  const groups = Array.isArray(material) ? geometry.groups : [{start:0,count:total,materialIndex:0}];
  const ranges = [];
  for (const group of groups) {
    const mat = Array.isArray(material) ? material[group.materialIndex] : material;
    if (!accepts(mat) || object.isMesh && mat.wireframe===true || !validRange(group.start, group.count)) continue;
    const from = Math.max(start, group.start), to = Math.min(end, group.start + group.count);
    if (from < to) ranges.push({from, to, material:mat});
  }
  return {position, index, total, start, end, ranges};
}

function vertexIndex(drawing, offset) {
  return drawing.index ? drawing.index.getX(offset) : offset;
}

function instanceWorldMatrix(object, slot, world, instance) {
  world.copy(object.matrixWorld);
  if (object.isInstancedMesh) {
    object.getMatrixAt(slot,instance);
    world.multiply(instance);
  }
  return world;
}

function visitTriangles(object, drawing, visit) {
  if (!drawing) return false;
  object.updateWorldMatrix(true,false);
  const world = new THREE.Matrix4(), instance = new THREE.Matrix4();
  const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3();
  const localA = new THREE.Vector3(), localB = new THREE.Vector3(), localC = new THREE.Vector3();
  const ab = new THREE.Vector3(), ac = new THREE.Vector3();
  const validIndex = index => Number.isInteger(index) && index >= 0 && index < drawing.position.count;
  const count = object.isInstancedMesh ? object.count : 1;
  for (let slot=0;slot<count;slot++) {
    instanceWorldMatrix(object,slot,world,instance);
    if (!world.elements.every(Number.isFinite)) continue;
    for (const {from,to,material} of drawing.ranges) {
      for (let i = from; i + 2 < to; i += 3) {
        const ia=vertexIndex(drawing,i), ib=vertexIndex(drawing,i+1), ic=vertexIndex(drawing,i+2);
        if (!validIndex(ia) || !validIndex(ib) || !validIndex(ic)) continue;
        a.copy(object.getVertexPosition(ia,localA)).applyMatrix4(world);
        b.copy(object.getVertexPosition(ib,localB)).applyMatrix4(world);
        c.copy(object.getVertexPosition(ic,localC)).applyMatrix4(world);
        if (!finite(a) || !finite(b) || !finite(c)) continue;
        const area = ab.subVectors(b,a).cross(ac.subVectors(c,a)).lengthSq();
        if (Number.isFinite(area) && area>1e-24 && visit(a,b,c,material,ia,ib,ic,slot,localA,localB,localC)) return true;
      }
    }
  }
  return false;
}

function isDrawable(object) {
  const drawing = description(object);
  if (!drawing) return false;
  if (object.isMesh) return visitTriangles(object,drawing,()=>true);
  object.updateWorldMatrix(true,false);
  const matrix=object.matrixWorld, e=matrix.elements;
  const x=Math.hypot(e[0],e[1],e[2]), y=Math.hypot(e[4],e[5],e[6]), z=Math.hypot(e[8],e[9],e[10]);
  if (!e.every(Number.isFinite) || !(x || y || z) || object.isSprite && !(x && y)) return false;
  const a=new THREE.Vector3(), b=new THREE.Vector3();
  function read(offset,point) {
    const index=vertexIndex(drawing,offset);
    return Number.isInteger(index) && index>=0 && index<drawing.position.count &&
      finite(point.fromBufferAttribute(drawing.position,index).applyMatrix4(matrix));
  }
  const step=object.isLineSegments?2:1;
  for (const {from,to} of drawing.ranges) for (let i=from;i<to;i+=step) {
    if (read(i,a) && (!object.isLine || i+1<to && read(i+1,b) && a.distanceToSquared(b)>0)) return true;
  }
  return false;
}

window.studioDrawing = {description,isDrawable,isDrawableMat,hierarchyVisible,vertexIndex,visitTriangles,instanceWorldMatrix};

window.studioPartFilter = function (root) {
  let isolate = new Set(), hide = new Set();
  const overridden = new Map();
  const overriddenMaterials = new Map();
  let hiddenMaterial;
  function visit(object, part, hidden, callback) {
    part = object.userData.part || part;
    hidden = hidden || hide.has(part);
    callback(object, part, hidden);
    for (const child of object.children) visit(child, part, hidden, callback);
  }
  return {
    set(options) {
      isolate = new Set(options.isolate);
      hide = new Set(options.hide);
    },
    restore() {
      for (const [object, visible] of overridden) object.visible = visible;
      overridden.clear();
      for (const [object, material] of overriddenMaterials) object.material = material;
      overriddenMaterials.clear();
    },
    apply() {
      if (!isolate.size && !hide.size) return;
      visit(root, null, false, (object, part, hidden) => {
        if (object.visible && isDrawableObject(object) && (hidden || (isolate.size && !isolate.has(part)))) {
          if (!object.children?.length) {
            overridden.set(object, object.visible);
            object.visible = false;
          } else {
            if (!hiddenMaterial) {
              hiddenMaterial = window.THREE?.Material ? new window.THREE.Material() : {isMaterial:true};
              hiddenMaterial.visible = false;
            }
            if (!overriddenMaterials.has(object)) overriddenMaterials.set(object, object.material);
            object.material = hiddenMaterial;
          }
        }
      });
    },
    summary() {
      const parts = Object.create(null);
      visit(root, null, false, (object, part) => {
        if (!part) return;
        parts[part] ??= false;
        if (!parts[part] && isDrawable(object)) parts[part] = true;
      });
      const unknownParts = [...new Set([...isolate, ...hide])].filter(id => !Object.hasOwn(parts, id));
      return {parts, isolate: [...isolate], hide: [...hide], unknownParts};
    }
  };
};
})();
