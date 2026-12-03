# -*- coding: utf-8 -*-
import json
import os
import re

import hashlib
import unicodedata
from datetime import datetime
from functools import wraps

from flask import Flask, render_template, request, jsonify, g, session
import libsql

app = Flask(__name__)
app.config["JSON_AS_ASCII"] = False
# Clave de sesión: en producción defínela mediante la variable de entorno SECRET_KEY.
app.secret_key = os.environ.get("SECRET_KEY", "tecnm-teposcolula-clave-local-cambiar-en-produccion")


# ======================= BASE DE DATOS (TURSO) =======================
def get_db():
    if "db" not in g:
        # Conectamos a Turso usando las variables que configuraste en UGA HOST
        g.db = libsql.connect(
            database=os.environ.get("TURSO_DATABASE_URL"),
            auth_token=os.environ.get("TURSO_AUTH_TOKEN")
        )
        g.db.row_factory = libsql.Row
    return g.db


@app.teardown_appcontext
def close_db(e):
    db = g.pop("db", None)
    if db is not None:
        db.close()


def hash_password(pwd):
    return hashlib.sha256(pwd.encode()).hexdigest()


# ======================= DECORADORES DE SESIÓN =======================
def login_required(f):
    @wraps(f)
    def wrap(*args, **kwargs):
        if not session.get("user_id"):
            return jsonify({"exito": False, "error": "Debes iniciar sesión primero"}), 401
        return f(*args, **kwargs)
    return wrap


def admin_required(f):
    @wraps(f)
    def wrap(*args, **kwargs):
        if not session.get("user_id"):
            return jsonify({"exito": False, "error": "Debes iniciar sesión primero"}), 401
        if session.get("rol") != "admin":
            return jsonify({"exito": False,
                            "error": "Solo el administrador puede realizar esta acción"}), 403
        return f(*args, **kwargs)
    return wrap


# ======================= LOGIN / SESIÓN =======================
@app.route("/api/login", methods=["POST"])
def login():
    d = request.get_json(force=True)
    u = d.get("usuario", "").strip()
    p = d.get("contrasena", "")
    if not u or not p:
        return jsonify({"exito": False, "error": "Completa todos los campos"}), 400
    db = get_db()
    user = db.execute(
        """SELECT id,usuario,rol,nombre,fotografia,correo,celular,carrera,semestre
           FROM usuarios WHERE usuario=? AND contrasena=?""",
        (u, hash_password(p))).fetchone()
    if not user:
        return jsonify({"exito": False, "error": "Usuario o contraseña incorrectos"}), 401
    session.clear()
    session["user_id"] = user["id"]
    session["usuario"] = user["usuario"]
    session["rol"] = user["rol"]
    return jsonify({"exito": True, "id": user["id"], "usuario": user["usuario"],
                    "rol": user["rol"], "nombre": user["nombre"],
                    "fotografia": user["fotografia"] or "",
                    "correo": user["correo"] or "",
                    "celular": user["celular"] or "",
                    "carrera": user["carrera"] or "",
                    "semestre": user["semestre"] or ""})


@app.route("/api/logout", methods=["POST", "GET"])
def logout():
    session.clear()
    return jsonify({"exito": True, "mensaje": "Sesión cerrada"})


@app.route("/api/me", methods=["GET"])
def yo():
    if not session.get("user_id"):
        return jsonify({"exito": False})
    db = get_db()
    row = db.execute(
        """SELECT id,usuario,rol,nombre,fotografia,correo,celular,carrera,semestre
           FROM usuarios WHERE id=?""", (session["user_id"],)).fetchone()
    if not row:
        session.clear()
        return jsonify({"exito": False})
    return jsonify({"exito": True, **dict(row)})


# ======================= USUARIOS / DOCENTES =======================
@app.route("/api/usuarios", methods=["GET"])
@admin_required
def listar_usuarios():
    db = get_db()
    us = [dict(r) for r in db.execute(
        """SELECT id,usuario,rol,nombre,fotografia,correo,celular,carrera,semestre
           FROM usuarios ORDER BY rol, nombre""").fetchall()]
    return jsonify({"exito": True, "usuarios": us})


EMAIL_RE = re.compile(r"^[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}$")


@app.route("/api/usuarios", methods=["POST"])
@admin_required
def agregar_docente():
    d = request.get_json(force=True)
    nombre = d.get("nombre", "").strip()
    correo = d.get("correo", "").strip().lower()
    celular = d.get("celular", "").strip()
    foto = d.get("fotografia", "").strip()
    contrasena = (d.get("contrasena") or "").strip() or "docente123"
    carrera = d.get("carrera", "").strip()
    semestre = d.get("semestre", "").strip()

    if not nombre:
        return jsonify({"exito": False, "error": "El nombre completo es obligatorio"}), 400
    if not correo or not EMAIL_RE.match(correo):
        return jsonify({"exito": False,
                        "error": "Ingresa un correo electrónico válido (ej. nombre@correo.com)"}), 400
    if not celular:
        return jsonify({"exito": False, "error": "El número de celular es obligatorio"}), 400
    if len(contrasena) < 4:
        return jsonify({"exito": False, "error": "La contraseña debe tener mínimo 4 caracteres"}), 400

    db = get_db()
    if db.execute("SELECT 1 FROM usuarios WHERE LOWER(correo)=?", (correo,)).fetchone():
        return jsonify({"exito": False,
                        "error": "Ese correo ya está registrado para otro usuario"}), 400

    usuario = (d.get("usuario", "").strip() or correo.split("@")[0]).lower()
    usuario = re.sub(r"[^a-z0-9_]", "", usuario) or "docente"

    base = usuario
    sufijo = 2
    while db.execute("SELECT 1 FROM usuarios WHERE usuario=?", (usuario,)).fetchone():
        usuario = f"{base}{sufijo}"
        sufijo += 1

    try:
        db.execute("""INSERT INTO usuarios
                      (usuario,contrasena,rol,nombre,fotografia,correo,celular,carrera,semestre)
                      VALUES (?,?,'docente',?,?,?,?,?,?)""",
                   (usuario, hash_password(contrasena), nombre, foto,
                    correo, celular, carrera, semestre))
        db.commit()
    except Exception as e:
        return jsonify({"exito": False, "error": f"Error al registrar: {str(e)}"}), 400

    mensaje = f"Docente '{nombre}' agregado. Usuario: {usuario}."
    if not d.get("contrasena"):
        mensaje += " Contraseña inicial: docente123 (puedes cambiarla después)."
    return jsonify({"exito": True, "mensaje": mensaje, "usuario": usuario})


@app.route("/api/usuarios/<int:uid>/contrasena", methods=["PUT"])
@admin_required
def cambiar_contrasena(uid):
    d = request.get_json(force=True)
    nueva = d.get("contrasena", "")
    if len(nueva) < 4:
        return jsonify({"exito": False, "error": "Mínimo 4 caracteres"}), 400
    db = get_db()
    db.execute("UPDATE usuarios SET contrasena=? WHERE id=?", (hash_password(nueva), uid))
    db.commit()
    return jsonify({"exito": True, "mensaje": "Contraseña actualizada"})


@app.route("/api/usuarios/<int:uid>/fotografia", methods=["PUT"])
@login_required
def actualizar_foto(uid):
    if session.get("rol") != "admin" and session.get("user_id") != uid:
        return jsonify({"exito": False, "error": "No autorizado"}), 403
    d = request.get_json(force=True)
    db = get_db()
    db.execute("UPDATE usuarios SET fotografia=? WHERE id=?",
               (d.get("fotografia", "").strip(), uid))
    db.commit()
    return jsonify({"exito": True, "mensaje": "Fotografía actualizada"})


@app.route("/api/usuarios/<int:uid>", methods=["DELETE"])
@admin_required
def eliminar_usuario(uid):
    if uid == 1:
        return jsonify({"exito": False, "error": "No se puede eliminar al admin principal"}), 403
    db = get_db()
    db.execute("DELETE FROM usuarios WHERE id=?", (uid,))
    db.commit()
    return jsonify({"exito": True, "mensaje": "Usuario eliminado"})


# ======================= DASHBOARD ADMIN =======================
_TITULOS = {"mids", "mtro", "mtra", "ing", "lic", "dr", "dra", "msc", "mc", "mti", "mcc",
            "m", "c", "ma", "mca", "mat", "arq", "prof", "profa", "ingeniero", "licenciado"}


def _tokens_nombre(nombre):
    txt = unicodedata.normalize("NFKD", nombre or "")
    txt = "".join(ch for ch in txt if not unicodedata.combining(ch)).lower()
    palabras = re.findall(r"[a-z0-9ñ]+", txt)
    return {p for p in palabras if p not in _TITULOS and len(p) > 1}


def _docente_de_materia(nombre_materia_docente, docentes):
    tm = _tokens_nombre(nombre_materia_docente)
    if not tm:
        return None
    mejor, mejor_n = None, 0
    for d in docentes:
        td = _tokens_nombre(d["nombre"])
        if td and td.issubset(tm) and len(td) > mejor_n:
            mejor, mejor_n = d, len(td)
    return mejor


@app.route("/api/dashboard/admin", methods=["GET"])
@admin_required
def dashboard_admin():
    db = get_db()
    total_docentes = db.execute("SELECT COUNT(*) FROM usuarios WHERE rol='docente'").fetchone()[0]
    r = db.execute("SELECT datos FROM respaldo_json WHERE id=1").fetchone()
    datos = json.loads(r["datos"]) if (r and r["datos"]) else {}
    materias = datos.get("materias", [])
    alumnos = datos.get("alumnos", [])

    matriculas = set()
    for a in alumnos:
        if a.get("matricula") is not None:
            matriculas.add(a.get("matricula"))
    total_alumnos = len(matriculas) if matriculas else len(alumnos)

    docentes_rows = db.execute(
        """SELECT id,usuario,nombre,fotografia,correo,celular,carrera,semestre
           FROM usuarios WHERE rol='docente' ORDER BY nombre""").fetchall()

    mats_por_docente = {d["id"]: [] for d in docentes_rows}
    materias_resumen = []
    for m in materias:
        dueno = _docente_de_materia(m.get("docente"), docentes_rows)
        if dueno:
            mats_por_docente[dueno["id"]].append(m)
        materias_resumen.append({
            "id": m.get("id"), "nombre": m.get("nombre"), "clave": m.get("clave"),
            "docente": m.get("docente") or "",
            "docente_usuario": dueno["usuario"] if dueno else None,
            "unidades": m.get("unidades"),
            "total_alumnos": len([a for a in alumnos if a.get("materiaId") == m.get("id")])})

    docentes = []
    for d in docentes_rows:
        mats_doc = mats_por_docente[d["id"]]
        ids_mats = {m.get("id") for m in mats_doc}
        alumnos_doc = [a for a in alumnos if a.get("materiaId") in ids_mats]
        docentes.append({
            "id": d["id"], "usuario": d["usuario"], "nombre": d["nombre"] or "",
            "fotografia": d["fotografia"] or "",
            "correo": d["correo"] or "", "celular": d["celular"] or "",
            "carrera": d["carrera"] or "", "semestre": d["semestre"] or "",
            "total_materias": len(mats_doc), "total_alumnos": len(alumnos_doc),
            "materias": [{
                "id": m.get("id"), "nombre": m.get("nombre"), "clave": m.get("clave"),
                "unidades": m.get("unidades"),
                "carrera": d["carrera"] or "", "semestre": d["semestre"] or "",
                "total_alumnos": len([a for a in alumnos if a.get("materiaId") == m.get("id")])
            } for m in mats_doc]
        })
    return jsonify({"exito": True, "total_docentes": total_docentes,
                    "total_alumnos": total_alumnos, "docentes": docentes,
                    "materias_resumen": materias_resumen})


# ======================= DATOS =======================
@app.route("/api/datos", methods=["GET"])
@login_required
def obtener_datos():
    db = get_db()
    r = db.execute("SELECT datos FROM respaldo_json WHERE id=1").fetchone()
    if r and r["datos"]:
        return jsonify({"exito": True, "datos": json.loads(r["datos"])})
    materias = [dict(x) for x in db.execute("SELECT * FROM materias").fetchall()]
    alumnos = []
    for x in db.execute("SELECT * FROM alumnos").fetchall():
        row = dict(x)
        if "materia_id" in row and "materiaId" not in row:
            row["materiaId"] = row.pop("materia_id")
        alumnos.append(row)
    asistencias = {}
    for x in db.execute("SELECT * FROM asistencias").fetchall():
        mid, u, aid, f, a = x["materia_id"], str(x["unidad"]), x["alumno_id"], x["fecha"], bool(x["asistio"])
        asistencias.setdefault(mid, {"__porUnidad": True}).setdefault(u, {}).setdefault(aid, {})[f] = a
    calificaciones = {}
    for x in db.execute("SELECT * FROM calificaciones").fetchall():
        mid, u = x["materia_id"], str(x["unidad"])
        calificaciones.setdefault(mid, {}).setdefault(u, {"numActividades": x["num_actividades"], "alumnos": {}})
        try:
            notas = json.loads(x["notas_json"]) if x["notas_json"] else []
        except Exception:
            notas = []
        calificaciones[mid][u]["alumnos"][x["alumno_id"]] = notas
    nombres_unidades = {}
    for x in db.execute("SELECT * FROM nombres_unidades").fetchall():
        nombres_unidades.setdefault(x["materia_id"], {})[str(x["unidad"])] = x["nombre"]
    return jsonify({"exito": True, "datos": {
        "materias": materias, "alumnos": alumnos,
        "asistencias": asistencias, "calificaciones": calificaciones,
        "nombresUnidades": nombres_unidades}})


@app.route("/api/datos", methods=["POST"])
@login_required
def guardar_datos():
    db = get_db()
    try:
        datos = request.get_json(force=True).get("datos", {})
        materias = datos.get("materias", [])
        alumnos = datos.get("alumnos", [])
        asistencias = datos.get("asistencias", {})
        calificaciones = datos.get("calificaciones", {})
        nombres_unidades = datos.get("nombresUnidades", {})
        for t in ["materias", "alumnos", "asistencias", "calificaciones", "nombres_unidades"]:
            db.execute(f"DELETE FROM {t}")
        for m in materias:
            db.execute("INSERT OR REPLACE INTO materias VALUES (?,?,?,?,?,?,?)",
                       (m.get("id"), m.get("nombre"), m.get("creditos"), m.get("clave"),
                        m.get("docente"), m.get("unidades"), m.get("fecha")))
        for a in alumnos:
            db.execute("INSERT OR REPLACE INTO alumnos VALUES (?,?,?,?,?,?)",
                       (a.get("id"), a.get("materiaId"), a.get("matricula"),
                        a.get("nombre"), a.get("semestre"), a.get("fecha")))
        for mid, md in asistencias.items():
            if not isinstance(md, dict):
                continue
            for u, ud in md.items():
                if u == "__porUnidad" or not isinstance(ud, dict):
                    continue
                for aid, fechas in ud.items():
                    if not isinstance(fechas, dict):
                        continue
                    for f, a in fechas.items():
                        db.execute("""INSERT OR IGNORE INTO asistencias
                            (materia_id,unidad,alumno_id,fecha,asistio) VALUES (?,?,?,?,?)""",
                                   (mid, int(u), aid, f, 1 if a else 0))
        for mid, md in calificaciones.items():
            if not isinstance(md, dict):
                continue
            for u, ud in md.items():
                if not isinstance(ud, dict):
                    continue
                na = ud.get("numActividades", 5)
                for aid, notas in ud.get("alumnos", {}).items():
                    db.execute("""INSERT OR REPLACE INTO calificaciones
                        (materia_id,unidad,num_actividades,alumno_id,notas_json) VALUES (?,?,?,?,?)""",
                               (mid, int(u), na, aid, json.dumps(notas if isinstance(notas, list) else [])))
        for mid, md in nombres_unidades.items():
            if not isinstance(md, dict):
                continue
            for u, n in md.items():
                db.execute("""INSERT OR REPLACE INTO nombres_unidades
                    (materia_id,unidad,nombre) VALUES (?,?,?)""", (mid, int(u), n))
        db.execute("""INSERT OR REPLACE INTO respaldo_json (id,datos,actualizado) VALUES (1,?,?)""",
                   (json.dumps(datos, ensure_ascii=False), datetime.now().isoformat()))
        db.commit()
        return jsonify({"exito": True, "mensaje": "Datos guardados"})
    except Exception as e:
        db.rollback()
        return jsonify({"exito": False, "error": str(e)}), 500


@app.route("/api/respaldo", methods=["GET"])
@admin_required
def descargar_respaldo():
    db = get_db()
    r = db.execute("SELECT datos, actualizado FROM respaldo_json WHERE id=1").fetchone()
    if r and r["datos"]:
        return jsonify({"exito": True, "actualizado": r["actualizado"], "datos": json.loads(r["datos"])})
    return jsonify({"exito": False, "mensaje": "Sin respaldo"})


# ======================= PÁGINA PRINCIPAL =======================
@app.route("/")
def index():
    return render_template("index.html")


@app.route("/favicon.ico")
def favicon():
    return app.send_static_file("imagenes/logo_tecnm.png")

# Nota: Se ha eliminado el bloque if __name__ == "__main__": de aquí abajo
# porque UGA HOST (y cualquier PaaS) se encarga de levantar el servidor.