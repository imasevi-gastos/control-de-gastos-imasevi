const $=s=>document.querySelector(s);
const esc=v=>String(v??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
const cent=n=>Math.round(Number(n||0)*100);
const suma=(a,f)=>a.reduce((s,x)=>s+cent(f(x)),0)/100;
const num=n=>Number(n||0).toLocaleString("en-US",{minimumFractionDigits:2,maximumFractionDigits:2});
const iso=d=>d.getFullYear()+"-"+String(d.getMonth()+1).padStart(2,"0")+"-"+String(d.getDate()).padStart(2,"0");
const hoy=()=>iso(new Date());
const fecha=s=>s?s.split("-").reverse().join("/"):"—";
const dias=s=>Math.round((new Date(s+"T00:00")-new Date(hoy()+"T00:00"))/864e5);
const uid=()=>crypto.randomUUID?crypto.randomUUID():"10000000-1000-4000-8000-100000000000".replace(/[018]/g,c=>(c^crypto.getRandomValues(new Uint8Array(1))[0]&15>>c/4).toString(16));

const ROLES={admin:"Administrador",capturador:"Capturador",consulta:"Consulta"};
const GRUPOS={"Gastos operativos":"5.1","Gastos de personal":"5.2","Impuestos y tasas":"5.3","Gastos financieros":"5.4","Préstamos por pagar":"2.1"};
const TIPOS={cuenta:"Cuentas contables",tercero:"Proveedores y beneficiarios",empresa:"Empresas",vehiculo:"Vehículos (placas)"};
// qué campos pide el formulario según el tipo de cuenta
const PLANTILLAS={
 general:{t:"Gasto general",ref:"N.º de factura"},
 servicio:{t:"Servicio (luz, agua, teléfono…)",ref:"N.º de cliente o contrato",per:"Periodo facturado"},
 personal:{t:"Salarios y personal",ref:"N.º de planilla o recibo",per:"Periodo de pago",benef:"Colaborador"},
 poliza:{t:"Póliza de vehículo",ref:"N.º de póliza",placa:true,vig:true},
 vehiculo:{t:"Gasto de vehículo (combustible, mantenimiento, placa)",ref:"N.º de factura",placa:true},
 prestamo:{t:"Préstamo",ref:"N.º de préstamo",per:"Cuota"},
 prestamo_auto:{t:"Préstamo de auto",ref:"N.º de préstamo",per:"Cuota",placa:true}};
const METODOS=["Transferencia / ACH","Cheque","Efectivo","Tarjeta","Yappy"];
const DOM="@gastos.example.com";
const aCorreo=u=>{u=u.trim().toLowerCase();return u.includes("@")?u:u+DOM};
const corto=e=>String(e||"").replace(DOM,"");
const CFG=window.CONFIG||{},nube=!!(CFG.SUPABASE_URL&&CFG.SUPABASE_KEY);
let sb,yo,DB={},vista="inicio",editando=null;
const F={q:"",estado:"pend",anio:new Date().getFullYear(),desde:hoy().slice(0,4)+"-01-01",hasta:hoy()};
const esAdmin=()=>yo.rol==="admin",captura=()=>yo.rol!=="consulta";

/* ---------- almacenamiento ---------- */
const TABLAS=["usuarios","catalogo","documentos","pagos","cierres","adjuntos"];
const clave=t=>t==="usuarios"?"email":t==="cierres"?"periodo":"id";
function leer(){let d;try{d=JSON.parse(localStorage.getItem("contable4"))}catch{}if(!d&&window.DEMO_DATOS)d=JSON.parse(JSON.stringify(window.DEMO_DATOS));d=d||{};d.bitacora??=[];for(const t of TABLAS)d[t]??=[];return d}
const escribir=d=>localStorage.setItem("contable4",JSON.stringify(d));
async function todo(t){let out=[],i=0;for(;;){const{data,error}=await sb.from(t).select("*").order(clave(t)).range(i,i+999);if(error)throw error;out=out.concat(data);if(data.length<1000)return out;i+=1000}}
async function cargar(){
 let email;
 if(nube){const r=await Promise.all(TABLAS.map(todo));TABLAS.forEach((t,i)=>DB[t]=r[i]);email=(await sb.auth.getSession()).data.session?.user.email.toLowerCase()}
 else{DB=leer();email=sessionStorage.getItem("usuario")}
 yo=DB.usuarios.find(u=>u.email===email);
 if(yo?.estado==="pendiente")throw new Error("Su solicitud está pendiente de aprobación del administrador.");
 if(yo?.estado!=="activo")throw new Error("Este usuario no tiene acceso. Consulte al administrador.");
 if(!nube&&!esAdmin()){DB.catalogo=DB.catalogo.filter(c=>!c.reservado);DB.documentos=DB.documentos.filter(d=>!d.reservado);
  const ids=new Set(DB.documentos.map(d=>d.id));DB.pagos=DB.pagos.filter(p=>ids.has(p.documento_id));DB.adjuntos=DB.adjuntos.filter(a=>ids.has(a.documento_id))}
}
const cerrado=(f,c)=>c.some(x=>x.periodo===f.slice(0,7)&&x.cerrado);
/* En modo de prueba se repiten las reglas que en la nube aplica la base de datos */
function reglasLocales(t,fila,previo,d){
 const ahora=new Date().toISOString();
 if(t==="documentos"){if(previo){fila.registrado_por=previo.registrado_por;fila.registrado_en=previo.registrado_en;fila.modificado_por=yo.email;fila.modificado_en=ahora}else{fila.registrado_por=yo.email;fila.registrado_en=ahora}}
 if(t==="pagos"){if(previo)fila.anulado_por=yo.email;else{fila.registrado_por=yo.email;fila.registrado_en=ahora}}
 if(t==="usuarios"&&previo&&(fila.rol!==previo.rol||fila.estado!==previo.estado)){fila.aprobado_por=yo.email;fila.aprobado_en=ahora}
 const abierto=f=>{if(cerrado(f,d.cierres))throw new Error("El periodo "+f.slice(0,7)+" está cerrado.")};
 const pagado=id=>suma(d.pagos.filter(p=>p.documento_id===id&&!p.anulado),p=>p.monto);
 if(t==="documentos"){if(previo){abierto(previo.fecha);const g=pagado(fila.id);if(g>0&&(fila.anulado||fila.monto==null||fila.monto<g||fila.cuenta_id!==previo.cuenta_id))throw new Error("El documento tiene pagos: anúlelos antes de cambiarlo.")}
  abierto(fila.fecha);fila.reservado=d.catalogo.find(c=>c.id===fila.cuenta_id)?.grupo==="Gastos de personal";
  if(!previo)fila.numero=Math.max(0,...d.documentos.map(x=>x.numero))+1}
 if(t==="pagos"){abierto(fila.fecha);if(!previo){const doc=d.documentos.find(x=>x.id===fila.documento_id);if(doc.anulado||doc.monto==null||cent(pagado(doc.id))+cent(fila.monto)>cent(doc.monto))throw new Error("El pago supera el saldo.")}}
 if(t==="catalogo"){if(d.catalogo.some(c=>c.id!==fila.id&&c.tipo===fila.tipo&&c.nombre.toLowerCase()===fila.nombre.toLowerCase()))throw new Error("Ya existe en el catálogo: "+fila.nombre);
  if(fila.tipo==="cuenta"&&!fila.codigo){const pre=GRUPOS[fila.grupo];fila.codigo=pre+"."+String(Math.max(0,...d.catalogo.filter(c=>c.codigo?.startsWith(pre+".")).map(c=>+c.codigo.split(".")[2]))+1).padStart(2,"0")}}
}
async function guardar(t,fila,nuevo){
 if(nube){const x={...fila};delete x.clave;if(t==="documentos")delete x.numero;
  const q=sb.from(t);const{data,error}=await (nuevo?q.insert(x):q.update(x).eq(clave(t),x[clave(t)])).select();
  if(error)throw error;if(!data.length)throw new Error("Su rol no permite este cambio.");return}
 const d=leer(),k=clave(t),i=d[t].findIndex(x=>x[k]===fila[k]);
 const permitido=esAdmin()||(captura()&&(t==="documentos"&&!fila.anulado||(nuevo&&(t==="pagos"||t==="adjuntos"||t==="catalogo"&&fila.tipo!=="cuenta"))));
 if(!permitido)throw new Error("Su rol no permite este cambio.");
 reglasLocales(t,fila,i<0?null:d[t][i],d);
 if(i<0)d[t].push(fila);else d[t][i]={...d[t][i],...fila};
 d.bitacora.push({momento:new Date().toISOString(),usuario:yo.email,tabla:t,accion:i<0?"INSERT":"UPDATE",id:fila[k]});escribir(d);
}

/* ---------- cálculos ---------- */
const cat=id=>DB.catalogo.find(c=>c.id===id);
const nom=id=>cat(id)?.nombre||"";
const pagosDe=d=>DB.pagos.filter(p=>p.documento_id===d.id&&!p.anulado);
const pagado=d=>suma(pagosDe(d),p=>p.monto);
const saldo=d=>d.monto==null?null:(cent(d.monto)-cent(pagado(d)))/100;
const vivo=d=>!d.anulado,pendiente=d=>vivo(d)&&(d.monto==null||saldo(d)>0);
const quien=e=>e?DB.usuarios.find(u=>u.email===e)?.nombre||corto(e):"—";
const momento=t=>t?new Date(t).toLocaleString("es-PA",{dateStyle:"short",timeStyle:"short"}):"";
const rastro=d=>d.registrado_por?"Registró: "+quien(d.registrado_por)+" · "+momento(d.registrado_en):"Carga inicial del sistema";
const cxp=n=>"CxP-"+String(n).padStart(4,"0");
function estado(d){
 if(d.anulado)return["Anulado",""];if(!pendiente(d))return["Pagado",""];
 if(d.monto==null)return["Falta monto","amb"];
 if(d.vence&&dias(d.vence)<0)return["Vencido","rojo"];
 if(d.vence&&dias(d.vence)<=7)return["Vence pronto","amb"];
 return[pagado(d)>0?"Abonado":"Pendiente",""];
}
function avisos(){
 const A=[],mes=hoy().slice(0,7),h=new Date(),quedan=new Date(h.getFullYear(),h.getMonth()+1,0).getDate()-h.getDate();
 for(const d of DB.documentos.filter(vivo)){
  if(pendiente(d)){
   if(d.vence&&dias(d.vence)<0)A.push([1,"Vencido desde el "+fecha(d.vence),d]);
   else if(d.vence&&dias(d.vence)<=7)A.push([2,"Vence el "+fecha(d.vence),d]);
   else if(cat(d.cuenta_id)?.alerta&&!pagosDe(d).some(p=>p.fecha.startsWith(mes)))A.push([quedan<=10?1:3,"Sin pago este mes (quedan "+quedan+" días)",d]);
  }
  if(d.vigencia){const n=dias(d.vigencia);if(n>=-30&&n<=30)A.push([n<0?1:2,(n<0?"Vigencia terminada el ":"Vigencia termina el ")+fecha(d.vigencia)+": confirme la renovación",d])}
 }
 return A.sort((a,b)=>a[0]-b[0]);
}
function siguiente(s,rep){
 const[y,m,d]=s.split("-").map(Number);
 if(rep==="quincenal"){const u=new Date(y,m,0).getDate();return d<=15?iso(new Date(y,m-1,d===15?u:Math.min(d+15,u))):iso(new Date(y,m,d===u?15:Math.min(d-15,28)))}
 const M=m-1+(rep==="anual"?12:1),u=new Date(y,M+1,0).getDate();
 return iso(new Date(y,M,d===new Date(y,m,0).getDate()?u:Math.min(d,u)));
}

/* ---------- reportes ---------- */
document.head.insertAdjacentHTML("beforeend",`<style>
.rep{table-layout:auto}.rep th:not(:first-child){text-align:right}.rep td,.rep th{padding:8px 5px}
.falta{color:#b42318;font-weight:700}.ok{color:#1b5e3a;font-weight:700}
@media(max-width:600px){.rep{font-size:12px}.rep td,.rep th{padding:6px 2px}}
</style>`);
const VISTAS={saldos:"¿Cuánto falta?",pagos:"Pagos hechos",fechas:"Cuándo pagar",meses:"Gasto por mes",actividad:"Actividad"};
const AGRUPAR={vehiculo_id:"Placa",tercero_id:"Proveedor",cuenta_id:"Tipo de gasto",empresa_id:"Empresa"};
Object.assign(F,{rep:"saldos",por:"vehiculo_id",empresa:"",solo:"todo"});
const estadoGrupo=(pag,falta,sinMonto)=>falta>0?(pag>0?"Abonado":"Sin pagos"):sinMonto?"Falta el monto":"Pagado";
/* documentos vigentes; en todos los cuadros: Total = Pagado + Falta */
function grupos(){
 const m=new Map();
 for(const d of DB.documentos.filter(d=>vivo(d)&&(!F.empresa||d.empresa_id===F.empresa))){
  const k=nom(d[F.por])||"Sin "+AGRUPAR[F.por].toLowerCase();
  if(!m.has(k))m.set(k,[]);m.get(k).push(d);
 }
 return[...m].map(([nombre,docs])=>{const con=docs.filter(d=>d.monto!=null);
  return{nombre,docs,total:suma(con,d=>d.monto),pagado:suma(con,pagado),falta:suma(con,saldo),sinMonto:docs.length-con.length}})
  .filter(g=>F.solo==="todo"||g.falta>0||g.sinMonto).sort((a,b)=>a.nombre.localeCompare(b.nombre));
}
/* cada informe devuelve [título, encabezados, filas] para la descarga a Excel */
function saldos(){
 const f=[];for(const g of grupos())for(const d of g.docs){if(F.solo!=="todo"&&!pendiente(d))continue;
  f.push([g.nombre,cxp(d.numero),nom(d.empresa_id),nom(d.tercero_id),d.concepto,d.referencia,d.monto==null?"Falta el monto":Number(d.monto),pagado(d),d.monto==null?"":saldo(d),fecha(d.vence)])}
 return["Saldos",[AGRUPAR[F.por],"Documento","Empresa","Proveedor","Concepto","Referencia","Total","Pagado","Falta por pagar","Fecha límite"],f];
}
const pagosDelPeriodo=()=>DB.pagos.filter(p=>!p.anulado&&p.fecha>=F.desde&&p.fecha<=F.hasta).sort((a,b)=>b.fecha.localeCompare(a.fecha))
 .map(p=>({p,d:DB.documentos.find(x=>x.id===p.documento_id)}));
function pagos(){
 return["Pagos hechos",["Fecha","Placa","Proveedor","Concepto","Referencia","Documento","Forma","Banco","Comprobante","Monto","Interés","Registró"],
  pagosDelPeriodo().map(({p,d})=>[fecha(p.fecha),nom(d.vehiculo_id),nom(d.tercero_id),d.concepto,d.referencia,cxp(d.numero),p.metodo,p.banco,p.comprobante,Number(p.monto),Number(p.interes),quien(p.registrado_por)])];
}
const TRAMOS=[["Vencido",d=>d.vence&&dias(d.vence)<0],["En los próximos 30 días",d=>d.vence&&dias(d.vence)>=0&&dias(d.vence)<=30],["Más adelante",d=>d.vence&&dias(d.vence)>30],["Sin fecha límite (agréguela con «Editar»)",d=>!d.vence]];
const porFecha=cumple=>DB.documentos.filter(d=>pendiente(d)&&cumple(d)).sort((a,b)=>(a.vence||"9999").localeCompare(b.vence||"9999")||a.numero-b.numero);
function fechas(){
 return["Cuándo pagar",["Cuándo","Fecha límite","Placa","Proveedor","Concepto","Referencia","Falta por pagar"],
  TRAMOS.flatMap(([t,c])=>porFecha(c).map(d=>[t,fecha(d.vence),nom(d.vehiculo_id),nom(d.tercero_id),d.concepto,d.referencia,d.monto==null?"Falta el monto":saldo(d)]))];
}
const MESES=["Enero","Febrero","Marzo","Abril","Mayo","Junio","Julio","Agosto","Septiembre","Octubre","Noviembre","Diciembre"];
function datosMeses(){
 const y=String(F.anio),m={};
 const pon=(mes,nombre,v)=>{const x=m[mes]??={};x[nombre]=(x[nombre]||0)+cent(v)};
 for(const d of DB.documentos.filter(vivo)){const c=cat(d.cuenta_id);if(!c)continue;
  if(c.grupo!=="Préstamos por pagar"){if(!d.saldo_inicial&&d.monto!=null&&d.fecha.startsWith(y))pon(+d.fecha.slice(5,7)-1,c.nombre,d.monto)}
  else for(const p of pagosDe(d))if(p.fecha.startsWith(y)&&p.interes>0)pon(+p.fecha.slice(5,7)-1,"Intereses de préstamos",p.interes)}
 return Object.keys(m).map(Number).sort((a,b)=>a-b).map(i=>[MESES[i],Object.entries(m[i]).map(([n,v])=>[n,v/100]).sort((a,b)=>b[1]-a[1])]);
}
function meses(){return["Gasto por mes "+F.anio,["Mes","Tipo de gasto","Monto"],datosMeses().flatMap(([mes,l])=>l.map(([n,v])=>[mes,n,v]))]}
function actividad(){
 const f=[];const pon=(cuando,usr,accion,d,monto)=>{if(!cuando)return;const dia=iso(new Date(cuando));if(dia>=F.desde&&dia<=F.hasta)f.push([cuando,momento(cuando),quien(usr),accion,cxp(d.numero),d.concepto,Number(monto||0)])};
 for(const d of DB.documentos){pon(d.registrado_en,d.registrado_por,"Registró el gasto",d,d.monto);pon(d.modificado_en,d.modificado_por,d.anulado?"Anuló el gasto":"Modificó el gasto (último cambio)",d,d.monto)}
 for(const p of DB.pagos){const d=DB.documentos.find(x=>x.id===p.documento_id);pon(p.registrado_en,p.registrado_por,p.anulado?"Registró un pago (luego anulado)":"Registró un pago",d,p.monto)}
 return["Actividad por usuario",["Fecha y hora","Usuario","Acción","Documento","Concepto","Monto"],f.sort((a,b)=>b[0].localeCompare(a[0])).map(r=>r.slice(1))];
}
const REPORTES={saldos,pagos,fechas,meses,actividad};
const nada=t=>`<div class="caja">${t}</div>`;
const opciones=(id,ops,v)=>`<select id="${id}">${ops.map(([k,t])=>`<option value="${esc(k)}" ${k===v?"selected":""}>${esc(t)}</option>`).join("")}</select>`;
const rango=()=>`<label>Desde<input type="date" id="desde" value="${F.desde}"></label><label>Hasta<input type="date" id="hasta" value="${F.hasta}"></label>`;
const CUADROS={
 saldos(){
  const G=grupos(),total=suma(G,g=>g.total),pag=suma(G,g=>g.pagado),falta=suma(G,g=>g.falta),sm=G.reduce((s,g)=>s+g.sinMonto,0);
  const filtros=`<label>Ver por${opciones("por",Object.entries(AGRUPAR),F.por)}</label><label>Empresa${opciones("empresa",[["","Todas"],...DB.catalogo.filter(c=>c.tipo==="empresa").map(c=>[c.id,c.nombre])],F.empresa)}</label><label>Mostrar${opciones("solo",[["todo","Todo"],["falta","Solo lo que falta"]],F.solo)}</label>`;
  return[filtros,`<div class="res"><div class="caja">Total de gastos<b>B/. ${num(total)}</b></div><div class="caja">Ya pagado<b>B/. ${num(pag)}</b></div><div class="caja">Falta por pagar<b class="falta">B/. ${num(falta)}</b></div></div>
   ${sm?nada(`<b class="amb">${sm} gasto(s) sin monto.</b> No están sumados; complételos con «Editar».`):""}
   ${G.length?`<div class="caja"><table class="rep"><tr><th>${AGRUPAR[F.por]}</th><th>Total</th><th>Pagado</th><th>Falta</th></tr>
   ${G.map(g=>{const vacio=g.sinMonto===g.docs.length,n=v=>vacio?"—":num(v);return`<tr><td><b>${esc(g.nombre)}</b><br><small>${estadoGrupo(g.pagado,g.falta,g.sinMonto)}</small></td><td class="n">${n(g.total)}</td><td class="n">${n(g.pagado)}</td><td class="n ${g.falta>0?"falta":"ok"}">${n(g.falta)}</td></tr>`}).join("")}
   <tr class="t"><td>TOTAL</td><td class="n">${num(total)}</td><td class="n">${num(pag)}</td><td class="n">${num(falta)}</td></tr></table></div>
   <h3>Detalle</h3>${G.map(g=>`<details class="caja"><summary><b>${esc(g.nombre)}</b> · falta B/. ${num(g.falta)}</summary>${g.docs.filter(d=>F.solo==="todo"||pendiente(d)).map(d=>`<p>${esc(d.concepto)} ${esc(d.referencia)}<br><small>${esc(nom(d.tercero_id))} · ${d.monto==null?"Falta el monto":`Total ${num(d.monto)} · Pagado ${num(pagado(d))} · <b>Falta ${num(saldo(d))}</b>`}${pagosDe(d).map(p=>`<br>✓ Pago del ${fecha(p.fecha)}: B/. ${num(p.monto)}`).join("")}</small><br><button data-ver="${d.id}">Ver o pagar</button></p>`).join("")}</details>`).join("")}`:nada("No hay gastos para mostrar.")}`];
 },
 pagos(){
  const L=pagosDelPeriodo(),t=suma(L,x=>x.p.monto);
  return[rango(),`<div class="res"><div class="caja">Pagado en estas fechas<b>B/. ${num(t)}</b><small>${L.length} pago(s)</small></div></div>${L.length?`<div class="caja"><table class="rep"><tr><th>Fecha y detalle</th><th>Monto</th></tr>${L.map(({p,d})=>`<tr><td><b>${fecha(p.fecha)}</b> · ${esc(nom(d.vehiculo_id)||nom(d.tercero_id))}<br><small>${esc(d.concepto)} ${esc(d.referencia)}<br>${esc(p.metodo)} ${esc(p.banco)} ${esc(p.comprobante)}</small></td><td class="n">${num(p.monto)}</td></tr>`).join("")}<tr class="t"><td>TOTAL</td><td class="n">${num(t)}</td></tr></table></div>`:nada("No hay pagos en estas fechas.")}`];
 },
 fechas(){
  return["",TRAMOS.map(([t,c])=>{const L=porFecha(c);return L.length?`<div class="caja"><h3>${t}: B/. ${num(suma(L,d=>saldo(d)||0))}</h3><table class="rep"><tr><th>Detalle</th><th>Falta</th></tr>${L.map(d=>`<tr><td><b>${esc(nom(d.vehiculo_id)||nom(d.tercero_id))}</b>${d.vence?" · "+fecha(d.vence):""}<br><small>${esc(d.concepto)} ${esc(d.referencia)}</small></td><td class="n">${d.monto==null?"Sin monto":num(saldo(d))}<br><button data-ver="${d.id}">Ver</button></td></tr>`).join("")}</table></div>`:""}).join("")||nada("No hay nada pendiente de pago.")];
 },
 meses(){
  const M=datosMeses();
  return[`<label>Año<input type="number" id="anio" value="${F.anio}"></label>`,(M.length?M.map(([mes,l])=>`<div class="caja"><h3>${mes}: B/. ${num(suma(l,x=>x[1]))}</h3><table class="rep">${l.map(([n,v])=>`<tr><td>${esc(n)}</td><td class="n">${num(v)}</td></tr>`).join("")}</table></div>`).join(""):nada("No hay gastos registrados en ese año."))+`<small>Cuenta cada gasto en el mes de su fecha, esté pagado o no. No incluye las deudas que ya existían al empezar.</small>`];
 },
 actividad(){
  const[,cab,f]=actividad();
  return[rango(),f.length?`<div class="caja"><table class="rep"><tr><th>Quién y qué hizo</th><th>Monto</th></tr>${f.map(r=>`<tr><td><b>${esc(r[1])}</b> · ${esc(r[2])}<br><small>${esc(r[0])} · ${esc(r[3])} · ${esc(r[4])}</small></td><td class="n">${num(r[5])}</td></tr>`).join("")}</table></div>`:nada("Sin movimientos en estas fechas.")];
 }
};
const EXPLICA={saldos:"Cuánto suman los gastos, cuánto se ha pagado y cuánto falta.",pagos:"El dinero que ha salido entre dos fechas.",fechas:"Lo pendiente, ordenado por fecha límite.",meses:"En qué se ha gastado cada mes.",actividad:"Quién registró o cambió cada cosa."};

/* ---------- pantallas ---------- */
const lineaAviso=([n,t,d])=>`<div class="caja fila" style="justify-content:space-between"><div style="min-width:0"><b class="${n===1?"rojo":n===2?"amb":""}">${esc(t)}</b><br>${esc([nom(d.empresa_id),nom(d.vehiculo_id),d.referencia||d.concepto].filter(Boolean).join(" · "))}</div><div>${!pendiente(d)?"Pagado":d.monto==null?"Sin monto":"B/. "+num(saldo(d))}</div></div>`;
const PANTALLAS={
 inicio(){
  const P=DB.documentos.filter(d=>pendiente(d)&&d.monto!=null),A=avisos(),mes=hoy().slice(0,7);
  return`<div class="res"><div class="caja">Cuentas por pagar<b>B/. ${num(suma(P,saldo))}</b></div><div class="caja">Vencido<b class="rojo">B/. ${num(suma(P.filter(d=>d.vence&&dias(d.vence)<0),saldo))}</b></div><div class="caja">Pagado este mes<b>B/. ${num(suma(DB.pagos.filter(p=>!p.anulado&&p.fecha.startsWith(mes)),p=>p.monto))}</b></div></div>
  ${!nube&&esAdmin()&&!DB.documentos.length?`<div class="caja"><b>Modo de prueba.</b> Cargue datos-iniciales.json para ver sus pólizas.<br><input type="file" id="importar" accept=".json"></div>`:""}
  <div class="caja"><h3>Por pagar según el grupo contable</h3><table>${Object.keys(GRUPOS).map(g=>[g,suma(P.filter(d=>cat(d.cuenta_id)?.grupo===g),saldo)]).filter(x=>x[1]).map(([g,v])=>`<tr><td>${g}</td><td class="n">${num(v)}</td></tr>`).join("")||"<tr><td>Sin saldos pendientes.</td></tr>"}</table></div>
  <h3>Avisos</h3>${A.length?A.map(lineaAviso).join(""):`<div class="caja">No hay avisos.</div>`}`},
 documentos(){
  return`<div class="fila" style="margin-bottom:10px">${captura()?`<button class="p" data-nuevo>Registrar gasto</button>`:""}<input id="q" placeholder="Buscar placa, póliza, cuenta, proveedor…" value="${esc(F.q)}" style="flex:1 1 200px">
   <select id="estado">${[["pend","Pendientes"],["pag","Pagados"],["todos","Todos"]].map(([v,t])=>`<option value="${v}" ${F.estado===v?"selected":""}>${t}</option>`).join("")}</select></div><div id="lista">${lista()}</div>`},
 reportes(){
  const[filtros,cuerpo]=CUADROS[F.rep]();
  return`<div class="fila" style="margin-bottom:10px">${Object.entries(VISTAS).map(([k,t])=>`<button data-rep="${k}" class="${k===F.rep?"p":""}">${t}</button>`).join("")}</div>
  <p>${EXPLICA[F.rep]}</p><div class="caja fila">${filtros}<button data-csv="${F.rep}">Descargar para Excel</button></div>${cuerpo}`},
 catalogos(){
  return Object.entries(TIPOS).map(([t,tit])=>`<div class="caja"><h3>${tit}</h3><table>${DB.catalogo.filter(c=>c.tipo===t).sort((a,b)=>(a.codigo||a.nombre).localeCompare(b.codigo||b.nombre)).map(c=>`<tr><td>${esc(c.codigo||"")}</td><td>${esc(c.nombre)}<br><small>${esc(c.grupo||"")}${c.tipo==="cuenta"?" · "+esc(PLANTILLAS[c.plantilla]?.t):""}${c.alerta?" · avisa cada mes":""}${c.activo?"":" · inactivo"}</small></td><td class="n">${esAdmin()?`<button data-cat="${c.id}">Editar</button>`:""}</td></tr>`).join("")}</table>${(t==="cuenta"?esAdmin():captura())?`<button data-catnuevo="${t}">Agregar</button>`:""}</div>`).join("")},
 admin(){
  const meses=[...Array(12)].map((_,i)=>{const d=new Date();d.setDate(1);d.setMonth(d.getMonth()-i);return iso(d).slice(0,7)});
  const fila=u=>`<tr><td>${esc(u.nombre)}<br><small>${esc(corto(u.email))}${u.aprobado_por?" · decidió "+esc(quien(u.aprobado_por))+" "+momento(u.aprobado_en):""}</small></td><td>${u.estado==="pendiente"?"Pendiente":ROLES[u.rol]||"Sin rol"}${u.estado==="bloqueado"?" (bloqueado)":""}</td><td class="n">${u.email===yo.email?"Usted":`<button class="${u.estado==="pendiente"?"p":""}" data-usuario="${esc(u.email)}">${u.estado==="pendiente"?"Revisar":"Editar"}</button>`}</td></tr>`;
  const P=DB.usuarios.filter(u=>u.estado==="pendiente");
  return`<div class="caja"><h3>Invitar al equipo</h3><small>Envíe este enlace. Cada persona se registra y aparece abajo para que la apruebe.</small><div class="fila"><input id="enlace" readonly value="${esc(location.href.split("#")[0])}" style="flex:1 1 220px"><button id="copiar">Copiar enlace</button></div></div>
  <div class="caja"><h3>Solicitudes por aprobar (${P.length})</h3>${P.length?`<table>${P.map(fila).join("")}</table>`:"<small>No hay solicitudes. Cada persona se registra desde la pantalla de ingreso.</small>"}</div>
  <div class="caja"><h3>Usuarios y roles</h3><table>${DB.usuarios.filter(u=>u.estado!=="pendiente").map(fila).join("")}</table></div>
  <div class="caja"><h3>Cierre de mes</h3><small>Un mes cerrado no admite registrar, cambiar ni anular movimientos con fecha de ese mes.</small><table>${meses.map(m=>{const c=cerrado(m+"-01",DB.cierres);return`<tr><td>${m.slice(5)}/${m.slice(0,4)}</td><td>${c?"Cerrado":"Abierto"}</td><td class="n"><button data-cierre="${m}">${c?"Reabrir":"Cerrar"}</button></td></tr>`}).join("")}</table></div>`}
};
function lista(){
 const q=F.q.toLowerCase();
 const L=DB.documentos.filter(d=>(F.estado==="todos"||(F.estado==="pend"?pendiente(d):vivo(d)&&!pendiente(d)))&&[cxp(d.numero),d.concepto,d.referencia,nom(d.empresa_id),nom(d.tercero_id),nom(d.cuenta_id),nom(d.vehiculo_id)].join(" ").toLowerCase().includes(q))
  .sort((a,b)=>(a.vence||"9999").localeCompare(b.vence||"9999")||a.numero-b.numero);
 return`<div class="caja">${L.length?`<table><tr><th>Documento</th><th>Detalle</th><th class="n">Saldo</th></tr>${L.map(d=>{const[t,c]=estado(d);return`<tr><td>${cxp(d.numero)}<br><small>${fecha(d.fecha)}</small><br><b class="${c}">${t}</b></td>
 <td><b>${esc(nom(d.empresa_id))}${d.vehiculo_id?" · "+esc(nom(d.vehiculo_id)):""}</b><br>${esc(d.concepto)} ${esc(d.referencia)}${d.periodo?" · "+esc(d.periodo):""}<br><small>${esc(cat(d.cuenta_id)?.codigo)} ${esc(nom(d.cuenta_id))} · ${esc(nom(d.tercero_id))}<br>Vence: ${fecha(d.vence)}${d.vigencia?" · Vigencia: "+fecha(d.vigencia):""}${d.anulado?" · Motivo: "+esc(d.motivo):""}<br>${esc(rastro(d))}</small></td>
 <td class="n">${d.monto==null?"Sin monto":num(d.anulado?0:saldo(d))}<br><button class="p" data-ver="${d.id}">${captura()&&pendiente(d)?"Pagar":"Ver"}</button>${captura()&&!d.anulado?` <button data-editar="${d.id}">Editar</button>`:""}</td></tr>`}).join("")}</table>`:"No hay documentos en esta vista."}</div>`;
}
function pintar(){
 const menu={inicio:"Inicio",documentos:"Cuentas por pagar",reportes:"Reportes",catalogos:"Catálogos",...(esAdmin()?{admin:"Administración"+(DB.usuarios.some(u=>u.estado==="pendiente")?" ("+DB.usuarios.filter(u=>u.estado==="pendiente").length+")":"")}:{})};
 $("#nav").innerHTML=Object.entries(menu).map(([v,t])=>`<button data-v="${v}" class="${v===vista?"p":""}">${t}</button>`).join("");
 if(!menu[vista])vista="inicio";
 $("#main").innerHTML=PANTALLAS[vista]();
 $("#modo").textContent=(nube?"":"Modo de prueba · ")+yo.nombre+" ("+ROLES[yo.rol]+")";
}


/* ---------- archivos adjuntos y lectura de facturas ---------- */
const MAXIMO=10*1024*1024, TIPOS_ARCHIVO="image/jpeg,image/png,image/webp,application/pdf";
const campoArchivo=(texto)=>`<label style="grid-column:1/-1">${texto}<input type="file" id="archivo" accept="${TIPOS_ARCHIVO}"></label>`;
function idb(){return new Promise((ok,no)=>{const r=indexedDB.open("gastos-archivos",1);r.onupgradeneeded=()=>r.result.createObjectStore("f");r.onsuccess=()=>ok(r.result);r.onerror=()=>no(r.error)})}
async function idbHacer(modo,fn){const db=await idb();return new Promise((ok,no)=>{const t=db.transaction("f",modo),r=fn(t.objectStore("f"));t.oncomplete=()=>ok(r.result);t.onerror=()=>no(t.error)})}
const lienzo=(w,h)=>Object.assign(document.createElement("canvas"),{width:w,height:h});
/* las fotos grandes se reducen para ahorrar espacio */
async function preparar(file){
 if(!TIPOS_ARCHIVO.split(",").includes(file.type))throw new Error("Solo se admiten fotos (JPG, PNG) o PDF.");
 if(file.type!=="application/pdf"&&file.size>1.5e6){
  const img=await createImageBitmap(file),k=Math.min(1,2200/Math.max(img.width,img.height)),c=lienzo(img.width*k,img.height*k);
  c.getContext("2d").drawImage(img,0,0,c.width,c.height);
  const b=await new Promise(ok=>c.toBlob(ok,"image/jpeg",.85));
  file=new File([b],file.name.replace(/\.\w+$/,"")+".jpg",{type:"image/jpeg"});
 }
 if(file.size>MAXIMO)throw new Error("El archivo pesa más de 10 MB.");
 return file;
}
async function adjuntar(archivo,documento_id,pago_id=null){
 const file=await preparar(archivo),ext={"application/pdf":"pdf","image/png":"png","image/webp":"webp"}[file.type]||"jpg";
 const id=uid(),ruta=documento_id+"/"+id+"."+ext;
 if(nube){const{error}=await sb.storage.from("comprobantes").upload(ruta,file,{contentType:file.type});if(error)throw error}
 else await idbHacer("readwrite",s=>s.put(file,ruta));
 await guardar("adjuntos",{id,documento_id,pago_id,ruta,nombre:archivo.name,tipo:file.type,subido_por:yo.email},true);
}
/* el gasto o pago ya quedó guardado: si el archivo falla, solo se avisa */
async function adjuntarSiHay(file,documento_id,pago_id){
 if(!file)return;
 try{await adjuntar(file,documento_id,pago_id)}catch(e){alert("Se guardó el registro, pero no el archivo: "+e.message+". Ábralo con «Ver» y agréguelo de nuevo.")}
}
async function abrirAdjunto(a){
 const w=window.open("","_blank");
 try{let url;
  if(nube){const{data,error}=await sb.storage.from("comprobantes").createSignedUrl(a.ruta,300);if(error)throw error;url=data.signedUrl}
  else{const b=await idbHacer("readonly",s=>s.get(a.ruta));if(!b)throw new Error("El archivo no está en este equipo.");url=URL.createObjectURL(b)}
  if(w)w.location=url;else alert("Permita las ventanas emergentes para ver el archivo.");
 }catch(e){w?.close();alert("No se pudo abrir: "+e.message)}
}

const cargados={};
const script=src=>cargados[src]??=new Promise((ok,no)=>{const s=document.createElement("script");s.src=src;s.onload=ok;s.onerror=()=>{delete cargados[src];s.remove();no(new Error("Sin conexión para leer el archivo."))};document.head.append(s)});
const PDFJS="https://cdn.jsdelivr.net/npm/pdfjs-dist@3.11.174/build/";
async function ocr(imagen){
 await script("https://cdn.jsdelivr.net/npm/tesseract.js@5.1.1/dist/tesseract.min.js");
 const w=await Tesseract.createWorker("spa");
 try{return(await w.recognize(imagen)).data.text}finally{await w.terminate()}
}
async function textoDe(file){
 if(file.type!=="application/pdf")return ocr(file);
 await script(PDFJS+"pdf.min.js");
 pdfjsLib.GlobalWorkerOptions.workerSrc=PDFJS+"pdf.worker.min.js";
 const pdf=await pdfjsLib.getDocument({data:await file.arrayBuffer(),isEvalSupported:false}).promise;
 let texto="";
 for(let n=1;n<=Math.min(pdf.numPages,3);n++){
  let y=null;for(const i of (await(await pdf.getPage(n)).getTextContent()).items){const py=Math.round(i.transform[5]);texto+=(y===null?"":Math.abs(py-y)>3?"\n":" ")+i.str;y=py}
  texto+="\n";
 }
 if(texto.replace(/\s/g,"").length>30)return texto;
 const p=await pdf.getPage(1),v=p.getViewport({scale:2}),c=lienzo(v.width,v.height);   // PDF escaneado
 await p.render({canvasContext:c.getContext("2d"),viewport:v}).promise;
 return ocr(c);
}
const llano=s=>String(s).normalize("NFD").replace(/[\u0300-\u036f]/g,"").toLowerCase();
function montos(linea){
 return(linea.match(/(?<![\d.,])(\d{1,3}(?:,\d{3})+|\d+)[.,]\d{2}(?![\d.,])/g)||[]).map(m=>Number(m.slice(0,-3).replace(/,/g,"")+"."+m.slice(-2)));
}
function fechaEn(linea){
 let m=linea.match(/\b(\d{4})-(\d{2})-(\d{2})/),y,mm,d;
 if(m)[,y,mm,d]=m;else{m=linea.match(/\b(\d{1,2})[\/\-.](\d{1,2})[\/\-.](\d{4})\b/);if(!m)return null;[,d,mm,y]=m}
 const f=new Date(+y,mm-1,+d);return f.getMonth()===mm-1&&f.getDate()===+d&&y>2000?iso(f):null;
}
function datosDe(texto){
 const L=texto.split("\n").map(x=>x.trim()).filter(Boolean),T=llano(texto),r={};
 const de=(re,no)=>L.filter(l=>re.test(llano(l))&&!(no&&no.test(llano(l))));
 const tot=de(/total|a pagar/,/sub\s*-?total|itbms|impuesto|descuento|articulo/).flatMap(montos);
 const otros=tot.length?tot:de(/monto|valor|importe/).flatMap(montos);
 const todos=otros.length?otros:L.flatMap(montos);
 if(todos.length)r.monto=Math.max(...todos);
 const itbms=de(/itbms|i\.t\.b\.m/).flatMap(montos).pop();if(itbms&&itbms<r.monto)r.itbms=itbms;
 const vence=de(/venc|pagar antes|fecha limite/).map(fechaEn).find(Boolean);if(vence)r.vence=vence;
 const f=de(/fecha|emisi/,/venc|limite|vigencia/).map(fechaEn).find(Boolean)||L.filter(l=>!/venc|limite|vigencia/.test(llano(l))).map(fechaEn).find(Boolean);if(f)r.fecha=f;
 const pol=texto.match(/\b\d{2}-\d{2}-\d{6,8}-\d\b/),fac=texto.match(/(?:factura|recibo|comprobante)\s*(?:n[o°º.]*|#|num(?:ero)?\.?)?\s*[:#]?\s*((?=[A-Z-]*\d)[A-Z0-9-]{3,25})/i);
 if(pol||fac)r.referencia=pol?pol[0]:fac[1];
 const junto=T.replace(/[^a-z0-9]/g,"");
 for(const[campo,tipo]of[["vehiculo","vehiculo"],["tercero","tercero"],["empresa","empresa"]]){
  const x=DB.catalogo.find(c=>c.tipo===tipo&&c.activo&&(tipo==="vehiculo"?junto.includes(llano(c.nombre).replace(/[^a-z0-9]/g,"")):new RegExp("\\b"+llano(c.nombre).replace(/\s*(corp\.?|s\.?a\.?)$/,"").replace(/[.*+?^${}()|[\]\\]/g,"\\$&")+"\\b").test(T)));
  if(x)r[campo]=x.nombre;
 }
 for(const[re,nombre]of[[/gasolina|diesel|combustible|galones|litros/,"combustible"],[/naturgy|ensa\b|kwh/,"energia electrica"],[/idaan/,"agua"],[/\+movil|tigo\b|cable ?& ?wireless|internet/,"telefono e internet"],[/accidentes personales/,"seguros de accidentes"],[/poliza.*(auto|vehic)|(auto|vehic).*poliza/,"seguros de vehiculos"],[/revisado|placa vehicular/,"placas y revisado"],[/mantenimiento|cambio de aceite|llantas|frenos/,"mantenimiento"]]){
  if(re.test(T)){const c=DB.catalogo.find(c=>c.tipo==="cuenta"&&c.activo&&llano(c.nombre).startsWith(nombre));if(c){r.cuenta_id=c.id;break}}
 }
 return r;
}
async function leerFactura(f){
 const file=$("#archivo").files[0],nota=$("#leido");if(!file)return;
 const boton=f.querySelector("button.p");boton.disabled=true;nota.textContent="Leyendo el documento… puede tardar unos segundos.";
 try{
  const r=datosDe(await textoDe(await preparar(file)));
  if(!f.isConnected||$("#archivo").files[0]!==file)return;
  const hay=[];
  if(r.cuenta_id&&!f.cuenta_id.value){f.cuenta_id.value=r.cuenta_id;f.cuenta_id.onchange();hay.push("cuenta")}
  for(const[n,et]of[["empresa","empresa"],["tercero","proveedor"],["vehiculo","placa"],["referencia","número"],["monto","monto"],["itbms","ITBMS"],["fecha","fecha"],["vence","fecha límite"]]){
   const i=f.querySelector(`[name=${n}]`);
   if(r[n]!=null&&i&&!i.disabled&&(!i.value||n==="fecha"&&i.value===hoy())){i.value=r[n];hay.push(et)}
  }
  nota.textContent=hay.length?"Se llenó: "+hay.join(", ")+". Revise cada dato contra la factura antes de guardar.":"No se pudieron reconocer datos. Llénelos a mano; el archivo se adjunta igual.";
 }catch(e){nota.textContent="No se pudo leer ("+e.message+"). Llene los datos a mano."}
 finally{boton.disabled=false}
}

/* ---------- formularios ---------- */
function modal(html,alGuardar){
 const d=$("#dlg");d.innerHTML=html;const f=d.querySelector("form");
 if(f)f.onsubmit=e=>{e.preventDefault();const b=f.querySelector("button.p");b.disabled=true;
  alGuardar(Object.fromEntries(new FormData(f)),f).then(async()=>{d.close();await cargar();pintar()}).catch(async x=>{b.disabled=false;alert("No se pudo guardar: "+x.message);await cargar();pintar()})};
 if(!d.open)d.showModal();d.scrollTop=0;
}
const botones=`<div class="fila"><button class="p">Guardar</button><button type="button" data-cerrar>Cancelar</button></div>`;
const campo=(et,n,v,extra="")=>`<label>${et}<input name="${n}" value="${esc(v)}" ${extra}></label>`;
const selec=(et,n,ops,v)=>`<label>${et}<select name="${n}">${ops.map(([k,t])=>`<option value="${esc(k)}" ${k===v?"selected":""}>${esc(t)}</option>`).join("")}</select></label>`;
const delCat=(et,t,id,req)=>`<label>${et}<input name="${t}" list="l_${t}" value="${esc(nom(id))}" ${req?"required":""} autocomplete="off"><datalist id="l_${t}">${DB.catalogo.filter(c=>c.tipo===t&&c.activo).map(c=>`<option value="${esc(c.nombre)}">`).join("")}</datalist></label>`;

/* busca en el catálogo y, si no existe, lo crea */
async function delCatalogo(tipo,nombre,extra={}){
 nombre=nombre.trim().replace(/\s+/g," ");if(!nombre)return null;
 const x=DB.catalogo.find(c=>c.tipo===tipo&&c.nombre.toLowerCase()===nombre.toLowerCase());if(x)return x;
 const n={id:uid(),tipo,nombre:tipo==="vehiculo"?nombre.toUpperCase():nombre,codigo:null,grupo:null,plantilla:"general",alerta:false,reservado:false,activo:true,...extra};
 await guardar("catalogo",n,true);DB.catalogo.push(n);return n;
}
const gruposPermitidos=()=>Object.keys(GRUPOS).filter(g=>esAdmin()||g!=="Gastos de personal").map(g=>[g,g]);
const tiposGasto=()=>Object.entries(PLANTILLAS).filter(([k])=>esAdmin()||k!=="personal").map(([k,p])=>[k,p.t]);
function formDoc(d){
 const cuentas=DB.catalogo.filter(c=>c.tipo==="cuenta"&&(c.activo||c.id===d?.cuenta_id)).sort((a,b)=>a.codigo.localeCompare(b.codigo));
 const opciones=Object.keys(GRUPOS).map(g=>{const l=cuentas.filter(c=>c.grupo===g);return l.length?`<optgroup label="${g}">${l.map(c=>`<option value="${c.id}" ${c.id===d?.cuenta_id?"selected":""}>${esc(c.nombre)}</option>`).join("")}</optgroup>`:""}).join("");
 const caja=(id,html)=>`<div data-campo="${id}">${html}</div>`;
 modal(`<h3>${d?"Editar "+cxp(d.numero):"Registrar gasto"}</h3><form class="g">
  ${campoArchivo(d?"Agregar factura o comprobante (foto o PDF)":"¿Tiene la factura? Súbala (foto o PDF) y se llenan los datos")}<small id="leido" style="grid-column:1/-1"></small>
  <label style="grid-column:1/-1">¿Qué está registrando? (cuenta contable)<select name="cuenta_id" required><option value="">Seleccione…</option>${opciones}${esAdmin()?`<option value="nueva">+ Crear una cuenta nueva</option>`:""}</select></label>
  ${esAdmin()?"":`<small style="grid-column:1/-1">Si falta una cuenta, pídala al administrador.</small>`}
  ${caja("nueva",campo("Nombre de la cuenta nueva","cuenta_nueva","","required"))}${caja("nueva",selec("Grupo contable","grupo",gruposPermitidos()))}${caja("nueva",selec("Tipo de gasto","plantilla",tiposGasto(),"general"))}
  ${delCat("Empresa que paga","empresa",d?.empresa_id,true)}${caja("tercero",delCat("Proveedor o beneficiario","tercero",d?.tercero_id,true))}
  ${caja("placa",delCat("Placa del vehículo","vehiculo",d?.vehiculo_id,true))}
  ${campo("Concepto","concepto",d?.concepto,"required")}${caja("ref",campo("Referencia","referencia",d?.referencia))}
  ${caja("per",campo("Periodo","periodo",d?.periodo,'placeholder="Ej. diciembre 2026"'))}
  ${campo("Monto total (B/.)","monto",d?.monto,'type="number" step="0.01" min="0"')}${caja("itbms",campo("ITBMS incluido","itbms",d?.itbms||"",'type="number" step="0.01" min="0"'))}
  ${campo("Fecha del documento","fecha",d?.fecha||hoy(),'type="date" required')}${campo("Fecha límite de pago","vence",d?.vence,'type="date"')}
  ${caja("vig",campo("Póliza vigente hasta","vigencia",d?.vigencia,'type="date"'))}
  ${selec("Se repite","repite",[["no","No"],["quincenal","Cada quincena"],["mensual","Cada mes"],["anual","Cada año"]],d?.repite||"no")}
  <div style="grid-column:1/-1">${botones}</div></form>${d&&esAdmin()?`<p><button class="rojo" data-anulard="${d.id}">Anular documento</button></p>`:""}`,
 async(v,f)=>{
  const archivo=f.querySelector("#archivo").files[0],id=d?.id||uid();
  if(archivo)await preparar(archivo);
  const cuenta=v.cuenta_id==="nueva"?await delCatalogo("cuenta",v.cuenta_nueva,{grupo:v.grupo,plantilla:v.plantilla,alerta:v.plantilla==="poliza",reservado:false}):cat(v.cuenta_id);
  const reservado=cuenta.grupo==="Gastos de personal";
  const e=await delCatalogo("empresa",v.empresa),t=await delCatalogo("tercero",v.tercero,{reservado}),h=v.vehiculo?await delCatalogo("vehiculo",v.vehiculo):null;
  if(!e||!t)throw new Error("Complete la empresa y el beneficiario.");
  await guardar("documentos",{...(d||{id,saldo_inicial:false,origen:null,anulado:false,motivo:null,reservado}),
   empresa_id:e.id,tercero_id:t.id,cuenta_id:cuenta.id,vehiculo_id:h?.id||null,concepto:v.concepto,referencia:v.referencia||"",periodo:v.periodo||null,
   monto:v.monto===""?null:+v.monto,itbms:+v.itbms||0,fecha:v.fecha,vence:v.vence||null,vigencia:v.vigencia||null,repite:v.repite},!d);
  await adjuntarSiHay(archivo,id,null);
 });
 const f=$("#dlg form");
 if(!d)$("#archivo").onchange=()=>leerFactura(f);
 const ajustar=()=>{
  const nueva=f.cuenta_id.value==="nueva",k=nueva?f.plantilla.value:cat(f.cuenta_id.value)?.plantilla,p=PLANTILLAS[k]||PLANTILLAS.general;
  const ver={nueva,placa:p.placa,vig:p.vig,per:p.per,ref:true,tercero:true,itbms:!["personal","prestamo","prestamo_auto"].includes(k)};
  for(const c of f.querySelectorAll("[data-campo]")){const on=!!ver[c.dataset.campo];c.hidden=!on;for(const i of c.querySelectorAll("input,select"))i.disabled=!on}
  const titulo=(n,t)=>f.querySelector(`[name=${n}]`).parentElement.firstChild.textContent=t;
  titulo("referencia",p.ref);titulo("periodo",p.per||"Periodo");titulo("tercero",p.benef||"Proveedor o beneficiario");
 };
 f.cuenta_id.onchange=f.plantilla.onchange=ajustar;
 f.grupo.onchange=()=>{if(f.grupo.value==="Gastos de personal"){f.plantilla.value="personal";ajustar()}};
 ajustar();
}
function verDoc(d){
 const s=saldo(d),prestamo=cat(d.cuenta_id)?.grupo==="Préstamos por pagar";
 const hist=DB.pagos.filter(p=>p.documento_id===d.id).map(p=>`<tr><td>${fecha(p.fecha)}<br><small>${esc(p.metodo)} ${esc(p.banco)} ${esc(p.comprobante)} · ${esc(quien(p.registrado_por))} ${momento(p.registrado_en)}${p.anulado?" · ANULADO por "+esc(quien(p.anulado_por))+": "+esc(p.motivo):""}</small></td><td class="n">${num(p.monto)}${esAdmin()&&!p.anulado?` <button data-anularp="${p.id}">Anular</button>`:""}</td></tr>`).join("");
 const puede=captura()&&pendiente(d)&&d.monto!=null;
 modal(`<h3>${cxp(d.numero)} · ${esc(nom(d.tercero_id))}</h3><p>${esc(d.concepto)} ${esc(d.referencia)}<br>Monto: ${d.monto==null?"por confirmar":num(d.monto)} · Saldo: <b>${s==null?"—":num(s)}</b><br><small>${esc(rastro(d))}</small></p>
 ${puede?`<form class="g">${campo("Monto pagado","monto",s,'type="number" step="0.01" min="0.01" required')}${prestamo?campo("De ese monto, interés","interes","",'type="number" step="0.01" min="0"'):""}
  ${campo("Fecha del pago","fecha",hoy(),'type="date" required')}${selec("Forma de pago","metodo",METODOS.map(m=>[m,m]))}${campo("Banco","banco","")}${campo("N.º de comprobante","comprobante","")}${campoArchivo("Foto o PDF de la factura o del comprobante de pago")}${botones}</form>`:`<button data-cerrar>Cerrar</button>`}
 <table>${hist}</table><h4>Archivos adjuntos</h4>${DB.adjuntos.filter(a=>a.documento_id===d.id).map(a=>`<div class="fila"><button data-adj="${a.id}">Ver</button><span style="min-width:0;overflow-wrap:anywhere">${esc(a.nombre)}<br><small>${a.pago_id?"Del pago":"Del gasto"} · ${esc(quien(a.subido_por))}</small></span></div>`).join("")||"<small>Ninguno.</small>"}
 ${captura()?`<p><label>Agregar otro archivo<input type="file" id="otro" accept="${TIPOS_ARCHIVO}"></label></p>`:""}`,
 async(v,f)=>{
  const archivo=f.querySelector("#archivo").files[0],pid=uid();
  if(archivo)await preparar(archivo);
  await guardar("pagos",{id:pid,documento_id:d.id,fecha:v.fecha,monto:+v.monto,interes:+v.interes||0,metodo:v.metodo,banco:v.banco,comprobante:v.comprobante,anulado:false,motivo:null,registrado_por:yo.email},true);
  await adjuntarSiHay(archivo,d.id,pid);
  await cargar();
  if(d.repite!=="no"&&d.vence&&!pendiente(d)&&!DB.documentos.some(x=>x.origen===d.id)){
   const n={...d,id:uid(),origen:d.id,saldo_inicial:false,fecha:hoy(),vence:siguiente(d.vence,d.repite),vigencia:d.vigencia&&d.repite==="anual"?siguiente(d.vigencia,"anual"):d.vigencia};delete n.numero;
   try{await guardar("documentos",n,true)}catch(x){if(x.code!=="23505")alert("El pago quedó registrado, pero no se creó el siguiente: "+x.message)}
  }
 });
 ligarOtro(d);
}
function ligarOtro(d){const o=$("#otro");if(o)o.onchange=async()=>{if(!o.files[0])return;o.disabled=true;
 try{await adjuntar(o.files[0],d.id)}catch(e){alert("No se pudo subir: "+e.message)}await cargar();pintar();verDoc(DB.documentos.find(x=>x.id===d.id))}}
function motivo(titulo,t,fila){
 modal(`<h3>${titulo}</h3><form class="v">${campo("Motivo de la anulación","motivo","","required")}${botones}</form>`,v=>guardar(t,{...fila,anulado:true,motivo:v.motivo.trim()}));
}
function formCat(c,tipo){
 tipo=c?.tipo||tipo;
 modal(`<h3>${TIPOS[tipo]}</h3><form class="v">${campo("Nombre","nombre",c?.nombre,"required")}
 ${tipo==="cuenta"&&!c?selec("Grupo","grupo",Object.keys(GRUPOS).filter(g=>esAdmin()||g!=="Gastos de personal").map(g=>[g,g])):""}
 ${tipo==="cuenta"?selec("Tipo de gasto (define los campos del formulario)","plantilla",tiposGasto(),c?.plantilla||"general"):""}
 ${tipo==="cuenta"&&esAdmin()?selec("Avisar si no hay pago en el mes","alerta",[["no","No"],["si","Sí"]],c?.alerta?"si":"no"):""}
 ${c?selec("Estado","activo",[["si","Activo"],["no","Inactivo"]],c.activo?"si":"no"):""}${botones}</form>`,
 async v=>{
  if(c)return guardar("catalogo",{...c,nombre:v.nombre.trim(),alerta:v.alerta==="si",activo:v.activo==="si",plantilla:v.plantilla||c.plantilla});
  await guardar("catalogo",{id:uid(),tipo,nombre:v.nombre.trim(),codigo:null,grupo:v.grupo||null,plantilla:v.plantilla||"general",alerta:v.alerta==="si",reservado:false,activo:true},true);
 });
}
function formUsuario(u){
 const p=u.estado==="pendiente";
 modal(`<h3>${p?"Revisar solicitud":"Editar usuario"}</h3><p>${esc(u.nombre)}<br><small>${esc(u.email)}</small></p><form class="v">
 ${selec("Rol","rol",Object.entries(ROLES),u.rol||"consulta")}${selec("Decisión","estado",[["activo",p?"Aprobar":"Activo"],["bloqueado",p?"Rechazar":"Bloqueado"]],p?"activo":u.estado)}${botones}</form>`,
 async v=>guardar("usuarios",{...u,rol:v.rol,estado:v.estado}));
}
function formClave(){
 modal(`<h3>Cambiar contraseña</h3><form class="v">${campo("Contraseña nueva","clave","",'type="password" minlength="8" required')}${botones}</form>`,
 async v=>{if(nube){const{error}=await sb.auth.updateUser({password:v.clave});if(error)throw error}
  else{const d=leer();d.usuarios.find(u=>u.email===yo.email).clave=v.clave;escribir(d)}});
}

/* ---------- eventos ---------- */
document.addEventListener("click",async e=>{
 const b=e.target.closest("button");if(!b)return;const x=b.dataset,doc=id=>DB.documentos.find(d=>d.id===id);
 if(x.v){vista=x.v;pintar()}
 else if(x.rep){F.rep=x.rep;pintar()}
 else if("cerrar"in x)$("#dlg").close();
 else if("nuevo"in x)formDoc();
 else if(x.editar)formDoc(doc(x.editar));
 else if(x.ver)verDoc(doc(x.ver));
 else if(x.adj)abrirAdjunto(DB.adjuntos.find(a=>a.id===x.adj));
 else if(x.anulard)motivo("Anular documento","documentos",doc(x.anulard));
 else if(x.anularp)motivo("Anular pago","pagos",DB.pagos.find(p=>p.id===x.anularp));
 else if(x.cat)formCat(cat(x.cat));
 else if(x.catnuevo)formCat(null,x.catnuevo);
 else if("usuario"in x)formUsuario(DB.usuarios.find(u=>u.email===x.usuario));
 else if(x.cierre){const c=DB.cierres.find(y=>y.periodo===x.cierre);if(confirm((c?.cerrado?"¿Reabrir ":"¿Cerrar ")+x.cierre+"?")){
   try{await guardar("cierres",{periodo:x.cierre,cerrado:!c?.cerrado},!c)}catch(z){alert(z.message)}await cargar();pintar()}}
 else if(x.csv){const[,cab,filas]=REPORTES[x.csv]();
  const q=v=>{let s=String(v??"");if(/^[=+\-@]/.test(s)&&typeof v!=="number")s="'"+s;return'"'+s.replace(/"/g,'""')+'"'};
  const a=document.createElement("a");a.href=URL.createObjectURL(new Blob(["\ufeff"+[cab,...filas].map(f=>f.map(q).join(",")).join("\r\n")],{type:"text/csv"}));a.download=x.csv+".csv";a.click()}
 else if(b.id==="miClave")formClave();
 else if(b.id==="copiar"){try{await navigator.clipboard.writeText($("#enlace").value);b.textContent="Copiado"}catch{$("#enlace").select()}}
 else if(b.id==="salir"){if(nube)await sb.auth.signOut();else sessionStorage.removeItem("usuario");location.reload()}
});
document.addEventListener("input",e=>{if(e.target.id==="q"){F.q=e.target.value;$("#lista").innerHTML=lista()}});
document.addEventListener("change",async e=>{
 const t=e.target;
 if(["estado","anio","desde","hasta","por","empresa","solo"].includes(t.id)){F[t.id]=t.value;pintar()}
 if(t.id==="importar"&&esAdmin()){const n=JSON.parse(await t.files[0].text()),d=leer();d.catalogo=n.catalogo;d.documentos=n.documentos;d.pagos=[];escribir(d);await cargar();pintar()}
});

/* ---------- arranque ---------- */
async function entrar(){
 await cargar();$("#login").hidden=true;$("#app").hidden=false;$("#salir").hidden=$("#miClave").hidden=false;pintar();
 const A=avisos();if(A.length&&!recuperando)modal(`<h3>Tiene ${A.length} aviso${A.length>1?"s":""}</h3>${A.map(lineaAviso).join("")}<button class="p" data-cerrar>Entendido</button>`);
}
let recuperando=false;
function ir(id){for(const f of ["fLogin","fRegistro","fOlvido"])$("#"+f).hidden=f!==id;mensaje("")}
function mensaje(t,error){const m=$("#errLogin");m.textContent=t;m.className=error?"rojo":""}
document.addEventListener("click",e=>{const b=e.target.closest("[data-ir]");if(b)ir(b.dataset.ir)});
(async()=>{
 const enlace=location.origin+location.pathname;
 if(nube){if(!window.supabase){document.body.insertAdjacentHTML("beforeend","<p style='padding:16px'>Sin conexión. Recargue la página.</p>");return}
  sb=window.supabase.createClient(CFG.SUPABASE_URL,CFG.SUPABASE_KEY);
  sb.auth.onAuthStateChange(ev=>{if(ev==="PASSWORD_RECOVERY"){recuperando=true;setTimeout(async()=>{try{await cargar()}catch{}formClave()},0)}})}
 else $("#demo").textContent="Modo de prueba: los usuarios se guardan solo en este equipo.";
 if(!nube||!CFG.ENVIA_CORREOS){$('[data-ir="fOlvido"]').hidden=true;$("#sinCorreo").hidden=false}
 const primero=nube?(await sb.rpc("hay_usuarios")).data===false:!leer().usuarios.length;
 if(primero){$("#tReg").textContent="Crear la cuenta del administrador";$("#pasosReg").textContent="Es la primera cuenta: tendrá el control de la aplicación y aprobará a los demás.";$("#fRegistro button.p").textContent="Crear mi cuenta";$("#fRegistro [data-ir]").hidden=true}
 const inicio=()=>entrar().catch(async e=>{if(nube)await sb.auth.signOut();else sessionStorage.removeItem("usuario");$("#app").hidden=true;$("#login").hidden=false;mensaje(e.message,true)});
 $("#fLogin").onsubmit=async e=>{e.preventDefault();const f=e.target,email=aCorreo(f.usuario.value);mensaje("");let ok;
  if(nube)ok=!(await sb.auth.signInWithPassword({email,password:f.clave.value})).error;
  else{ok=leer().usuarios.some(u=>u.email===email&&u.clave===f.clave.value);if(ok)sessionStorage.setItem("usuario",email)}
  if(ok){f.reset();inicio()}else mensaje("Correo o contraseña incorrectos, o falta confirmar el correo.",true)};
 $("#fRegistro").onsubmit=async e=>{e.preventDefault();const f=e.target,email=f.correo.value.trim().toLowerCase(),nombre=f.nombre.value.trim();
  if(f.clave.value!==f.clave2.value)return mensaje("Las contraseñas no coinciden.",true);
  if(nube){const{data,error}=await sb.auth.signUp({email,password:f.clave.value,options:{data:{nombre},emailRedirectTo:enlace}});
   if(error)return mensaje("No se pudo registrar: "+error.message,true);
   f.reset();ir("fLogin");
   if(data.session)return inicio();  /* sin confirmación por correo: entra, o ve que está pendiente */
   return mensaje("Revise su correo y confirme el enlace para continuar.")}
  const d=leer();if(d.usuarios.some(u=>u.email===email))return mensaje("Ese correo ya está registrado.",true);
  const admin=!d.usuarios.length;
  d.usuarios.push({email,nombre,rol:admin?"admin":null,estado:admin?"activo":"pendiente",clave:f.clave.value});escribir(d);
  f.reset();ir("fLogin");
  if(admin){sessionStorage.setItem("usuario",email);$("#login").hidden=true;return inicio()}
  mensaje("Solicitud enviada. El administrador debe aprobarla.")};
 $("#fOlvido").onsubmit=async e=>{e.preventDefault();
  if(!nube)return mensaje("La recuperación por correo funciona cuando la aplicación está en línea.",true);
  const{error}=await sb.auth.resetPasswordForEmail(e.target.correo.value.trim(),{redirectTo:enlace});
  mensaje(error?"No se pudo enviar: "+error.message:"Si el correo está registrado, recibirá un enlace.",!!error)};
 if(nube?(await sb.auth.getSession()).data.session:sessionStorage.getItem("usuario")){inicio()}else{$("#login").hidden=false;if(primero)ir("fRegistro")}
})();
