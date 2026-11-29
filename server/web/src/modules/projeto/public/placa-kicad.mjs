// Placa ilhada no KiCad (/projeto/placa?placa=kicad): o modelo 3D exportado pelo próprio projeto KiCad
// (veiculos/fiat-uno-vivace-2012/placa-pcb/gerar_kicad_ilhada.py), com cada peça no furo exato, as trilhas de fio
// estanhado e os fios encapados. Three.js local (/vendor/three/), sem CDN; o GLB é lido aqui mesmo (o GLTFLoader do
// Three.js pede um importmap, que a CSP não deixa). O arquivo é o que o gerador grava: malhas com POSITION, NORMAL e
// índices, um material por cor, sem transformações nos nós.
import * as THREE from '/vendor/three/three.module.js';

const canvas = document.getElementById('cena-kicad');
const aviso = document.getElementById('aviso-kicad');
const estado = document.getElementById('estado-kicad');

function lerGlb(buf) {
  const dv = new DataView(buf);
  if (dv.getUint32(0, true) !== 0x46546c67) throw new Error('arquivo não é GLB');
  const lenJson = dv.getUint32(12, true);
  const json = JSON.parse(new TextDecoder().decode(new Uint8Array(buf, 20, lenJson)));
  const binIni = 20 + lenJson + 8;
  const tipos = { 5126: Float32Array, 5125: Uint32Array, 5123: Uint16Array };
  const comp = { SCALAR: 1, VEC3: 3 };
  const acessa = (i) => {
    const a = json.accessors[i];
    const v = json.bufferViews[a.bufferView];
    const T = tipos[a.componentType];
    return new T(buf, binIni + (v.byteOffset || 0) + (a.byteOffset || 0), a.count * comp[a.type]);
  };
  const grupo = new THREE.Group();
  for (const no of json.nodes) {
    if (no.mesh === undefined) continue;
    for (const p of json.meshes[no.mesh].primitives) {
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.BufferAttribute(acessa(p.attributes.POSITION), 3));
      g.setAttribute('normal', new THREE.BufferAttribute(acessa(p.attributes.NORMAL), 3));
      if (p.indices !== undefined) g.setIndex(new THREE.BufferAttribute(acessa(p.indices), 1));
      const m = json.materials[p.material] || {};
      const pbr = m.pbrMetallicRoughness || {};
      const [r, gg, b, alfa] = pbr.baseColorFactor || [0.8, 0.8, 0.8, 1];
      const mat = new THREE.MeshStandardMaterial({
        color: new THREE.Color().setRGB(r, gg, b),   // o glTF guarda a cor linear, como o Three.js trabalha
        metalness: pbr.metallicFactor ?? 0,
        roughness: pbr.roughnessFactor ?? 0.8,
        side: THREE.DoubleSide,
        transparent: alfa < 1,
        opacity: alfa,
      });
      grupo.add(new THREE.Mesh(g, mat));
    }
  }
  return grupo;
}

function iniciar() {
  let renderer;
  try {
    renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
  } catch {
    aviso.hidden = false;
    return;
  }
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
  const cena = new THREE.Scene();
  cena.background = new THREE.Color(getComputedStyle(canvas).getPropertyValue('--fundo-cena').trim() || '#e9eef2');
  cena.add(new THREE.HemisphereLight(0xffffff, 0x50555a, 1.6));
  const sol = new THREE.DirectionalLight(0xffffff, 2.2);
  sol.position.set(0.05, 0.12, 0.08);
  cena.add(sol);
  const contra = new THREE.DirectionalLight(0xffffff, 1.0);
  contra.position.set(-0.06, -0.1, -0.05);
  cena.add(contra);
  const camera = new THREE.PerspectiveCamera(35, 1, 0.001, 5);
  cena.add(camera);
  const luzCamera = new THREE.PointLight(0xffffff, 0.4, 0, 0);
  camera.add(luzCamera);

  // Câmera em órbita em volta do alvo: azimute, elevação e distância (metros; a placa tem 50 x 70 mm)
  const orbita = { az: 0.6, el: 0.75, dist: 0.16, alvo: new THREE.Vector3() };
  let raio = 0.05;
  function posiciona() {
    const el = Math.max(-Math.PI / 2 + 0.001, Math.min(Math.PI / 2 - 0.001, orbita.el));
    const c = Math.cos(el);
    camera.position.set(orbita.alvo.x + orbita.dist * c * Math.sin(orbita.az), orbita.alvo.y + orbita.dist * Math.sin(el),
      orbita.alvo.z + orbita.dist * c * Math.cos(orbita.az));
    // vista de cima ou de baixo: o norte da placa (onde fica o ESP32) para cima na tela
    camera.up.set(0, 1, 0);
    if (Math.abs(el) > 1.5) camera.up.set(-Math.sin(orbita.az), 0, -Math.cos(orbita.az));
    camera.lookAt(orbita.alvo);
    desenha();
  }
  const VISTAS = {
    perspectiva: { az: 0.6, el: 0.75, f: 3.6 },
    cima: { az: 0, el: Math.PI / 2, f: 3.3 },
    baixo: { az: Math.PI, el: -Math.PI / 2, f: 3.3 },   // como se vê ao soldar: a face de baixo, espelhada
    lado: { az: 0, el: 0.05, f: 3.6 },
  };
  let centro = new THREE.Vector3();
  function vista(nome) {
    const v = VISTAS[nome];
    Object.assign(orbita, { az: v.az, el: v.el, dist: raio * v.f });
    orbita.alvo.copy(centro);
    for (const b of document.querySelectorAll('[data-vista-kicad]')) {
      const ativo = b.dataset.vistaKicad === nome;
      b.classList.toggle('active', ativo);
      b.setAttribute('aria-pressed', String(ativo));
    }
    posiciona();
  }

  let pedido = 0;
  function desenha() {
    if (pedido) return;
    pedido = requestAnimationFrame(() => {
      pedido = 0;
      renderer.render(cena, camera);
    });
  }
  function ajusta() {
    const w = canvas.clientWidth;
    const h = canvas.clientHeight;
    renderer.setSize(w, h, false);
    camera.aspect = w / Math.max(h, 1);
    camera.updateProjectionMatrix();
    desenha();
  }
  new ResizeObserver(ajusta).observe(canvas);

  // Arrastar gira; botão direito ou Shift + arrastar move; roda ou pinça aproxima
  const toques = new Map();
  let ultimaPinca = 0;
  canvas.addEventListener('contextmenu', (e) => e.preventDefault());
  canvas.addEventListener('pointerdown', (e) => {
    canvas.setPointerCapture(e.pointerId);
    toques.set(e.pointerId, { x: e.clientX, y: e.clientY, mover: e.button === 2 || e.shiftKey });
  });
  canvas.addEventListener('pointerup', (e) => { toques.delete(e.pointerId); ultimaPinca = 0; });
  canvas.addEventListener('pointercancel', (e) => { toques.delete(e.pointerId); ultimaPinca = 0; });
  canvas.addEventListener('pointermove', (e) => {
    const t = toques.get(e.pointerId);
    if (!t) return;
    const dx = e.clientX - t.x;
    const dy = e.clientY - t.y;
    t.x = e.clientX;
    t.y = e.clientY;
    if (toques.size === 2) {
      const [a, b] = [...toques.values()];
      const d = Math.hypot(a.x - b.x, a.y - b.y);
      if (ultimaPinca) orbita.dist = Math.min(raio * 8, Math.max(raio * 0.3, orbita.dist * ultimaPinca / d));
      ultimaPinca = d;
    } else if (t.mover) {
      const k = orbita.dist / canvas.clientHeight;
      const direita = new THREE.Vector3().setFromMatrixColumn(camera.matrixWorld, 0);
      const cima = new THREE.Vector3().setFromMatrixColumn(camera.matrixWorld, 1);
      orbita.alvo.addScaledVector(direita, -dx * k).addScaledVector(cima, dy * k);
    } else {
      const invertido = Math.abs(orbita.el) > 1.5 ? -1 : 1;
      orbita.az -= dx * 0.008 * invertido;
      orbita.el = Math.max(-Math.PI / 2, Math.min(Math.PI / 2, orbita.el + dy * 0.008));
    }
    posiciona();
  });
  canvas.addEventListener('wheel', (e) => {
    e.preventDefault();
    orbita.dist = Math.min(raio * 8, Math.max(raio * 0.3, orbita.dist * Math.exp(e.deltaY * 0.0012)));
    posiciona();
  }, { passive: false });
  for (const b of document.querySelectorAll('[data-vista-kicad]')) b.addEventListener('click', () => vista(b.dataset.vistaKicad));

  estado.textContent = 'Carregando o modelo do KiCad (cerca de 1 MB)…';
  fetch(canvas.dataset.glb)
    .then((r) => {
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      return r.arrayBuffer();
    })
    .then((buf) => {
      const placa = lerGlb(buf);
      cena.add(placa);
      const caixa = new THREE.Box3().setFromObject(placa);
      centro = caixa.getCenter(new THREE.Vector3());
      raio = caixa.getBoundingSphere(new THREE.Sphere()).radius;
      estado.textContent = '';
      estado.hidden = true;
      ajusta();
      vista('perspectiva');
    })
    .catch((err) => {
      estado.textContent = `Não foi possível abrir o modelo do KiCad (${err.message}).`;
    });
}

if (canvas) iniciar();
