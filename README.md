# Sistema de Gestión Escolar — TecNM Campus Teposcolula

Sistema web Flask + SQLite para administrar docentes, materias, alumnos,
asistencias y calificaciones. Existen dos roles: **Administrador** y **Docente**.

## Requisitos

- Python 3.10+
- Instalar dependencias:

```bash
pip install -r requirements.txt
```

## Ejecutar

```bash
python pagina.py
```

Abre: <http://127.0.0.1:5000>

### Usuarios por defecto

| Usuario  | Contraseña  | Rol       |
|----------|-------------|-----------|
| `admin`  | `admin123`  | Administrador |
| `docente`| `docente123`| Docente  |
| `tecnm`  | `tecnm2024` | Administrador |

## Funcionamiento de roles

### Administrador
- Único que puede **agregar docentes** desde *Gestión de Docentes* con los datos:
  **nombre completo, correo electrónico, celular y fotografía**.
  - El usuario de acceso se genera automáticamente con la parte del correo antes de `@`.
  - Contraseña inicial: `docente123` (o la que capture el administrador); luego se
    puede cambiar con el botón **Contraseña**.
- Puede **modificar calificaciones** en *Registro de Calificaciones* (al igual que el docente).
- Dashboard general, gestión de materias, alumnos, asistencia y respaldo JSON.
- Reportes con **vista previa en la página** y botón de descarga en **PDF o Excel**
  (alumnos, asistencia y calificaciones; con estado APROBADO / REPROBADO).
  El PDF se genera en **tamaño Carta, orientación horizontal**.

### Docente
- Registro de calificaciones y asistencia de sus materias; panel con detalle por alumno.
- Botón **Microsoft Teams** (menú lateral y encabezado del dashboard) que abre
  <https://teams.microsoft.com> en **otra pestaña** del navegador. Solo lo ve el docente.
- No puede dar de alta usuarios ni descargar respaldos (el backend rechaza esas acciones con 403).

## Dashboards

**Docente:** saludo y accesos rápidos (Teams, Calificaciones, Asistencia, Reportes), indicadores
(materias, alumnos, aprobados, reprobados, tasa de aprobación, asistencia), gráficas
(aprobados/reprobados, estado general, asistencia), tarjetas por materia (clic para ver el
detalle) y tabla de detalle por alumno. Filtros por materia y unidad.

**Administrador:** accesos rápidos (agregar docente, reportes, respaldo), indicadores globales
(docentes, alumnos inscritos, materias, aprobación, asistencia, alumnos en riesgo), gráficas
(alumnos por docente, estado académico global, % aprobación por materia), tabla de
aprovechamiento por materia y resumen/filtro por docente.

> Las materias se vinculan con el docente comparando el campo **Docente** de la materia con el
> nombre del usuario, ignorando acentos, mayúsculas y títulos (Ing., MIDS., Dr.…).
> Ej.: «MIDS. DANIEL GARCÍA ZANABRIA» ↔ usuario «Daniel Zanabria».

## Reportes en PDF (Carta · horizontal)

Encabezado con logo del TecNM, datos de la materia, tabla paginada con el encabezado repetido en
cada hoja, estado APROBADO/REPROBADO en color y pie con «Página X de Y». Los PDF de
calificaciones por unidad incluyen la unidad en el nombre del archivo.
Las librerías de PDF/gráficas/iconos se cargan desde CDN, por lo que se requiere conexión a internet.

## Regla de calificaciones (umbral 70)

En *Registro de Calificaciones*, al seleccionar **Materia** y **Unidad**:

- El **Total** de cada alumno es la **suma de las actividades A1 + A2 + … + An**.
- **Total ≥ 70** → **APROBADO** (verde).
- **Total < 70** → **REPROBADO** (rojo).

La misma regla se aplica en el panel del docente (aprobados / reprobados y gráficas).

## Estructura

```
sistema_escolar/
├── pagina.py                 # Backend Flask: API, SQLite, sesiones y permisos
├── templates/
│   └── index.html            # Interfaz principal (plantilla Jinja)
├── static/
│   ├── css/style.css         # Estilos
│   ├── js/app.js             # Lógica de la interfaz
│   └── imagenes/logo_tecnm.png
├── importar_json.py          # Importa un respaldo .json a la base de datos
├── exportar_registros.html   # Exporta registros desde el navegador original (localStorage)
├── requirements.txt
├── Procfile
└── .gitignore
```

## Importar respaldo JSON (migración)

```bash
python importar_json.py ruta/respaldo_tennm.json
```

El archivo debe contener `materias`, `alumnos`, `asistencias`, `calificaciones` y
`nombresUnidades` (estructura que genera la página de respaldo del sistema).

## Notas de despliegue

- En producción define una `SECRET_KEY` propia:
  `export SECRET_KEY="clave-larga-y-aleatoria"`
- El `Procfile` usa `web: python pagina.py`; en plataformas con WSGI se puede
  sustituir por `gunicorn pagina:application`.
- La base de datos `basedatos.db` se crea automáticamente al primer arranque y
  está ignorada en `.gitignore`.
