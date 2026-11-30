(() => {
  'use strict';
  const finite = point => Number.isFinite(point.x) && Number.isFinite(point.y) && Number.isFinite(point.z);
  const pairKey = (a, b) => JSON.stringify([a, b].sort());
  const axisEpsilon = 1e-12;

  function isStableAffine(world) {
    const elements = world.elements;
    if (elements[3] || elements[7] || elements[11] || elements[15] !== 1) return false;
    const normProduct = Math.hypot(elements[0],elements[1],elements[2]) *
      Math.hypot(elements[4],elements[5],elements[6]) * Math.hypot(elements[8],elements[9],elements[10]);
    const quality = Math.abs(world.determinant() / normProduct);
    return Number.isFinite(quality) && quality > axisEpsilon;
  }

  function orientedBox(T, {local, world}) {
    const center = local.min.clone().multiplyScalar(.5).addScaledVector(local.max,.5).applyMatrix4(world);
    const half = local.max.clone().multiplyScalar(.5).addScaledVector(local.min,-.5).toArray();
    const edges = [0,1,2].map(i => new T.Vector3().setFromMatrixColumn(world,i));
    const halfEdges = edges.map((edge,i) => edge.clone().multiplyScalar(half[i]));
    const directions = edges.map(edge => edge.divideScalar(Math.hypot(edge.x,edge.y,edge.z)));
    // Under shear the transformed local axes are edges, not face normals.
    const faces = directions.map((_,i) => new T.Vector3()
      .crossVectors(directions[(i+1)%3],directions[(i+2)%3]).normalize());
    if (!finite(center) || !halfEdges.every(finite) || !directions.every(finite)) return null;
    return {center, directions, halfEdges, faces};
  }

  function overlaps(a, b, minDepth, axis, delta) {
    delta.subVectors(b.center,a.center);
    function separates(direction) {
      let radiusA = 0, radiusB = 0;
      for (const edge of a.halfEdges) radiusA += Math.abs(edge.dot(direction));
      for (const edge of b.halfEdges) radiusB += Math.abs(edge.dot(direction));
      const radius = radiusA+radiusB, distance = Math.abs(delta.dot(direction));
      if (!Number.isFinite(radius) || !Number.isFinite(distance)) return false;
      const intersection = Math.min(2*radiusA,2*radiusB,radius-distance);
      return intersection <= minDepth + 32 * Number.EPSILON * (radius + distance);
    }
    for (const face of a.faces) if (separates(face)) return false;
    for (const face of b.faces) if (separates(face)) return false;
    for (const edgeA of a.directions) {
      for (const edgeB of b.directions) {
        axis.crossVectors(edgeA,edgeB);
        const length = axis.length();
        if (length > axisEpsilon && separates(axis.multiplyScalar(1 / length))) return false;
      }
    }
    return true;
  }

  function checkConfig(opts) {
    for (const key of ['minDepth','minVolume']) {
      if (opts[key] !== undefined && (!Number.isFinite(opts[key]) || opts[key] < 0)) {
        const error = Error('StudioAudit: invalid ' + key);
        error.name = 'StudioAuditConfigurationError';
        throw error;
      }
    }
    const contacts = opts.allowedContacts ?? [];
    const invalid = message => {
      const error = Error('StudioAudit: ' + message);
      error.name = 'StudioAuditConfigurationError';
      throw error;
    };
    if (!Array.isArray(contacts)) invalid('allowedContacts needs pairs of distinct part IDs');
    const scope = new Map();
    for (const entry of contacts) {
      const rule = Array.isArray(entry) ? {parts:entry} : entry;
      const pair = rule?.parts;
      if (!Array.isArray(pair) || pair.length !== 2 ||
          !pair.every(id => typeof id === 'string' && id.trim()) || pair[0] === pair[1])
        invalid('allowedContacts needs pairs of distinct part IDs');
      const {modes, progress, maxDepth} = rule;
      if (modes !== undefined && (!Array.isArray(modes) || !modes.length ||
          !modes.every(mode => ['whole','explode','work','comparison'].includes(mode))))
        invalid('allowedContacts.modes is invalid');
      if (progress !== undefined && (!Array.isArray(progress) || progress.length !== 2 ||
          !progress.every(value => Number.isFinite(value) && value >= 0 && value <= 1) || progress[0] > progress[1]))
        invalid('allowedContacts.progress needs an increasing interval within 0–1');
      if (maxDepth !== undefined && (!Number.isFinite(maxDepth) || maxDepth < 0))
        invalid('allowedContacts.maxDepth must be non-negative');
      if ((modes && !modes.includes(opts.mode)) || (progress &&
          (!Number.isFinite(opts.progress) || opts.progress < progress[0] || opts.progress > progress[1]))) continue;
      const key = pairKey(...pair);
      scope.set(key, Math.max(scope.get(key) ?? 0,maxDepth ?? Infinity));
    }
    return scope;
  }

  function inspectDetached(T, subMeshes, extent, issues) {
    if (subMeshes.length < 2) return;
    const size = new T.Vector3();
    const span = subMeshes.map(item => item.bounds.getSize(size).length());
    const largest = span.reduce((max,value)=>Math.max(max,value),0);
    const gap = Math.min(extent.getSize(size).length() * .12, largest * .45);
    if (!(gap > 0)) return;
    const distance = (a,b) => Math.hypot(...['x','y','z'].map(k=>Math.max(0,a.min[k]-b.max[k],b.min[k]-a.max[k])));
    const remaining = new Set(subMeshes.keys()), components = [];
    while (remaining.size) {
      const first = remaining.values().next().value, group = [first];
      remaining.delete(first);
      for (const i of group) {
        for (const j of remaining) {
          if (distance(subMeshes[i].bounds,subMeshes[j].bounds) > gap) continue;
          remaining.delete(j);
          group.push(j);
        }
      }
      components.push(group);
    }
    const weight = group => group.reduce((sum,i)=>sum+span[i],0);
    components.sort((a,b)=>weight(b)-weight(a));
    const [main,...others] = components;
    for (const group of others) {
      if (weight(group) * 2 >= weight(main)) continue;
      for (const i of group) {
        const {part,mesh,index,bounds}=subMeshes[i];
        let separation=Infinity;
        for (const j of main) separation=Math.min(separation,distance(bounds,subMeshes[j].bounds));
        issues.push({type:'detachedMesh',part,mesh,index,severity:'error',distance:separation,threshold:gap,
          detail:'isolated from the main assembled envelope'});
      }
    }
  }

  function pinOwnerIssue([label,,id]) {
    if (id==null || (typeof id==='string' && !id.trim())) {
      return {type:'pinUnbound',label,severity:'warning',detail:'标注缺少部件 ID，未检查锚点漂移'};
    }
    return null;
  }

  function inspectPinBounds(T,parts,pins,issues) {
    for (const pin of pins??[]) {
      const unbound=pinOwnerIssue(pin);
      if (unbound) {
        issues.push(unbound);
        continue;
      }
      const [label,coords,id,options]=pin;
      const part=parts.get(id);
      const meshes=options?.mesh===undefined?null:part?.subMeshes.filter(item=>item.mesh===options.mesh);
      const box=meshes===null?part?.box:meshes?.length===1?meshes[0].bounds:undefined;
      const point=new T.Vector3().fromArray(coords??[]);
      const size=box?.getSize(new T.Vector3()).length()??0;
      const limit=options?.tolerance??Math.max(size*.02,1e-6);
      if (!box || !finite(point) || !Number.isFinite(limit) || limit<0 || limit>Math.max(size*.05,1e-6)) {
        issues.push({type:'pinDrift',label,part:id,severity:'error',detail:'标注部件、坐标或容差无效'});
        continue;
      }
      const distance=box.distanceToPoint(point);
      if (distance>limit) issues.push({type:'pinDrift',label,part:id,severity:'error',distance,threshold:limit,
        detail:'标注锚点偏离所属部件世界包围盒'});
    }
  }

  function inspectCylindricalCavity(T,part,meshes,issues) {
    for (const floor of meshes) {
      const stem=floor.mesh?.endsWith('-hole')?floor.mesh.slice(0,-5):null;
      if (!stem && floor.role!=='floor') continue;
      for (const rim of meshes) {
        if (rim===floor || !(rim.role==='rim' || (stem && rim.mesh===stem+'-ring'))) continue;
        if (!floor.circularSolid || !(rim.circularSolid || rim.fullLathe)) continue;
        const f=floor.bounds, r=rim.bounds;
        const center=f.getCenter(new T.Vector3()), outer=r.getCenter(new T.Vector3());
        const fs=f.getSize(new T.Vector3()), rs=r.getSize(new T.Vector3());
        const epsilon=Math.max(rs.x,rs.y,rs.z)*1e-6;
        // Only coaxial, vertical circular cylinders in the same physical part.
        const vertical=mesh=>{
          const axis=new T.Vector3().setFromMatrixColumn(mesh.world,1).normalize();
          return Math.abs(axis.y)>1-1e-7;
        };
        const circular=size=>Math.abs(size.x-size.z)<=Math.max(size.x,size.z)*.04;
        if (!vertical(floor) || !vertical(rim) || !circular(fs) || !circular(rs) ||
            Math.hypot(center.x-outer.x,center.z-outer.z)>epsilon ||
            Math.max(fs.x,fs.z)>=Math.min(rs.x,rs.z)-epsilon || f.min.y>=r.max.y || f.max.y<=r.min.y) continue;
        const heightAboveRim=f.max.y-r.max.y;
        if (heightAboveRim>epsilon) issues.push({type:'falseCavity',part,mesh:floor.mesh,rim:rim.mesh,
          severity:'warning',heightAboveRim,detail:'疑似假凹腔：同轴内圆柱的顶面高于腔沿'});
      }
    }
  }

  function assessment(coverage, intersections) {
    if (coverage === 'tagged-parts') return intersections.length ? 'potential-overlap' : 'no-overlap-found';
    return coverage === 'partial' ? 'partial' : 'not-assessed';
  }

  function inspectGeometry(T, root, opts = {}) {
    const allowed = checkConfig(opts);
    const intersections = [], geometryIssues = [];
    let meshCount = 0, taggedMeshCount = 0, unsupportedCount = 0, filteredByObb = 0, meshIndex = -1;
    if (!root?.isObject3D) return {coverage:'unavailable', aabbAssessment:'not-assessed',
      meshCount, taggedMeshCount, partCount:0, unsupportedCount, filteredByObb, thresholds:null, intersections, geometryIssues};
    const parts = new Map(), extent = new T.Box3(), assemblyMeshes = [];
    const point = new T.Vector3(), instance = new T.Matrix4(), matrix = new T.Matrix4();
    function record(mesh, part, type, detail) {
      geometryIssues.push({type, part, mesh: mesh.name || null, index:meshIndex, detail});
    }
    function worldFor(node, parentWorld) {
      if (node.matrixWorldAutoUpdate === false) return node.matrixWorld;
      const local = node.matrixAutoUpdate === false ? node.matrix :
        new T.Matrix4().compose(node.position,node.quaternion,node.scale);
      return parentWorld ? new T.Matrix4().multiplyMatrices(parentWorld,local) : local;
    }
    function bounds(mesh, part, world) {
      const geometry = mesh.geometry, position = geometry?.getAttribute('position');
      if (!position || position.itemSize < 3 || position.count < 3 ||
          (geometry.index && geometry.index.count < 3) || geometry.drawRange.count < 3) {
        record(mesh, part, 'emptyGeometry', 'position or triangle count');
        return null;
      }
      if (!world.elements.every(Number.isFinite)) {
        record(mesh, part, 'nonFinite', 'matrixWorld');
        return null;
      }
      if (typeof position.getX !== 'function') {
        unsupportedCount++;
        record(mesh, part, 'unsupportedGeometry', 'positions not readable on CPU');
        return null;
      }
      for (let i = 0; i < position.count; i++) {
        point.fromBufferAttribute(position, i);
        if (!finite(point)) {
          record(mesh, part, 'nonFinite', 'position[' + i + ']');
          return null;
        }
      }
      if (mesh.isBatchedMesh || mesh.morphTexture ||
          ((mesh.isSkinnedMesh || mesh.morphTargetInfluences?.length) && typeof mesh.getVertexPosition !== 'function')) {
        unsupportedCount++;
        record(mesh, part, 'unsupportedGeometry', 'deformation or batching not exposed');
        return null;
      }
      const box = new T.Box3(), subMeshes = [];
      let invalidLocalBox = false;
      let count = 1;
      if (mesh.isInstancedMesh) {
        const capacity = mesh.instanceMatrix.count, requested = mesh.count;
        count = Number.isFinite(requested) ? Math.min(capacity, Math.max(0,Math.floor(requested))) : 0;
        if (count !== requested) {
          unsupportedCount++;
          record(mesh,part,'invalidInstanceCount','requested ' + requested + ', capacity ' + capacity);
        }
      }
      for (let slot = 0; slot < count; slot++) {
        const local = part ? new T.Box3() : null;
        const inspectDetachedPose=(opts.mode==='whole' && opts.progress===0) || (opts.strict===true && opts.mode==='work');
        const instanceBox=inspectDetachedPose || part ? new T.Box3() : null;
        matrix.copy(world);
        if (mesh.isInstancedMesh) {
          mesh.getMatrixAt(slot, instance);
          matrix.multiply(instance);
        }
        if (!matrix.elements.every(Number.isFinite)) {
          record(mesh, part, 'nonFinite', 'instance matrix[' + slot + ']');
          return null;
        }
        for (let i = 0; i < position.count; i++) {
          try {
            if (typeof mesh.getVertexPosition === 'function') mesh.getVertexPosition(i, point);
            else point.fromBufferAttribute(position, i);
          } catch {
            unsupportedCount++;
            record(mesh, part, 'unsupportedGeometry', 'posed vertices not readable on CPU');
            return null;
          }
          // The same posed vertices supply both boxes, including morph and skin deformation.
          if (local) local.expandByPoint(point);
          point.applyMatrix4(matrix);
          if (!finite(point)) {
            record(mesh, part, 'nonFinite', 'transformed vertex[' + i + ']');
            return null;
          }
          box.expandByPoint(point);
          instanceBox?.expandByPoint(point);
        }
        if (inspectDetachedPose) assemblyMeshes.push({part,mesh:mesh.name||null,index:meshIndex,bounds:instanceBox});
        if (local) {
          if (isStableAffine(matrix)) subMeshes.push({local, world:matrix.clone(), mesh:mesh.name || null, index:meshIndex,
            bounds:instanceBox,role:mesh.userData.cavityRole,
            circularSolid:mesh.geometry.type==='CylinderGeometry' &&
              mesh.geometry.parameters.radiusTop>0 && mesh.geometry.parameters.radiusTop===mesh.geometry.parameters.radiusBottom &&
              Math.abs(mesh.geometry.parameters.thetaLength-Math.PI*2)<1e-7,
            fullLathe:mesh.geometry.type==='LatheGeometry' &&
              Math.abs(mesh.geometry.parameters.phiLength-Math.PI*2)<1e-7});
          else invalidLocalBox = true;
        }
      }
      if (box.isEmpty()) return null;
      if (invalidLocalBox) {
        unsupportedCount++;
        record(mesh, part, 'unsupportedGeometry', 'no stable affine box for mesh or instance');
      }
      const size = box.getSize(point);
      if (Math.min(size.x, size.y, size.z) <= 0) record(mesh, part, 'zeroVolume', 'world bounds');
      return {box, subMeshes};
    }
    const partFor = (node, parentPart) => typeof node.userData.part === 'string' && node.userData.part ?
      node.userData.part : parentPart;
    function visit(node, parentPart, parentWorld) {
      if (!node.visible || node.userData.auditIgnore === true) return;
      const part = partFor(node,parentPart), world = worldFor(node,parentWorld);
      if (node.isMesh && (!node.isInstancedMesh || node.count !== 0) && (!opts.layers || opts.layers.test(node.layers))) {
        meshIndex++;
        const materials = Array.isArray(node.material) ? node.material : [node.material];
        if (!materials.length || materials.some(mat => !mat?.isMaterial)) {
          unsupportedCount++;
          record(node,part,'missingMaterial','mesh has missing material slots');
        }
        if (materials.some(mat => mat?.isMaterial && mat.visible && (!mat.transparent || mat.opacity > 0))) {
          meshCount++;
          if (part) taggedMeshCount++;
          const measured = bounds(node,part,world);
          if (measured && part) {
            const current = parts.get(part);
            if (current) {
              current.box.union(measured.box);
              for (const subMesh of measured.subMeshes) current.subMeshes.push(subMesh);
            } else parts.set(part,measured);
            extent.union(measured.box);
          }
        }
      }
      for (const child of node.children) visit(child,part,world);
    }
    const ancestors = [];
    for (let node = root.parent; node; node = node.parent) ancestors.unshift(node);
    let inheritedPart = null, inheritedWorld = null;
    for (const ancestor of ancestors) {
      inheritedPart = partFor(ancestor,inheritedPart);
      inheritedWorld = worldFor(ancestor,inheritedWorld);
    }
    if (ancestors.every(node=>node.visible && node.userData.auditIgnore !== true)) {
      visit(root,inheritedPart,inheritedWorld);
    }

    const scale = extent.getSize(point).length();
    const thresholds = {
      minDepth: opts.minDepth ?? scale * 1e-5,
      minVolume: opts.minVolume ?? scale ** 3 * 1e-12
    };
    const ids = [...parts.keys()].sort();
    if (assemblyMeshes.length) {
      const assemblyExtent = new T.Box3();
      for (const item of assemblyMeshes) assemblyExtent.union(item.bounds);
      inspectDetached(T,assemblyMeshes,assemblyExtent,geometryIssues);
    }
    const visiblePairs = ids.length*(ids.length-1)/2;
    inspectPinBounds(T,parts,opts.pins,geometryIssues);
    for (const [id,part] of parts) inspectCylindricalCavity(T,id,part.subMeshes,geometryIssues);
    let unboundedExemptions=0, boundedExemptions=0, boundedExemptionPairs=0;
    const incompleteParts = new Set(geometryIssues.filter(issue => issue.part && !['zeroVolume','detachedMesh'].includes(issue.type))
      .map(issue => issue.part));
    const unsupportedBoxes = new Set();
    function refinedBoxes(measured, part) {
      if (measured.refinedBoxes) return measured.refinedBoxes;
      measured.refinedBoxes = [];
      for (const item of measured.subMeshes) {
        const box = orientedBox(T,item);
        if (box) measured.refinedBoxes.push(box);
        else if (!unsupportedBoxes.has(item.index)) {
          unsupportedBoxes.add(item.index);
          incompleteParts.add(part);
          unsupportedCount++;
          geometryIssues.push({type:'unsupportedGeometry', part, mesh:item.mesh, index:item.index, detail:'non-finite OBB projection'});
        }
      }
      return measured.refinedBoxes;
    }
    const axis = new T.Vector3(), delta = new T.Vector3(), overlap = new T.Box3();
    for (let i = 0; i < ids.length; i++) {
      for (let j = i + 1; j < ids.length; j++) {
        const a = ids[i], b = ids[j];
        const cap=allowed.get(pairKey(a,b));
        if (cap===Infinity) {unboundedExemptions++;continue;}
        const first = parts.get(a), second = parts.get(b);
        if (cap!==undefined) {
          boundedExemptionPairs++;
          const shortest=part=>Math.min(...part.box.getSize(point).toArray());
          const scale=Math.min(shortest(first),shortest(second));
          const ratio=scale>0?cap/scale:cap===0?0:Infinity;
          if (ratio>.5) geometryIssues.push({type:'boundedExemptionExcess',parts:[a,b],maxDepth:cap,
            scale,ratio:Number.isFinite(ratio)?ratio:null,severity:opts.strict && ratio>=1?'error':'warning',
            detail:'有上限的接触豁免超过较小部件最短边的一半'});
        }
        const dimensions = overlap.copy(first.box).intersect(second.box).getSize(point).toArray();
        const depth = Math.min(...dimensions), volume = dimensions.reduce((product, n) => product * n, 1);
        if (!(depth > thresholds.minDepth && volume > thresholds.minVolume)) continue;

        let subMeshPairs = 0, exceedsContact = false;
        const firstBoxes = refinedBoxes(first,a), secondBoxes = refinedBoxes(second,b);
        for (const subA of firstBoxes) {
          for (const subB of secondBoxes) {
            if (!overlaps(subA,subB,thresholds.minDepth,axis,delta)) continue;
            subMeshPairs++;
            if (cap !== undefined && overlaps(subA,subB,cap,axis,delta)) exceedsContact=true;
          }
        }
        const hit = {parts: [a,b], dimensions, depth, volume};
        if (subMeshPairs && cap!==undefined && !exceedsContact && !incompleteParts.has(a) && !incompleteParts.has(b)) {
          boundedExemptions++;
        } else if (subMeshPairs) intersections.push({...hit, refinement:'obb-confirmed', subMeshPairs});
        else if (incompleteParts.has(a) || incompleteParts.has(b)) intersections.push(hit);
        else filteredByObb++;
      }
    }
    const exemptionRatio=visiblePairs ? (unboundedExemptions+boundedExemptionPairs)/visiblePairs : 0;
    const boundedExemptionRatio=visiblePairs ? boundedExemptionPairs/visiblePairs : 0;
    const unboundedRatio=visiblePairs ? unboundedExemptions/visiblePairs : 0;
    if (exemptionRatio>.5) geometryIssues.push({type:'contactCoverage',severity:unboundedRatio===1?'error':'warning',
      visiblePairs,unboundedExemptions,boundedExemptionPairs,ratio:exemptionRatio,
      detail:'more than half of visible part pairs have contact exemptions'});
    const missingBounds = geometryIssues.some(issue=>issue.part && ['emptyGeometry','nonFinite'].includes(issue.type));
    const coverage = unsupportedCount || missingBounds ? 'partial' : !meshCount ? 'no-visible-meshes' :
      !ids.length ? 'geometry-only' : 'tagged-parts';
    return {coverage, meshCount, taggedMeshCount, partCount: ids.length, unsupportedCount, filteredByObb,
      intersections, geometryIssues, thresholds, visiblePairs, unboundedExemptions, boundedExemptions,
      boundedExemptionPairs, boundedExemptionRatio, exemptionRatio, aabbAssessment:assessment(coverage,intersections)};
  }

  function hasErrors(result) {
    return result.intersections.length > 0 || result.geometryIssues.some(issue => issue.type === 'nonFinite' || issue.severity === 'error');
  }

  if (typeof module==='object' && module.exports) module.exports={pinOwnerIssue};
  if (typeof window==='object') window.StudioAudit={inspectGeometry,hasErrors,assessment};
})();
