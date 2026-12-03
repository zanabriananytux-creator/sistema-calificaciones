/* app.js - Sistema de Gestión Escolar TecNM Teposcolula */

const DB_KEY = 'tennm_data';
let dbCache = null;
let sesionActual = null;
let sincronizando = false;
let formatoReporte = 'pdf';
const chartsDash = {};
let unidadAsistenciaActiva = 1, unidadCalifActiva = 1;
let adminDataCache = null;

function generarId(){ return Date.now().toString(36)+Math.random().toString(36).substr(2,5); }
function hoy(){ const d=new Date(); return d.getFullYear()+'-'+String(d.getMonth()+1).padStart(2,'0')+'-'+String(d.getDate()).padStart(2,'0'); }
function dbVacia(){ return {materias:[],alumnos:[],asistencias:{},calificaciones:{},nombresUnidades:{}}; }
function normalizarDB(p){
  if(!p) return dbVacia();
  if(!p.materias)p.materias=[]; if(!p.alumnos)p.alumnos=[]; if(!p.asistencias)p.asistencias={};
  if(!p.calificaciones)p.calificaciones={}; if(!p.nombresUnidades)p.nombresUnidades={};
  if(p.asistencias){ Object.keys(p.asistencias).forEach(mid=>{
    const d=p.asistencias[mid];
    if(!d || d.__porUnidad) return;
    const keys=Object.keys(d);
    const esPorUnidad=keys.some(k=>/^\d+$/.test(k));
    if(esPorUnidad){ d.__porUnidad=true; return; }
    // Forma antigua (localStorage): clave de alumno -> fechas
    const n={__porUnidad:true,'1':{}};
    keys.forEach(aid=>{ if(aid!=='__porUnidad' && typeof d[aid]==='object') n['1'][aid]=d[aid]; });
    p.asistencias[mid]=n; });}
  if(Array.isArray(p.alumnos)){ p.alumnos.forEach(a=>{ if(a.materia_id!==undefined && a.materiaId===undefined){ a.materiaId=a.materia_id; delete a.materia_id; }});}
  return p;
}
function obtenerMateria(mid){ return (dbCache.materias||[]).find(m=>m.id===mid); }
function obtenerAlumnosPorMateria(mid){ return (dbCache.alumnos||[]).filter(a=>a.materiaId===mid); }

async function saveDB(){
  if(!dbCache) return;
  try{ localStorage.setItem(DB_KEY, JSON.stringify(dbCache)); }catch(e){}
  if(sincronizando) return;
  sincronizando=true;
  try{ await fetch('/api/datos',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({datos:dbCache})}); }
  catch(e){ console.warn('No se pudo sincronizar:',e); }
  sincronizando=false;
}
async function cargarDatosServidor(){
  try{
    const r=await fetch('/api/datos'); const d=await r.json();
    if(d.exito && d.datos){ dbCache=normalizarDB(d.datos);
      try{ localStorage.setItem(DB_KEY,JSON.stringify(dbCache)); }catch(e){} return true; }
  }catch(e){ console.warn('Error cargando del servidor:',e); }
  try{ const l=localStorage.getItem(DB_KEY);
    if(l){ dbCache=normalizarDB(JSON.parse(l)); saveDB(); return true; } }catch(e){}
  dbCache=dbVacia(); return false;
}

/* ==================== LOGIN ==================== */
function togglePassword(){
  const i=document.getElementById('login-pass'), ic=document.getElementById('toggle-pass');
  if(i.type==='password'){ i.type='text'; ic.className='fas fa-eye-slash toggle-password'; }
  else{ i.type='password'; ic.className='fas fa-eye toggle-password'; }
}
async function intentarLogin(e){
  e.preventDefault();
  const usuario=document.getElementById('login-user').value.trim();
  const contrasena=document.getElementById('login-pass').value;
  const btn=document.getElementById('login-btn'), errBox=document.getElementById('login-error'), errText=document.getElementById('login-error-text');
  errBox.classList.remove('show'); btn.disabled=true;
  btn.innerHTML='<i class="fas fa-spinner fa-spin"></i> Verificando...';
  try{
    const r=await fetch('/api/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({usuario,contrasena})});
    const d=await r.json();
    if(d.exito){
      sesionActual={id:d.id,usuario:d.usuario,rol:d.rol,nombre:d.nombre,
                    fotografia:d.fotografia,correo:d.correo||'',celular:d.celular||'',
                    carrera:d.carrera||'',semestre:d.semestre||''};
      sessionStorage.setItem('tennm_sesion',JSON.stringify(sesionActual));
      await iniciarSistema();
    }else{ errText.textContent=d.error||'Usuario o contraseña incorrectos'; errBox.classList.add('show'); }
  }catch(e){ errText.textContent='Error de conexión. Intenta de nuevo.'; errBox.classList.add('show'); }
  finally{ btn.disabled=false; btn.innerHTML='<i class="fas fa-sign-in-alt"></i> Iniciar Sesión'; }
}
async function cerrarSesion(){
  if(!confirm('¿Cerrar sesión?')) return;
  try{ await fetch('/api/logout',{method:'POST'}); }catch(e){}
  sessionStorage.removeItem('tennm_sesion'); sesionActual=null; location.reload();
}

function aplicarPermisos(){
  if(!sesionActual) return;
  document.querySelectorAll('.menu-solo-admin').forEach(el=>{
    el.style.display=(sesionActual.rol==='admin')?'flex':'none';
  });
  document.getElementById('perfil-nombre').textContent=sesionActual.nombre||sesionActual.usuario;
  document.getElementById('perfil-rol').textContent=sesionActual.rol==='admin'?'Administrador':'Docente';
  const foto=document.getElementById('perfil-foto'), ini=document.getElementById('perfil-inicial');
  if(sesionActual.fotografia){ foto.src=sesionActual.fotografia; foto.style.display='block'; ini.style.display='none'; }
  else{ foto.style.display='none'; ini.style.display='flex'; }

  const esAdmin = sesionActual.rol==='admin';
  // Microsoft Teams: solo visible para el usuario docente (abre en otra pestaña)
  document.querySelectorAll('.menu-solo-docente').forEach(el=>{ el.style.display = esAdmin ? 'none' : 'flex'; });
  document.getElementById('dash-docente-view').style.display = esAdmin ? 'none' : 'block';
  document.getElementById('dash-admin-view').style.display = esAdmin ? 'block' : 'none';
}
async function iniciarSistema(){
  document.getElementById('login-screen').classList.add('hidden');
  document.getElementById('app-container').classList.add('active');
  aplicarPermisos();
  await cargarDatosServidor();
  init();
}

/* ==================== GESTIÓN DE DOCENTES ==================== */
/* Umbral aprobatorio: Total >= 70 APROBADO (verde) · Total < 70 REPROBADO (rojo) */
const UMBRAL_APROBATORIO = 70;

function escaparHtml(s){
  return String(s==null?'':s).replace(/[&<>"']/g, c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
}

async function renderDocentes(){
  const tb=document.getElementById('docentesTableBody');
  tb.innerHTML='<tr><td colspan="7" class="text-center"><i class="fas fa-spinner fa-spin"></i> Cargando...</td></tr>';
  try{
    const r=await fetch('/api/usuarios'); const d=await r.json();
    if(!d.exito) throw new Error(d.error||'No se pudo obtener la lista');
    if(!d.usuarios.length){ tb.innerHTML='<tr><td colspan="7" class="text-center">No hay docentes registrados</td></tr>'; return; }
    tb.innerHTML=d.usuarios.map(u=>`
      <tr>
        <td>${u.fotografia?`<img src="${escaparHtml(u.fotografia)}" class="foto-docente-tabla" alt="Foto" onerror="this.style.display='none';">`:'<span class="sin-foto"><i class="fas fa-user"></i></span>'}</td>
        <td><strong>${escaparHtml(u.nombre||u.usuario)}</strong></td>
        <td class="correo-cell">${escaparHtml(u.correo)||'—'}</td>
        <td class="celular-cell">${escaparHtml(u.celular)||'—'}</td>
        <td><code>${escaparHtml(u.usuario)}</code></td>
        <td><span class="badge ${u.rol==='admin'?'badge-admin':'badge-docente'}">${u.rol==='admin'?'Administrador':'Docente'}</span></td>
        <td class="actions">
          <button class="btn btn-primary btn-sm" title="Cambiar fotografía" onclick="cambiarFotoDocente(${u.id})"><i class="fas fa-camera"></i></button>
          <button class="btn btn-warning btn-sm" onclick="abrirModalContrasena(${u.id},'${String(u.nombre||u.usuario).replace(/'/g,"\\'")}')"><i class="fas fa-key"></i> Contraseña</button>
          ${u.id!==1?`<button class="btn btn-danger btn-sm" onclick="eliminarDocente(${u.id},'${escaparHtml(u.usuario)}')"><i class="fas fa-trash"></i> Eliminar</button>`:'<span style="color:#999;font-size:0.75rem;">(Admin)</span>'}
        </td>
      </tr>`).join('');
  }catch(e){ tb.innerHTML=`<tr><td colspan="7" class="text-center" style="color:#e74c3c;">Error: ${escaparHtml(e.message)}</td></tr>`; }
}

function abrirModalDocente(){
  document.getElementById('formDocente').reset();
  document.getElementById('docenteFotoData').value='';
  const prev=document.getElementById('docenteFotoPreview');
  prev.style.display='none'; prev.src='';
  document.getElementById('modalDocente').classList.add('active');
}

function leerImagenDataURL(file, callback){
  const reader=new FileReader();
  reader.onload=function(ev){
    const img=new Image();
    img.onload=function(){
      const max=320; let w=img.width, h=img.height;
      if(w>max){ h=Math.round(h*max/w); w=max; }
      const canvas=document.createElement('canvas'); canvas.width=w; canvas.height=h;
      canvas.getContext('2d').drawImage(img,0,0,w,h);
      callback(canvas.toDataURL('image/jpeg',0.82));
    };
    img.src=ev.target.result;
  };
  reader.readAsDataURL(file);
}

function leerFotoDocente(input){
  const file=input.files && input.files[0];
  const hid=document.getElementById('docenteFotoData');
  const prev=document.getElementById('docenteFotoPreview');
  if(!file){ hid.value=''; prev.style.display='none'; return; }
  if(!file.type.startsWith('image/')){ alert('Selecciona un archivo de imagen (JPG o PNG).'); input.value=''; return; }
  leerImagenDataURL(file, data=>{ hid.value=data; prev.src=data; prev.style.display='block'; });
}

function cambiarFotoDocente(uid){
  const inp=document.createElement('input'); inp.type='file'; inp.accept='image/*';
  inp.onchange=function(){
    const file=inp.files[0]; if(!file) return;
    leerImagenDataURL(file, async data=>{
      try{
        const r=await fetch(`/api/usuarios/${uid}/fotografia`,{method:'PUT',headers:{'Content-Type':'application/json'},body:JSON.stringify({fotografia:data})});
        const d=await r.json(); if(!d.exito) throw new Error(d.error||'Error al guardar la foto');
        alert('✅ Fotografía actualizada'); renderDocentes();
      }catch(e){ alert('❌ '+e.message); }
    });
  };
  inp.click();
}

async function guardarDocente(e){
  e.preventDefault();
  const datos={
    nombre:document.getElementById('docenteNombre').value.trim(),
    correo:document.getElementById('docenteCorreo').value.trim(),
    celular:document.getElementById('docenteCelular').value.trim(),
    fotografia:document.getElementById('docenteFotoData').value,
    contrasena:document.getElementById('docenteContrasena').value
  };
  if(!datos.nombre){ alert('❌ Captura el nombre completo del docente.'); return; }
  if(!datos.correo || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(datos.correo)){ alert('❌ Captura un correo electrónico válido.'); return; }
  if(!datos.celular){ alert('❌ Captura el número de celular del docente.'); return; }
  try{
    const r=await fetch('/api/usuarios',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(datos)});
    const d=await r.json(); if(!d.exito) throw new Error(d.error);
    alert('✅ '+d.mensaje); cerrarModal('modalDocente'); renderDocentes();
  }catch(e){ alert('❌ '+e.message); }
}
function abrirModalContrasena(uid,nombre){
  document.getElementById('contrasenaUsuarioId').value=uid;
  document.getElementById('contrasenaUsuarioNombre').textContent=nombre;
  document.getElementById('nuevaContrasena').value='';
  document.getElementById('confirmarContrasena').value='';
  document.getElementById('modalContrasena').classList.add('active');
}
async function guardarContrasena(e){
  e.preventDefault();
  const uid=document.getElementById('contrasenaUsuarioId').value;
  const n1=document.getElementById('nuevaContrasena').value, n2=document.getElementById('confirmarContrasena').value;
  if(n1!==n2){ alert('❌ Las contraseñas no coinciden'); return; }
  try{
    const r=await fetch(`/api/usuarios/${uid}/contrasena`,{method:'PUT',headers:{'Content-Type':'application/json'},body:JSON.stringify({contrasena:n1})});
    const d=await r.json(); if(!d.exito) throw new Error(d.error);
    alert('✅ '+d.mensaje); cerrarModal('modalContrasena');
  }catch(e){ alert('❌ '+e.message); }
}
async function eliminarDocente(uid,usuario){
  if(!confirm(`¿Eliminar al docente "${usuario}"?`)) return;
  try{ const r=await fetch(`/api/usuarios/${uid}`,{method:'DELETE'}); const d=await r.json();
    if(!d.exito) throw new Error(d.error); alert('✅ Usuario eliminado'); renderDocentes();
  }catch(e){ alert('❌ '+e.message); }
}

/* ==================== RESPALDO ==================== */
async function generarRespaldo(){
  try{
    const r=await fetch('/api/respaldo'); const d=await r.json();
    if(!d.exito){ alert('No hay respaldo disponible'); return; }
    const blob=new Blob([JSON.stringify(d.datos,null,2)],{type:'application/json'});
    const url=URL.createObjectURL(blob); const a=document.createElement('a');
    a.href=url; a.download=`respaldo_tennm_${new Date().toISOString().slice(0,10)}.json`; a.click();
    alert('✅ Respaldo descargado correctamente');
  }catch(e){ alert('❌ Error: '+e.message); }
}
async function restaurarRespaldo(){
  const arch=document.getElementById('archivo-respaldo').files[0];
  if(!arch){ alert('Selecciona el archivo respaldo_tennm.json'); return; }
  if(!confirm('⚠️ ¿Estás SEGURO? Se reemplazarán TODOS los datos actuales.')) return;
  try{
    const texto=await arch.text(); const datos=normalizarDB(JSON.parse(texto));
    const r=await fetch('/api/datos',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({datos})});
    const d=await r.json(); if(!d.exito) throw new Error(d.error);
    dbCache=datos; try{ localStorage.setItem(DB_KEY,JSON.stringify(datos)); }catch(e){}
    alert(`✅ Registros restaurados:\n• ${(datos.materias||[]).length} materias\n• ${(datos.alumnos||[]).length} alumnos`);
    init();
  }catch(e){ alert('❌ Error: '+e.message); }
}

/* ==================== NAVEGACIÓN ==================== */
function cambiarPagina(pid){
  document.querySelectorAll('.page').forEach(p=>p.classList.remove('active'));
  document.querySelectorAll('.menu-item').forEach(m=>m.classList.remove('active'));
  const pg=document.getElementById('page-'+pid); if(pg) pg.classList.add('active');
  const mi=document.querySelector(`.menu-item[data-page="${pid}"]`); if(mi) mi.classList.add('active');
  if(pid==='dashboard') actualizarDashboard();
  if(pid==='materias') renderMaterias();
  if(pid==='alumnos'){ poblarSelectMaterias('alumnoFiltroMateria',true); renderAlumnos(); }
  if(pid==='asistencia'){ poblarSelectMaterias('asistenciaMateriaSelect'); renderAsistencia(); }
  if(pid==='calificaciones'){ poblarSelectMaterias('califMateriaSelect'); renderCalificaciones(); }
  if(pid==='reportes'){ poblarSelectMaterias('reporteMateriaSelect'); }
  if(pid==='docentes') renderDocentes();
}
function cerrarModal(id){ document.getElementById(id).classList.remove('active'); }
document.querySelectorAll('.modal-overlay').forEach(o=>{ o.addEventListener('click',e=>{ if(e.target===o) o.classList.remove('active'); }); });

/* ==================== MATERIAS ==================== */
function renderMaterias(){
  const tb=document.getElementById('materiasTableBody');
  if(!dbCache.materias.length){ tb.innerHTML='<tr><td colspan="7" class="text-center">No hay materias. Agrega la primera.</td></tr>'; return; }
  tb.innerHTML=dbCache.materias.map(m=>`
    <tr><td><strong>${m.clave||'—'}</strong></td><td>${m.nombre}</td><td class="text-center">${m.creditos||0}</td>
    <td>${m.docente||'—'}</td><td class="text-center">${m.unidades||4}</td><td>${m.fecha||'—'}</td>
    <td class="actions"><button class="btn btn-primary btn-sm" onclick="editarMateria('${m.id}')"><i class="fas fa-edit"></i></button>
    <button class="btn btn-danger btn-sm" onclick="eliminarMateria('${m.id}')"><i class="fas fa-trash"></i></button></td></tr>`).join('');
}
function abrirModalMateria(id){
  document.getElementById('formMateria').reset(); document.getElementById('editMateriaId').value='';
  document.getElementById('materiaFecha').value=hoy();
  document.getElementById('modalMateriaTitle').textContent=id?'Editar Materia':'Nueva Materia';
  if(id){ const m=obtenerMateria(id); if(m){
    document.getElementById('editMateriaId').value=m.id;
    document.getElementById('materiaNombre').value=m.nombre;
    document.getElementById('materiaCreditos').value=m.creditos||6;
    document.getElementById('materiaClave').value=m.clave||'';
    document.getElementById('materiaDocente').value=m.docente||'';
    document.getElementById('materiaUnidades').value=m.unidades||4;
    document.getElementById('materiaFecha').value=m.fecha||hoy(); }}
  document.getElementById('modalMateria').classList.add('active');
}
function editarMateria(id){ abrirModalMateria(id); }
async function guardarMateria(e){
  e.preventDefault();
  const id=document.getElementById('editMateriaId').value;
  const m={id:id||generarId(),nombre:document.getElementById('materiaNombre').value.trim(),
    creditos:parseInt(document.getElementById('materiaCreditos').value),clave:document.getElementById('materiaClave').value.trim(),
    docente:document.getElementById('materiaDocente').value.trim(),unidades:parseInt(document.getElementById('materiaUnidades').value),
    fecha:document.getElementById('materiaFecha').value};
  if(id){ const i=dbCache.materias.findIndex(x=>x.id===id); if(i>=0) dbCache.materias[i]=m; }
  else dbCache.materias.push(m);
  await saveDB(); cerrarModal('modalMateria'); renderMaterias();
}
async function eliminarMateria(id){
  if(!confirm('¿Eliminar esta materia? Se eliminarán sus alumnos, asistencias y calificaciones.')) return;
  dbCache.materias=dbCache.materias.filter(m=>m.id!==id);
  dbCache.alumnos=dbCache.alumnos.filter(a=>a.materiaId!==id);
  delete dbCache.asistencias[id]; delete dbCache.calificaciones[id]; delete dbCache.nombresUnidades[id];
  await saveDB(); renderMaterias();
}

/* ==================== ALUMNOS ==================== */
function poblarSelectMaterias(selId,incluirTodas){
  const sel=document.getElementById(selId); if(!sel) return;
  const actual=sel.value;
  let html=incluirTodas?'<option value="">-- Todas --</option>':'<option value="">-- Selecciona --</option>';
  dbCache.materias.forEach(m=>{ html+=`<option value="${m.id}">${m.nombre}</option>`; });
  sel.innerHTML=html; sel.value=actual;
}
function renderAlumnos(){
  const filtro=document.getElementById('alumnoFiltroMateria')?.value||'';
  const tb=document.getElementById('alumnosTableBody');
  let al=dbCache.alumnos||[]; if(filtro) al=al.filter(a=>a.materiaId===filtro);
  if(!al.length){ tb.innerHTML='<tr><td colspan="6" class="text-center">No hay alumnos registrados</td></tr>'; return; }
  tb.innerHTML=al.map(a=>{ const mat=obtenerMateria(a.materiaId); return `
    <tr><td>${mat?mat.nombre:'<span style="color:#999;">—</span>'}</td><td><strong>${a.matricula}</strong></td>
    <td>${a.nombre}</td><td class="text-center">${a.semestre||'—'}</td><td>${a.fecha||'—'}</td>
    <td class="actions"><button class="btn btn-primary btn-sm" onclick="editarAlumno('${a.id}')"><i class="fas fa-edit"></i></button>
    <button class="btn btn-danger btn-sm" onclick="eliminarAlumno('${a.id}')"><i class="fas fa-trash"></i></button></td></tr>`;}).join('');
}
function abrirModalAlumno(id){
  document.getElementById('formAlumno').reset(); document.getElementById('editAlumnoId').value='';
  document.getElementById('alumnoFecha').value=hoy();
  document.getElementById('modalAlumnoTitle').textContent=id?'Editar Alumno':'Agregar Alumno';
  poblarSelectMaterias('alumnoMateria');
  if(id){ const a=(dbCache.alumnos||[]).find(x=>x.id===id); if(a){
    document.getElementById('editAlumnoId').value=a.id;
    document.getElementById('alumnoMateria').value=a.materiaId;
    document.getElementById('alumnoMatricula').value=a.matricula;
    document.getElementById('alumnoNombre').value=a.nombre;
    document.getElementById('alumnoSemestre').value=a.semestre||'I';
    document.getElementById('alumnoFecha').value=a.fecha||hoy(); }}
  document.getElementById('modalAlumno').classList.add('active');
}
function editarAlumno(id){ abrirModalAlumno(id); }
async function guardarAlumno(e){
  e.preventDefault();
  const id=document.getElementById('editAlumnoId').value;
  const a={id:id||generarId(),materiaId:document.getElementById('alumnoMateria').value,
    matricula:parseInt(document.getElementById('alumnoMatricula').value),
    nombre:document.getElementById('alumnoNombre').value.trim(),
    semestre:document.getElementById('alumnoSemestre').value,fecha:document.getElementById('alumnoFecha').value};
  if(!a.materiaId){ alert('Selecciona una materia'); return; }
  if(id){ const i=dbCache.alumnos.findIndex(x=>x.id===id); if(i>=0) dbCache.alumnos[i]=a; }
  else dbCache.alumnos.push(a);
  await saveDB(); cerrarModal('modalAlumno'); renderAlumnos();
}
async function eliminarAlumno(id){ if(!confirm('¿Eliminar este alumno?')) return;
  dbCache.alumnos=dbCache.alumnos.filter(a=>a.id!==id); await saveDB(); renderAlumnos(); }

/* ==================== ASISTENCIA ==================== */
function cargarUnidadesAsistencia(){
  const mid=document.getElementById('asistenciaMateriaSelect').value;
  const cont=document.getElementById('asistenciaUnidadesTabs');
  if(!mid){ cont.style.display='none'; document.getElementById('asistenciaControlesFecha').style.display='none'; return; }
  const mat=obtenerMateria(mid); const num=mat?(mat.unidades||4):4;
  let html='';
  for(let i=1;i<=num;i++){ const n=(dbCache.nombresUnidades[mid]&&dbCache.nombresUnidades[mid][String(i)])||`Unidad ${i}`;
    html+=`<button class="unidad-tab ${i===unidadAsistenciaActiva?'active':''}" onclick="seleccionarUnidadAsistencia(${i})"><span class="num-unidad">U${i}</span>${n.length>22?n.substring(0,22)+'…':n}</button>`; }
  cont.innerHTML=html; cont.style.display='flex';
  document.getElementById('asistenciaControlesFecha').style.display='flex';
  const f=document.getElementById('fechaAsistencia'); if(!f.value) f.value=hoy();
}
function seleccionarUnidadAsistencia(u){ unidadAsistenciaActiva=u; cargarUnidadesAsistencia(); renderAsistencia(); }
function renderAsistencia(){
  const mid=document.getElementById('asistenciaMateriaSelect').value;
  const wrap=document.getElementById('asistenciaTableWrapper'), tit=document.getElementById('asistenciaTitulo');
  if(!mid){ wrap.innerHTML='<p class="empty-state"><i class="fas fa-clipboard-check"></i><br>Selecciona una materia</p>'; return; }
  const mat=obtenerMateria(mid); const al=obtenerAlumnosPorMateria(mid);
  const fecha=document.getElementById('fechaAsistencia').value||hoy();
  const nombreU=(dbCache.nombresUnidades[mid]&&dbCache.nombresUnidades[mid][String(unidadAsistenciaActiva)])||`Unidad ${unidadAsistenciaActiva}`;
  tit.textContent=`Asistencia - ${mat.nombre} - ${nombreU} - ${fecha}`;
  if(!al.length){ wrap.innerHTML='<p class="empty-state">No hay alumnos en esta materia</p>'; return; }
  const ad=(dbCache.asistencias[mid]&&dbCache.asistencias[mid][String(unidadAsistenciaActiva)])||{};
  let html='<table><thead><tr><th>Matrícula</th><th>Nombre</th><th>Presente</th></tr></thead><tbody>';
  al.forEach(a=>{ const reg=ad[a.id]||{}; const p=reg[fecha]!==undefined?reg[fecha]:true;
    html+=`<tr><td>${a.matricula}</td><td>${a.nombre}</td><td><input type="checkbox" ${p?'checked':''} onchange="marcarAsistencia('${a.id}',this.checked)"></td></tr>`; });
  html+='</tbody></table>'; wrap.innerHTML=html;
}
function marcarAsistencia(aid,presente){
  const mid=document.getElementById('asistenciaMateriaSelect').value;
  const fecha=document.getElementById('fechaAsistencia').value||hoy(); const u=String(unidadAsistenciaActiva);
  if(!dbCache.asistencias[mid]) dbCache.asistencias[mid]={__porUnidad:true};
  if(!dbCache.asistencias[mid][u]) dbCache.asistencias[mid][u]={};
  if(!dbCache.asistencias[mid][u][aid]) dbCache.asistencias[mid][u][aid]={};
  dbCache.asistencias[mid][u][aid][fecha]=presente; saveDB();
}
async function guardarAsistencia(){ await saveDB(); alert('✅ Asistencia guardada'); }
function agregarFechaAsistencia(){ const n=prompt('Ingresa la nueva fecha (YYYY-MM-DD):',hoy());
  if(n){ document.getElementById('fechaAsistencia').value=n; renderAsistencia(); } }

/* ==================== CALIFICACIONES ==================== */
function cargarUnidadesCalif(){
  const mid=document.getElementById('califMateriaSelect').value;
  const sel=document.getElementById('califUnidadSelect');
  if(!mid){ sel.innerHTML='<option value="">-- Selecciona --</option>'; return; }
  const mat=obtenerMateria(mid); const num=mat?(mat.unidades||4):4;
  let html='';
  for(let i=1;i<=num;i++){ const n=(dbCache.nombresUnidades[mid]&&dbCache.nombresUnidades[mid][String(i)])||`Unidad ${i}`;
    html+=`<option value="${i}">${n}</option>`; }
  sel.innerHTML=html; sel.value=unidadCalifActiva; cargarNombreUnidad();
}
function cargarNombreUnidad(){
  const mid=document.getElementById('califMateriaSelect').value, u=document.getElementById('califUnidadSelect').value;
  const inp=document.getElementById('califNombreUnidad');
  if(mid&&u&&dbCache.nombresUnidades[mid]&&dbCache.nombresUnidades[mid][String(u)]) inp.value=dbCache.nombresUnidades[mid][String(u)];
  else inp.value='';
}
async function guardarNombreUnidad(){
  const mid=document.getElementById('califMateriaSelect').value, u=document.getElementById('califUnidadSelect').value;
  const n=document.getElementById('califNombreUnidad').value.trim();
  if(!mid||!u) return;
  if(!dbCache.nombresUnidades[mid]) dbCache.nombresUnidades[mid]={};
  dbCache.nombresUnidades[mid][String(u)]=n; await saveDB();
  cargarUnidadesCalif(); renderCalificaciones();
}
function renderCalificaciones(){
  const mid=document.getElementById('califMateriaSelect').value, u=document.getElementById('califUnidadSelect').value;
  const wrap=document.getElementById('calificacionesTableWrapper'), tit=document.getElementById('califTitulo');
  if(!mid||!u){ wrap.innerHTML='<p class="empty-state"><i class="fas fa-star"></i><br>Selecciona una materia y unidad</p>'; return; }
  unidadCalifActiva=parseInt(u);
  const mat=obtenerMateria(mid); const al=obtenerAlumnosPorMateria(mid);
  const nombreU=document.getElementById('califNombreUnidad').value||`Unidad ${u}`;
  tit.textContent=`Calificaciones - ${mat.nombre} - Unidad ${u}: ${nombreU}`;
  if(!al.length){ wrap.innerHTML='<p class="empty-state">No hay alumnos en esta materia</p>'; return; }
  const cd=(dbCache.calificaciones[mid]&&dbCache.calificaciones[mid][String(u)])||{numActividades:5,alumnos:{}};
  const numAct=cd.numActividades||5;
  let html=`<div style="margin-bottom:10px; display:flex; align-items:center; gap:10px; flex-wrap:wrap;">
    <label style="font-weight:600; font-size:0.85rem;">Número de actividades:</label>
    <select onchange="cambiarNumActividades(this.value)" style="padding:6px 12px; border-radius:6px; border:1px solid #ddd;">`;
  for(let i=1;i<=10;i++) html+=`<option value="${i}" ${i===numAct?'selected':''}>${i}</option>`;
  html+=`</select>
    <span style="font-size:0.8rem; color:#555;"><i class="fas fa-info-circle"></i> El <strong>Total</strong> es la suma de A1…A${numAct}: <span style="color:#27ae60;font-weight:600;">verde ≥ ${UMBRAL_APROBATORIO} aprobado</span> · <span style="color:#e74c3c;font-weight:600;">rojo &lt; ${UMBRAL_APROBATORIO} reprobado</span></span>
  </div><table><thead><tr><th>Matrícula</th><th>Nombre</th>`;
  for(let i=1;i<=numAct;i++) html+=`<th>A${i}</th>`;
  html+=`<th>Total</th></tr></thead><tbody>`;
  al.forEach(a=>{
    const notas=cd.alumnos[a.id]||new Array(numAct).fill(0);
    let total=0, celdas='';
    for(let i=0;i<numAct;i++){ const v=parseInt(notas[i])||0; total+=v;
      celdas+=`<td><input type="number" min="0" max="100" value="${v}" style="width:60px; padding:5px; border:1px solid #ddd; border-radius:4px; text-align:center;" onchange="actualizarCalificacion('${a.id}',${i},this.value)"></td>`; }
    const aprobado=total>=UMBRAL_APROBATORIO;
    const color=aprobado?'#27ae60':'#e74c3c';
    html+=`<tr><td>${escaparHtml(a.matricula)}</td><td>${escaparHtml(a.nombre)}</td>${celdas}
      <td style="text-align:center; white-space:nowrap;">
        <div class="total-numero" style="color:${color}; font-weight:700; font-size:1.15rem; line-height:1.25;">${total}</div>
        <span class="badge ${aprobado?'badge-success':'badge-danger'} total-badge">${aprobado?'APROBADO':'REPROBADO'}</span>
      </td></tr>`;
  });
  html+='</tbody></table>'; wrap.innerHTML=html;
}
function cambiarNumActividades(n){
  const mid=document.getElementById('califMateriaSelect').value, u=document.getElementById('califUnidadSelect').value;
  if(!dbCache.calificaciones[mid]) dbCache.calificaciones[mid]={};
  if(!dbCache.calificaciones[mid][String(u)]) dbCache.calificaciones[mid][String(u)]={numActividades:parseInt(n),alumnos:{}};
  dbCache.calificaciones[mid][String(u)].numActividades=parseInt(n);
  const al=dbCache.calificaciones[mid][String(u)].alumnos;
  Object.keys(al).forEach(aid=>{ while(al[aid].length<n) al[aid].push(0); if(al[aid].length>n) al[aid]=al[aid].slice(0,n); });
  saveDB(); renderCalificaciones();
}
function actualizarCalificacion(aid,indice,valor){
  const mid=document.getElementById('califMateriaSelect').value, u=document.getElementById('califUnidadSelect').value;
  if(!dbCache.calificaciones[mid]) dbCache.calificaciones[mid]={};
  if(!dbCache.calificaciones[mid][String(u)]) dbCache.calificaciones[mid][String(u)]={numActividades:5,alumnos:{}};
  const numAct=dbCache.calificaciones[mid][String(u)].numActividades||5;
  if(!dbCache.calificaciones[mid][String(u)].alumnos[aid]) dbCache.calificaciones[mid][String(u)].alumnos[aid]=new Array(numAct).fill(0);
  dbCache.calificaciones[mid][String(u)].alumnos[aid][indice]=parseInt(valor)||0;
  saveDB(); renderCalificaciones();
}
async function guardarCalificaciones(){ await saveDB(); alert('✅ Calificaciones guardadas'); }

/* ==================== DASHBOARD ==================== */
const COLORES={ok:'#27ae60',bad:'#e74c3c',sin:'#b2bec3',info:'#3498db',pri:'#2c3e6b',warn:'#f39c12'};

function fechaLarga(){
  try{ const t=new Date().toLocaleDateString('es-MX',{weekday:'long',year:'numeric',month:'long',day:'numeric'});
       return t.charAt(0).toUpperCase()+t.slice(1); }
  catch(e){ return hoy(); }
}
function pct(a,b){ return b>0?Math.round((a/b)*100):null; }
function txtPct(v){ return v===null||v===undefined?'—':v+'%'; }
function claseBarra(v,ok,warn){ if(v===null) return ''; return v>=ok?'':(v>=warn?'warn':'bad'); }
function setTxt(id,t){ const el=document.getElementById(id); if(el) el.textContent=(t===''||t==null)?'\u00a0':t; }

/* Dibuja (o redibuja) una gráfica Chart.js sin dejar instancias duplicadas */
function dibujarGrafica(id,config){
  const el=document.getElementById(id);
  if(!el||typeof Chart==='undefined') return;
  if(chartsDash[id]) chartsDash[id].destroy();
  chartsDash[id]=new Chart(el,config);
}
function datosDonut(labels,values,colors){
  const suma=values.reduce((s,v)=>s+v,0);
  if(!suma) return {labels:['Sin datos'],datasets:[{data:[1],backgroundColor:['#dfe4ea']}]};
  return {labels,datasets:[{data:values,backgroundColor:colors,borderWidth:2,borderColor:'#fff'}]};
}
function graficaDonut(id,labels,values,colors){
  dibujarGrafica(id,{type:'doughnut',data:datosDonut(labels,values,colors),
    options:{responsive:true,cutout:'62%',plugins:{legend:{position:'bottom'}}}});
}

/* Estadísticas de una materia (todas las unidades o solo una).
   Alumno calificado: tiene notas capturadas; aprobado si su total/promedio >= UMBRAL_APROBATORIO. */
function estadisticasMateria(mid,unidad){
  const mat=obtenerMateria(mid); const al=obtenerAlumnosPorMateria(mid);
  const numU=mat?(mat.unidades||4):4;
  const unidades=unidad?[parseInt(unidad)]:Array.from({length:numU},(_,i)=>i+1);
  let aprob=0,reprob=0,sin=0,pres=0,tot=0;
  al.forEach(a=>{
    let suma=0,cuenta=0;
    unidades.forEach(u=>{
      const cd=(dbCache.calificaciones[mid]&&dbCache.calificaciones[mid][String(u)])||{alumnos:{}};
      const notas=cd.alumnos[a.id]||[];
      if(notas.length>0){ suma+=notas.reduce((s,v)=>s+(parseInt(v)||0),0); cuenta++; }
      const ad=(dbCache.asistencias[mid]&&dbCache.asistencias[mid][String(u)])||{};
      Object.values(ad[a.id]||{}).forEach(v=>{ tot++; if(v) pres++; });
    });
    if(!cuenta) sin++;
    else if(Math.round(suma/cuenta)>=UMBRAL_APROBATORIO) aprob++;
    else reprob++;
  });
  return {mat,alumnos:al.length,aprob,reprob,sin,pres,faltas:tot-pres,totAsis:tot};
}
function sumarEstadisticas(lista){
  return lista.reduce((t,e)=>({alumnos:t.alumnos+e.alumnos,aprob:t.aprob+e.aprob,reprob:t.reprob+e.reprob,
    sin:t.sin+e.sin,pres:t.pres+e.pres,faltas:t.faltas+e.faltas,totAsis:t.totAsis+e.totAsis}),
    {alumnos:0,aprob:0,reprob:0,sin:0,pres:0,faltas:0,totAsis:0});
}

function cargarUnidadesDash(){
  const mid=document.getElementById('dashMateriaSelect').value;
  const sel=document.getElementById('dashUnidadSelect');
  if(!mid){ sel.innerHTML='<option value="">-- Todas --</option>'; return; }
  const mat=obtenerMateria(mid); const num=mat?(mat.unidades||4):4;
  let html='<option value="">-- Todas --</option>';
  for(let i=1;i<=num;i++){ const n=(dbCache.nombresUnidades[mid]&&dbCache.nombresUnidades[mid][String(i)])||`Unidad ${i}`;
    html+=`<option value="${i}">${escaparHtml(n)}</option>`; }
  sel.innerHTML=html;
}
function limpiarFiltrosDash(){
  document.getElementById('dashMateriaSelect').value='';
  cargarUnidadesDash(); actualizarDashboard();
}
function seleccionarMateriaDash(mid){
  document.getElementById('dashMateriaSelect').value=mid;
  cargarUnidadesDash(); actualizarDashboard();
  const t=document.getElementById('dashTablaDocente'); if(t&&t.scrollIntoView) t.scrollIntoView({behavior:'smooth',block:'start'});
}

async function actualizarDashboard(){
  if(!sesionActual) return;
  if(sesionActual.rol==='admin'){ await actualizarDashboardAdmin(); return; }
  actualizarDashboardDocente();
}

/* ---- DASHBOARD DOCENTE ---- */
function actualizarDashboardDocente(){
  setTxt('dashSaludoDocente','Hola, '+((sesionActual&&(sesionActual.nombre||sesionActual.usuario))||''));
  setTxt('dashFechaDocente',fechaLarga());
  poblarSelectMaterias('dashMateriaSelect',true);
  const mid=document.getElementById('dashMateriaSelect').value;
  const uSel=mid?document.getElementById('dashUnidadSelect').value:'';
  const materias=dbCache.materias||[];
  const seleccion=mid?materias.filter(m=>m.id===mid):materias;
  const T=sumarEstadisticas(seleccion.map(m=>estadisticasMateria(m.id,uSel)));
  const calificados=T.aprob+T.reprob;

  /* KPIs */
  setTxt('kpiDocMaterias',seleccion.length);
  setTxt('kpiDocMateriasSub',mid?(seleccion[0]&&seleccion[0].clave)||'':'registradas');
  setTxt('dashTotalAlumnos',T.alumnos);
  setTxt('kpiDocAlumnosSub',mid?'en esta materia':(seleccion.length>1?'inscripciones en total':''));
  setTxt('dashAprobados',T.aprob);
  setTxt('kpiDocAprobadosSub',`de ${calificados} calificados`);
  setTxt('dashReprobados',T.reprob);
  setTxt('kpiDocReprobadosSub',T.sin?`${T.sin} sin calificar`:'');
  setTxt('dashTasaAprobacion',txtPct(pct(T.aprob,calificados)));
  const tasaAsis=pct(T.pres,T.totAsis);
  setTxt('dashTasaAsistencia',txtPct(tasaAsis));
  setTxt('dashTasaInasistencia',tasaAsis===null?'sin registros':`Inasistencia: ${100-tasaAsis}%`);

  /* Gráficas */
  dibujarGrafica('dashBarChart',{type:'bar',
    data:{labels:['Aprobados','Reprobados','Sin calificar'],
      datasets:[{data:[T.aprob,T.reprob,T.sin],backgroundColor:[COLORES.ok,COLORES.bad,COLORES.sin],borderRadius:6}]},
    options:{responsive:true,plugins:{legend:{display:false}},scales:{y:{beginAtZero:true,ticks:{precision:0}}}}});
  graficaDonut('dashDonutChart',['Aprobados','Reprobados','Sin calificar'],[T.aprob,T.reprob,T.sin],[COLORES.ok,COLORES.bad,COLORES.sin]);
  graficaDonut('dashAsistChart',['Asistencias','Faltas'],[T.pres,T.faltas],[COLORES.info,COLORES.bad]);

  /* Tarjetas de materias */
  const cont=document.getElementById('dashMateriasDocente');
  if(!materias.length){ cont.innerHTML='<p class="empty-state">Aún no hay materias registradas</p>'; }
  else{
    cont.innerHTML=materias.map(m=>{
      const e=estadisticasMateria(m.id,'');
      const ap=pct(e.aprob,e.aprob+e.reprob), as=pct(e.pres,e.totAsis);
      return `<div class="materia-card ${m.id===mid?'activa':''}" onclick="seleccionarMateriaDash('${escaparHtml(m.id)}')">
        <h5>${escaparHtml(m.nombre)}</h5>
        <div class="materia-clave">${escaparHtml(m.clave||'—')} · ${m.unidades||4} unidades</div>
        <div class="barra-etiqueta"><span>Aprobación</span><strong>${txtPct(ap)}</strong></div>
        <div class="barra ${claseBarra(ap,70,50)}"><span style="width:${ap||0}%"></span></div>
        <div class="barra-etiqueta"><span>Asistencia</span><strong>${txtPct(as)}</strong></div>
        <div class="barra info"><span style="width:${as||0}%"></span></div>
        <div class="materia-meta"><span><strong>${e.alumnos}</strong> alumnos</span><span>${e.aprob} aprob. · ${e.reprob} reprob.</span></div>
      </div>`; }).join('');
  }

  /* Detalle por alumno */
  document.getElementById('dashTablaWrapper').innerHTML=mid
    ?tablaDetalleMateria(mid,uSel)
    :'<p class="empty-state">Selecciona una materia (filtro o tarjeta) para ver el detalle por alumno</p>';
}

function badgeEstado(prom,hayDatos){
  if(!hayDatos) return '<span class="badge badge-warn">SIN CALIFICAR</span>';
  return prom>=UMBRAL_APROBATORIO?'<span class="badge badge-success">APROBADO</span>':'<span class="badge badge-danger">REPROBADO</span>';
}
function tablaDetalleMateria(mid,uSel){
  const mat=obtenerMateria(mid); const al=obtenerAlumnosPorMateria(mid);
  if(!mat) return '<p class="empty-state">Materia no encontrada</p>';
  const numU=mat.unidades||4;
  const nombreDe=u=>(dbCache.nombresUnidades[mid]&&dbCache.nombresUnidades[mid][String(u)])||`Unidad ${u}`;
  let html=`<div style="margin-bottom:12px; padding:10px 14px; background:#e8f0fe; border-left:4px solid #2c3e6b; border-radius:6px; font-size:0.9rem; color:#1a2332;">
    <strong>${escaparHtml(mat.nombre)}</strong> &nbsp;·&nbsp; ${uSel?`<strong>Unidad ${uSel}:</strong> ${escaparHtml(nombreDe(uSel))}`:'<em>Todas las unidades</em>'}</div>`;
  if(!al.length) return html+'<p class="empty-state">No hay alumnos en esta materia</p>';

  if(uSel){
    const u=parseInt(uSel);
    const cd=(dbCache.calificaciones[mid]&&dbCache.calificaciones[mid][String(u)])||{numActividades:5,alumnos:{}};
    const numAct=cd.numActividades||5;
    html+='<table><thead><tr><th>Matrícula</th><th>Nombre</th>';
    for(let i=1;i<=numAct;i++) html+=`<th style="text-align:center;">A${i}</th>`;
    html+='<th style="text-align:center;">Total</th><th style="text-align:center;">Estado</th></tr></thead><tbody>';
    al.forEach(a=>{
      const notas=cd.alumnos[a.id]||[]; let total=0, celdas='';
      for(let i=0;i<numAct;i++){ const v=parseInt(notas[i])||0; total+=v;
        celdas+=`<td style="text-align:center;">${notas.length?v:'—'}</td>`; }
      const hay=notas.length>0;
      const color=!hay?'#999':(total>=UMBRAL_APROBATORIO?'#27ae60':'#e74c3c');
      html+=`<tr><td>${escaparHtml(a.matricula)}</td><td>${escaparHtml(a.nombre)}</td>${celdas}
        <td style="text-align:center; font-weight:700; color:${color}; font-size:1.05rem;">${hay?total:'—'}</td>
        <td style="text-align:center;">${badgeEstado(total,hay)}</td></tr>`;
    });
    return html+'</tbody></table>';
  }

  html+='<table><thead><tr><th>Matrícula</th><th>Nombre</th>';
  for(let u=1;u<=numU;u++){ const n=nombreDe(u);
    html+=`<th style="text-align:center;" title="${escaparHtml(n)}">${escaparHtml(n.length>14?n.substring(0,14)+'…':n)}</th>`; }
  html+='<th style="text-align:center;">Promedio</th><th style="text-align:center;">Estado</th></tr></thead><tbody>';
  al.forEach(a=>{
    let suma=0,cuenta=0, celdas='';
    for(let u=1;u<=numU;u++){
      const cd=(dbCache.calificaciones[mid]&&dbCache.calificaciones[mid][String(u)])||{alumnos:{}};
      const notas=cd.alumnos[a.id]||[];
      const total=notas.reduce((s,v)=>s+(parseInt(v)||0),0);
      if(notas.length>0){ suma+=total; cuenta++; }
      const color=notas.length>0?(total>=UMBRAL_APROBATORIO?'#27ae60':'#e74c3c'):'#999';
      celdas+=`<td style="text-align:center; font-weight:600; color:${color};">${notas.length?total:'—'}</td>`;
    }
    const prom=cuenta>0?Math.round(suma/cuenta):0;
    const color=cuenta===0?'#999':(prom>=UMBRAL_APROBATORIO?'#27ae60':'#e74c3c');
    html+=`<tr><td>${escaparHtml(a.matricula)}</td><td>${escaparHtml(a.nombre)}</td>${celdas}
      <td style="text-align:center; font-weight:700; color:${color}; font-size:1.05rem;">${cuenta?prom:'—'}</td>
      <td style="text-align:center;">${badgeEstado(prom,cuenta>0)}</td></tr>`;
  });
  return html+'</tbody></table>';
}

/* ---- DASHBOARD ADMIN ---- */
async function actualizarDashboardAdmin(){
  setTxt('dashFechaAdmin',fechaLarga());
  try{
    const r=await fetch('/api/dashboard/admin');
    const d=await r.json();
    if(!d.exito) throw new Error('No se pudo cargar el dashboard admin');
    adminDataCache=d;

    const vinc={}; (d.materias_resumen||[]).forEach(x=>{ vinc[x.id]=x; });
    const filas=(dbCache.materias||[]).map(m=>({m,est:estadisticasMateria(m.id,''),
      docUsuario:(vinc[m.id]&&vinc[m.id].docente_usuario)||null}));
    const T=sumarEstadisticas(filas.map(f=>f.est));
    const sinDoc=filas.filter(f=>!f.docUsuario).length;
    const calificados=T.aprob+T.reprob;

    /* KPIs */
    setTxt('adminTotalDocentes',d.total_docentes);
    setTxt('adminTotalAlumnos',d.total_alumnos);
    setTxt('adminTotalMaterias',filas.length);
    setTxt('adminMateriasSub',sinDoc?`${sinDoc} sin docente vinculado`:'todas con docente');
    setTxt('adminTasaAprob',txtPct(pct(T.aprob,calificados)));
    setTxt('adminAprobSub',`${T.aprob} aprobados · ${T.reprob} reprobados`);
    const tasaAsis=pct(T.pres,T.totAsis);
    setTxt('adminTasaAsist',txtPct(tasaAsis));
    setTxt('adminAsistSub',tasaAsis===null?'sin registros':`${T.pres} de ${T.totAsis} registros`);
    setTxt('adminEnRiesgo',T.reprob);

    /* Gráficas */
    const corto=(s,n)=>{ s=String(s||''); return s.length>n?s.substring(0,n)+'…':s; };
    const etqDoc=d.docentes.map(x=>corto(x.nombre||x.usuario,22));
    const valDoc=d.docentes.map(x=>x.total_alumnos);
    const alSinDoc=filas.filter(f=>!f.docUsuario).reduce((s,f)=>s+f.est.alumnos,0);
    if(sinDoc){ etqDoc.push('Sin docente vinculado'); valDoc.push(alSinDoc); }
    dibujarGrafica('admChartAlumnos',{type:'bar',
      data:{labels:etqDoc,datasets:[{data:valDoc,backgroundColor:etqDoc.map(n=>n==='Sin docente vinculado'?COLORES.sin:COLORES.pri),borderRadius:6}]},
      options:{indexAxis:'y',responsive:true,plugins:{legend:{display:false}},scales:{x:{beginAtZero:true,ticks:{precision:0}}}}});
    graficaDonut('admChartEstado',['Aprobados','Reprobados','Sin calificar'],[T.aprob,T.reprob,T.sin],[COLORES.ok,COLORES.bad,COLORES.sin]);
    const pctMat=filas.map(f=>pct(f.est.aprob,f.est.aprob+f.est.reprob)||0);
    dibujarGrafica('admChartMaterias',{type:'bar',
      data:{labels:filas.map(f=>corto(f.m.nombre,22)),
        datasets:[{data:pctMat,backgroundColor:pctMat.map(v=>v>=70?COLORES.ok:(v>=50?COLORES.warn:COLORES.bad)),borderRadius:6}]},
      options:{indexAxis:'y',responsive:true,plugins:{legend:{display:false}},scales:{x:{beginAtZero:true,max:100,ticks:{callback:v=>v+'%'}}}}});

    /* Tabla de aprovechamiento por materia */
    const wrapM=document.getElementById('admMateriasWrapper');
    if(!filas.length){ wrapM.innerHTML='<p class="empty-state">No hay materias registradas</p>'; }
    else{
      let h='<table><thead><tr><th>Clave</th><th>Materia</th><th>Docente</th><th class="text-center">Alumnos</th><th class="text-center">Aprobados</th><th class="text-center">Reprobados</th><th>Aprobación</th><th>Asistencia</th></tr></thead><tbody>';
      filas.forEach(f=>{
        const ap=pct(f.est.aprob,f.est.aprob+f.est.reprob), as=pct(f.est.pres,f.est.totAsis);
        const doc=f.docUsuario?d.docentes.find(x=>x.usuario===f.docUsuario):null;
        const docHtml=doc?escaparHtml(doc.nombre||doc.usuario)
          :`<span class="alerta-docente" title="Ningún usuario docente coincide con este nombre">${escaparHtml(f.m.docente||'—')} · sin vincular</span>`;
        h+=`<tr><td class="celda-clave"><strong>${escaparHtml(f.m.clave||'—')}</strong></td><td>${escaparHtml(f.m.nombre)}</td><td>${docHtml}</td>
          <td class="text-center">${f.est.alumnos}</td>
          <td class="text-center" style="color:#27ae60;font-weight:600;">${f.est.aprob}</td>
          <td class="text-center" style="color:#e74c3c;font-weight:600;">${f.est.reprob}</td>
          <td class="celda-barra"><span class="pct">${txtPct(ap)}</span><div class="barra ${claseBarra(ap,70,50)}"><span style="width:${ap||0}%"></span></div></td>
          <td class="celda-barra"><span class="pct">${txtPct(as)}</span><div class="barra info"><span style="width:${as||0}%"></span></div></td></tr>`;
      });
      wrapM.innerHTML=h+'</tbody></table>';
    }

    /* Selector y tabla de docentes */
    const sel=document.getElementById('dashDocenteSelect');
    const actual=sel.value;
    let html='<option value="">-- Todos --</option>';
    d.docentes.forEach(doc=>{ html+=`<option value="${escaparHtml(doc.usuario)}">${escaparHtml(doc.nombre||doc.usuario)}</option>`; });
    sel.innerHTML=html; sel.value=actual;
    renderMateriasDocenteAdmin();
  }catch(e){
    console.error(e);
    document.getElementById('dashAdminWrapper').innerHTML=`<p class="empty-state" style="color:#e74c3c;">Error: ${escaparHtml(e.message)}</p>`;
  }
}

function renderMateriasDocenteAdmin(){
  if(!adminDataCache){ return; }
  const usuSel=document.getElementById('dashDocenteSelect').value;
  const wrapper=document.getElementById('dashAdminWrapper');
  const titulo=document.getElementById('dashAdminTitulo');

  let docentes=adminDataCache.docentes;
  if(usuSel) docentes=docentes.filter(d=>d.usuario===usuSel);

  if(!docentes.length){
    wrapper.innerHTML='<p class="empty-state">No hay docentes registrados</p>';
    titulo.textContent='Resumen de Docentes';
    return;
  }

  if(usuSel){
    const doc=docentes[0];
    titulo.textContent=`Materias de ${doc.nombre||doc.usuario}`;
    let html=`<div style="margin-bottom:12px; display:flex; gap:20px; flex-wrap:wrap;">
      <div><strong>Correo:</strong> ${escaparHtml(doc.correo)||'—'}</div>
      <div><strong>Celular:</strong> ${escaparHtml(doc.celular)||'—'}</div>
      <div><strong>Total materias:</strong> ${doc.total_materias}</div>
      <div><strong>Total alumnos:</strong> ${doc.total_alumnos}</div>
    </div>`;
    if(!doc.materias.length){
      html+='<p class="empty-state">Este docente no tiene materias asignadas (verifica que el campo "Docente" de la materia contenga su nombre).</p>';
    }else{
      html+='<table><thead><tr><th>Clave</th><th>Materia</th><th>Unidades</th><th>Alumnos</th></tr></thead><tbody>';
      doc.materias.forEach(m=>{
        html+=`<tr><td><strong>${escaparHtml(m.clave||'—')}</strong></td><td>${escaparHtml(m.nombre)}</td>
          <td class="text-center">${m.unidades||4}</td>
          <td class="text-center">${m.total_alumnos}</td></tr>`;
      });
      html+='</tbody></table>';
    }
    wrapper.innerHTML=html;
  }else{
    titulo.textContent='Resumen de Docentes';
    let html='<table><thead><tr><th>Docente</th><th>Correo</th><th>Celular</th><th>Materias</th><th>Alumnos</th><th>Acción</th></tr></thead><tbody>';
    docentes.forEach(doc=>{
      html+=`<tr><td><strong>${escaparHtml(doc.nombre||doc.usuario)}</strong></td>
        <td class="correo-cell">${escaparHtml(doc.correo)||'—'}</td><td class="celular-cell">${escaparHtml(doc.celular)||'—'}</td>
        <td class="text-center">${doc.total_materias}</td><td class="text-center">${doc.total_alumnos}</td>
        <td><button class="btn btn-primary btn-sm" onclick="verDocente('${escaparHtml(doc.usuario)}')"><i class="fas fa-eye"></i> Ver</button></td></tr>`;
    });
    html+='</tbody></table>';
    wrapper.innerHTML=html;
  }
}
function verDocente(usuario){
  document.getElementById('dashDocenteSelect').value=usuario;
  renderMateriasDocenteAdmin();
}

/* ==================== REPORTES ==================== */
function cargarUnidadesReporte(){
  const mid=document.getElementById('reporteMateriaSelect').value;
  const sel=document.getElementById('reporteUnidadSelect');
  if(!mid){ sel.innerHTML='<option value="">-- General --</option>'; return; }
  const mat=obtenerMateria(mid); const num=mat?(mat.unidades||4):4;
  let html='<option value="">-- General --</option>';
  for(let i=1;i<=num;i++){ const n=(dbCache.nombresUnidades[mid]&&dbCache.nombresUnidades[mid][String(i)])||`Unidad ${i}`;
    html+=`<option value="${i}">${n}</option>`; }
  sel.innerHTML=html;
}
function seleccionarFormato(f){ formatoReporte=f;
  document.getElementById('btnFormatoPDF').classList.toggle('selected',f==='pdf');
  document.getElementById('btnFormatoExcel').classList.toggle('selected',f==='excel'); }
function estadoReporte(total){
  const aprobado=total>=UMBRAL_APROBATORIO;
  return {texto:aprobado?'APROBADO':'REPROBADO', aprobado,
          color:aprobado?'#27ae60':'#e74c3c'};
}

function recolectarReporte(){
  const mid=document.getElementById('reporteMateriaSelect').value;
  if(!mid) return null;
  const tipo=document.getElementById('reporteTipoSelect').value;
  const uSel=document.getElementById('reporteUnidadSelect').value;
  const mat=obtenerMateria(mid); const al=obtenerAlumnosPorMateria(mid);
  const numU=mat?(mat.unidades||4):4;
  const etiqueta={alumnos:'Alumnos',asistencia:'Asistencia',calificaciones:'Calificaciones'}[tipo];
  const titulo=`Reporte de ${etiqueta} — ${mat.nombre}`;
  const nombreU=(dbCache.nombresUnidades[mid]&&dbCache.nombresUnidades[mid][String(uSel)])||'';
  const subtitulo=uSel?`Unidad ${uSel}: ${nombreU||''}`:'Todas las unidades';
  let headers=[], rows=[];

  if(tipo==='alumnos'){
    headers=['Matrícula','Nombre','Semestre','Fecha'];
    al.forEach(a=>rows.push({cells:[a.matricula,a.nombre,a.semestre||'—',a.fecha||'—']}));
  }else if(tipo==='asistencia'){
    headers=['Matrícula','Nombre','Asistencias','Faltas','% Asistencia'];
    al.forEach(a=>{
      let tot=0,p=0;
      const unidades=uSel?[parseInt(uSel)]:Array.from({length:numU},(_,i)=>i+1);
      unidades.forEach(u=>{
        const ad=(dbCache.asistencias[mid]&&dbCache.asistencias[mid][String(u)])||{};
        Object.values(ad[a.id]||{}).forEach(v=>{ tot++; if(v)p++; });
      });
      rows.push({cells:[a.matricula,a.nombre,p,tot-p,tot>0?Math.round((p/tot)*100)+'%':'—']});
    });
  }else{
    if(uSel){
      const u=parseInt(uSel);
      const cd=(dbCache.calificaciones[mid]&&dbCache.calificaciones[mid][String(u)])||{numActividades:5,alumnos:{}};
      const numAct=cd.numActividades||5;
      headers=['Matrícula','Nombre'];
      for(let i=1;i<=numAct;i++) headers.push(`A${i}`);
      headers.push('Total','Estado');
      al.forEach(a=>{
        const notas=cd.alumnos[a.id]||new Array(numAct).fill(0);
        let total=0; const cells=[];
        for(let i=0;i<numAct;i++){ const v=parseInt(notas[i])||0; total+=v; cells.push(v); }
        rows.push({cells:[a.matricula,a.nombre,...cells,total], estado:estadoReporte(total)});
      });
    }else{
      headers=['Matrícula','Nombre'];
      for(let u=1;u<=numU;u++){
        const n=(dbCache.nombresUnidades[mid]&&dbCache.nombresUnidades[mid][String(u)])||`U${u}`;
        headers.push(n.length>10?n.substring(0,10)+'…':n);
      }
      headers.push('Promedio','Estado');
      al.forEach(a=>{
        let suma=0,cuenta=0; const cells=[];
        for(let u=1;u<=numU;u++){
          const cd=(dbCache.calificaciones[mid]&&dbCache.calificaciones[mid][String(u)])||{alumnos:{}};
          const notas=cd.alumnos[a.id]||[];
          const t=notas.reduce((s,v)=>s+(parseInt(v)||0),0);
          cells.push(notas.length?t:'—');
          if(notas.length>0){ suma+=t; cuenta++; }
        }
        const prom=cuenta>0?Math.round(suma/cuenta):0;
        rows.push({cells:[a.matricula,a.nombre,...cells,prom], estado:estadoReporte(prom)});
      });
    }
  }
  return {titulo,subtitulo,headers,rows,tipo,mat};
}

function renderizarVistaPrevia(reporte){
  const cont=document.getElementById('reportePreview');
  if(!reporte){
    cont.innerHTML='<p class="empty-state">Selecciona materia, unidad y tipo para ver la vista previa</p>'; return;
  }
  let html=`<div class="reporte-pdf-card" id="reportePdfCard">
    <div class="reporte-titulo">${escaparHtml(reporte.titulo)}</div>
    <div class="reporte-sub">${escaparHtml(reporte.subtitulo)} · Generado el ${hoy()} · PDF: Carta horizontal</div>
    <table><thead><tr>${reporte.headers.map(h=>`<th>${escaparHtml(h)}</th>`).join('')}</tr></thead><tbody>`;
  reporte.rows.forEach(r=>{
    html+='<tr>';
    r.cells.forEach(c=>{ html+=`<td>${escaparHtml(c)}</td>`; });
    if(r.estado){
      html+=`<td style="text-align:center;"><span class="badge ${r.estado.aprobado?'badge-success':'badge-danger'}">${r.estado.texto}</span></td>`;
    }
    html+='</tr>';
  });
  html+='</tbody></table>';
  if(reporte.tipo==='calificaciones'){
    html+=`<div class="reporte-leyenda">
      <span class="badge badge-success">APROBADO ≥ ${UMBRAL_APROBATORIO}</span>
      <span class="badge badge-danger">REPROBADO &lt; ${UMBRAL_APROBATORIO}</span></div>`;
  }
  html+='</div>';
  cont.innerHTML=html;
}

function vistaPreviaReporte(){
  renderizarVistaPrevia(recolectarReporte());
}

/* ---------- PDF: tamaño CARTA (Letter) · orientación HORIZONTAL ---------- */
function pdfTxt(s){   // las fuentes estándar del PDF no incluyen algunos símbolos
  return String(s==null?'':s).replace(/[—–]/g,'-').replace(/…/g,'...').replace(/≥/g,'>=').replace(/≤/g,'<=');
}
async function cargarLogoDataURL(){
  if(window._logoCache!==undefined) return window._logoCache;
  try{
    const url=(typeof LOGO_URL!=='undefined')?LOGO_URL:'/static/imagenes/logo_tecnm.png';
    const img=await new Promise((res,rej)=>{ const i=new Image(); i.onload=()=>res(i); i.onerror=rej; i.src=url; });
    const c=document.createElement('canvas'); c.width=200; c.height=Math.round(img.height*200/img.width);
    c.getContext('2d').drawImage(img,0,0,c.width,c.height);
    window._logoCache=c.toDataURL('image/png');
  }catch(e){ window._logoCache=null; }
  return window._logoCache;
}

async function generarPDFReporte(reporte,nombreArchivo){
  const {jsPDF}=window.jspdf;
  const doc=new jsPDF({orientation:'landscape',unit:'pt',format:'letter'});   // 792 x 612 pt
  const pw=doc.internal.pageSize.getWidth(), ph=doc.internal.pageSize.getHeight();
  const mx=36;

  /* Respaldo si el complemento de tablas no cargó: imagen de la vista previa en carta horizontal */
  if(typeof doc.autoTable!=='function'){
    const card=document.getElementById('reportePdfCard');
    const canvas=await html2canvas(card,{scale:2,backgroundColor:'#ffffff'});
    const ratio=Math.min((pw-2*mx)/canvas.width,(ph-60)/canvas.height);
    doc.addImage(canvas.toDataURL('image/png'),'PNG',mx,30,canvas.width*ratio,canvas.height*ratio);
    doc.save(nombreArchivo); return;
  }

  const logo=await cargarLogoDataURL();
  const xTxt=mx+(logo?54:0);
  const encabezado=()=>{
    if(logo) doc.addImage(logo,'PNG',mx,14,46,46);
    doc.setFont('helvetica','bold'); doc.setFontSize(13); doc.setTextColor(26,35,50);
    doc.text('TecNM Campus Teposcolula',xTxt,32);
    doc.setFont('helvetica','normal'); doc.setFontSize(9); doc.setTextColor(110,120,130);
    doc.text('Sistema de Gestión Escolar',xTxt,46);
    doc.text('Generado el '+hoy(),pw-mx,32,{align:'right'});
    doc.text(pdfTxt(reporte.mat?reporte.mat.nombre:''),pw-mx,46,{align:'right'});
    doc.setDrawColor(44,62,107); doc.setLineWidth(1.4); doc.line(mx,68,pw-mx,68);
  };

  /* Bloque de título (primera página) */
  encabezado();
  const mat=reporte.mat||{};
  doc.setFont('helvetica','bold'); doc.setFontSize(15); doc.setTextColor(26,35,50);
  doc.text(pdfTxt(reporte.titulo),mx,92);
  doc.setFont('helvetica','normal'); doc.setFontSize(10); doc.setTextColor(90,100,110);
  doc.text(pdfTxt(reporte.subtitulo),mx,108);
  const info=[];
  if(mat.clave) info.push('Clave: '+mat.clave);
  if(mat.docente) info.push('Docente: '+mat.docente);
  if(mat.creditos) info.push('Créditos: '+mat.creditos);
  info.push('Alumnos: '+reporte.rows.length);
  if(reporte.tipo==='calificaciones'){
    const ap=reporte.rows.filter(r=>r.estado&&r.estado.aprobado).length;
    info.push('Aprobados: '+ap, 'Reprobados: '+(reporte.rows.length-ap));
  }
  doc.setFontSize(9); doc.text(pdfTxt(info.join('   |   ')),mx,123);

  const hayEstado=reporte.rows.some(r=>r.estado);
  const ultima=reporte.headers.length-1;
  const cuerpo=reporte.rows.map(r=>r.cells.concat(r.estado?[r.estado.texto]:[]).map(pdfTxt));
  const columnStyles={}; for(let i=0;i<reporte.headers.length;i++) columnStyles[i]={halign:i===1?'left':'center'};
  columnStyles[1].cellWidth='auto';

  doc.autoTable({
    head:[reporte.headers.map(pdfTxt)], body:cuerpo, startY:136,
    margin:{top:80,left:mx,right:mx,bottom:44},
    styles:{font:'helvetica',fontSize:reporte.headers.length>12?8:9.5,cellPadding:4.5,lineColor:[225,229,235],lineWidth:0.4,textColor:[40,48,60],valign:'middle'},
    headStyles:{fillColor:[44,62,107],textColor:255,fontStyle:'bold',halign:'center'},
    alternateRowStyles:{fillColor:[244,246,250]},
    columnStyles,
    didParseCell:(data)=>{
      if(data.section!=='body'||!hayEstado) return;
      const r=reporte.rows[data.row.index];
      if(!r||!r.estado) return;
      const col=r.estado.aprobado?[39,174,96]:[231,76,60];
      if(data.column.index===ultima||data.column.index===ultima-1){ data.cell.styles.textColor=col; data.cell.styles.fontStyle='bold'; }
    },
    didDrawPage:(data)=>{ if(data.pageNumber>1) encabezado(); }
  });

  /* Leyenda de calificaciones */
  if(reporte.tipo==='calificaciones'){
    let y=doc.lastAutoTable.finalY+18;
    if(y>ph-60){ doc.addPage(); encabezado(); y=96; }
    doc.setFont('helvetica','bold'); doc.setFontSize(9);
    doc.setTextColor(39,174,96); doc.text('APROBADO: Total >= '+UMBRAL_APROBATORIO,mx,y);
    doc.setTextColor(231,76,60); doc.text('REPROBADO: Total < '+UMBRAL_APROBATORIO,mx+170,y);
  }

  /* Pie de página con numeración */
  const n=doc.getNumberOfPages();
  for(let i=1;i<=n;i++){
    doc.setPage(i);
    doc.setDrawColor(200,205,212); doc.setLineWidth(0.6); doc.line(mx,ph-32,pw-mx,ph-32);
    doc.setFont('helvetica','normal'); doc.setFontSize(8.5); doc.setTextColor(120,130,140);
    doc.text('TecNM Campus Teposcolula - Sistema de Gestión Escolar',mx,ph-19);
    doc.text(`Página ${i} de ${n}`,pw-mx,ph-19,{align:'right'});
  }
  doc.save(nombreArchivo);
}

async function generarReporteSeleccionado(descargar){
  const reporte=recolectarReporte();
  if(!reporte){ alert('Selecciona una materia para generar el reporte'); return; }
  renderizarVistaPrevia(reporte);
  if(descargar===false) return;
  const uArch=document.getElementById('reporteUnidadSelect').value;
  const base=`reporte_${reporte.tipo}_${(reporte.mat.nombre||'reporte').replace(/\s+/g,'_').toLowerCase()}${uArch?'_unidad'+uArch:''}`;
  if(formatoReporte==='excel'){
    const aoa=[reporte.headers];
    reporte.rows.forEach(r=>aoa.push(r.cells.concat(r.estado?[r.estado.texto]:[])));
    const ws=XLSX.utils.aoa_to_sheet(aoa); const wb=XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb,ws,'Reporte');
    XLSX.writeFile(wb,`${base}.xlsx`);
    alert('✅ Reporte Excel descargado');
  }else{
    try{
      await generarPDFReporte(reporte,`${base}.pdf`);
      alert('✅ Reporte PDF descargado (Carta · horizontal)');
    }catch(e){ alert('❌ No se pudo generar el PDF: '+e.message); }
  }
}

/* ==================== INICIALIZACIÓN ==================== */
function init(){
  document.querySelectorAll('.menu-item[data-page]').forEach(i=>{ i.addEventListener('click',()=>cambiarPagina(i.dataset.page)); });
  poblarSelectMaterias('dashMateriaSelect',true); poblarSelectMaterias('asistenciaMateriaSelect');
  poblarSelectMaterias('califMateriaSelect'); poblarSelectMaterias('reporteMateriaSelect');
  poblarSelectMaterias('alumnoFiltroMateria',true);
  actualizarDashboard();
  const f=document.getElementById('fechaAsistencia'); if(f) f.value=hoy();
}
document.addEventListener('DOMContentLoaded',async()=>{
  const s=sessionStorage.getItem('tennm_sesion');
  if(!s) return;
  try{
    const r=await fetch('/api/me'); const m=await r.json();
    if(!m.exito){ sessionStorage.removeItem('tennm_sesion'); return; }
    sesionActual=JSON.parse(s);
    if(m.correo!==undefined){ sesionActual.correo=m.correo||''; sesionActual.celular=m.celular||''; }
    iniciarSistema();
  }catch(e){ sessionStorage.removeItem('tennm_sesion'); }
});