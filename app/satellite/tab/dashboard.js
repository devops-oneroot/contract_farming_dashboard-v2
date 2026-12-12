/* eslint-disable */
// @ts-nocheck
// Copied unchanged from the standalone satellite tab (D:OneRootoneroot-satellite-tab, lib/dashboard.js)
// so /satellite renders what it does. Changes are marked ADDED / CHANGED: destroy() (open another
// farmer without a reload), richer markup for the imagery strip (NDVI and its rise or fall from the
// pass before), and the growth check handing each clear pass to the page (opts.onGrowth), which
// renders the growth chart and every pass's pictures itself (drawPass) - see SatelliteTab.tsx.
// OneRoot dashboard logic (client-side). Runs once in the browser via init().
import L from 'leaflet';
import Chart from 'chart.js/auto';
import * as GeoTIFF from 'geotiff';
import proj4 from 'proj4';

let started=null;
// opts.farm = {name, geofence:[{latitude,longitude},...], crop?} -> show only that farm (embed mode, nothing saved)
export function init(opts={}){
  if(started)return started; // React may mount twice in dev
  // ---------- Local "backend" (APIs 2, 8, 9, 11-16) ----------
  const db = {
    get(k,d){try{return JSON.parse(localStorage.getItem('s2f_'+k))??d}catch{return d}},
    set(k,v){localStorage.setItem('s2f_'+k,JSON.stringify(v))}
  };
  const DEFAULT_CROPS=[{name:'Rice',kc:1.2},{name:'Wheat',kc:1.15},{name:'Maize',kc:1.2},{name:'Cotton',kc:1.15},{name:'Tomato',kc:1.15},{name:'Sugarcane',kc:1.25},{name:'Groundnut',kc:1.15}];
  const DEMO_GEO=[{latitude:11.757158035951035,longitude:76.65157672738846},{latitude:11.757158035951035,longitude:76.65020248277615},{latitude:11.756328669672623,longitude:76.65015953763202},{latitude:11.756255181400844,longitude:76.65136200166776}];
  // ---- Geofence helpers ----
  const utmOf=lon=>`+proj=utm +zone=${Math.floor((lon+180)/6)+1} +datum=WGS84 +units=m +no_defs`;
  function centroid(g){return{lat:g.reduce((a,p)=>a+p.latitude,0)/g.length,lon:g.reduce((a,p)=>a+p.longitude,0)/g.length}}
  function geoAcres(g){const d=utmOf(g[0].longitude),p=g.map(q=>proj4('EPSG:4326',d,[q.longitude,q.latitude]));let s=0;for(let i=0;i<p.length;i++){const[a,b]=p[i],[c,e]=p[(i+1)%p.length];s+=a*e-c*b}return Math.abs(s/2)/4046.86}
  function inPoly(x,y,P){let r=false;for(let i=0,j=P.length-1;i<P.length;j=i++){const[xi,yi]=P[i],[xj,yj]=P[j];if((yi>y)!=(yj>y)&&x<(xj-xi)*(y-yi)/(yj-yi)+xi)r=!r}return r}
  function parseGeo(txt){
    txt=txt.trim();if(!txt)return null;
    let j;try{j=JSON.parse(txt)}catch{try{j=JSON.parse('{'+txt.replace(/,\s*$/,'')+'}')}catch{throw new Error('Boundary is not valid JSON')}}
    const g=Array.isArray(j)?j:j.geofence;
    if(!Array.isArray(g)||g.length<3||g.some(p=>typeof p.latitude!='number'||typeof p.longitude!='number'))throw new Error('Boundary needs at least 3 {latitude, longitude} points');
    return g.map(p=>({latitude:p.latitude,longitude:p.longitude}));
  }
  let crops=db.get('crops',DEFAULT_CROPS), farms=db.get('farms',[{id:1,name:'Hangala Farm',geofence:DEMO_GEO,...centroid(DEMO_GEO),area:+geoAcres(DEMO_GEO).toFixed(2),crop:'Rice'}]);
  let cur=db.get('cur',farms[0]?.id), editId=null, locked=db.get('locked',false);
  if(opts.farm){const g=opts.farm.geofence;farms=[{id:'embed',name:opts.farm.name||'Farm',geofence:g,...centroid(g),area:+geoAcres(g).toFixed(2),crop:opts.farm.crop||''}];cur='embed'}
  const farm=()=>farms.find(f=>f.id==cur)||farms[0];
  const $=id=>document.getElementById(id);

  function persist(){if(opts.farm)return;db.set('farms',farms);db.set('crops',crops);db.set('cur',cur)}
  function renderFarms(){
    $('farmSel').innerHTML=farms.map(f=>`<option value="${f.id}" ${f.id==cur?'selected':''}>${esc(f.name)}</option>`).join('');
    $('farmTbl').innerHTML='<tr><th>Name</th><th>Lat,Lon</th><th>Acres</th><th>Crop</th><th></th></tr>'+farms.map(f=>`<tr><td>${esc(f.name)}</td><td>${f.lat.toFixed(3)}, ${f.lon.toFixed(3)}</td><td>${f.area}</td><td>${esc(f.crop)}</td><td><button onclick="editFarm(${f.id})">Edit</button> <button class="del" onclick="delFarm(${f.id})">✕</button></td></tr>`).join('');
    $('fCrop').innerHTML=crops.map(c=>`<option>${esc(c.name)}</option>`).join('');
    markers.forEach(m=>m.remove());markers=farms.map(f=>(f.geofence?L.polygon(f.geofence.map(p=>[p.latitude,p.longitude]),{color:'#ff0',weight:2}):L.marker([f.lat,f.lon])).addTo(map).bindPopup(esc(f.name)));
  }
  let drawPts=null,drawLayer=null,zoomCtl=L.control.zoom();
  const MAP_H=['dragging','scrollWheelZoom','doubleClickZoom','boxZoom','keyboard','touchZoom'];
  function mapLock(on){MAP_H.forEach(k=>map[k][on?'disable':'enable']());on?zoomCtl.remove():zoomCtl.addTo(map)}
  function startDraw(){drawPts=[];mapLock(false);drawLayer?.remove();$('drawMsg').textContent='Move/zoom to the field, then click corner 1 of 4';$('map').scrollIntoView({block:'center'})}
  function saveFarm(){
    let geo;try{geo=parseGeo($('fGeo').value)}catch(e){return alert(e.message)}
    if(!$('fName').value.trim()||!geo)return alert('Name and boundary are required');
    const f={name:$('fName').value.trim(),geofence:geo,...centroid(geo),area:+$('fArea').value||+geoAcres(geo).toFixed(2),crop:$('fCrop').value};
    if(editId){Object.assign(farms.find(x=>x.id==editId),f)}else{f.id=Date.now();farms.push(f);cur=f.id}
    clearForm();persist();renderFarms();loadAll();
  }
  function editFarm(id){const f=farms.find(x=>x.id==id);editId=id;$('fName').value=f.name;$('fGeo').value=f.geofence?JSON.stringify({geofence:f.geofence},null,1):'';$('fArea').value=f.area;$('fCrop').value=f.crop}
  function delFarm(id){if(!confirm('Delete farm?'))return;farms=farms.filter(f=>f.id!=id);if(cur==id)cur=farms[0]?.id;persist();renderFarms();loadAll()}
  function clearForm(){editId=null;['fName','fGeo','fArea'].forEach(i=>$(i).value='');drawLayer?.remove();drawPts=null;mapLock(true);$('drawMsg').textContent=''}
  function applyLock(){document.body.classList.toggle('locked',locked);$('lockBtn').textContent=locked?'🔒 Locked':'🔓 Unlocked'}
  $('lockBtn').onclick=()=>{locked=!locked;db.set('locked',locked);applyLock()};
  $('farmSel').onchange=e=>{cur=+e.target.value;persist();loadAll()};
  function esc(s){return String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]))}

  // ---------- Map ----------
  const LOCKED={dragging:false,zoomControl:false,scrollWheelZoom:false,doubleClickZoom:false,boxZoom:false,keyboard:false,touchZoom:false};
  const map=L.map('map',LOCKED).setView([20,78],4);
  L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png',{attribution:'© OpenStreetMap'}).addTo(map);
  L.tileLayer('https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}',{attribution:'Esri World Imagery',maxZoom:19}).addTo(map);
  let markers=[];map.on('click',e=>{
    if(!drawPts)return;
    drawPts.push({latitude:+e.latlng.lat.toFixed(9),longitude:+e.latlng.lng.toFixed(9)});
    drawLayer?.remove();drawLayer=L.polygon(drawPts.map(p=>[p.latitude,p.longitude]),{color:'#0ff'}).addTo(map);
    if(drawPts.length<4){$('drawMsg').textContent=`Click corner ${drawPts.length+1} of 4`;return}
    $('fGeo').value=JSON.stringify({geofence:drawPts},null,1);$('fArea').value='';
    $('drawMsg').textContent=`Boundary set (${geoAcres(drawPts).toFixed(2)} acres). Click Save farm.`;drawPts=null;mapLock(true);
  });

  // ---------- External APIs ----------
  const charts={};
  // ADDED: the chart in the dashboard's font and ink.
  Chart.defaults.font.family=getComputedStyle(document.body).fontFamily;Chart.defaults.color='#71717a';
  function chart(id,cfg){charts[id]?.destroy();charts[id]=new Chart($(id),cfg)}
  const summary={};
  function renderHome(){
    const f=farm();if(!f)return $('home').innerHTML='No farms yet';
    const k=[['Farm',esc(f.name)],['Crop',esc(f.crop)],['Latest scene cloud %',summary.cloud],['Crop NDVI (satellite)',summary.ndvi]];
    $('home').innerHTML=k.map(([l,v])=>`<div class="kpi"><b>${v??'…'}</b><span>${l}</span></div>`).join('');
  }


  async function loadSat(f){
    $('sat').innerHTML='Loading…';$('satErr').textContent='';
    try{
      const end=new Date().toISOString(),start=new Date(Date.now()-90*864e5).toISOString();
      const d=await fetch('https://earth-search.aws.element84.com/v1/search',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({collections:['sentinel-2-l2a'],intersects:{type:'Point',coordinates:[f.lon,f.lat]},datetime:start+'/'+end,limit:8,sortby:[{field:'properties.datetime',direction:'desc'}],query:{'eo:cloud_cover':{lt:60}}})}).then(r=>r.json());
      if(!d.features?.length){$('sat').innerHTML='No recent scenes <60% cloud.';summary.cloud='n/a';return renderHome()}
      summary.cloud=d.features[0].properties['eo:cloud_cover'].toFixed(0);renderHome();
      satNdvi(f,d.features);
      $('sat').innerHTML='';
      const fid=f.id,errs=[];let shown=0,base=null;
      for(const s of d.features){
        if(farm()?.id!=fid)return;
        try{const cr=await farmCrop(f,s);if(!cr)continue;shown++;
          if(!base)base=await esriBase(f,cr.nw,cr.se,cr.size).catch(e=>{errs.push('Esri photo: '+e.message);return ''});
          const day=s.properties.datetime.slice(0,10); // CHANGED: richer card, NDVI badge (annotateSat)
          $('sat').insertAdjacentHTML('beforeend',`<figure class="sat-shot"><a target="_blank" href="${s.assets.visual?.href||'#'}" title="Open full-resolution scene" style="position:relative;display:block;width:300px;height:300px">${base?`<img src="${base}" style="position:absolute;inset:0;width:300px;height:300px">`:''}<img class="s2" src="${cr.url}" style="position:absolute;inset:0;width:300px;height:300px;opacity:${base?$('blendOp').value:1}">${blendLabel(base?+$('blendOp').value:1)}</a><figcaption><div class="cap-row"><b>${day}</b><span class="cloud">☁ tile ${s.properties['eo:cloud_cover'].toFixed(0)}%</span></div><div class="ndvi-badge" data-date="${day}"><span class="muted">Reading NDVI…</span></div></figcaption></figure>`);annotateSat();
        }catch(e){console.warn('crop failed',e);errs.push(s.properties.datetime.slice(0,10)+': '+e.message)}
      }
      if(!shown)$('sat').innerHTML=d.features.map(s=>`<figure><a target="_blank" href="${s.assets.visual?.href||'#'}"><img src="${s.assets.thumbnail?.href}"></a><figcaption>${s.properties.datetime.slice(0,10)} (full tile)</figcaption></figure>`).join('');
      if(errs.length)$('satErr').textContent='Some scenes failed: '+errs.slice(0,3).join(' | ');
    }catch(e){$('sat').innerHTML='';$('satErr').textContent='Earth Search failed: '+e.message}
  }

  // ---------- Satellite NDVI -> Kc ----------
  // Read a 3x3-pixel (30 m) window of Sentinel-2 red (B04) & NIR (B08) at the farm point.
  const utmDef=epsg=>`+proj=utm +zone=${epsg%100}${Math.floor(epsg/100)==327?' +south':''} +datum=WGS84 +units=m +no_defs`;
  // Read a (2*half+1)^2 pixel window centred on the farm; returns reflectance array + lat/lon bounds.
  async function readWindow(asset,lon,lat,epsg,half){
    const tif=await GeoTIFF.fromUrl(asset.href),img=await tif.getImage();
    const [x,y]=proj4('EPSG:4326',utmDef(epsg),[lon,lat]);
    const [ox,oy]=img.getOrigin(),[rx,ry]=img.getResolution();
    const px=Math.floor((x-ox)/rx),py=Math.floor((y-oy)/ry);
    const x0=Math.max(0,px-half),y0=Math.max(0,py-half),x1=Math.min(img.getWidth(),px+half+1),y1=Math.min(img.getHeight(),py+half+1);
    if(x1-x0<1||y1-y0<1)throw new Error('farm outside tile');
    const r=(await img.readRasters({window:[x0,y0,x1,y1]}))[0];
    // Use raw digital numbers: NDVI is a ratio so scale cancels. The -0.1 offset is NOT applied —
    // on dark vegetation it makes red reflectance negative and NDVI blows up above 1.
    const data=Float32Array.from(r,n=>n>0?n:NaN);
    const sw=proj4(utmDef(epsg),'EPSG:4326',[ox+x0*rx,oy+y1*ry]),ne=proj4(utmDef(epsg),'EPSG:4326',[ox+x1*rx,oy+y0*ry]);
    return{data,w:x1-x0,h:y1-y0,bounds:[[sw[1],sw[0]],[ne[1],ne[0]]],ux0:ox+x0*rx,uy0:oy+y0*ry,rx,ry};
  }
  async function readBand(asset,lon,lat,epsg){
    const v=[...(await readWindow(asset,lon,lat,epsg,1)).data].filter(n=>!isNaN(n));
    if(!v.length)throw new Error('no data');return v.reduce((a,c)=>a+c,0)/v.length;
  }
  function sharpen(ctx,w,h,amt){
    const src=ctx.getImageData(0,0,w,h),s=src.data,out=ctx.createImageData(w,h),o=out.data;
    for(let y=0;y<h;y++)for(let x=0;x<w;x++){const i=(y*w+x)*4;
      for(let c=0;c<3;c++){
        const v=s[i+c],u=y>0?s[i-w*4+c]:v,d=y<h-1?s[i+w*4+c]:v,l=x>0?s[i-4+c]:v,r=x<w-1?s[i+4+c]:v;
        o[i+c]=v+amt*(4*v-u-d-l-r);}
      o[i+3]=255;}
    ctx.putImageData(out,0,0);
  }
  // True-colour close-up (~800 m) around the farm from the 10 m TCI "visual" COG, with the boundary drawn.
  async function farmCrop(f,scene){
    const epsg=scene.properties['proj:epsg'],tif=await GeoTIFF.fromUrl(scene.assets.visual.href),img=await tif.getImage();
    const [x,y]=proj4('EPSG:4326',utmDef(epsg),[f.lon,f.lat]);
    const [ox,oy]=img.getOrigin(),[rx,ry]=img.getResolution();
    // window auto-fits the whole farm boundary (+ ~40 m margin) around its centre
    const GP=(f.geofence||[]).map(p=>proj4('EPSG:4326',utmDef(epsg),[p.longitude,p.latitude]));
    const reach=GP.length?Math.max(...GP.map(([u,w])=>Math.max(Math.abs(u-x),Math.abs(w-y)))):100;
    const half=Math.min(150,Math.max(8,Math.ceil(reach/Math.abs(rx))+4));
    const px=Math.floor((x-ox)/rx),py=Math.floor((y-oy)/ry);
    if(px-half<0||py-half<0||px+half>=img.getWidth()||py+half>=img.getHeight())return null;
    const n=half*2+1,ras=await img.readRasters({window:[px-half,py-half,px+half+1,py+half+1],interleave:true});
    const ci=(half*n+half)*3;if(!ras[ci]&&!ras[ci+1]&&!ras[ci+2])return null; // farm in the black no-data area
    // contrast stretch (2–98 percentile) so the crop isn't dull
    const v=[];for(let i=0;i<ras.length;i++)if(ras[i])v.push(ras[i]);v.sort((a,b)=>a-b);
    const lo=v[Math.floor(v.length*.02)]||0,hi=v[Math.floor(v.length*.98)]||255,k=255/Math.max(1,hi-lo);
    const S=Math.max(2,Math.ceil(480/n)),c=document.createElement('canvas');c.width=c.height=n*S;const ctx=c.getContext('2d');
    const small=document.createElement('canvas');small.width=small.height=n;const sc=small.getContext('2d'),im=sc.createImageData(n,n);
    for(let i=0;i<n*n;i++){const r=ras[i*3],g=ras[i*3+1],b=ras[i*3+2];im.data.set(r||g||b?[(r-lo)*k,(g-lo)*k,(b-lo)*k,255]:[0,0,0,255],i*4)}
    sc.putImageData(im,0,0);
    // smooth (bicubic-ish) upscale, then a light unsharp mask to crisp field edges
    ctx.imageSmoothingEnabled=true;ctx.imageSmoothingQuality='high';ctx.drawImage(small,0,0,n*S,n*S);
    sharpen(ctx,n*S,n*S,0.6);
    const geo=f.geofence;ctx.strokeStyle='#ff0';ctx.lineWidth=2;ctx.beginPath();
    if(geo){geo.forEach((p,i)=>{const[u,w]=proj4('EPSG:4326',utmDef(epsg),[p.longitude,p.latitude]);const cx=((u-ox)/rx-(px-half))*S,cy=((w-oy)/ry-(py-half))*S;i?ctx.lineTo(cx,cy):ctx.moveTo(cx,cy)});ctx.closePath()}
    else ctx.arc((half+.5)*S,(half+.5)*S,8,0,7);
    ctx.stroke();
    const [wl,nl]=proj4(utmDef(epsg),'EPSG:4326',[ox+(px-half)*rx,oy+(py-half)*ry]),[el,sl]=proj4(utmDef(epsg),'EPSG:4326',[ox+(px+half+1)*rx,oy+(py+half+1)*ry]);
    return{url:c.toDataURL('image/jpeg',.9),nw:[nl,wl],se:[sl,el],size:n*S};
  }
  function blendLabel(v){
    const [t,bg]=v==0?['Esri photo only — NOT this date','#b33']:v==1?['Sentinel-2 · this date','#2e6b3a']:[`Blend · ${Math.round(v*100)}% Sentinel-2`,'#c80'];
    return`<span class="blab" style="background:${bg}">${t}</span>`;
  }
  function setBlend(v){
    document.querySelectorAll('#sat img.s2').forEach(i=>i.style.opacity=v);
    document.querySelectorAll('#sat .blab').forEach(l=>l.outerHTML=blendLabel(+v));
  }
  // Sharp ~0.5 m Esri photo for the same window (built once per farm), boundary drawn on top.
  const tileImg=u=>new Promise((ok,no)=>{const i=new Image();i.crossOrigin='anonymous';i.onload=()=>ok(i);i.onerror=()=>no(new Error('tile '+u));i.src=u});
  async function esriBase(f,nw,se,size){
    const z=18,T=256*2**z,mx=lon=>(lon+180)/360*T,my=lat=>{const r=lat*Math.PI/180;return(1-Math.log(Math.tan(r)+1/Math.cos(r))/Math.PI)/2*T};
    const X0=mx(nw[1]),Y0=my(nw[0]),X1=mx(se[1]),Y1=my(se[0]),sx=size/(X1-X0),sy=size/(Y1-Y0);
    const c=document.createElement('canvas');c.width=c.height=size;const ctx=c.getContext('2d');
    const jobs=[];
    for(let tx=Math.floor(X0/256);tx<=Math.floor(X1/256);tx++)for(let ty=Math.floor(Y0/256);ty<=Math.floor(Y1/256);ty++)
      jobs.push(tileImg(`https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/${z}/${ty}/${tx}`).then(im=>ctx.drawImage(im,(tx*256-X0)*sx,(ty*256-Y0)*sy,256*sx+1,256*sy+1)));
    await Promise.all(jobs);
    if(f.geofence){ctx.strokeStyle='#ff0';ctx.lineWidth=3;ctx.beginPath();f.geofence.forEach((p,i)=>{const x=(mx(p.longitude)-X0)*sx,y=(my(p.latitude)-Y0)*sy;i?ctx.lineTo(x,y):ctx.moveTo(x,y)});ctx.closePath();ctx.stroke()}
    return c.toDataURL('image/jpeg',.88);
  }
  // ---------- Live satellite indicators ----------
  // Mean of one band inside the farm polygon (works for 10 m and 20 m bands). Optional pixel filter.
  async function polyPixels(asset,f,epsg){
    const geo=f.geofence||[{latitude:f.lat,longitude:f.lon}],P=geo.map(p=>proj4('EPSG:4326',utmDef(epsg),[p.longitude,p.latitude]));
    const res=asset.gsd||asset['raster:bands']?.[0]?.spatial_resolution||10;
    const ext=Math.max(Math.max(...P.map(p=>p[0]))-Math.min(...P.map(p=>p[0])),Math.max(...P.map(p=>p[1]))-Math.min(...P.map(p=>p[1])));
    const w=await readWindow(asset,f.lon,f.lat,epsg,Math.ceil(ext/res/2)+2),out=[];
    for(let i=0;i<w.w*w.h;i++){const ux=w.ux0+((i%w.w)+.5)*w.rx,uy=w.uy0+(Math.floor(i/w.w)+.5)*w.ry;if(P.length<3||inPoly(ux,uy,P))out.push(w.data[i])}
    if(!out.length){const c=Math.floor(w.h/2)*w.w+Math.floor(w.w/2);out.push(w.data[c])}
    return out;
  }
  const avg=a=>{const v=a.filter(x=>!isNaN(x));return v.length?v.reduce((s,x)=>s+x,0)/v.length:NaN};
  async function sceneIndicators(f,s){
    const e=s.properties['proj:epsg'],A=s.assets;
    // SCL classes: 3 shadow, 8/9 cloud, 10 cirrus, 0/1 no-data/saturated -> not clear
    const scl=await polyPixels(A.scl,f,e),clear=scl.filter(c=>c>=4&&c<=7||c==11).length/scl.length;
    if(clear<0.8)return{date:s.properties.datetime.slice(0,10),clear,skip:true};
    const [b02,b04,b05,b08,b8a,b11]=(await Promise.all(['blue','red','rededge1','nir','nir08','swir16'].map(k=>polyPixels(A[k],f,e)))).map(avg);
    const nd=(a,b)=>(a-b)/(a+b);
    return{scene:s,date:s.properties.datetime.slice(0,10),clear,ndvi:nd(b08,b04),ndre:nd(b8a,b05),ndmi:nd(b8a,b11),bsi:((b11+b04)-(b8a+b02))/((b11+b04)+(b8a+b02))};
  }
  // ADDED: NDVI of each clear pass and its change from the clear pass before it.
  let growthRows=null,growthDone=false;
  const sg=v=>(v>0?'+':'')+v.toFixed(3);
  const pct=(a,b)=>b?((a-b)/Math.abs(b)*100).toFixed(0)+'%':'—';
  function chg(rows,i){
    const r=rows[i],P=rows[i+1];
    if(!P)return`<span class="chg flat">● First clear pass</span>`;
    const d=r.ndvi-P.ndvi,days=Math.round((new Date(r.date)-new Date(P.date))/864e5);
    const [cls,arrow,word]=d>0.015?['up','▲','Greener']:d<-0.015?['down','▼','Less green']:['flat','●','Steady'];
    return`<span class="chg ${cls}" title="${word}">${arrow} ${sg(d)} <small>${pct(r.ndvi,P.ndvi)}</small></span><span class="vs">vs ${P.date} · ${days} d</span>`;
  }
  // ADDED: the imagery strip's badges, from the growth passes of the same day.
  // A day not (yet) among them keeps "Reading NDVI…" until every pass is checked.
  function annotateSat(){
    if(!growthRows)return;
    const oldest=growthRows[growthRows.length-1]?.date;
    document.querySelectorAll('#sat .ndvi-badge').forEach(el=>{
      const i=growthRows.findIndex(r=>r.date===el.dataset.date);
      if(i>=0)el.innerHTML=`<span class="nv">NDVI <b>${growthRows[i].ndvi.toFixed(2)}</b></span>${chg(growthRows,i)}`;
      else if(growthDone)el.innerHTML=!oldest||el.dataset.date>=oldest?'<span class="muted">No NDVI · cloud over the field</span>':'<span class="muted">Older than the growth check</span>';
    });
  }
  // ADDED: the page renders each clear pass's card itself and asks for its two
  // pictures here (canvases `${id}rgb` and `${id}ndvi`): two passes at a time,
  // as each reads four image files.
  let picActive=0;const picWait=[];
  async function drawPass(scene,id){
    if(picActive>=2)await new Promise(r=>picWait.push(r));
    picActive++;
    try{const f=farm();if(f)await growthPic(f,scene,id)}finally{picActive--;picWait.shift()?.()}
  }
  async function growthPic(f,scene,id){
    const epsg=scene.properties['proj:epsg'],A=scene.assets;
    const geo=f.geofence||[{latitude:f.lat,longitude:f.lon}],P=geo.map(p=>proj4('EPSG:4326',utmDef(epsg),[p.longitude,p.latitude]));
    const ext=Math.max(Math.max(...P.map(p=>p[0]))-Math.min(...P.map(p=>p[0])),Math.max(...P.map(p=>p[1]))-Math.min(...P.map(p=>p[1])));
    const half=Math.min(60,Math.max(4,Math.ceil(ext/20)+2)); // tight crop: farm fills the picture
    const [rd,gr,bl,ni]=await Promise.all(['red','green','blue','nir'].map(k=>readWindow(A[k],f.lon,f.lat,epsg,half)));
    const {w,h}=rd,S=Math.max(1,Math.ceil(600/w));
    const st=a=>{const v=[...a].filter(x=>x>0).sort((x,y)=>x-y);return[v[Math.floor(v.length*.02)]||0,v[Math.floor(v.length*.98)]||3000]};
    const sr=st(rd.data),sg=st(gr.data),sb=st(bl.data),sc=(x,[lo,hi])=>Math.max(0,Math.min(255,(x-lo)/(hi-lo||1)*255));
    for(const kind of ['rgb','ndvi']){
      const c=$(id+kind);if(!c)return;c.width=w*S;c.height=h*S;const ctx=c.getContext('2d');ctx.imageSmoothingEnabled=false;
      const t=document.createElement('canvas');t.width=w;t.height=h;const tc=t.getContext('2d'),im=tc.createImageData(w,h);
      for(let i=0;i<w*h;i++){
        if(kind=='rgb')im.data.set([sc(rd.data[i],sr),sc(gr.data[i],sg),sc(bl.data[i],sb),255],i*4);
        else{const n=(ni.data[i]-rd.data[i])/(ni.data[i]+rd.data[i]);im.data.set([...ndviColor(isNaN(n)?0:n),255],i*4)}
      }
      tc.putImageData(im,0,0);ctx.drawImage(t,0,0,w*S,h*S);
      if(P.length>=3){ctx.strokeStyle='#fff';ctx.lineWidth=Math.max(4,S/6);ctx.shadowColor='#000';ctx.shadowBlur=4;ctx.beginPath();P.forEach((p,j)=>{const x=(p[0]-rd.ux0)/rd.rx*S,y=(p[1]-rd.uy0)/rd.ry*S;j?ctx.lineTo(x,y):ctx.moveTo(x,y)});ctx.closePath();ctx.stroke()}
    }
  }
  // CHANGED: passes are checked four at a time, and each clear one is handed to
  // the page (opts.onGrowth) as soon as it is read, so the chart and the
  // picture cards fill in as the passes arrive instead of all at the end.
  async function loadLive(f){
    const fid=f.id,emit=st=>{if(farm()?.id==fid)opts.onGrowth?.(st)};
    growthRows=null;growthDone=false;
    emit({status:'searching',rows:[],checked:0,total:0,skipped:0});
    try{
      const end=new Date().toISOString(),start=new Date(Date.now()-120*864e5).toISOString();
      const d=await fetch('https://earth-search.aws.element84.com/v1/search',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({collections:['sentinel-2-l2a'],intersects:{type:'Point',coordinates:[f.lon,f.lat]},datetime:start+'/'+end,limit:40,sortby:[{field:'properties.datetime',direction:'desc'}],query:{'eo:cloud_cover':{lt:80}}})}).then(r=>r.json());
      // the same pass can appear twice (reprocessed); try each copy, keep the first clear one per date
      const byDate=new Map();
      for(const s of d.features||[]){const k=s.properties.datetime.slice(0,10);byDate.set(k,[...(byDate.get(k)||[]),s])}
      const dates=[...byDate.keys()],rows=[];let checked=0,skipped=0,next=0;
      const state=status=>({status,rows:[...rows],checked,total:dates.length,skipped});
      emit(state('analysing'));
      async function work(){
        while(next<dates.length&&rows.length<20){
          const copies=byDate.get(dates[next++]);let row=null;
          for(const s of copies){
            if(farm()?.id!=fid)return;
            try{const r=await sceneIndicators(f,s);if(!r.skip){row=r;break}}catch(e){console.warn('live',e)}
          }
          if(farm()?.id!=fid)return;
          checked++;
          if(row){rows.push(row);rows.sort((a,b)=>b.date.localeCompare(a.date));growthRows=rows;annotateSat()}else skipped++;
          emit(state('analysing'));
        }
      }
      await Promise.all([0,1,2,3].map(work));
      if(farm()?.id!=fid)return;
      growthRows=rows;growthDone=true;annotateSat();
      summary.ndvi=rows[0]?.ndvi.toFixed(2)??'n/a';renderHome();
      emit({...state('done'),message:rows.length?'':`No clear pass over the field in the last 120 days (${skipped} cloudy).`});
    }catch(e){emit({status:'error',rows:[],checked:0,total:0,skipped:0,message:'Satellite growth check failed: '+e.message})}
  }
  // ---------- NDVI map ----------
  let ndviMap,ndviLayer,ndviMarker;
  function ndviColor(v){ // brown -> yellow -> green
    const stops=[[0,[165,0,38]],[0.2,[215,48,39]],[0.35,[254,224,139]],[0.5,[166,217,106]],[0.7,[26,152,80]],[0.9,[0,104,55]]];
    if(v<=stops[0][0])return stops[0][1];
    for(let i=1;i<stops.length;i++)if(v<=stops[i][0]){const[a,ca]=stops[i-1],[b,cb]=stops[i],t=(v-a)/(b-a);return ca.map((c,j)=>Math.round(c+(cb[j]-c)*t))}
    return stops.at(-1)[1];
  }
  async function drawNdviMap(f,scene){
    if(!ndviMap){
      ndviMap=L.map('ndviMap',LOCKED).setView([f.lat,f.lon],16);
      L.tileLayer('https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}',{attribution:'Esri World Imagery'}).addTo(ndviMap);
      $('ndviOp').oninput=e=>ndviLayer?.setOpacity(+e.target.value);
    }
    $('ndviInfo').textContent='Loading NDVI…';
    const epsg=scene.properties['proj:epsg'];
    const geo=f.geofence||[{latitude:f.lat,longitude:f.lon}];
    const P=geo.map(p=>proj4('EPSG:4326',utmDef(epsg),[p.longitude,p.latitude]));
    // window: boundary extent + ~100 m margin (min 15 px half-width) so surroundings are visible
    const ext=Math.max(...P.map(p=>p[0]))-Math.min(...P.map(p=>p[0])),eyt=Math.max(...P.map(p=>p[1]))-Math.min(...P.map(p=>p[1]));
    const half=Math.min(150,Math.max(15,Math.ceil(Math.max(ext,eyt)/20)+10));
    const [red,nir]=await Promise.all([readWindow(scene.assets.red,f.lon,f.lat,epsg,half),readWindow(scene.assets.nir,f.lon,f.lat,epsg,half)]);
    const {w,h}=red,c=document.createElement('canvas');c.width=w;c.height=h;
    const ctx=c.getContext('2d'),im=ctx.createImageData(w,h);const inside=[];
    const hasPoly=P.length>=3;
    for(let i=0;i<w*h;i++){
      const n=(nir.data[i]-red.data[i])/(nir.data[i]+red.data[i]);
      if(isNaN(n)){im.data[i*4+3]=0;continue}
      const ux=red.ux0+((i%w)+.5)*red.rx,uy=red.uy0+(Math.floor(i/w)+.5)*red.ry;
      const isIn=hasPoly&&inPoly(ux,uy,P);if(isIn)inside.push(n);
      const [r,g,b]=ndviColor(n);im.data.set([r,g,b,isIn||!hasPoly?255:90],i*4); // dim outside the farm
    }
    // tiny farms (< 1 pixel): fall back to the pixel(s) nearest the centre
    if(!inside.length){const cx=Math.floor(w/2),cy=Math.floor(h/2);for(let dy=-1;dy<=1;dy++)for(let dx=-1;dx<=1;dx++){const i=(cy+dy)*w+cx+dx,n=(nir.data[i]-red.data[i])/(nir.data[i]+red.data[i]);if(!isNaN(n))inside.push(n)}}
    if(!inside.length)throw new Error('no data over farm');
    ctx.putImageData(im,0,0);
    ndviLayer?.remove();ndviMarker?.remove();
    ndviMap.invalidateSize();ndviMap.fitBounds(red.bounds); // map must have a view before layers render
    ndviLayer=L.imageOverlay(c.toDataURL(),red.bounds,{opacity:+$('ndviOp').value,className:'pix'}).addTo(ndviMap);
    ndviMarker=(hasPoly?L.polygon(geo.map(p=>[p.latitude,p.longitude]),{color:'#fff',weight:2,fill:false}):L.circleMarker([f.lat,f.lon],{color:'#fff'})).addTo(ndviMap).bindPopup(esc(f.name));
    ndviMap.invalidateSize();ndviMap.fitBounds(hasPoly?ndviMarker.getBounds().pad(0.6):red.bounds);
    const vals=[...inside].sort((a,b)=>a-b),q=p=>vals[Math.floor(p*(vals.length-1))].toFixed(2);
    const mean=inside.reduce((a,b)=>a+b,0)/inside.length;
    $('ndviInfo').innerHTML=`Scene ${scene.properties.datetime.slice(0,10)} · ☁ ${scene.properties['eo:cloud_cover'].toFixed(0)}% · <b>Inside boundary</b> (${f.area} acres, ${inside.length} pixels): mean <b>${mean.toFixed(2)}</b> · min ${q(0)} / median ${q(.5)} / max ${q(1)} · outside the farm is dimmed`;
    return mean;
  }
  async function satNdvi(f,feats){
    let satKc=null;const fid=f.id,errs=[];
    for(const s of feats.filter(s=>s.properties['eo:cloud_cover']<40).slice(0,4)){
      try{
        if(farm()?.id!=fid)return;
        const ndvi=await drawNdviMap(f,s); // mean NDVI inside the farm boundary
        if(!(ndvi>-1&&ndvi<1))throw new Error('bad NDVI');
        if(ndvi<0.05)throw new Error('looks like cloud/water'); // skip contaminated scene, try older one
        const date=s.properties.datetime.slice(0,10);
        satKc={ndvi,kc:Math.min(1.3,Math.max(0.15,1.25*ndvi+0.1)),date,cloud:s.properties['eo:cloud_cover'].toFixed(0),age:Math.round((Date.now()-new Date(date))/864e5)};
        break;
      }catch(e){errs.push(e.message)}
    }
    if(farm()?.id!=fid)return; // user switched farm meanwhile
    if(!satKc){satKc={err:errs[0]||'no clear scene in 90 days'};$('ndviInfo').innerHTML=`<span class="err">No clear image for NDVI map (${esc(satKc.err)})</span>`}
    summary.ndvi=satKc.ndvi?.toFixed(2)??'n/a';renderHome();
  }

  // ---------- Boot ----------
  function loadAll(){
    const f=farm();if(!f){renderHome();return}
    for(const k in summary)delete summary[k];renderHome();
    if(f.geofence)map.fitBounds(L.latLngBounds(f.geofence.map(p=>[p.latitude,p.longitude])).pad(1.5));else map.setView([f.lat,f.lon],15);
    loadLive(f);loadSat(f);
  }
  $('blendOp').value=1;renderFarms();applyLock();loadAll();

  // functions called from buttons rendered as HTML strings (farm table)
  Object.assign(window,{editFarm,delFarm});
  // ADDED for the dashboard: tear down this farm (stops its loaders, frees the maps and charts).
  function destroy(){farms=[];cur=null;Object.values(charts).forEach(c=>c.destroy());map.remove();ndviMap?.remove();ndviMap=null;delete window.editFarm;delete window.delFarm;started=null}
  return started={loadAll,saveFarm,clearForm,startDraw,setBlend,destroy,drawPass};
}
