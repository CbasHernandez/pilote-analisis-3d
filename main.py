"""
main.py - Servidor FastAPI (capa 2) + SQLite (capa 3) + archivos estáticos (capa 1).
Ejecutar:  uvicorn main:app --host 0.0.0.0 --port 8000
"""
import json
import sqlite3
from contextlib import asynccontextmanager
from datetime import datetime
from pathlib import Path
from typing import List, Literal

from fastapi import FastAPI, HTTPException
from fastapi.responses import FileResponse
from pydantic import BaseModel, Field

import geotecnia

BASE_DIR = Path(__file__).resolve().parent
DB_PATH = BASE_DIR / "historial.db"


def conectar():
    con = sqlite3.connect(DB_PATH)
    con.row_factory = sqlite3.Row
    return con


def iniciar_db():
    with conectar() as con:
        con.execute(
            """CREATE TABLE IF NOT EXISTS historial (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                nombre TEXT NOT NULL,
                fecha TEXT NOT NULL,
                fs REAL NOT NULL,
                y_max_mm REAL NOT NULL,
                m_max REAL NOT NULL,
                entradas TEXT NOT NULL,
                resultado TEXT NOT NULL
            )"""
        )


@asynccontextmanager
async def ciclo_vida(app: FastAPI):
    iniciar_db()
    yield


app = FastAPI(title="Pilote individual - análisis geotécnico y estructural", lifespan=ciclo_vida)


class Estrato(BaseModel):
    h: float = Field(gt=0, le=200, description="Espesor (m)")
    cu: float = Field(ge=0, le=1000, description="Cohesión no drenada (kPa)")
    phi: float = Field(ge=0, le=45, description="Ángulo de fricción (°)")
    gamma: float = Field(gt=0, le=30, description="Peso unitario (kN/m³)")
    kh: float = Field(gt=0, le=1_000_000, description="Módulo de balasto horizontal (kN/m³)")


class EntradaCalculo(BaseModel):
    nombre: str = Field(default="Pilote P-01", min_length=1, max_length=80)
    D: float = Field(default=0.60, ge=0.2, le=3.0)
    L: float = Field(default=15.0, ge=1.0, le=80.0)
    e: float = Field(default=0.50, ge=0.0, le=20.0)
    fc: Literal[21, 28, 35, 42] = 28
    P: float = Field(default=850.0, gt=0)
    H: float = Field(default=65.0, ge=0)
    M0: float = Field(default=20.0)
    estratos: List[Estrato] = Field(min_length=3, max_length=3)


@app.post("/api/calcular")
def calcular(entrada: EntradaCalculo):
    datos = entrada.model_dump()
    try:
        resultado = geotecnia.calcular(datos)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))
    fecha = datetime.now().isoformat(timespec="seconds")
    with conectar() as con:
        cur = con.execute(
            "INSERT INTO historial (nombre, fecha, fs, y_max_mm, m_max, entradas, resultado) "
            "VALUES (?, ?, ?, ?, ?, ?, ?)",
            (
                datos["nombre"], fecha, resultado["axial"]["FS"],
                resultado["lateral"]["y_max_mm"], resultado["lateral"]["M_max"],
                json.dumps(datos), json.dumps(resultado),
            ),
        )
        nuevo_id = cur.lastrowid
    return {"id": nuevo_id, "fecha": fecha, "entradas": datos, "resultado": resultado}


@app.get("/api/historial")
def historial():
    with conectar() as con:
        filas = con.execute("SELECT * FROM historial ORDER BY id DESC").fetchall()
    return [
        {
            "id": f["id"], "nombre": f["nombre"], "fecha": f["fecha"], "fs": f["fs"],
            "y_max_mm": f["y_max_mm"], "m_max": f["m_max"],
            "entradas": json.loads(f["entradas"]), "resultado": json.loads(f["resultado"]),
        }
        for f in filas
    ]


@app.delete("/api/historial/{item_id}")
def eliminar(item_id: int):
    with conectar() as con:
        cur = con.execute("DELETE FROM historial WHERE id = ?", (item_id,))
    if cur.rowcount == 0:
        raise HTTPException(status_code=404, detail="Registro no encontrado")
    return {"eliminado": item_id}


# ---- Archivos estáticos desde la raíz (un solo túnel de Ngrok)
@app.get("/", include_in_schema=False)
def raiz():
    return FileResponse(BASE_DIR / "index.html", media_type="text/html")


@app.get("/estilos.css", include_in_schema=False)
def estilos():
    return FileResponse(BASE_DIR / "estilos.css", media_type="text/css")


@app.get("/app.js", include_in_schema=False)
def script():
    return FileResponse(BASE_DIR / "app.js", media_type="application/javascript")


if __name__ == "__main__":
    import uvicorn
    uvicorn.run("main:app", host="0.0.0.0", port=8000)
