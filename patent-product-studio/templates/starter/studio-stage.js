/* Offline lighting, textures and shell controls for the single-product template. */
(() => {
  'use strict';

  function createStudioEnvironment(T, renderer) {
    const envScene = new T.Scene();
    envScene.background = new T.Color(0.055, 0.064, 0.079);
    let pmrem, allocated, target;
    const gl = renderer.getContext();
    const previous = {
      target: renderer.getRenderTarget(),
      face: renderer.getActiveCubeFace(),
      mip: renderer.getActiveMipmapLevel(),
      toneMapping: renderer.toneMapping,
      exposure: renderer.toneMappingExposure,
      autoClear: renderer.autoClear,
      shaderError: renderer.debug.onShaderError,
      checkShaderErrors: renderer.debug.checkShaderErrors
    };
    let shaderFailed = false;
    function panel(width, height, position, aim, color) {
      const mesh = new T.Mesh(new T.PlaneGeometry(width, height),
        new T.MeshBasicMaterial({color: new T.Color(...color), side: T.DoubleSide}));
      mesh.position.fromArray(position);
      mesh.lookAt(new T.Vector3(...aim));
      envScene.add(mesh);
    }
    try {
      try {
        panel(14, 10, [0, 8, 0], [0, 0, 0], [3.2, 3.05, 2.85]);
        panel(11, 3, [0, 3, 7], [0, 0, 0], [2.3, 2.35, 2.45]);
        panel(10, 2, [0, 4, -7], [0, 0, 0], [2.0, 2.15, 2.35]);
        panel(10, 1.8, [7, 1, 0], [0, 0, 0], [1.6, 1.7, 1.84]);
        panel(10, 1.3, [-7, 1.3, 0], [0, 0, 0], [1.4, 1.35, 1.28]);
        for (const x of [-7, 7]) panel(13, 3, [x, -3.5, 0], [0, -3.5, 0], [.025, .029, .034]);
        panel(15, 15, [0, -6, 0], [0, 0, 0], [.018, .021, .025]);
        renderer.debug.checkShaderErrors = true;
        renderer.debug.onShaderError = () => { shaderFailed = true; };
        pmrem = new T.PMREMGenerator(renderer);
        // r160 hands ownership to the caller only after rendering succeeds.
        const allocate = pmrem._allocateTargets;
        if (typeof allocate === 'function') pmrem._allocateTargets = function () {
          allocated = allocate.call(this);
          return allocated;
        };
        target = pmrem.fromScene(envScene, 0.04);
      } finally {
        try {
          renderer.toneMapping = previous.toneMapping;
          renderer.toneMappingExposure = previous.exposure;
          renderer.autoClear = previous.autoClear;
          renderer.debug.onShaderError = previous.shaderError;
          renderer.debug.checkShaderErrors = previous.checkShaderErrors;
          renderer.setRenderTarget(previous.target, previous.face, previous.mip);
        } finally {
          envScene.traverse(mesh => {
            mesh.geometry?.dispose();
            mesh.material?.dispose();
          });
          pmrem?.dispose();
        }
      }
      const restored = renderer.getRenderTarget() === previous.target &&
        renderer.getActiveCubeFace() === previous.face && renderer.getActiveMipmapLevel() === previous.mip &&
        renderer.toneMapping === previous.toneMapping && renderer.toneMappingExposure === previous.exposure &&
        renderer.autoClear === previous.autoClear;
      if (!restored || shaderFailed || gl.isContextLost() || gl.getError() !== gl.NO_ERROR ||
          !target?.isWebGLRenderTarget || !target.texture?.isRenderTargetTexture ||
          target.texture.mapping !== T.CubeUVReflectionMapping ||
          !(target.width > 0 && target.height > 0)) {
        throw Error('棚拍环境贴图生成失败');
      }
      return {texture: target.texture, dispose: () => target.dispose()};
    } catch (error) {
      target?.dispose?.();
      if (allocated && allocated!==target) allocated.dispose();
      throw error;
    }
  }

  function makeCanvasTexture(T, width, height, draw, options = {}) {
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext('2d');
    if (!context) throw Error('无法创建 2D 纹理');
    draw(context, width, height);
    const texture = new T.CanvasTexture(canvas);
    if (options.colorSpace !== undefined) texture.colorSpace = options.colorSpace;
    if (options.repeat) {
      texture.wrapS = texture.wrapT = T.RepeatWrapping;
      texture.repeat.fromArray(options.repeat);
    }
    if (options.anisotropy !== undefined) texture.anisotropy = options.anisotropy;
    return texture;
  }

  function createCastMetalBumpTexture(T, {seed = 7919, ...options} = {}) {
    return makeCanvasTexture(T, 256, 256, (context, w, h) => {
      const grain = context.createImageData(w, h);
      let state = seed >>> 0;
      for (let i = 0; i < grain.data.length; i += 4) {
        state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
        const level = 128 + (state >>> 26) - 32;
        grain.data.set([level, level, level, 255], i);
      }
      context.putImageData(grain, 0, 0);
    }, options);
  }

  const materialOptions = {
    clearcoat: {color: 0xa6402d, metalness: .35, roughness: .29, clearcoat: 1, clearcoatRoughness: .18},
    glass: {color: 0xdbe6e8, metalness: 0, roughness: .13, transmission: .92, thickness: .08, ior: 1.48},
    castAluminum: {color: 0xb2b3b2, metalness: .9, roughness: .52},
    machinedAlloy: {color: 0xa6abad, metalness: 1, roughness: .29},
    chrome: {color: 0xe3e5e7, metalness: 1, roughness: .14},
    copper: {color: 0xb36b43, metalness: .93, roughness: .34},
    rubber: {color: 0x303031, metalness: 0, roughness: .87},
    plastic: {color: 0x555b5e, metalness: 0, roughness: .62},
    glossyPipe: {color: 0x687474, metalness: .52, roughness: .23, clearcoat: .55}
  };
  function materialPreset(T, name, overrides = {}) {
    if (!Object.hasOwn(materialOptions, name)) throw Error('未知棚拍材质：' + name);
    return new T.MeshPhysicalMaterial({envMapIntensity: .95, ...materialOptions[name], ...overrides});
  }
  function createMaterialPresets(T, options = {}) {
    return Object.fromEntries(Object.keys(materialOptions).map(name => [name, materialPreset(T, name, options[name])]));
  }

  const materialsOf = object => Array.isArray(object.material) ? object.material : [object.material];
  function setShadowFlags(object, cast, receive) {
    object.traverse(mesh => {
      if (!mesh.isMesh) return;
      mesh.castShadow = Boolean(cast) && materialsOf(mesh).every(material =>
        material?.visible && !material.transparent && material.opacity === 1 && !(material.transmission > 0));
      mesh.receiveShadow = Boolean(receive);
    });
  }

  function createShellController(T, shellGroup, {initialMode = 'translucent', opacity = .25} = {}) {
    const modes = ['translucent', 'solid', 'hidden'];
    if (!modes.includes(initialMode) || !Number.isFinite(opacity) || opacity <= 0 || opacity >= 1)
      throw Error('外壳初态或透视不透明度无效');
    const entries = [], shellParts = new Set();
    let mode = initialMode, scale = 1, disposed = false;
    shellGroup.traverse(mesh => {
      if (!mesh.isMesh) return;
      let part;
      for (let item = mesh; item && !part; item = item.parent) part = item.userData.part;
      if (typeof part === 'string' && part) shellParts.add(part);
      const original = mesh.material;
      const clones = materialsOf(mesh).map(material => material?.clone());
      mesh.material = Array.isArray(original) ? clones : clones[0];
      entries.push({mesh, original, clones});
    });
    function apply() {
      const alpha = mode === 'hidden' ? 0 : scale * (mode === 'solid' ? 1 : opacity);
      for (const {original, clones} of entries) {
        const originals = Array.isArray(original) ? original : [original];
        clones.forEach((material, i) => {
          if(!material)return;
          const transparent = alpha < 1, transmission = originals[i].transmission===undefined
            ? undefined : mode === 'solid' ? 0 : originals[i].transmission;
          if (material.transparent !== transparent || material.transmission !== transmission) material.needsUpdate = true;
          material.transparent = transparent;
          if (transmission !== undefined) material.transmission = transmission;
          material.opacity = alpha;
          material.visible = alpha > 0;
          material.depthWrite = !transparent;
        });
      }
    }
    apply();
    return {
      shellParts: [...shellParts],
      setShellMode(value) {
        if (disposed || !modes.includes(value)) throw Error('未知或已释放的外壳状态：' + value);
        mode = value;
        apply();
      },
      getShellMode: () => mode,
      setShellOpacityScale(value) {
        if (disposed || !Number.isFinite(value)) throw Error('外壳透明倍率无效');
        scale = Math.max(0, Math.min(1, value));
        apply();
      },
      getShellOpacityScale: () => scale,
      dispose() {
        if (disposed) return;
        disposed = true;
        for (const {mesh, original, clones} of entries) {
          if (mesh.material === (Array.isArray(original) ? clones : clones[0])) mesh.material = original;
          clones.forEach(material => material?.dispose());
        }
      }
    };
  }

  function modelBounds(T, root, camera) {
    const box = new T.Box3(), point = new T.Vector3();
    const world = new T.Matrix4(), instance = new T.Matrix4();
    const drawing = window.studioDrawing;
    function visit(object) {
      if (object.visible!==true || object.userData.auditIgnore === true) return;
      if (object.isMesh && camera.layers.test(object.layers)) {
        const geometry=drawing.description(object);
        const count=geometry ? object.isInstancedMesh ? object.count : 1 : 0;
        for(let slot=0;slot<count;slot++){
          world.copy(object.matrixWorld);
          if(object.isInstancedMesh){object.getMatrixAt(slot,instance);world.multiply(instance);}
          if(!world.elements.every(Number.isFinite))continue;
          drawing.visitTriangles(object,geometry,(a,b,c)=>{
            box.expandByPoint(point.copy(a).applyMatrix4(world));
            box.expandByPoint(point.copy(b).applyMatrix4(world));
            box.expandByPoint(point.copy(c).applyMatrix4(world));
          });
        }
      }
      object.children.forEach(visit);
    }
    visit(root);
    return box;
  }

  function install(T, renderer, scene, model, camera, options, film) {
    const resources = [];
    const stage = new T.Group();
    const floor = new T.Group();
    floor.name = 'studioFloor';
    floor.userData.auditIgnore = true;
    let key, shadows = false;
    function dispose() {
      scene.remove(stage, floor);
      scene.environment = null;
      for (const resource of resources.splice(0)) resource.dispose();
    }
    try {
      const environment = createStudioEnvironment(T, renderer);
      resources.push(environment);
      scene.environment = environment.texture;
      renderer.shadowMap.type = T.PCFSoftShadowMap;
      const box = modelBounds(T, model, camera);
      const valid = !box.isEmpty() && [...box.min.toArray(), ...box.max.toArray()].every(Number.isFinite);
      const center = valid ? box.getCenter(new T.Vector3()) : new T.Vector3();
      const size = valid ? box.getSize(new T.Vector3()) : new T.Vector3(1, 1, 1);
      const scale = size.length() || 1;
      stage.add(new T.HemisphereLight(0xfff8ec, 0x737e85, 1.65));
      function light(color, intensity, offset) {
        const source = new T.DirectionalLight(color, intensity);
        source.position.copy(center).addScaledVector(new T.Vector3(...offset), scale);
        source.target.position.copy(center);
        stage.add(source, source.target);
        return source;
      }
      key = light(0xfff5e8, 2.7, [1.1, 1.65, .85]);
      light(0xe4edff, 1.15, [-1, .55, .85]);
      light(0xffffff, 1.8, [-.22, .85, -1.32]);
      scene.add(stage);
      stage.updateWorldMatrix(true, true);
      shadows = valid && options.shadows !== false;
      renderer.shadowMap.enabled = shadows;
      if (shadows) {
        const shadow = key.shadow;
        resources.push(shadow);
        const camera = shadow.camera;
        shadow.updateMatrices(key);
        camera.updateMatrixWorld(true);
        const lightBox = new T.Box3();
        for (const x of [box.min.x, box.max.x]) {
          for (const y of [box.min.y, box.max.y]) {
            for (const z of [box.min.z, box.max.z]) {
              lightBox.expandByPoint(new T.Vector3(x,y,z).applyMatrix4(camera.matrixWorldInverse));
            }
          }
        }
        const margin = scale * .23;
        camera.left = lightBox.min.x - margin;
        camera.right = lightBox.max.x + margin;
        camera.bottom = lightBox.min.y - margin;
        camera.top = lightBox.max.y + margin;
        camera.near = Math.max(scale * .001, -lightBox.max.z - margin);
        camera.far = -lightBox.min.z + margin;
        camera.updateProjectionMatrix();
        const requested = options.shadowSize ?? (film ? 1024 : 2048);
        if (!Number.isInteger(requested) || requested < 1) throw Error('棚拍阴影分辨率无效');
        const resolution = Math.min(requested, renderer.capabilities.maxTextureSize);
        shadow.mapSize.set(resolution, resolution);
        shadow.normalBias = scale * .0012;
        shadow.bias = -scale * .0006 / (camera.far - camera.near);
      }
      if (valid && options.ground !== false) {
        const settings = options.ground || {};
        const footprint = Math.max(size.x, size.z, scale * .05);
        const geometry = new T.PlaneGeometry(1, 1);
        resources.push(geometry);
        function plane(material, width, depth, offset, order) {
          resources.push(material);
          const mesh = new T.Mesh(geometry, material);
          mesh.userData.auditIgnore = true;
          mesh.rotation.x = -Math.PI / 2;
          mesh.scale.set(width, depth, 1);
          mesh.position.y = offset;
          mesh.renderOrder = order;
          floor.add(mesh);
          return mesh;
        }
        if (shadows) plane(new T.ShadowMaterial({opacity: settings.shadowOpacity ?? .22, depthWrite: false}),
          footprint * 3, footprint * 3, 0, -2).receiveShadow = true;
        const texture = makeCanvasTexture(T, 128, 128, (context, w, h) => {
          const gradient = context.createRadialGradient(w/2, h/2, 0, w/2, h/2, w/2);
          gradient.addColorStop(0, 'rgba(25,28,31,.31)');
          gradient.addColorStop(.58, 'rgba(25,28,31,.14)');
          gradient.addColorStop(1, 'rgba(25,28,31,0)');
          context.fillStyle = gradient;
          context.fillRect(0, 0, w, h);
        }, {colorSpace: T.SRGBColorSpace});
        resources.push(texture);
        const spread = settings.spread ?? 1.62;
        plane(new T.MeshBasicMaterial({map: texture, opacity: settings.contactOpacity ?? 1, transparent: true, depthWrite: false}),
          Math.max(size.x, footprint * .32) * spread, Math.max(size.z, footprint * .32) * spread, scale * .0003, -1);
        floor.position.set(center.x, box.min.y - scale * (settings.offset ?? .002), center.z);
        scene.add(floor);
      }
      return {
        update({mode, section, clean, filtered}) {
          floor.visible = mode === 'whole' && !section && !clean && !filtered && floor.children.length > 0;
          key.castShadow = shadows && !section;
          if (shadows) setShadowFlags(model, true, true);
        },
        dispose
      };
    } catch (error) {
      dispose();
      throw error;
    }
  }

  window.StudioStage = {createStudioEnvironment, makeCanvasTexture, createCastMetalBumpTexture,
    createMaterialPresets, materialPreset, setShadowFlags, createShellController, install};
})();
