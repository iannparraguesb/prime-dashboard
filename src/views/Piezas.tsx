import { useEffect, useRef, useState } from 'react';
import { useApi } from '../hooks/useApi';
import { ReelCard } from '../components/ReelCard';
import { Vista, EsqueletoGrilla, SinPublicaciones, Sincronizando } from '../components/states';
import { num } from '../components/ui';
import type { Analisis, Pieza, Rol } from '../tipos';

interface Catalogo {filas:(Pieza & {apto_ranking:boolean})[];total:number;pagina:number;paginas:number;error?:string}
export function Piezas({d,rol,jwt}:{d:Analisis;rol:Rol;jwt:string|null}) {
  const [f,setF] = useState(() => {
    const q = new URLSearchParams(window.location.search);
    return {dias:q.get('dias')||'90',formato:q.get('formato')||'todos',orden:q.get('orden')||(rol==='direccion'?'fecha':'guardado'),buscar:q.get('buscar')||'',solidas:q.get('solidas')==='true',pagina:1};
  });
  const [busqueda,setBusqueda] = useState(f.buscar);
  useEffect(()=>{const t=window.setTimeout(()=>setF(v=>v.buscar===busqueda?v:{...v,buscar:busqueda,pagina:1}),300);return ()=>window.clearTimeout(t);},[busqueda]);
  const params = new URLSearchParams({...f,solidas:String(f.solidas),pagina:String(f.pagina)});
  const query=params.toString();
  useEffect(()=>{window.history.replaceState(null,'',`?${query}#piezas`);},[query]);
  // Mientras llega la primera sincronizacion no hay catalogo que pedir.
  // en_proceso y sin_publicaciones: no hay catalogo que pedir (NCE-068, NCE-069).
  const sincronizando=d.estado_sincronizacion==='en_proceso';
  const sinPublicaciones=d.estado_sincronizacion==='sin_publicaciones';
  const estado=useApi<Catalogo>(`/api/catalogo?${query}`,sincronizando||sinPublicaciones?null:jwt);
  // Los botones de pagina estan al final de 24 tarjetas: al cambiar, la lectura
  // vuelve al comienzo de los resultados y el foco va con ella (NCE-063).
  const inicio=useRef<HTMLParagraphElement>(null);
  const irAPagina=(pagina:number)=>{
    setF({...f,pagina});
    inicio.current?.focus({preventScroll:true});
    inicio.current?.scrollIntoView({block:'center'});
  };
  if(sincronizando)return <Sincronizando />;
  if(sinPublicaciones)return <SinPublicaciones />;
  const c=estado.datos;
  return <>
    <div className="card filtros piezas-filtros">
      <label className="filtro-grupo">Buscar<input className="control" type="search" value={busqueda} maxLength={100} onChange={e=>setBusqueda(e.target.value)} placeholder="Una palabra del texto" /></label>
      <label className="filtro-grupo">Publicada en<select className="control" value={f.dias} onChange={e=>setF({...f,dias:e.target.value,pagina:1})}>
        <option value="7">Últimos 7 días</option><option value="30">Últimos 30 días</option><option value="90">Últimos 90 días</option><option value="365">Últimos 12 meses</option>
      </select></label>
      <label className="filtro-grupo">Formato<select className="control" value={f.formato} onChange={e=>setF({...f,formato:e.target.value,pagina:1})}>
        <option value="todos">Todos</option><option value="REEL">Reel</option><option value="CARRUSEL">Carrusel</option><option value="IMAGEN">Imagen</option><option value="OTRO">Otro</option>
      </select></label>
      <label className="filtro-grupo">Ordenar por<select className="control" value={f.orden} onChange={e=>setF({...f,orden:e.target.value,pagina:1})}>
        <option value="fecha">Más reciente</option><option value="guardado">Lo que más guardaron (%)</option><option value="alcance">Más alcance</option>
      </select></label>
      <label className="piezas-check"><input type="checkbox" checked={f.solidas} onChange={e=>setF({...f,solidas:e.target.checked,pagina:1})}/> Ocultar las que tienen poca muestra (menos de {num(d.piso_alcance)} de alcance)</label>
    </div>
    <p className="piezas-cuenta" ref={inicio} tabIndex={-1} role="status">
      {c&&!estado.error?<>
        <span><strong className="num">{num(c.total)}</strong> {c.total===1?'publicación':'publicaciones'}{c.paginas>1?` · página ${c.pagina} de ${c.paginas}`:''}</span>
        {c.filas.some(p=>p.multiplicador!==null&&p.apto_ranking)?<span><b>x2,0</b> en una tarjeta significa que se guardó el doble de lo normal para su formato.</span>:null}
      </>:estado.error?null:'Buscando publicaciones…'}
    </p>
    <Vista estado={estado} esqueleto={<EsqueletoGrilla />}>
      {c=><>
        {!c.filas.length?<div className="card estado"><h3>No hay publicaciones con estos filtros</h3><p>Amplía el período o borra la búsqueda.</p><button className="btn" onClick={()=>{setBusqueda('');setF({...f,buscar:'',dias:'365',formato:'todos',solidas:false,pagina:1});}}>Restablecer filtros</button></div>:null}
        <div className="grilla">{c.filas.map(p=><ReelCard key={p.id} pieza={p} pocaMuestra={!p.apto_ranking} orden={f.orden==='fecha'?'fecha':f.orden==='alcance'?'alcance':'guardado_pct'}/>)}</div>
        {c.paginas>1?<nav className="paginas" aria-label="Páginas">
          <button className="btn" disabled={f.pagina<=1} onClick={()=>irAPagina(f.pagina-1)}>Anterior</button>
          <span>Página {num(c.pagina)} de {num(c.paginas)}</span>
          <button className="btn" disabled={f.pagina>=c.paginas} onClick={()=>irAPagina(f.pagina+1)}>Siguiente</button>
        </nav>:null}
      </>}
    </Vista>
  </>;
}
