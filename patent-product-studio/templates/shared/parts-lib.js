(() => {
  'use strict';
  if (window.StudioParts) return;
  const turn = Math.PI * 2;
  const borrowed = new WeakSet();

  function number(value, name, min, max = Infinity, inclusive = false) {
    if (!Number.isFinite(value) || (inclusive ? value < min : value <= min) || value > max) {
      throw new RangeError('StudioParts: invalid ' + name);
    }
    return value;
  }

  function segments(value, name, min, max = 512) {
    if (!Number.isInteger(value)) throw new RangeError('StudioParts: invalid ' + name);
    return number(value, name, min, max, true);
  }

  function materialFor(T, material) {
    if (material !== undefined && !material?.isMaterial) throw new TypeError('StudioParts: invalid material');
    return material ?? new T.MeshStandardMaterial({color: 0x69796f, roughness: .55});
  }

  function mesh(T, parent, geometry, material, external) {
    const node = new T.Mesh(geometry, material);
    if (external) borrowed.add(node);
    parent?.add(node);
    return node;
  }

  function latheShell(T, profile, {thetaStart = 0, thetaLength = turn, segments: sides = 64, material} = {}) {
    if (!Array.isArray(profile) || profile.length < 2) throw new TypeError('StudioParts: profile needs at least two points');
    const points = profile.map(point => {
      const [radius, height] = Array.isArray(point) ? point : [point?.x, point?.y];
      return new T.Vector2(number(radius, 'profile radius', 0, Infinity, true),
        number(height, 'profile height', -Infinity));
    });
    number(thetaStart, 'thetaStart', -Infinity);
    number(thetaLength, 'thetaLength', 0, turn);
    const group = new T.Group();
    mesh(T, group, new T.LatheGeometry(points, segments(sides, 'segments', 3), thetaStart, thetaLength),
      materialFor(T, material), material);
    return group;
  }

  function sealRing(T, {radius = 12, tube = 1.4, lip = 0, radialSegments = 12, tubularSegments = 64, material} = {}) {
    number(radius, 'radius', 0); number(tube, 'tube', 0, radius); number(lip, 'lip', 0, Infinity, true);
    if (tube === radius) throw new RangeError('StudioParts: tube must be smaller than radius');
    const radial = segments(radialSegments, 'radialSegments', 3);
    const tubular = segments(tubularSegments, 'tubularSegments', 3);
    const group = new T.Group(), surface = materialFor(T, material);
    mesh(T, group, new T.TorusGeometry(radius, tube, radial, tubular), surface, material).rotation.x = Math.PI / 2;
    if (lip) {
      const profile = [[radius, -.5*tube], [radius+tube+lip, 0], [radius+tube*.6, tube*.6], [radius, -.5*tube]];
      mesh(T, group, new T.LatheGeometry(profile.map(p => new T.Vector2(...p)), tubular), surface, material);
    }
    return group;
  }

  function coilSpring(T, {radius = 8, wireRadius = .65, turns = 5, height = 24, material} = {}) {
    number(radius, 'radius', 0); number(wireRadius, 'wireRadius', 0);
    if (wireRadius >= radius) throw new RangeError('StudioParts: wireRadius must be smaller than radius');
    number(turns, 'turns', 0, 128); number(height, 'height', 0);
    const group = new T.Group(), surface = materialFor(T, material);
    const sides = Math.max(24, Math.ceil(turns * 24));
    const minimum = Math.min(height, wireRadius * 2 * turns);
    let current = height;
    class Helix extends T.Curve {
      constructor(extent) { super(); this.extent = extent; }
      getPoint(t, out = new T.Vector3()) {
        const angle = t * turns * turn;
        return out.set(radius * Math.cos(angle), t * this.extent, radius * Math.sin(angle));
      }
    }
    const geometryAt = extent => new T.TubeGeometry(new Helix(extent), sides, wireRadius, 8, false);
    const coil = mesh(T, group, geometryAt(current), surface, material);
    group.setHeight = extent => {
      number(extent, 'spring height', 0);
      if (extent !== current) {
        const previous = coil.geometry;
        coil.geometry = geometryAt(extent);
        previous.dispose();
        current = extent;
      }
      return group;
    };
    group.setCompression = progress => group.setHeight(height - (height - minimum) *
      number(progress, 'compression', 0, 1, true));
    return group;
  }

  function bayonetLock(T, {radius = 12, height = 4, lugs = 3, lugAngle, depth = 1.5, material} = {}) {
    number(radius, 'radius', 0); number(height, 'height', 0); number(depth, 'depth', 0);
    if (depth >= radius) throw new RangeError('StudioParts: depth must be smaller than radius');
    const count = segments(lugs, 'lugs', 1, 64);
    const angle = number(lugAngle ?? turn / count * .34, 'lugAngle', 0, turn / count);
    const inner = radius - depth, surface = materialFor(T, material), group = new T.Group();
    const profile = [[inner, 0], [radius, 0], [radius, height], [inner, height], [inner, 0]];
    mesh(T, group, new T.LatheGeometry(profile.map(p => new T.Vector2(...p)), 64), surface, material);
    for (let i = 0; i < count; i++) {
      const start = i * turn / count - angle / 2, end = start + angle, outer = radius + depth;
      const lug = new T.Shape();
      lug.moveTo(outer * Math.cos(start), outer * Math.sin(start));
      lug.absarc(0, 0, outer, start, end, false);
      lug.lineTo(radius * Math.cos(end), radius * Math.sin(end));
      lug.absarc(0, 0, radius, end, start, true);
      lug.closePath();
      const arc = new T.ExtrudeGeometry(lug, {depth: height * .44, bevelEnabled: false, curveSegments: 8});
      arc.rotateX(Math.PI/2);
      arc.translate(0, height * .92, 0);
      mesh(T, group, arc, surface, material);
    }
    return group;
  }

  function snapClip(T, {width = 8, length = 18, thickness = 1.5, hookDepth = 2, material} = {}) {
    number(width, 'width', 0); number(length, 'length', 0); number(thickness, 'thickness', 0);
    number(hookDepth, 'hookDepth', 0);
    const group = new T.Group(), surface = materialFor(T, material);
    const end = Math.min(thickness * 1.4, length / 2);
    const profile = new T.Shape();
    profile.moveTo(-thickness/2, 0);
    profile.lineTo(thickness/2, 0);
    profile.lineTo(thickness/2, length-end);
    profile.lineTo(thickness/2+hookDepth, length-end);
    profile.lineTo(thickness/2, length);
    profile.lineTo(-thickness/2, length);
    profile.closePath();
    const form = new T.ExtrudeGeometry(profile, {depth: width, bevelEnabled: false});
    form.rotateY(-Math.PI/2);
    form.translate(width/2, 0, 0);
    mesh(T, group, form, surface, material);
    return group;
  }

  function valveFlap(T, {radius = 9, thickness = .6, petals = 4, material} = {}) {
    number(radius, 'radius', 0); number(thickness, 'thickness', 0);
    const count = segments(petals, 'petals', 1, 32), half = Math.PI / count * .985;
    const group = new T.Group(), surface = materialFor(T, material), hinges = [];
    const shape = new T.Shape();
    shape.moveTo(-radius, 0);
    shape.lineTo(radius * Math.cos(half) - radius, -radius * Math.sin(half));
    shape.absarc(-radius, 0, radius, -half, half, false);
    shape.closePath();
    const flap = new T.ExtrudeGeometry(shape, {depth: thickness, bevelEnabled: false, curveSegments: 12});
    flap.rotateX(Math.PI/2);
    flap.translate(0, thickness/2, 0);
    for (let i = 0; i < count; i++) {
      const sector = new T.Group(), hinge = new T.Group();
      sector.rotation.y = i * turn / count;
      hinge.position.x = radius;
      sector.add(hinge);
      group.add(sector);
      mesh(T, hinge, flap, surface, material);
      hinges.push(hinge);
    }
    group.setOpen = progress => {
      const angle = -number(progress, 'opening', 0, 1, true) * Math.PI * .32;
      for (const hinge of hinges) hinge.rotation.z = angle;
      return group;
    };
    return group;
  }

  function vector(T, value, name) {
    const coords = Array.isArray(value) ? value : [value?.x, value?.y, value?.z];
    if (coords.length !== 3 || !coords.every(Number.isFinite)) throw new TypeError('StudioParts: invalid ' + name);
    return new T.Vector3(...coords);
  }

  function cutBore(T, shape, radius) {
    if (!radius) return;
    const hole = new T.Path();
    hole.absarc(0, 0, radius, 0, turn, true);
    shape.holes.push(hole);
  }

  function extrudeAlongY(T, shape, height, bottom) {
    const geometry = new T.ExtrudeGeometry(shape, {depth: height, bevelEnabled: false, curveSegments: 24});
    geometry.rotateX(-Math.PI / 2);
    geometry.translate(0, bottom, 0);
    return geometry;
  }

  function spurGear(T, {module = 1, teeth = 20, thickness = 3, boreRadius = 0,
    hubRadius = 0, hubHeight = 0, material} = {}) {
    number(module, 'module', 0); segments(teeth, 'teeth', 6, 256); number(thickness, 'thickness', 0);
    const pitch = turn / teeth, pitchRadius = number(module * teeth / 2, 'pitch radius', 0);
    number(pitchRadius + module * .78, 'tip radius', 0);
    const rootRadius = pitchRadius - module * 1.15;
    const rootLimit = rootRadius * Math.cos(pitch * .23);
    number(boreRadius, 'boreRadius', 0, rootLimit, true);
    number(hubRadius, 'hubRadius', 0, rootLimit, true);
    number(hubHeight, 'hubHeight', 0, Infinity, true);
    if (boreRadius >= rootLimit || (hubRadius > 0) !== (hubHeight > 0) ||
        (hubRadius && boreRadius >= hubRadius)) throw new RangeError('StudioParts: invalid gear bore or hub');

    const group = new T.Group(), surface = materialFor(T, material), shape = new T.Shape();
    // Teaching flank with clearance between the tip and the neighboring root.
    const flank = [[-1.15,-.27],[-.45,-.21],[.35,-.13],[.78,-.09],
      [.78,.09],[.35,.13],[-.45,.21],[-1.15,.27]];
    for (let i = 0; i < teeth; i++) {
      for (let j = 0; j < flank.length; j++) {
        const [offset, phase] = flank[j];
        const angle = (i + phase) * pitch, radius = pitchRadius + offset * module;
        const x = radius * Math.cos(angle), z = -radius * Math.sin(angle);
        if (i === 0 && j === 0) shape.moveTo(x,z);
        else shape.lineTo(x,z);
      }
    }
    shape.closePath();
    cutBore(T, shape, boreRadius);
    mesh(T, group, extrudeAlongY(T, shape, thickness, -thickness / 2), surface, material);
    if (hubHeight) {
      const hub = new T.Shape();
      hub.absarc(0, 0, hubRadius, 0, turn, false);
      cutBore(T, hub, boreRadius);
      mesh(T, group, extrudeAlongY(T, hub, hubHeight, thickness / 2), surface, material);
    }
    return group;
  }

  function guideSlot(T, {length = 40, width = 16, depth = 6, wallThickness = 2,
    closedEnds = false, material} = {}) {
    number(length, 'length', 0); number(width, 'width', 0); number(depth, 'depth', 0);
    number(wallThickness, 'wallThickness', 0);
    if (typeof closedEnds !== 'boolean') throw new TypeError('StudioParts: invalid closedEnds');
    const insideWidth = width - 2 * wallThickness;
    if (insideWidth <= 0 || (closedEnds && length <= 2 * wallThickness)) {
      throw new RangeError('StudioParts: guide walls leave no channel');
    }
    const group = new T.Group(), surface = materialFor(T, material);
    mesh(T, group, new T.BoxGeometry(length, wallThickness, width), surface, material)
      .position.y = -wallThickness / 2;
    for (const side of [-1,1]) {
      mesh(T, group, new T.BoxGeometry(length, depth, wallThickness), surface, material)
        .position.set(0, depth / 2, side * (width - wallThickness) / 2);
      if (closedEnds) {
        mesh(T, group, new T.BoxGeometry(wallThickness, depth, insideWidth), surface, material)
          .position.set(side * (length - wallThickness) / 2, depth / 2, 0);
      }
    }
    return group;
  }

  function threadedBolt(T, {shaftRadius = 2, length = 16, headRadius = shaftRadius * 2,
    headHeight = 3, hexHead = true, threadRings = 0, nutOffset, material} = {}) {
    number(shaftRadius, 'shaftRadius', 0); number(length, 'length', 0);
    number(headRadius, 'headRadius', 0); number(headHeight, 'headHeight', 0);
    if (typeof hexHead !== 'boolean') throw new TypeError('StudioParts: invalid hexHead');
    const count = segments(threadRings, 'threadRings', 0, 256);
    const pitch = length / (count + 1), wireRadius = Math.min(shaftRadius * .13, pitch * .3);
    const hexInradius = headRadius * Math.cos(Math.PI / 6);
    const nutBore = (shaftRadius + (count ? wireRadius : 0)) * 1.05;
    if (nutOffset != null) {
      number(nutOffset, 'nutOffset', headHeight / 2, length - headHeight / 2, true);
      if (nutBore >= hexInradius) throw new RangeError('StudioParts: nut bore leaves no wall');
    }
    const group = new T.Group(), surface = materialFor(T, material);
    mesh(T, group, new T.CylinderGeometry(shaftRadius, shaftRadius, length, 36), surface, material)
      .position.y = length / 2;
    mesh(T, group, new T.CylinderGeometry(headRadius, headRadius, headHeight, hexHead ? 6 : 36),
      surface, material).position.y = -headHeight / 2;
    if (count) {
      const ring = new T.TorusGeometry(shaftRadius, wireRadius, 8, 32);
      for (let i = 1; i <= count; i++) {
        const thread = mesh(T, group, ring, surface, material);
        thread.rotation.x = Math.PI / 2;
        thread.position.y = i * pitch;
      }
    }
    if (nutOffset != null) {
      const nut = new T.Shape();
      nut.moveTo(headRadius, 0);
      for (let i = 1; i < 6; i++) {
        const angle = i * turn / 6;
        nut.lineTo(headRadius * Math.cos(angle), headRadius * Math.sin(angle));
      }
      nut.closePath();
      cutBore(T, nut, nutBore);
      mesh(T, group, extrudeAlongY(T, nut, headHeight, nutOffset - headHeight / 2), surface, material);
    }
    return group;
  }

  function flexTube(T, {points, outerRadius = 2, innerRadius = 0,
    tubularSegments = 64, radialSegments = 16, material} = {}) {
    number(outerRadius, 'outerRadius', 0); number(innerRadius, 'innerRadius', 0, outerRadius, true);
    if (innerRadius === outerRadius) throw new RangeError('StudioParts: innerRadius must be smaller than outerRadius');
    const along = segments(tubularSegments, 'tubularSegments', 1);
    const around = segments(radialSegments, 'radialSegments', 3);
    let curve = points;
    if (Array.isArray(points)) {
      const vertices = [];
      for (const point of points) {
        const vertex = vector(T, point, 'tube point');
        if (!vertices.length || !vertex.equals(vertices[vertices.length - 1])) vertices.push(vertex);
      }
      if (vertices.length < 2) throw new TypeError('StudioParts: tube needs at least two distinct points');
      curve = vertices.length === 2 ? new T.LineCurve3(...vertices) : new T.CatmullRomCurve3(vertices);
    }
    if (typeof curve?.getPointAt !== 'function' || typeof curve?.getLength !== 'function' ||
        typeof curve?.computeFrenetFrames !== 'function') {
      throw new TypeError('StudioParts: points must be a point array or THREE.Curve');
    }
    number(curve.getLength(), 'path length', 0);
    const group = new T.Group(), surface = materialFor(T, material);
    const outer = new T.TubeGeometry(curve, along, outerRadius, around, false);
    if (outer.tangents.some(tangent => !(tangent.lengthSq() > 0)) ||
        !outer.attributes.position.array.every(Number.isFinite)) {
      outer.dispose();
      if (!material) surface.dispose();
      throw new RangeError('StudioParts: invalid tube path frame');
    }
    mesh(T, group, outer, surface, material);
    if (innerRadius) {
      const inner = new T.TubeGeometry(curve, along, innerRadius, around, false);
      const indices = inner.index.array, normals = inner.attributes.normal.array;
      for (let i = 0; i < indices.length; i += 3) {
        [indices[i+1],indices[i+2]] = [indices[i+2],indices[i+1]];
      }
      for (let i = 0; i < normals.length; i++) normals[i] = -normals[i];
      mesh(T, group, inner, surface, material);
    }
    for (const end of [0,along]) {
      const geometry = innerRadius ? new T.RingGeometry(innerRadius, outerRadius, around) :
        new T.CircleGeometry(outerRadius, around);
      const cap = mesh(T, group, geometry, surface, material), sign = end ? 1 : -1;
      // Align the cap's polygon with the actual TubeGeometry rim, including odd segment counts.
      const x = outer.normals[end].clone().negate();
      const y = outer.binormals[end].clone().multiplyScalar(-sign);
      const z = outer.tangents[end].clone().multiplyScalar(sign);
      cap.quaternion.setFromRotationMatrix(new T.Matrix4().makeBasis(x,y,z));
      cap.position.copy(curve.getPointAt(end / along));
    }
    return group;
  }

  function flowArrow(T, {points = [[0,0,0], [0,20,0]], radius = .4, headRadius = radius * 2.4,
    headLength, color = 0xc16429, opacity = 1} = {}) {
    number(radius, 'radius', 0); number(headRadius, 'headRadius', 0); number(opacity, 'opacity', 0, 1, true);
    let curve = points;
    if (Array.isArray(points)) {
      const vertices = points.map(point => vector(T, point, 'arrow point'));
      curve = new T.CurvePath();
      for (let i = 1; i < vertices.length; i++) {
        if (!vertices[i].equals(vertices[i-1])) curve.add(new T.LineCurve3(vertices[i-1], vertices[i]));
      }
    }
    if (typeof curve?.getPointAt !== 'function' || typeof curve.getLength !== 'function') {
      throw new TypeError('StudioParts: points must be a polyline or THREE.Curve');
    }
    const length = number(curve.getLength(), 'path length', 0);
    const head = number(headLength ?? Math.min(radius * 5, length / 3), 'headLength', 0, length);
    const fraction = 1 - head / length, tip = vector(T, curve.getPointAt(1), 'arrow tip');
    const base = vector(T, curve.getPointAt(fraction), 'arrow head base');
    const direction = tip.clone().sub(base);
    const shaftLength = number(direction.length(), 'arrow head span', 0);
    const group = new T.Group();
    const surface = new T.MeshBasicMaterial({color, opacity, transparent: opacity < 1});
    if (fraction > 0) {
      class Shaft extends T.Curve {
        getPoint(t) { return curve.getPointAt(t * fraction); }
      }
      const steps = Array.isArray(points) ? Math.min(256, Math.max(24, points.length * 8)) : 64;
      mesh(T, group, new T.TubeGeometry(new Shaft(), steps, radius, 8, false), surface);
    }
    const cone = mesh(T, group, new T.ConeGeometry(headRadius, shaftLength, 16), surface);
    cone.position.copy(base).lerp(tip, .5);
    cone.quaternion.setFromUnitVectors(new T.Vector3(0,1,0), direction.normalize());
    return group;
  }

  function createSectionPlane(T, {normal = [1,0,0], constant = 0} = {}) {
    const direction = vector(T, normal, 'plane normal');
    number(direction.length(), 'plane normal length', 0);
    const plane = new T.Plane(direction.normalize(), number(constant, 'plane constant', -Infinity));
    const targets = new Map();
    let enabled = true;
    function update(material) {
      const current = material.clippingPlanes;
      const hasPlane = current?.includes(plane);
      if (enabled && !hasPlane) {
        const added = [...(current ?? []), plane];
        targets.set(material, {original: current, added});
        material.clippingPlanes = added;
      } else if (!enabled && hasPlane) {
        const {original, added} = targets.get(material);
        material.clippingPlanes = current === added ? original : current.filter(other => other !== plane);
      } else return;
      material.needsUpdate = true;
    }
    return {
      plane,
      applyTo(input) {
        const list = [];
        const gather = item => {
          if (item?.isMaterial) list.push(item);
          else if (item?.isObject3D) item.traverse(node => gather(node.material));
          else if (Array.isArray(item) || item instanceof Set) item.forEach(gather);
        };
        gather(input);
        for (const material of list) {
          if (!targets.has(material)) targets.set(material, {});
          update(material);
        }
        return this;
      },
      setOffset(distance) { plane.constant = -number(distance, 'plane offset', -Infinity); return this; },
      setEnabled(on) {
        if (typeof on !== 'boolean') throw new TypeError('StudioParts: invalid plane enabled state');
        enabled = on;
        for (const material of targets.keys()) update(material);
        return this;
      }
    };
  }

  function contour(T,PathClass,points) {
    if (!Array.isArray(points) || points.length<3 || points.some(point=>!Array.isArray(point) ||
        point.length!==2 || !point.every(Number.isFinite))) throw Error('Expected a finite polygon with at least three [x,z] points');
    const area=points.reduce((area,[x,z],i)=>{
      const [u,v]=points[(i+1)%points.length];
      return area+x*v-u*z;
    },0);
    if (!Number.isFinite(area) || Math.abs(area)<=Number.EPSILON) throw Error('Polygon area must be non-zero');
    const shape=new PathClass();
    shape.moveTo(points[0][0],-points[0][1]);
    for (const [x,z] of points.slice(1)) shape.lineTo(x,-z);
    shape.closePath();
    return shape;
  }

  function extrudeCavity(T,outerPts,holePtsList,depth,wallHeight,{material}={}) {
    number(depth,'depth',0);
    number(wallHeight,'wallHeight',0);
    if (!Array.isArray(holePtsList) || !holePtsList.length) throw Error('Expected at least one cavity contour');
    const floor=contour(T,T.Shape,outerPts);
    const walls=contour(T,T.Shape,outerPts);
    walls.holes=holePtsList.map(points=>contour(T,T.Path,points));
    const group=new T.Group();
    const sharedMaterial=materialFor(T,material);
    mesh(T,group,extrudeAlongY(T,floor,depth,-depth),sharedMaterial,material).name='cavity-floor';
    mesh(T,group,extrudeAlongY(T,walls,wallHeight,0),sharedMaterial,material).name='cavity-walls';
    return group;
  }

  function radialRibs(T,{centers,count,innerR,outerR,width,height,tilt=0,material}) {
    if (!Array.isArray(centers) || !centers.length || centers.some(center=>!Array.isArray(center) ||
        center.length!==2 || !center.every(Number.isFinite))) throw Error('Expected centers as [x,z] pairs');
    segments(count,'count',1,256);
    number(innerR,'innerR',0,Infinity,true);
    number(outerR,'outerR',innerR);
    number(width,'width',0);
    number(height,'height',0);
    if (!Number.isFinite(tilt) || Math.abs(tilt)>=Math.PI/2) throw Error('tilt must be between -π/2 and π/2');
    const group=new T.Group();
    const length=outerR-innerR, radius=(innerR+outerR)/2;
    const geometry=new T.BoxGeometry(length/Math.cos(tilt),height,width);
    const sharedMaterial=materialFor(T,material);
    for (const [x,z] of centers) for (let i=0;i<count;i++) {
      const angle=i*turn/count;
      const rib=mesh(T,group,geometry,sharedMaterial,material);
      rib.position.set(x+radius*Math.cos(angle),height/2,z+radius*Math.sin(angle));
      rib.rotation.set(0,-angle,tilt,'YXZ');
    }
    return group;
  }

  function rampPlate(T,{width,length,heightFront,heightBack,material}) {
    number(width,'width',0);
    number(length,'length',0);
    number(heightFront,'heightFront',0,Infinity,true);
    number(heightBack,'heightBack',0,Infinity,true);
    if (heightFront===0 && heightBack===0) throw Error('Ramp needs a positive end height');
    const shape=new T.Shape();
    shape.moveTo(-length/2,0);
    shape.lineTo(length/2,0);
    if (heightFront) shape.lineTo(length/2,heightFront);
    if (heightBack) shape.lineTo(-length/2,heightBack);
    shape.closePath();
    const geometry=new T.ExtrudeGeometry(shape,{depth:width,bevelEnabled:false});
    geometry.rotateY(-Math.PI/2).translate(width/2,0,0);
    return mesh(T,null,geometry,materialFor(T,material),material);
  }

  function notchedBox(T,{width,height,depth,notch,material}) {
    number(width,'width',0);
    number(height,'height',0);
    number(depth,'depth',0);
    const nw=number(notch?.width,'notch.width',0);
    const nh=number(notch?.height,'notch.height',0);
    if (nw>=width || nh>=height) throw Error('Notch must be smaller than the box');
    const left=-width/2,right=width/2;
    const shape=new T.Shape();
    shape.moveTo(left,0); shape.lineTo(right,0);
    shape.lineTo(right,height-nh); shape.lineTo(right-nw,height-nh);
    shape.lineTo(right-nw,height); shape.lineTo(left,height); shape.closePath();
    const geometry=new T.ExtrudeGeometry(shape,{depth,bevelEnabled:false});
    geometry.translate(0,0,-depth/2);
    return mesh(T,null,geometry,materialFor(T,material),material);
  }

  function disposeGroup(group) {
    const geometries = new Set(), materials = new Set(), external = new Set();
    group.traverse(node => {
      if (node.geometry) geometries.add(node.geometry);
      const target = borrowed.has(node) ? external : materials;
      for (const material of [].concat(node.material ?? [])) target.add(material);
    });
    for (const geometry of geometries) geometry.dispose();
    for (const material of materials) if (!external.has(material)) material.dispose();
  }

  window.StudioParts = {extrudeCavity,radialRibs,rampPlate,notchedBox,latheShell, sealRing, coilSpring, bayonetLock, snapClip, valveFlap, flowArrow,
    spurGear, guideSlot, threadedBolt, flexTube, createSectionPlane, disposeGroup};
})();
