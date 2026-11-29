import { useEffect, useRef } from 'react';
import * as THREE from 'three';
import * as CANNON from 'cannon-es';
import { physicalDice, readDie, combineParts } from '../utils/diceGeometry';

/* ── Die mesh factories ──────────────────────────────────────
   Shapes, numbering and result-reading all come from utils/diceGeometry.js, so the mesh on
   screen, the physics body and the number that gets recorded are the same die. */

// Flat-shaded triangles for a die: each face (triangle, square, kite or pentagon) fanned from its
// first corner.
function makeDieGeo(def) {
  const positions = [];
  for (const f of def.faces) {
    const [a, ...rest] = f.indices;
    for (let i = 0; i < rest.length - 1; i++) {
      positions.push(...def.vertices[a], ...def.vertices[rest[i]], ...def.vertices[rest[i + 1]]);
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.computeVertexNormals();
  return geo;
}

function makeDieMaterial(theme) {
  const opacity = theme?.opacity ?? 1;
  const userMetal = theme?.metalness ?? 0.7;
  const userRough = theme?.roughness ?? 0.3;

  // Remap slider: 0–30% does nothing visible, 30–100% ramps up glass
  const raw = Math.max(0, 1 - opacity);                 // 0→1
  const remapped = Math.max(0, (raw - 0.3) / 0.7);      // dead zone below 30%, then 0→1
  const glass = remapped * remapped;                     // quadratic on the remapped range

  // Only activate physical transparency when glass is meaningful
  const useGlass = glass > 0.001;

  return new THREE.MeshPhysicalMaterial({
    color: theme?.bodyColor || '#3a2a10',
    metalness: useGlass ? userMetal * (1 - glass * 0.6) : userMetal,
    roughness: useGlass ? Math.max(0.05, userRough * (1 - glass * 0.7)) : userRough,
    emissive: theme?.emissive || '#1a0f05',
    emissiveIntensity: 0.15,
    transparent: useGlass,
    opacity: useGlass ? 1 - glass * 0.4 : 1,
    transmission: useGlass ? glass * 0.65 : 0,
    thickness: useGlass ? glass * 1.2 : 0,
    ior: 1.5,
    envMapIntensity: 1 + glass * 0.4,
    clearcoat: useGlass ? glass * 0.8 : 0,
    clearcoatRoughness: 0.05,
    depthWrite: !useGlass,
  });
}

function addEdgeLines(mesh, geo, theme) {
  const edgeColor = theme?.edgeColor || '#c9a227';
  const edges = new THREE.EdgesGeometry(geo, 15);
  const line = new THREE.LineSegments(
    edges,
    new THREE.LineBasicMaterial({ color: edgeColor, transparent: true, opacity: 0.7 }),
  );
  mesh.add(line);
}

function makeDieBody(def, force = 2) {
  let shape;
  try {
    if (def.shape === 'd6') {
      shape = new CANNON.Box(new CANNON.Vec3(0.31, 0.31, 0.31));
    } else {
      // The real faces (not triangles): cannon takes polygons wound counter-clockwise from outside.
      shape = new CANNON.ConvexPolyhedron({
        vertices: def.vertices.map(v => new CANNON.Vec3(v[0], v[1], v[2])),
        faces: def.faces.map(f => [...f.indices]),
      });
    }
  } catch {
    shape = new CANNON.Sphere(0.45);
  }

  // Gentle = high damping (stops fast), Mighty = very low damping (rolls long)
  const linDamp = { 1: 0.4, 2: 0.25, 3: 0.15, 4: 0.08 }[force] || 0.25;
  const angDamp = { 1: 0.4, 2: 0.25, 3: 0.15, 4: 0.08 }[force] || 0.25;

  return new CANNON.Body({
    mass: 1,
    shape,
    linearDamping: linDamp,
    angularDamping: angDamp,
  });
}

/* ── Number labels ───────────────────────────────────────────── */
// One number, drawn on a small plane lying on a face. `up` is the in-face direction the top of
// the number points; 6 and 9 get the bar real dice print under them.
function makeLabel({ text, underline, position, normal, up, size, theme }) {
  const scale = theme?.numberScale ?? 1.1;
  const cvs = document.createElement('canvas');
  const cSize = Math.round(128 * Math.max(scale, 1));
  cvs.width = cSize; cvs.height = cSize;
  const ctx = cvs.getContext('2d');

  ctx.fillStyle = theme?.textColor || '#f5e6c8';
  const baseFs = text.length >= 3 ? 40 : text.length === 2 ? 50 : 66;
  const fs = Math.round(baseFs * scale);
  ctx.font = `bold ${fs}px serif`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, cSize / 2, cSize / 2);
  if (underline) {
    const w = ctx.measureText(text).width;
    const bar = Math.max(3, Math.round(fs * 0.07));
    ctx.fillRect(cSize / 2 - w / 2, cSize / 2 + fs * 0.42, w, bar);
  }

  const n = new THREE.Vector3(...normal);
  const u = new THREE.Vector3(...up);
  const label = new THREE.Mesh(
    new THREE.PlaneGeometry(size * scale, size * scale),
    new THREE.MeshBasicMaterial({
      map: new THREE.CanvasTexture(cvs),
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
    }),
  );
  label.position.set(...position).addScaledVector(n, 0.012);
  // The plane's own +X / +Y / +Z become the face's right / up / outward directions.
  label.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(new THREE.Vector3().crossVectors(u, n), u, n));
  label.userData = { normal: n, size: size * scale };
  return label;
}

function addFaceNumbers(mesh, def, theme) {
  def.faces.forEach((f, faceIndex) => {
    if (f.corners) {
      // d4: three numbers per face, one beside each corner.
      for (const c of f.corners) {
        const label = makeLabel({ text: c.label, underline: false, position: c.position, normal: f.normal, up: c.up, size: def.labelSize, theme });
        label.userData.vertexIndex = c.vertexIndex;
        mesh.add(label);
      }
      return;
    }
    const label = makeLabel({ text: f.label, underline: f.underline, position: f.center, normal: f.normal, up: f.up, size: def.labelSize, theme });
    label.userData.faceIndex = faceIndex;
    mesh.add(label);
  });
}

/* ── Read a settled die, and light up what was read ─────────── */
// The value comes from the die's own geometry (readDie) — never from a second random number.
// Returns the value; the labels showing it (one face, or the three faces around a d4's top
// corner) get the glow, so the lit number IS the recorded one.
function readAndGlow(mesh, def, theme) {
  const q = mesh.quaternion;
  const r = readDie(def, [q.x, q.y, q.z, q.w]);
  const winners = mesh.children.filter(ch => (
    def.readBy === 'vertex' ? ch.userData?.vertexIndex === r.vertexIndex : ch.userData?.faceIndex === r.faceIndex
  ));
  // A d4 lights three small numbers crowded round one corner: tight glow, no wide halo.
  const tight = def.readBy === 'vertex';
  winners.forEach((label, i) => addGlowToFace(mesh, label, theme, i === 0, tight));
  return r.value;
}

/* ── Add gold glow to the winning face ─────────────────────── */
function addGlowToFace(mesh, label, theme, withLight = true, tight = false) {
  if (!label) return;

  const labelSize = label.userData.size;
  const normal = label.userData.normal;

  const glowColor = theme?.glowColor || '#c9a227';
  const gi = theme?.glowIntensity ?? 0.7; // 0 = no glow, 1 = max glow

  if (gi < 0.01) return; // glow disabled

  // Glow disc behind the number
  const glow = new THREE.Mesh(
    new THREE.CircleGeometry(labelSize * (tight ? 0.45 : 0.9), 32),
    new THREE.MeshBasicMaterial({
      color: glowColor,
      transparent: true,
      opacity: 0.55 * gi,
      side: THREE.DoubleSide,
      depthWrite: false,
    }),
  );
  glow.position.copy(label.position).addScaledVector(normal, -0.003);
  glow.quaternion.copy(label.quaternion);
  mesh.add(glow);

  // Outer halo — larger, more diffuse
  const halo = new THREE.Mesh(
    new THREE.CircleGeometry(labelSize * 1.4, 32),
    new THREE.MeshBasicMaterial({
      color: glowColor,
      transparent: true,
      opacity: 0.2 * gi,
      side: THREE.DoubleSide,
      depthWrite: false,
    }),
  );
  halo.position.copy(label.position).addScaledVector(normal, -0.005);
  halo.quaternion.copy(label.quaternion);
  if (!tight) mesh.add(halo);

  // Tint the winning number to glow color
  label.material.color.set(glowColor);
  label.material.needsUpdate = true;

  // Point light for the glow effect (one per die — a d4 lights three labels)
  if (withLight) {
    const light = new THREE.PointLight(glowColor, 2 * gi, 2.5);
    light.position.copy(label.position).addScaledVector(normal, 0.3);
    mesh.add(light);
  }

  // Pulsing number glow animation
  if (gi > 0.3 && theme?.glowPulse !== false) {
    const startTime = performance.now();
    const baseScale = label.scale.x;
    const pulseStrength = gi * 0.15;
    function pulse() {
      if (!label.parent) return; // die removed
      const t = (performance.now() - startTime) * 0.003;
      const s = baseScale + Math.sin(t) * pulseStrength * baseScale;
      label.scale.set(s, s, s);
      glow.material.opacity = (0.55 * gi) + Math.sin(t) * 0.15 * gi;
      requestAnimationFrame(pulse);
    }
    pulse();
  }
}

/* ── Main component ────────────────────────────────────────── */
export default function Dice3D({ diceToRoll, onSettled, fading, force = 2, diceTheme }) {
  const canvasRef = useRef(null);
  const forceRef = useRef(force);
  forceRef.current = force;
  const themeRef = useRef(diceTheme);
  themeRef.current = diceTheme;
  const stateRef = useRef(null);
  const frameRef = useRef(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    const W = window.innerWidth;
    const H = window.innerHeight;

    /* ── Renderer (transparent!) ── */
    // three.js THROWS when WebGL is unavailable (hardware acceleration off, some VMs and
    // remote desktops). This component sits outside the page error boundary, so an uncaught
    // throw here unmounted the whole app on the first roll. Leave stateRef null instead —
    // the launch effect below then settles the roll without animation.
    let renderer;
    try {
      renderer = new THREE.WebGLRenderer({ canvas, alpha: true, antialias: true });
    } catch (err) {
      console.warn('3D dice unavailable (WebGL could not start) — rolling without animation.', err);
      return;
    }
    renderer.setClearColor(0x000000, 0);
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    renderer.setSize(W, H);
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFShadowMap;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.0;

    /* ── Scene ── */
    const scene = new THREE.Scene();

    /* ── Camera (top-down angled) ── */
    const camera = new THREE.PerspectiveCamera(40, W / H, 0.1, 100);
    camera.position.set(0, 9, 5);
    camera.lookAt(0, 0, 0);

    /* ── Lights ── */
    scene.add(new THREE.AmbientLight(0xfff5e0, 0.6));
    const sun = new THREE.DirectionalLight(0xfff0cc, 1.4);
    sun.position.set(4, 10, 5);
    sun.castShadow = true;
    sun.shadow.mapSize.set(1024, 1024);
    sun.shadow.camera.near = 1;
    sun.shadow.camera.far = 25;
    sun.shadow.camera.left = -6;
    sun.shadow.camera.right = 6;
    sun.shadow.camera.top = 6;
    sun.shadow.camera.bottom = -6;
    scene.add(sun);

    /* ── Ground (shadow only — transparent otherwise) ── */
    const ground = new THREE.Mesh(
      new THREE.PlaneGeometry(20, 20),
      new THREE.ShadowMaterial({ opacity: 0.25 }),
    );
    ground.rotation.x = -Math.PI / 2;
    ground.receiveShadow = true;
    scene.add(ground);

    /* ── Physics world ── */
    const world = new CANNON.World({ gravity: new CANNON.Vec3(0, -20, 0) });
    world.defaultContactMaterial.friction = 0.8;
    world.defaultContactMaterial.restitution = 0.35;

    // Ground
    const gBody = new CANNON.Body({ mass: 0, shape: new CANNON.Plane() });
    gBody.quaternion.setFromEuler(-Math.PI / 2, 0, 0);
    world.addBody(gBody);

    // Walls (invisible)
    [
      { p: [5, 2, 0], r: [0, -Math.PI / 2, 0] },
      { p: [-5, 2, 0], r: [0, Math.PI / 2, 0] },
      { p: [0, 2, 4], r: [Math.PI, 0, 0] },
      { p: [0, 2, -5], r: [0, 0, 0] },
    ].forEach(({ p, r }) => {
      const w = new CANNON.Body({ mass: 0, shape: new CANNON.Plane() });
      w.position.set(...p);
      w.quaternion.setFromEuler(...r);
      world.addBody(w);
    });

    stateRef.current = { renderer, scene, camera, world, dice: [] };

    /* ── Resize handler ── */
    const onResize = () => {
      const w = window.innerWidth, h = window.innerHeight;
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h);
    };
    window.addEventListener('resize', onResize);

    return () => {
      window.removeEventListener('resize', onResize);
      cancelAnimationFrame(frameRef.current);
      // Free GPU resources: this component remounts for every roll. Do NOT call
      // renderer.forceContextLoss() here — in dev, StrictMode runs this cleanup and then
      // mounts again on the SAME canvas, which would get the lost context back and fail
      // (every roll silently fell back to "no animation"). On a real unmount the canvas
      // leaves the DOM and its context is released with it.
      scene.traverse(o => {
        o.geometry?.dispose?.();
        const mats = Array.isArray(o.material) ? o.material : (o.material ? [o.material] : []);
        mats.forEach(m => { m.map?.dispose?.(); m.dispose?.(); });
      });
      renderer.dispose();
      stateRef.current = null;
    };
  }, []);

  /* ── Launch dice when diceToRoll changes ── */
  useEffect(() => {
    const S = stateRef.current;
    if (!diceToRoll || diceToRoll.length === 0) return;
    if (!S) {
      // No renderer (WebGL failed above): still deliver a fair result so the roll resolves
      // and DiceContext releases its one-roll-at-a-time guard.
      onSettled?.(diceToRoll.map(d => ({ die: d.die, sides: d.sides, value: 1 + Math.floor(Math.random() * d.sides) })));
      return;
    }

    // Read from refs so changing these doesn't re-trigger the effect
    const f = forceRef.current;
    const dt = themeRef.current;

    // Adjust bounciness per force: gentle = low bounce, mighty = very bouncy
    S.world.defaultContactMaterial.restitution = { 1: 0.2, 2: 0.35, 3: 0.45, 4: 0.6 }[f] || 0.35;

    // Clear previous dice
    S.dice.forEach(({ mesh, body }) => { S.scene.remove(mesh); S.world.removeBody(body); });
    S.dice = [];

    // The physical dice to throw. One per requested die, except a d100: that is two ten-sided
    // dice (tens and ones), as at the table.
    const physical = [];
    diceToRoll.forEach((d, reqIndex) => {
      physicalDice(d.sides).forEach(def => physical.push({ def, reqIndex }));
    });

    // Create new dice
    physical.forEach(({ def, reqIndex }, i) => {
      const geo = makeDieGeo(def);
      const mat = makeDieMaterial(dt);
      const mesh = new THREE.Mesh(geo, mat);
      mesh.castShadow = true;
      addEdgeLines(mesh, geo, dt);
      addFaceNumbers(mesh, def, dt);

      const body = makeDieBody(def, f);

      // Force multipliers: 1=Gentle, 2=Normal, 3=Strong, 4=Mighty
      const fMul = { 1: 0.4, 2: 0.8, 3: 1.4, 4: 2.0 }[f] || 0.8;
      const hMul = { 1: 0.8, 2: 1, 3: 1.2, 4: 1.5 }[f] || 1;

      // Spread dice out, stagger spawn height
      const spread = Math.min(physical.length, 6);
      const angle = (i / spread) * Math.PI * 2 + Math.random() * 0.5;
      const r = 0.8 + Math.random() * 0.8;
      body.position.set(
        Math.cos(angle) * r,
        (2.5 + Math.random() * 1.5 + i * 0.3) * hMul,
        Math.sin(angle) * r - 1,
      );
      body.quaternion.setFromEuler(
        Math.random() * Math.PI * 2,
        Math.random() * Math.PI * 2,
        Math.random() * Math.PI * 2,
      );
      body.velocity.set(
        (Math.random() - 0.5) * 3 * fMul,
        -(1.5 + Math.random() * 2) * fMul,
        (Math.random() - 0.5) * 2.5 * fMul,
      );
      body.angularVelocity.set(
        (Math.random() - 0.5) * 20 * fMul,
        (Math.random() - 0.5) * 20 * fMul,
        (Math.random() - 0.5) * 20 * fMul,
      );

      S.scene.add(mesh);
      S.world.addBody(body);
      S.dice.push({ mesh, body, def, reqIndex });
    });

    // Read every die where it lies, light the winning numbers, and report one result per
    // REQUESTED die (a d100's two dice become one number).
    const readResults = () => {
      const parts = diceToRoll.map(() => []);
      S.dice.forEach(({ mesh, def, reqIndex }) => { parts[reqIndex].push(readAndGlow(mesh, def, dt)); });
      return diceToRoll.map((d, i) => ({ die: d.die, sides: d.sides, value: combineParts(d.sides, parts[i]) }));
    };

    /* ── Animation loop ── */
    let settled = false;
    let settleFrames = 0;
    const step = 1 / 80;

    const animate = () => {
      if (!stateRef.current) return;

      if (!settled) {
        S.world.step(step);

        // Sync visuals to physics
        S.dice.forEach(({ mesh, body }) => {
          mesh.position.copy(body.position);
          mesh.quaternion.copy(body.quaternion);
        });

        // Check if all dice stopped
        const allStopped = S.dice.every(({ body }) =>
          body.velocity.length() < 0.08 && body.angularVelocity.length() < 0.12
        );

        if (allStopped) {
          settleFrames++;
          if (settleFrames > 15) {
            settled = true;

            onSettled?.(readResults());
          }
        } else {
          settleFrames = 0;
        }
      }

      // Keep rendering after settling so glow stays visible
      S.renderer.render(S.scene, S.camera);
      frameRef.current = requestAnimationFrame(animate);
    };

    frameRef.current = requestAnimationFrame(animate);

    // Safety timeout
    const timeout = setTimeout(() => {
      if (!settled) {
        settled = true;
        onSettled?.(readResults());
      }
    }, 6000);

    return () => {
      cancelAnimationFrame(frameRef.current);
      clearTimeout(timeout);
      // Detach the face labels so each die's glow `pulse()` loop (which runs until its label
      // loses its parent) stops — otherwise every die of every roll kept animating forever.
      S.dice.forEach(({ mesh }) => mesh.clear());
    };
  }, [diceToRoll, onSettled]);

  return (
    <canvas
      ref={canvasRef}
      style={{
        position: 'fixed',
        top: 0, left: 0,
        width: '100vw', height: '100vh',
        zIndex: 950,
        pointerEvents: 'none',
        opacity: fading ? 0 : 1,
        transition: 'opacity 1s ease-out',
      }}
    />
  );
}
