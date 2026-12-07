// app.js - Capa 1: interfaz + visor 3D (three.js v0.170.0)
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';

const $ = (id) => document.getElementById(id);
const num = (id) => parseFloat($(id).value);
const fmt = (v, d = 1) => Number(v).toLocaleString('es-CO', { minimumFractionDigits: d, maximumFractionDigits: d });

let estado = { entradas: null, resultado: null };
let historial = [];
let ultimoL = null;

/* ======================================================= Escena three.js */
const lienzo = $('lienzo');
const info = $('info');
const MSG_INFO = 'Pase el cursor sobre el pilote para leer z, y, M y V.';

const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
lienzo.appendChild(renderer.domElement);

const scene = new THREE.Scene();
scene.background = new THREE.Color(0xeef2f7);
const camera = new THREE.PerspectiveCamera(45, 1, 0.1, 500);
camera.position.set(14, -2, 18);

const controls = new OrbitControls(camera, renderer.domElement);
controls.enableDamping = true;

scene.add(new THREE.AmbientLight(0xffffff, 0.75));
const luz1 = new THREE.DirectionalLight(0xffffff, 1.4);
luz1.position.set(10, 20, 12);
scene.add(luz1);
const luz2 = new THREE.DirectionalLight(0xffffff, 0.5);
luz2.position.set(-10, -5, -8);
scene.add(luz2);

const modelo = { grupo: null, pile: null, base: null, flechas: [] };
const raycaster = new THREE.Raycaster();
const puntero = new THREE.Vector2();

const COLOR_MIN = new THREE.Color('#2563eb');
const COLOR_MAX = new THREE.Color('#dc2626');
const COLORES_SUELO = [0xc9a66b, 0x9c7a4d, 0x6f5535];

function ajustarTamano() {
  const w = lienzo.clientWidth, h = lienzo.clientHeight;
  renderer.setSize(w, h);
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
}
new ResizeObserver(ajustarTamano).observe(lienzo);
ajustarTamano();

(function animar() {
  requestAnimationFrame(animar);
  controls.update();
  renderer.render(scene, camera);
})();

function liberar(obj) {
  obj.traverse((o) => {
    if (o.geometry) o.geometry.dispose();
    if (o.material) (Array.isArray(o.material) ? o.material : [o.material]).forEach((m) => m.dispose());
  });
}

/* Interpolación lineal sobre arreglos uniformes en z */
function interp(arr, zArr, z) {
  const n = arr.length;
  const zMax = zArr[n - 1];
  const t = Math.min(Math.max(z / zMax, 0), 1) * (n - 1);
  const i0 = Math.min(Math.floor(t), n - 2);
  const f = t - i0;
  return arr[i0] * (1 - f) + arr[i0 + 1] * f;
}

function escalaVisual() { return parseFloat($('escala').value); }

function construirModelo(entradas, resultado) {
  if (modelo.grupo) { scene.remove(modelo.grupo); liberar(modelo.grupo); }
  const { D, L, e } = entradas;
  const g = new THREE.Group();

  // Estratos de suelo (bloques semitransparentes)
  const ancho = Math.max(6, D * 8);
  let yTop = 0;
  resultado.estratos.forEach((s, i) => {
    if (s.h_ef <= 1e-6) return;
    const geo = new THREE.BoxGeometry(ancho, s.h_ef, ancho);
    const mat = new THREE.MeshStandardMaterial({
      color: COLORES_SUELO[i], transparent: true, opacity: 0.28, depthWrite: false,
    });
    const m = new THREE.Mesh(geo, mat);
    m.position.set(0, -(yTop + s.h_ef / 2), 0);
    g.add(m);
    const aristas = new THREE.LineSegments(
      new THREE.EdgesGeometry(geo), new THREE.LineBasicMaterial({ color: COLORES_SUELO[i] }));
    aristas.position.copy(m.position);
    g.add(aristas);
    yTop += s.h_ef;
  });

  // Grilla en el terreno y ejes
  g.add(new THREE.GridHelper(ancho, Math.round(ancho), 0x6b7280, 0xb8c0cc));
  g.add(new THREE.AxesHelper(Math.max(2, D * 4)));

  // Pilote deformable con color por |M(z)|
  const alto = L + e;
  const geo = new THREE.CylinderGeometry(D / 2, D / 2, alto, 32, 120);
  const pos = geo.attributes.position;
  const colores = new Float32Array(pos.count * 3);
  const lat = resultado.lateral;
  const mMax = lat.M_max > 0 ? lat.M_max : 1;
  const c = new THREE.Color();
  for (let i = 0; i < pos.count; i++) {
    const z = alto / 2 - pos.getY(i);
    const t = Math.min(Math.abs(interp(lat.M, lat.z, z)) / mMax, 1);
    c.lerpColors(COLOR_MIN, COLOR_MAX, t);
    colores[3 * i] = c.r; colores[3 * i + 1] = c.g; colores[3 * i + 2] = c.b;
  }
  geo.setAttribute('color', new THREE.BufferAttribute(colores, 3));
  const pile = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({
    vertexColors: true, roughness: 0.6, metalness: 0.05,
  }));
  pile.position.y = (e - L) / 2;
  g.add(pile);

  // Referencia sin deformar (alambre)
  const ref = new THREE.Mesh(
    new THREE.CylinderGeometry(D / 2, D / 2, alto, 16, 24),
    new THREE.MeshBasicMaterial({ color: 0x374151, wireframe: true, transparent: true, opacity: 0.45 }));
  ref.position.y = (e - L) / 2;
  g.add(ref);

  scene.add(g);
  modelo.grupo = g;
  modelo.pile = pile;
  modelo.base = Float32Array.from(pos.array);
  modelo.flechas = [];
  aplicarDeformacion();

  if (ultimoL !== L) { encuadrar(entradas); ultimoL = L; }
}

/* Desplaza los vértices según y(z)·escala y reposiciona las flechas */
function aplicarDeformacion() {
  if (!modelo.pile || !estado.resultado) return;
  const { L, e, P, H, D } = estado.entradas;
  const lat = estado.resultado.lateral;
  const esc = escalaVisual() / 1000; // mm → m
  const alto = L + e;
  const geo = modelo.pile.geometry;
  const pos = geo.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    const y0 = modelo.base[3 * i + 1];
    const z = alto / 2 - y0;
    pos.setX(i, modelo.base[3 * i] + interp(lat.y_mm, lat.z, z) * esc);
  }
  pos.needsUpdate = true;
  geo.computeVertexNormals();
  geo.computeBoundingSphere();
  geo.computeBoundingBox();

  // Flechas P y H en la cabeza
  modelo.flechas.forEach((f) => { modelo.grupo.remove(f); f.dispose?.(); });
  modelo.flechas = [];
  const xCab = lat.y_mm[0] * esc;
  const largo = Math.max(2, D * 4);
  const aP = new THREE.ArrowHelper(new THREE.Vector3(0, -1, 0),
    new THREE.Vector3(xCab, e + largo, 0), largo, 0x8b0000, largo * 0.3, largo * 0.15);
  modelo.grupo.add(aP);
  modelo.flechas.push(aP);
  if (H > 0) {
    const aH = new THREE.ArrowHelper(new THREE.Vector3(1, 0, 0),
      new THREE.Vector3(xCab - largo - D / 2, e, 0), largo, 0x002855, largo * 0.3, largo * 0.15);
    modelo.grupo.add(aH);
    modelo.flechas.push(aH);
  }
}

function encuadrar(entradas) {
  const { L, e } = entradas;
  const objetivo = new THREE.Vector3(0, (e - L) / 2, 0);
  const dist = Math.max(12, (L + e) * 1.5);
  controls.target.copy(objetivo);
  camera.position.set(objetivo.x + dist * 0.55, objetivo.y + dist * 0.12, objetivo.z + dist * 0.8);
  controls.update();
}

/* Raycaster: lectura de z, y, M, V bajo el cursor */
renderer.domElement.addEventListener('pointermove', (ev) => {
  if (!modelo.pile || !estado.resultado) return;
  const rect = renderer.domElement.getBoundingClientRect();
  puntero.set(((ev.clientX - rect.left) / rect.width) * 2 - 1,
              -((ev.clientY - rect.top) / rect.height) * 2 + 1);
  raycaster.setFromCamera(puntero, camera);
  const hits = raycaster.intersectObject(modelo.pile, false);
  if (!hits.length) { info.textContent = MSG_INFO; return; }
  const { L, e } = estado.entradas;
  const lat = estado.resultado.lateral;
  const z = Math.min(Math.max(e - hits[0].point.y, 0), L + e);
  const y = interp(lat.y_mm, lat.z, z);
  const M = interp(lat.M, lat.z, z);
  const V = interp(lat.V, lat.z, z);
  const zona = z < e ? 'tramo libre' : `${fmt(z - e, 2)} m bajo el terreno`;
  info.innerHTML =
    `<strong>z = ${fmt(z, 2)} m</strong> desde la cabeza<br>` +
    `<small>(${zona})</small><br>` +
    `y(z) = ${fmt(y, 3)} mm<br>` +
    `M(z) = ${fmt(M, 2)} kN·m<br>` +
    `V(z) = ${fmt(V, 2)} kN`;
});
renderer.domElement.addEventListener('pointerleave', () => { info.textContent = MSG_INFO; });

/* ======================================================= Formulario */
function leerEntradas() {
  return {
    nombre: $('nombre').value.trim() || 'Pilote sin nombre',
    D: num('D'), L: num('L'), e: num('e'), fc: Number($('fc').value),
    P: num('P'), H: num('H'), M0: num('M0'),
    estratos: [1, 2, 3].map((i) => ({
      h: num(`h${i}`), cu: num(`cu${i}`), phi: num(`phi${i}`),
      gamma: num(`gamma${i}`), kh: num(`kh${i}`),
    })),
  };
}

function llenarFormulario(en) {
  $('nombre').value = en.nombre;
  ['D', 'L', 'e', 'P', 'H', 'M0'].forEach((k) => { $(k).value = en[k]; });
  $('fc').value = String(en.fc);
  en.estratos.forEach((s, i) => {
    const n = i + 1;
    ['h', 'cu', 'phi', 'gamma', 'kh'].forEach((k) => { $(`${k}${n}`).value = s[k]; });
  });
}

function mostrarMensaje(texto, tipo = 'info') {
  const m = $('mensaje');
  m.textContent = texto;
  m.className = `mensaje ${tipo}`;
}

function formatearError(data) {
  if (data && Array.isArray(data.detail)) {
    return 'Datos inválidos: ' + data.detail.map((d) => `${(d.loc || []).slice(1).join('.')} → ${d.msg}`).join('; ');
  }
  return (data && data.detail) || 'Error desconocido en el servidor.';
}

function renderResultado(entradas, resultado) {
  estado = { entradas, resultado };
  const ax = resultado.axial, lat = resultado.lateral;
  $('r-qs').textContent = fmt(ax.Qs, 0);
  $('r-qp').textContent = fmt(ax.Qp, 0);
  $('r-qu').textContent = fmt(ax.Qu, 0);
  $('r-qadm').textContent = fmt(ax.Qadm, 0);
  $('r-fs').textContent = fmt(ax.FS, 2);
  $('r-ymax').textContent = fmt(lat.y_max_mm, 2);
  $('r-mmax').textContent = fmt(lat.M_max, 1);
  $('badge-fs').className = 'badge ' + (ax.FS >= 2.5 ? 'ok' : ax.FS >= 1.5 ? 'alerta' : 'mal');
  construirModelo(entradas, resultado);
  info.textContent = MSG_INFO;
}

async function calcular(ev) {
  ev.preventDefault();
  const form = $('formulario');
  if (!form.checkValidity()) { form.reportValidity(); return; }
  const btn = form.querySelector('.btn-primario');
  btn.disabled = true;
  mostrarMensaje('Calculando…', 'info');
  try {
    const r = await fetch('/api/calcular', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(leerEntradas()),
    });
    const data = await r.json();
    if (!r.ok) throw new Error(formatearError(data));
    renderResultado(data.entradas, data.resultado);
    mostrarMensaje(`Cálculo #${data.id} guardado en el historial.`, 'ok');
    await cargarHistorial();
  } catch (err) {
    mostrarMensaje(err.message, 'error');
  } finally {
    btn.disabled = false;
  }
}

$('formulario').addEventListener('submit', calcular);
$('escala').addEventListener('input', () => {
  $('escala-valor').textContent = `${$('escala').value}x`;
  aplicarDeformacion();
});

/* ======================================================= Historial */
async function cargarHistorial() {
  try {
    const r = await fetch('/api/historial');
    historial = await r.json();
  } catch {
    historial = [];
  }
  renderHistorial();
}

function celda(texto, clase) {
  const td = document.createElement('td');
  td.textContent = texto;
  if (clase) td.className = clase;
  return td;
}

function renderHistorial() {
  const q = $('filtro-nombre').value.trim().toLowerCase();
  const fsMin = parseFloat($('filtro-fs').value);
  const filtrados = historial.filter((h) =>
    h.nombre.toLowerCase().includes(q) && (isNaN(fsMin) || h.fs >= fsMin));
  const tbody = $('tabla-historial');
  tbody.replaceChildren();
  filtrados.forEach((h) => {
    const tr = document.createElement('tr');
    tr.append(
      celda(h.id), celda(h.nombre, 'izq'), celda(h.fecha.replace('T', ' ')),
      celda(fmt(h.entradas.D, 2)), celda(fmt(h.entradas.L, 1)),
      celda(fmt(h.entradas.P, 0)), celda(fmt(h.entradas.H, 0)),
      celda(fmt(h.fs, 2)), celda(fmt(h.y_max_mm, 2)), celda(fmt(h.m_max, 1)),
    );
    const td = document.createElement('td');
    const bCargar = document.createElement('button');
    bCargar.type = 'button';
    bCargar.className = 'btn-tabla';
    bCargar.textContent = 'Cargar';
    bCargar.addEventListener('click', () => {
      llenarFormulario(h.entradas);
      renderResultado(h.entradas, h.resultado);
      mostrarMensaje(`Cálculo #${h.id} recargado desde el historial.`, 'info');
      $('tarjeta-resultados').scrollIntoView({ behavior: 'smooth' });
    });
    const bBorrar = document.createElement('button');
    bBorrar.type = 'button';
    bBorrar.className = 'btn-tabla peligro';
    bBorrar.textContent = 'Eliminar';
    bBorrar.addEventListener('click', async () => {
      if (!confirm(`¿Eliminar el cálculo #${h.id} (${h.nombre})?`)) return;
      await fetch(`/api/historial/${h.id}`, { method: 'DELETE' });
      await cargarHistorial();
    });
    td.append(bCargar, bBorrar);
    tr.append(td);
    tbody.append(tr);
  });
  $('historial-vacio').style.display = filtrados.length ? 'none' : 'block';
}

$('filtro-nombre').addEventListener('input', renderHistorial);
$('filtro-fs').addEventListener('input', renderHistorial);

/* ======================================================= Inicio */
(async function iniciar() {
  info.textContent = 'Calcule un pilote y pase el cursor sobre él.';
  await cargarHistorial();
  if (historial.length) {
    const h = historial[0];
    llenarFormulario(h.entradas);
    renderResultado(h.entradas, h.resultado);
  }
})();
