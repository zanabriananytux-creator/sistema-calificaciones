# -*- coding: utf-8 -*-
"""
importar_json.py - Importa un archivo .json con tus registros a la base de datos
--------------------------------------------------------------------------------
Uso:
    python importar_json.py ruta/a/tu/archivo.json

El archivo .json debe tener la estructura:
    {
      "materias": [...],
      "alumnos": [...],
      "asistencias": {...},
      "calificaciones": {...},
      "nombresUnidades": {...}
    }
(Es exactamente la estructura que genera la herramienta exportar_registros.html
o el comando de consola que descarga respaldo_tennm.json)
"""

import json
import os
import sys
import sqlite3
from datetime import datetime

BASE_DIR = os.path.dirname(os.path.abspath(__file__))
DATABASE = os.path.join(BASE_DIR, "basedatos.db")


def normalizar_datos(datos):
    """Asegura que existan todas las claves y que la estructura sea válida."""
    if not isinstance(datos, dict):
        raise ValueError("El archivo JSON no contiene un objeto válido")

    if not datos.get("materias") and not datos.get("alumnos"):
        raise ValueError("No se encontraron materias ni alumnos en el archivo JSON")

    if "materias" not in datos: datos["materias"] = []
    if "alumnos" not in datos: datos["alumnos"] = []
    if "asistencias" not in datos: datos["asistencias"] = {}
    if "calificaciones" not in datos: datos["calificaciones"] = {}
    if "nombresUnidades" not in datos: datos["nombresUnidades"] = {}

    # Migrar estructura antigua de asistencias si es necesario
    if isinstance(datos.get("asistencias"), dict):
        for mid, matData in datos["asistencias"].items():
            if isinstance(matData, dict) and not matData.get("__porUnidad"):
                nueva = {"__porUnidad": True, "1": {}}
                for aid, fechas in matData.items():
                    if aid != "__porUnidad" and isinstance(fechas, dict):
                        nueva["1"][aid] = fechas
                datos["asistencias"][mid] = nueva

    return datos


def guardar_en_base_de_datos(datos):
    """Guarda los datos en SQLite (misma lógica que pagina.py)."""
    conn = sqlite3.connect(DATABASE)
    cursor = conn.cursor()

    # Crear tablas si no existen
    cursor.executescript("""
        CREATE TABLE IF NOT EXISTS materias (
            id TEXT PRIMARY KEY, nombre TEXT NOT NULL, creditos INTEGER,
            clave TEXT, docente TEXT, unidades INTEGER, fecha TEXT
        );
        CREATE TABLE IF NOT EXISTS alumnos (
            id TEXT PRIMARY KEY, materia_id TEXT, matricula INTEGER,
            nombre TEXT, semestre TEXT, fecha TEXT
        );
        CREATE TABLE IF NOT EXISTS asistencias (
            id INTEGER PRIMARY KEY AUTOINCREMENT, materia_id TEXT,
            unidad INTEGER, alumno_id TEXT, fecha TEXT, asistio INTEGER DEFAULT 0,
            UNIQUE(materia_id, unidad, alumno_id, fecha)
        );
        CREATE TABLE IF NOT EXISTS calificaciones (
            id INTEGER PRIMARY KEY AUTOINCREMENT, materia_id TEXT,
            unidad INTEGER, num_actividades INTEGER DEFAULT 5,
            alumno_id TEXT, notas_json TEXT,
            UNIQUE(materia_id, unidad, alumno_id)
        );
        CREATE TABLE IF NOT EXISTS nombres_unidades (
            id INTEGER PRIMARY KEY AUTOINCREMENT, materia_id TEXT,
            unidad INTEGER, nombre TEXT, UNIQUE(materia_id, unidad)
        );
        CREATE TABLE IF NOT EXISTS respaldo_json (
            id INTEGER PRIMARY KEY CHECK (id = 1), datos TEXT, actualizado TEXT
        );
    """)

    # Limpiar datos existentes (sincronización completa)
    for tabla in ["materias", "alumnos", "asistencias", "calificaciones", "nombres_unidades"]:
        cursor.execute(f"DELETE FROM {tabla}")

    materias = datos["materias"]
    alumnos = datos["alumnos"]
    asistencias = datos["asistencias"]
    calificaciones = datos["calificaciones"]
    nombres_unidades = datos["nombresUnidades"]

    # Insertar materias
    for m in materias:
        cursor.execute(
            "INSERT OR REPLACE INTO materias (id, nombre, creditos, clave, docente, unidades, fecha) VALUES (?,?,?,?,?,?,?)",
            (m.get("id"), m.get("nombre"), m.get("creditos"), m.get("clave"),
             m.get("docente"), m.get("unidades"), m.get("fecha"))
        )

    # Insertar alumnos
    for a in alumnos:
        cursor.execute(
            "INSERT OR REPLACE INTO alumnos (id, materia_id, matricula, nombre, semestre, fecha) VALUES (?,?,?,?,?,?)",
            (a.get("id"), a.get("materiaId"), a.get("matricula"), a.get("nombre"),
             a.get("semestre"), a.get("fecha"))
        )

    # Insertar asistencias
    for mid, matData in asistencias.items():
        if not isinstance(matData, dict):
            continue
        for u, unidadData in matData.items():
            if u == "__porUnidad" or not isinstance(unidadData, dict):
                continue
            for aid, fechas in unidadData.items():
                if not isinstance(fechas, dict):
                    continue
                for fecha, asistio in fechas.items():
                    cursor.execute(
                        "INSERT OR IGNORE INTO asistencias (materia_id, unidad, alumno_id, fecha, asistio) VALUES (?,?,?,?,?)",
                        (mid, int(u), aid, fecha, 1 if asistio else 0)
                    )

    # Insertar calificaciones
    for mid, matData in calificaciones.items():
        if not isinstance(matData, dict):
            continue
        for u, unidadData in matData.items():
            if not isinstance(unidadData, dict):
                continue
            num_act = unidadData.get("numActividades", 5)
            for aid, notas in unidadData.get("alumnos", {}).items():
                cursor.execute(
                    "INSERT OR REPLACE INTO calificaciones (materia_id, unidad, num_actividades, alumno_id, notas_json) VALUES (?,?,?,?,?)",
                    (mid, int(u), num_act, aid, json.dumps(notas if isinstance(notas, list) else []))
                )

    # Insertar nombres de unidades
    for mid, matData in nombres_unidades.items():
        if not isinstance(matData, dict):
            continue
        for u, nombre in matData.items():
            cursor.execute(
                "INSERT OR REPLACE INTO nombres_unidades (materia_id, unidad, nombre) VALUES (?,?,?)",
                (mid, int(u), nombre)
            )

    # Guardar respaldo JSON completo
    cursor.execute(
        "INSERT OR REPLACE INTO respaldo_json (id, datos, actualizado) VALUES (1, ?, ?)",
        (json.dumps(datos, ensure_ascii=False), datetime.now().isoformat())
    )

    conn.commit()
    conn.close()
    return len(materias), len(alumnos)


def main():
    if len(sys.argv) < 2:
        print("Uso: python importar_json.py ruta/a/tu/archivo.json")
        print("\nEjemplo: python importar_json.py C:/Users/TuUsuario/Desktop/respaldo_tennm.json")
        sys.exit(1)

    ruta_json = sys.argv[1]

    if not os.path.exists(ruta_json):
        print(f"❌ Error: No se encontró el archivo: {ruta_json}")
        sys.exit(1)

    print(f"📂 Leyendo archivo: {ruta_json}")

    try:
        with open(ruta_json, "r", encoding="utf-8") as f:
            datos = json.load(f)
    except json.JSONDecodeError as e:
        print(f"❌ Error: El archivo no es un JSON válido. Línea {e.lineno}: {e.msg}")
        sys.exit(1)
    except Exception as e:
        print(f"❌ Error al leer el archivo: {e}")
        sys.exit(1)

    try:
        datos = normalizar_datos(datos)
    except ValueError as e:
        print(f"❌ Error en los datos: {e}")
        print("\nEl archivo debe contener las claves: materias, alumnos, asistencias, calificaciones, nombresUnidades")
        sys.exit(1)

    print(f"✅ Archivo válido. Contenido:")
    print(f"   • Materias: {len(datos['materias'])}")
    print(f"   • Alumnos: {len(datos['alumnos'])}")
    print(f"   • Asistencias: {len(datos['asistencias'])} materias con registro")
    print(f"   • Calificaciones: {len(datos['calificaciones'])} materias con registro")

    # Confirmar antes de importar
    if os.path.exists(DATABASE):
        print("\n⚠️  Ya existe una base de datos. Los registros actuales serán REEMPLAZADOS por los del JSON.")
        respuesta = input("¿Continuar? (s/n): ").strip().lower()
        if respuesta not in ["s", "si", "sí", "y", "yes"]:
            print("Operación cancelada.")
            sys.exit(0)

    try:
        num_materias, num_alumnos = guardar_en_base_de_datos(datos)
        print(f"\n✅ ¡Importación completada con éxito!")
        print(f"   • {num_materias} materias guardadas")
        print(f"   • {num_alumnos} alumnos guardados")
        print(f"   • Base de datos: {DATABASE}")
        print(f"\n🚀 Ahora ejecuta: python pagina.py y abre http://127.0.0.1:5000")
        print("   Tus registros aparecerán al iniciar sesión.")
    except Exception as e:
        print(f"❌ Error al guardar en la base de datos: {e}")
        sys.exit(1)


if __name__ == "__main__":
    main()
