import {courses,getTrack} from './track.js';
import {vehicles,assetURL} from './garage.js';

export function mapData(track,width,height) {
  const pts=[];
  for(let s=track.start;s<track.finish;s+=track.closed?3.2:9)pts.push(track.sample(s));
  pts.push(track.sample(track.finish));
  const view=p=>track.closed?[p.x,p.z]:[p.z*.993-p.x*.120,-p.x*1.8-p.z*.045];
  const flat=pts.map(view),xs=flat.map(p=>p[0]),ys=flat.map(p=>p[1]);
  const left=Math.min(...xs),top=Math.min(...ys),dx=Math.max(...xs)-left,dy=Math.max(...ys)-top;
  const kx=(width-24)/Math.max(1,dx),ky=(height-18)/Math.max(1,dy),k=Math.min(kx,ky);
  const sx=track.closed?k:kx,sy=track.closed?k:ky;
  const project=p=>[(width-dx*sx)/2+(p[0]-left)*sx,(height-dy*sy)/2+(p[1]-top)*sy];
  return {proj:s=>project(view(track.sample(s))),path:flat.map((p,i)=>(i?'L':'M')+project(p).map(n=>n.toFixed(1)).join(' ')).join(' ')};
}

export function fillSelectionPanel(box,which,chosen,onChoose) {
  const isGarage=which==='garage',catalog=isGarage?vehicles:courses;
  const list=document.createElement('div');list.className=isGarage?'garage-grid':'course-list';
  for(const [id,item] of Object.entries(catalog)){
    const button=document.createElement('button');
    button.type='button';button.className='catalog-entry';
    button.setAttribute('aria-pressed',String(id===chosen));
    button.style.setProperty('--entry-color',item.color);
    const visual=document.createElement('span');visual.className='entry-visual';
    if(isGarage){
      const image=document.createElement('img');image.alt='';image.src=assetURL('./assets/garage/'+id+'.webp');
      image.width=640;image.height=360;visual.append(image);
    }else{
      visual.style.backgroundImage='url("'+assetURL(item.poster)+'")';
      const svg=document.createElementNS('http://www.w3.org/2000/svg','svg');
      svg.setAttribute('viewBox','0 0 132 78');svg.setAttribute('aria-hidden','true');
      const course=getTrack(id),map=mapData(course,132,78),start=map.proj(course.start);
      svg.innerHTML='<path d="'+map.path+'" fill="none" stroke="currentColor" stroke-width="2.7" stroke-linecap="round" stroke-linejoin="round"/><circle cx="'+start[0]+'" cy="'+start[1]+'" r="3.8" fill="#f8fcdf" stroke="#1d312e" stroke-width="1.2"/>';
      visual.append(svg);
    }
    const copy=document.createElement('span');copy.className='entry-copy';
    const line=document.createElement('small'),name=document.createElement('strong'),detail=document.createElement('span');
    line.textContent=isGarage?item.make:item.location+' · '+(getTrack(id).distance/1000).toLocaleString('fr-FR',{maximumFractionDigits:2})+' km';
    name.textContent=isGarage?item.model:item.name;
    detail.textContent=isGarage?item.type:item.detail;
    copy.append(line,name,detail);
    const check=document.createElement('span');check.className='selected-mark';check.setAttribute('aria-hidden','true');check.textContent='✓';
    button.append(visual,copy,check);button.onclick=()=>onChoose(id);list.append(button);
  }
  box.append(list);
}
