(function(){'use strict';
const alphabet='0123456789BCDFGHJKLMNPQRSTUVWXYZ';
function validAic(x){return /^0\d{8}$/.test(x)&&[...x.slice(0,8)].reduce((s,c,i)=>{const n=Number(c)*(i%2+1);return s+(n>9?n-9:n)},0)%10===Number(x[8]);}
function from32(x){if(x.length!==6)return null;let n=0;for(const c of x){const i=alphabet.indexOf(c);if(i<0)return null;n=n*32+i;}const a=String(n).padStart(9,'0');return validAic(a)?a:null;}
function normalize(raw,format='manual'){
 const x=String(raw).trim().toUpperCase();
 if(format==='code39')return from32(x.replace(/^\*|\*$/g,'').replace(/^A/,'')); 
 if(format==='data_matrix'){
   const gs=x.replace(/^\]D[12]/,'').replace(/<GS>/g,'\x1d').replace(/^\x1d/,'');
   const shown=gs.match(/^(?:\(\d{2,3}\)[^()]*)*?\(716\)\s*(0\d{8})(?=\s*(?:\(|$))/);
   if(shown&&validAic(shown[1]))return shown[1];
   for(let p=0;p<gs.length;){
     if(gs[p]==='\x1d'){p++;continue;}
     if(gs.startsWith('716',p)){
       const a=gs.slice(p+3,p+12);
       if(validAic(a)&&(p+12===gs.length||gs[p+12]==='\x1d'))return a;
       break;
     }
     if(/^01\d{14}/.test(gs.slice(p))){p+=16;continue;}
     if(/^17\d{6}/.test(gs.slice(p))){p+=8;continue;}
     if(/^(10|21)/.test(gs.slice(p))){
       const end=gs.indexOf('\x1d',p+2);
       if(end<0||end>p+22||end===p+2)break;
       p=end+1;continue;
     }
     break;
   }
   // In the Italian legacy label, 10 serial digits are followed by 6 base-32 symbols.
   const old=gs.match(/^\d{10}(?:A)?([0-9BCDFGHJKLMNPQRSTUVWXYZ]{6})$/);
   if(old)return from32(old[1]);
   return null;
 }
 if(format!=='manual')return null;
 const n=x.replace(/^AIC\s*[:.]?\s*/,'').replace(/^A(?=\s*0)/,'').replace(/\s/g,'');
 return validAic(n)?n:null;
}
let reader;
const canvas=document.createElement('canvas'), ctx=canvas.getContext('2d',{willReadFrequently:true});
async function decode(src,w,h,max=1100){
 const z=await engine();
 if(!reader){reader=new z.MultiFormatReader();reader.setHints(new Map([[z.DecodeHintType.POSSIBLE_FORMATS,[z.BarcodeFormat.CODE_39,z.BarcodeFormat.DATA_MATRIX]],[z.DecodeHintType.TRY_HARDER,true]]));}
 const k=Math.min(1,max/Math.max(w,h));canvas.width=Math.max(1,Math.round(w*k));canvas.height=Math.max(1,Math.round(h*k));ctx.fillStyle="#fff";ctx.fillRect(0,0,canvas.width,canvas.height);ctx.drawImage(src,0,0,canvas.width,canvas.height);
 for(const angle of [0,90]){
   if(angle){const tmp=document.createElement('canvas');tmp.width=canvas.width;tmp.height=canvas.height;tmp.getContext('2d').drawImage(canvas,0,0);canvas.width=tmp.height;canvas.height=tmp.width;ctx.translate(canvas.width,0);ctx.rotate(Math.PI/2);ctx.drawImage(tmp,0,0);ctx.setTransform(1,0,0,1,0,0);}
   const source=new z.HTMLCanvasElementLuminanceSource(canvas);
   for(const s of [source,source.invert()]){
     try{const r=reader.decodeWithState(new z.BinaryBitmap(new z.HybridBinarizer(s)));
       const code=normalize(r.getText(),r.getBarcodeFormat()===z.BarcodeFormat.CODE_39?'code39':'data_matrix');if(code)return code;
     }catch(e){if(!(e instanceof z.ReaderException)&&!(e instanceof z.NotFoundException)&&!(e instanceof z.FormatException)&&!(e instanceof z.ChecksumException))throw e;}
   }
 }
 return null;
}
let enginePromise=null, archivePromise=null, stream=null, timer=null, generation=0, pack=null;
const asset=name=>new URL(name,document.baseURI).href;
function engine(){
 if(window.ZXing)return Promise.resolve(window.ZXing);
 if(!enginePromise)enginePromise=new Promise((resolve,reject)=>{
  const js=document.createElement('script');js.src=asset('zxing-0.21.3.min.js');
  js.onload=()=>window.ZXing?resolve(window.ZXing):reject(Error('Decoder mancante'));
  js.onerror=()=>{js.remove();reject(Error('Decoder non caricato'));};document.head.append(js);
 }).catch(e=>{enginePromise=null;throw e;});
 return enginePromise;
}
function archive(){
 if(!archivePromise)archivePromise=(async()=>{
  const r=await fetch(asset('aifa-catalogo-20261204.b64.txt'),{credentials:'omit'});
  if(!r.ok)throw Error('Archivio non caricato');
  const bytes=Uint8Array.from(atob((await r.text()).trim()),c=>c.charCodeAt(0));
  return new Map(await new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'))).json());
 })().catch(e=>{archivePromise=null;throw e;});
 return archivePromise;
}
const pStatus=(message,error=false,id='aicStatus')=>{
 const p=$(id);p.hidden=!message;p.textContent=message;p.classList.toggle('error',error);
};
function cameraOff(){
 clearTimeout(timer);stream?.getTracks().forEach(x=>x.stop());stream=null;
 $('aicVideo').srcObject=null;$('aicCam').disabled=false;
}
const panels={cam:['aicCam','aicVideoBox'],photo:['aicPhoto','aicPhotoBox'],manual:['aicManual','aicManualBox']};
function setPanel(panel){
 cameraOff();++generation;
 for(const [key,[button,box]] of Object.entries(panels)){
  const on=panel===key;$(box).hidden=!on;$(button).setAttribute('aria-expanded',String(on));
 }
 pStatus('');
 return generation;
}
function clearResult(){
 pack=null;$('aicLeaflet').disabled=false;$('aicResult').hidden=true;pStatus('',false,'aicLeafletStatus');
}
async function identify(aic,n){
 clearResult();pStatus('Verifico il codice nell’archivio AIFA…');
 try{
  const row=(await archive()).get(aic);
  if(n!==generation)return;
  if(!row){pStatus('AIC '+aic+' non trovato nell’archivio. Controlla le 9 cifre o cerca per nome.',true);return;}
  pack={aic,name:row[0]};$('aicName').textContent=row[0];
  $('aicDescription').textContent=row[1];$('aicCodeLine').textContent='AIC '+aic+(row[3]==='S'?' · Verifica lo stato attuale nella banca dati AIFA.':'');
  $('aicResult').hidden=false;pStatus('Confezione identificata.');$('aicResult').focus();
 }catch(e){if(n===generation)pStatus('Non riesco ad aprire l’archivio dei codici. Riprova con la connessione attiva, oppure cerca per nome.',true);}
}
async function camera(){
 if(!$('aicVideoBox').hidden){setPanel(null);return;}
 const n=setPanel('cam');clearResult();
 if(!navigator.mediaDevices?.getUserMedia){
  setPanel('photo');pStatus('Fotocamera dal vivo non disponibile qui: prova a scattare una foto.',true);return;
 }
 $('aicCam').disabled=true;pStatus('Consenti l’accesso alla fotocamera, se richiesto.');
 try{
  const s=await navigator.mediaDevices.getUserMedia({video:{facingMode:{ideal:'environment'},width:{ideal:1280},height:{ideal:720}},audio:false});
  if(n!==generation){s.getTracks().forEach(t=>t.stop());return;}
  stream=s;const v=$('aicVideo');v.srcObject=s;await v.play();await engine();
  if(n!==generation)return;
  $('aicCam').disabled=false;pStatus('Avvicina il codice e tienilo fermo nel riquadro.');
  const tick=async()=>{
   if(n!==generation)return;
   try{
    const code=v.videoWidth?await decode(v,v.videoWidth,v.videoHeight):null;
    if(n!==generation)return;
    if(code){identify(code,setPanel(null));return;}
    timer=setTimeout(tick,230);
   }catch(e){if(n===generation){setPanel('photo');pStatus('Lettura in diretta interrotta. Prova con una foto.',true);}}
  };tick();
 }catch(e){if(n===generation){setPanel('photo');pStatus('Non riesco ad aprire la fotocamera. Verifica i permessi o prova con una foto.',true);}}
}
async function readPhoto(input){
 const f=input.files[0];input.value='';if(!f)return;
 const n=setPanel('photo');clearResult();pStatus('Cerco il codice nella foto…');
 const url=URL.createObjectURL(f);try{
 const img=new Image();img.src=url;await img.decode();
 let code=null;for(const size of [1250,2200]){
  if(n!==generation)return;
  code=await decode(img,img.naturalWidth,img.naturalHeight,size);if(code)break;
 }
 if(n!==generation)return;
 if(code){identify(code,setPanel(null));return;}
 pStatus('Nessun AIC leggibile. Riprova con una foto ravvicinata o digita le 9 cifre.',true);
 }catch(e){if(n===generation)pStatus('Non riesco a leggere questa foto. Riprova o digita le 9 cifre.',true);}
 finally{URL.revokeObjectURL(url);}
}
$('aicCam').onclick=camera;$('aicStop').onclick=()=>setPanel(null);
$('aicPhoto').onclick=()=>setPanel($('aicPhotoBox').hidden?'photo':null);
$('aicManual').onclick=()=>{if($('aicManualBox').hidden){setPanel('manual');$('aicInput').focus();}else setPanel(null);};
$('aicTake').onclick=()=>$('aicCapture').click();$('aicChoose').onclick=()=>$('aicFile').click();
for(const id of ['aicCapture','aicFile'])$(id).onchange=()=>readPhoto($(id));
$('aicManualBox').onsubmit=e=>{
 e.preventDefault();const n=++generation;const code=normalize($('aicInput').value);
 if(code)identify(code,n);
 else{clearResult();pStatus('Controlla le 9 cifre accanto alla scritta AIC, zero iniziale compreso.',true);}
};
$('searchForm').addEventListener('submit',()=>{setPanel(null);clearResult();});
$('queryHelp').addEventListener('click',e=>{if(e.target.closest('[data-example]')){setPanel(null);clearResult();}});
window.addEventListener('pagehide',()=>setPanel(null));
document.addEventListener('visibilitychange',()=>{if(document.hidden&&!$('aicVideoBox').hidden)setPanel(null);});
$('aicLeaflet').onclick=async()=>{
 const selected=pack;if(!selected)return;
 const button=$('aicLeaflet');button.disabled=true;pStatus('Cerco il foglio illustrativo della confezione…',false,'aicLeafletStatus');
 try{
 const params=new URLSearchParams({query:selected.aic,page:'0',size:'20',lang:'it'});
 const reply=await request('formadosaggio/ricerca?'+params);
 if(pack!==selected)return;
 const exact=(reply.data.content||[]).find(x=>(x.confezioni||[]).some(p=>sameAic(p.aic,selected.aic)));
 if(!exact){pStatus('Nessun documento collegato a questo AIC nella banca dati. Puoi provare la ricerca per nome.',true,'aicLeafletStatus');return;}
 pStatus('',false,'aicLeafletStatus');await openLeaflet(exact.id,selected.aic,exact);
 }catch(e){if(pack===selected)pStatus(shortError(e),true,'aicLeafletStatus');}
 finally{if(pack===selected)button.disabled=false;}
};
})();
