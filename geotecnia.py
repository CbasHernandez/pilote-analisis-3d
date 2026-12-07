"""
geotecnia.py
Módulo de cálculo (Python puro) para un pilote individual de concreto reforzado
en suelo estratificado:
  1. Capacidad portante axial (método estático por estratos).
  2. Respuesta lateral: viga sobre fundación elástica de Winkler, diferencias
     finitas con N = 120 nodos.

Convenciones
  - z se mide desde la CABEZA del pilote hacia abajo (m). El terreno está en z = e.
  - y(z) positiva en el sentido de la carga lateral H.
  - M = EI·y'' ;  V = dM/dz  (V(0) = H, M(0) = M0).
  - Unidades: kN, m, kPa, grados.
  - gamma se toma como peso unitario efectivo (no se considera nivel freático).
"""
import math

N_NODOS = 120
FS_ADMISIBLE = 2.5
QP_MAX_KPA = 10000.0     # tope de resistencia unitaria en punta
FS_UNIT_FRIC_MAX = 100.0  # tope de fricción unitaria friccionante (kPa)


# ---------------------------------------------------------------- propiedades
def propiedades_seccion(D, fc):
    A = math.pi * D ** 2 / 4.0
    p = math.pi * D
    I = math.pi * D ** 4 / 64.0
    Ec = 4700.0 * math.sqrt(fc) * 1000.0  # kN/m²
    return {"A": A, "p": p, "I": I, "Ec": Ec, "EI": Ec * I}


def estratos_efectivos(estratos, L):
    """Ajusta espesores al largo enterrado L: el último estrato se extiende o
    se trunca para completar exactamente L; los anteriores se truncan si exceden."""
    resultado, acumulado = [], 0.0
    n = len(estratos)
    for i, s in enumerate(estratos):
        restante = max(L - acumulado, 0.0)
        h_ef = restante if i == n - 1 else min(s["h"], restante)
        resultado.append({
            "h": s["h"], "h_ef": h_ef, "cu": s["cu"], "phi": s["phi"],
            "gamma": s["gamma"], "kh": s["kh"],
        })
        acumulado += h_ef
    return resultado


# ------------------------------------------------------------- capacidad axial
def _alpha(cu, sigma_v):
    """Factor de adhesión tipo API: alpha = 0.5·psi^-0.5 (psi<=1) ó 0.5·psi^-0.25."""
    psi = cu / sigma_v if sigma_v > 0 else 1.0
    a = 0.5 * psi ** -0.5 if psi <= 1.0 else 0.5 * psi ** -0.25
    return min(a, 1.0)


def _nq(phi_deg):
    if phi_deg <= 0:
        return 1.0
    phi = math.radians(phi_deg)
    return math.exp(math.pi * math.tan(phi)) * math.tan(math.radians(45.0 + phi_deg / 2.0)) ** 2


def capacidad_axial(D, P, estratos_ef, sec):
    p, Ap = sec["p"], sec["A"]
    sigma_top = 0.0
    Qs = 0.0
    detalle = []
    ultimo = None
    for i, s in enumerate(estratos_ef):
        dL = s["h_ef"]
        if dL <= 1e-9:
            continue
        sigma_mid = sigma_top + s["gamma"] * dL / 2.0
        phi = math.radians(s["phi"])
        alpha = _alpha(s["cu"], sigma_mid) if s["cu"] > 0 else 0.0
        f_coh = alpha * s["cu"]
        Ks = 1.0 - math.sin(phi)            # pilote excavado ~ K0
        delta = 0.75 * phi                  # fricción pilote-suelo
        f_fric = min(sigma_mid * Ks * math.tan(delta), FS_UNIT_FRIC_MAX) if s["phi"] > 0 else 0.0
        f = f_coh + f_fric
        Qs_i = f * p * dL
        Qs += Qs_i
        sigma_top += s["gamma"] * dL
        ultimo = s
        detalle.append({
            "estrato": i + 1, "dL": round(dL, 3), "sigma_v_medio": round(sigma_mid, 2),
            "alpha": round(alpha, 3), "Ks": round(Ks, 3), "f_unit": round(f, 2),
            "Qs_i": round(Qs_i, 2),
        })
    sigma_punta = sigma_top
    Nq = _nq(ultimo["phi"])
    qp = min(9.0 * ultimo["cu"] + sigma_punta * Nq, QP_MAX_KPA)
    Qp = qp * Ap
    Qu = Qs + Qp
    return {
        "Qs": Qs, "Qp": Qp, "Qu": Qu, "Qadm": Qu / FS_ADMISIBLE, "FS": Qu / P,
        "sigma_v_punta": sigma_punta, "Nq": Nq, "qp": qp, "detalle": detalle,
    }


# ------------------------------------------------------------- respuesta lateral
def _resolver(A, b):
    """Eliminación de Gauss con pivoteo parcial (sistema denso N×N)."""
    n = len(b)
    for k in range(n):
        piv = max(range(k, n), key=lambda r: abs(A[r][k]))
        if abs(A[piv][k]) < 1e-12:
            raise ValueError("Sistema lateral singular: revise los módulos kh.")
        if piv != k:
            A[k], A[piv] = A[piv], A[k]
            b[k], b[piv] = b[piv], b[k]
        fila_k = A[k]
        for r in range(k + 1, n):
            fila_r = A[r]
            if fila_r[k] == 0.0:
                continue
            f = fila_r[k] / fila_k[k]
            for j in range(k, n):
                fila_r[j] -= f * fila_k[j]
            b[r] -= f * b[k]
    x = [0.0] * n
    for i in range(n - 1, -1, -1):
        s = b[i] - sum(A[i][j] * x[j] for j in range(i + 1, n))
        x[i] = s / A[i][i]
    return x


def respuesta_lateral(D, e, L, H, M0, estratos_ef, sec, n=N_NODOS):
    EI = sec["EI"]
    Ltot = e + L
    h = Ltot / (n - 1)
    c = EI / h ** 4
    z = [i * h for i in range(n)]

    def kD(zi):
        if zi < e - 1e-9:
            return 0.0
        d, acum = zi - e, 0.0
        for s in estratos_ef:
            acum += s["h_ef"]
            if d <= acum + 1e-9:
                return s["kh"] * D
        return estratos_ef[-1]["kh"] * D

    A = [[0.0] * n for _ in range(n)]
    b = [0.0] * n
    for i in range(n):
        k = kD(z[i])
        if i == 0:       # cabeza: y''=M0/EI, y'''=H/EI (nodos fantasma eliminados)
            A[0][0], A[0][1], A[0][2] = 2 * c + k, -4 * c, 2 * c
            b[0] = 2.0 * M0 / h ** 2 + 2.0 * H / h
        elif i == 1:
            A[1][0], A[1][1], A[1][2], A[1][3] = -2 * c, 5 * c + k, -4 * c, c
            b[1] = -M0 / h ** 2
        elif i == n - 2:  # punta libre: y''=0, y'''=0
            A[i][i - 2], A[i][i - 1], A[i][i], A[i][i + 1] = c, -4 * c, 5 * c + k, -2 * c
        elif i == n - 1:
            A[i][i - 2], A[i][i - 1], A[i][i] = 2 * c, -4 * c, 2 * c + k
        else:
            A[i][i - 2], A[i][i - 1], A[i][i] = c, -4 * c, 6 * c + k
            A[i][i + 1], A[i][i + 2] = -4 * c, c

    y = _resolver(A, b)

    M = [0.0] * n
    for i in range(1, n - 1):
        M[i] = EI * (y[i - 1] - 2 * y[i] + y[i + 1]) / h ** 2
    M[0], M[-1] = M0, 0.0
    V = [0.0] * n
    for i in range(1, n - 1):
        V[i] = (M[i + 1] - M[i - 1]) / (2 * h)
    V[0], V[-1] = H, 0.0

    y_mm = [v * 1000.0 for v in y]
    i_m = max(range(n), key=lambda i: abs(M[i]))
    return {
        "z": [round(v, 4) for v in z],
        "y_mm": [round(v, 5) for v in y_mm],
        "M": [round(v, 4) for v in M],
        "V": [round(v, 4) for v in V],
        "y_max_mm": round(max(abs(v) for v in y_mm), 4),
        "M_max": round(abs(M[i_m]), 3),
        "z_M_max": round(z[i_m], 3),
        "y_cabeza_mm": round(y_mm[0], 4),
    }


# ------------------------------------------------------------------- principal
def calcular(datos):
    D, L, e, fc = datos["D"], datos["L"], datos["e"], datos["fc"]
    P, H, M0 = datos["P"], datos["H"], datos["M0"]
    if len(datos["estratos"]) != 3:
        raise ValueError("Se requieren exactamente 3 estratos.")
    sec = propiedades_seccion(D, fc)
    est = estratos_efectivos(datos["estratos"], L)
    ax = capacidad_axial(D, P, est, sec)
    lat = respuesta_lateral(D, e, L, H, M0, est, sec)
    return {
        "propiedades": {k: round(v, 6) for k, v in sec.items()},
        "axial": {
            k: (round(v, 3) if isinstance(v, float) else v) for k, v in ax.items()
        },
        "lateral": lat,
        "estratos": est,
    }
