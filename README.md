# Pilote individual de concreto reforzado en suelo estratificado

Aplicación web de 3 capas para el análisis **geotécnico y estructural de un pilote individual**:
capacidad axial por estratos y respuesta lateral (viga sobre fundación elástica de Winkler),
con visualización 3D interactiva de la deformada.

| Capa | Tecnología | Archivos |
|---|---|---|
| Presentación | HTML5, CSS3, JavaScript, three.js v0.170.0 | `index.html`, `estilos.css`, `app.js` |
| Lógica | Python, FastAPI | `main.py`, `geotecnia.py` |
| Datos | SQLite | `historial.db` (se crea al iniciar) |

## Requisitos

- Python 3.9 o superior
- Conexión a internet (three.js se carga desde el CDN de jsDelivr)
- (Opcional) [ngrok](https://ngrok.com/) para exponer la app públicamente

## Instalación y ejecución

```bash
pip install -r requirements.txt
uvicorn main:app --host 0.0.0.0 --port 8000
```

Abrir `http://127.0.0.1:8000`. Para compartirla por internet, en otra terminal:

```bash
ngrok http 8000
```

El panel de inspección de tráfico queda en `http://127.0.0.1:4040`.

## Uso

1. Ingrese geometría (D, L, e), f'c, cargas en cabeza (P, H, M0) y los 3 estratos de suelo
   (h, cu, φ, γ, kh).
2. Pulse **Calcular y guardar**. Se muestran Qs, Qp, Qu, Qadm, FS, y_max y M_max.
3. En el visor 3D: arrastre para rotar, rueda para acercar, y pase el cursor sobre el pilote para
   leer z, y(z), M(z) y V(z). El deslizador (1x–200x) amplifica la deformada.
4. El historial permite filtrar por nombre o FS mínimo, recargar un cálculo o eliminarlo.

## API REST

| Método | Ruta | Descripción |
|---|---|---|
| POST | `/api/calcular` | Calcula y guarda en SQLite |
| GET | `/api/historial` | Lista los cálculos guardados |
| DELETE | `/api/historial/{id}` | Elimina un cálculo |

Documentación interactiva automática en `/docs`.

## Metodología

**Sección:** A = πD²/4, p = πD, I = πD⁴/64, Ec = 4700·√f'c · 1000 kN/m².

**Capacidad axial (método estático):**
Qs = Σ (α·cu + σ'v·Ks·tan δ)·p·ΔLi ; Qp = (9·cu + σ'v,punta·Nq)·Ap ;
Qu = Qs + Qp ; Qadm = Qu / 2.5 ; FS = Qu / P.
Se usa α tipo API, Ks = 1 − sen φ, δ = 0.75φ y Nq = e^(π tan φ)·tan²(45° + φ/2).

**Respuesta lateral:** EI·d⁴y/dz⁴ + kh(z)·D·y = 0, discretizada por diferencias finitas en 120 nodos.
Condiciones de borde: cabeza (V = H, M = M0) y punta libre (V = 0, M = 0). kh = 0 en el tramo libre.
M = EI·y″ y V = dM/dz. El sistema se resuelve por eliminación de Gauss con pivoteo (Python puro).

**Verificación:** con los valores por defecto, la suma de reacciones del suelo (≈ 65.2 kN) coincide
con la carga lateral H = 65 kN.

## Supuestos y limitaciones

- γ se toma como peso unitario efectivo (sin nivel freático).
- Suelo lineal-elástico con kh constante por estrato (no se usan curvas p–y).
- Topes: qp ≤ 10 000 kPa y fricción friccionante ≤ 100 kPa.
- Si la suma de espesores no coincide con L, el último estrato se extiende o se trunca.
- No incluye asentamientos, efectos P–Δ ni diseño del refuerzo.

## Estructura

```
pilote_app/
├── main.py
├── geotecnia.py
├── index.html
├── estilos.css
├── app.js
├── requirements.txt
├── README.md
└── .gitignore
```
