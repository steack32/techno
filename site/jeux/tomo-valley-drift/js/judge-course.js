import * as THREE from 'three';

// Distances are measured from the start line. Positive side follows the track's
// (nx, nz) normal. The apex station lies inside a continuous turn of that sign.
export const judgeCourses = {
  tomo: [
    {name:'L’épingle du hangar', type:'precision', entry:153, apex:197, exit:251, side:1},
    {name:'Le grand lacet', type:'precision', entry:350, apex:395, exit:463, side:1},
    {name:'Le retour de la savane', type:'precision', entry:660, apex:695, exit:733, side:-1}
  ],
  noumea: [
    {name:'Le club de voile', type:'precision', entry:256, apex:302, exit:392, side:1},
    {name:'L’abri des palmiers', type:'precision', entry:732, apex:764, exit:802, side:-1},
    {name:'Le dernier virage', type:'precision', entry:939, apex:997, exit:1032, side:1}
  ],
  cote: [
    {name:'Le belvédère', type:'endurance', entry:382, apex:467, exit:558, side:-1},
    {name:'La grande courbe', type:'endurance', entry:1048, apex:1151, exit:1258, side:1},
    {name:'La baie de Sainte-Marie', type:'endurance', entry:1345, apex:1437, exit:1488, side:-1}
  ]
};

// Aim with the centre of the car. This leaves room for the widest TRX tyre.
export function apexTarget(track, zone) {
  const road=track.sample(track.start+zone.apex);
  return zone.side*(road.width-1.8);
}

export function buildJudgeMarkers(track) {
  const group=new THREE.Group();
  group.name='Balises de drift';
  const zones=judgeCourses[track.id] || [];
  if(!zones.length)return group;

  const boxes=[], posts=[];
  const tapeVertices=[], tapeColors=[];
  const tapeInk=new THREE.Color();
  const scratch=new THREE.Object3D();
  const charcoal=0x192927, rubber=0x30352f, metal=0x87938c;
  const lime=0xd2f877, cream=0xf1f1da, amber=0xffae4e;

  function mount(station, side, offset) {
    const row=track.sample(track.start+station);
    const position=track.point(row,side*(row.width+offset),track.closed?-.075:-.027);
    return {row,position,yaw:Math.atan2(row.tx,row.tz)};
  }

  function part(batch, mount, height, width, tall, depth, color) {
    scratch.position.copy(mount.position);
    scratch.position.y+=height;
    scratch.rotation.set(0,mount.yaw,0);
    scratch.scale.set(width,tall,depth);
    scratch.updateMatrix();
    batch.push({matrix:scratch.matrix.clone(),color});
  }

  // Reflective film on the face toward the driver. All icons share a draw call.
  function tape(mark, corners, color) {
    const {row,position}=mark;
    tapeInk.setHex(color);
    for(const index of [0,1,2,0,2,3]){
      const [x,y]=corners[index];
      tapeVertices.push(position.x+x*row.nx-.053*row.tx,position.y+y,position.z+x*row.nz-.053*row.tz);
      tapeColors.push(tapeInk.r,tapeInk.g,tapeInk.b);
    }
  }

  function stripe(mark,x0,y0,x1,y1,color) {
    tape(mark,[[x0,y0],[x1,y0],[x1,y1],[x0,y1]],color);
  }

  function chevron(mark,height,color) {
    tape(mark,[[-.226,height-.042],[-.226,height+.052],[0,height+.211],[0,height+.115]],color);
    tape(mark,[[0,height+.115],[0,height+.211],[.226,height+.052],[.226,height-.042]],color);
  }

  function board(station,side,isEntry) {
    const mark=mount(station,side,.72);
    part(boxes,mark,.043,.39,.086,.37,rubber);
    part(boxes,mark,.42,.074,.81,.067,metal);
    part(boxes,mark,1.045,.64,.83,.094,charcoal);
    stripe(mark,-.284,1.368,.284,1.417,isEntry?lime:cream);
    if(isEntry) {
      chevron(mark,.795,cream);
      chevron(mark,1.015,lime);
    } else {
      const size=.133;
      for(let row=0;row<4;row++)for(let col=0;col<4;col++){
        if((row+col)%2===0){
          const x=-size*2+col*size,y=.707+row*size;
          stripe(mark,x,y,x+size,y+size,cream);
        }
      }
    }
  }

  // Flexible apex bollards are planted on the shoulder. The three heights
  // produce a readable high–low silhouette from either direction of turn.
  function bollard(station,side,height) {
    const mark=mount(station,side,.61);
    part(posts,mark,.048,.15,.096,.15,rubber);
    part(posts,mark,height*.5,.096,height,.096,amber);
    part(posts,mark,height*.43,.098,height*.16,.098,charcoal);
    part(posts,mark,height*.78,.098,height*.12,.098,cream);
    part(posts,mark,height-.025,.094,.050,.094,cream);
  }

  for(const zone of zones) {
    for(const side of [-1,1]){
      board(zone.entry,side,true);
      board(zone.exit,side,false);
    }
    bollard(zone.apex-4.2,zone.side,.59);
    bollard(zone.apex,zone.side,.91);
    bollard(zone.apex+4.2,zone.side,.59);
  }

  const shell=new THREE.MeshStandardMaterial({roughness:.65,metalness:.12});
  function assemble(name,geometry,batch) {
    const mesh=new THREE.InstancedMesh(geometry,shell,batch.length);
    mesh.name=name;
    for(let i=0;i<batch.length;i++){
      mesh.setMatrixAt(i,batch[i].matrix);
      mesh.setColorAt(i,tapeInk.setHex(batch[i].color));
    }
    mesh.castShadow=true;
    mesh.receiveShadow=true;
    mesh.computeBoundingSphere();
    group.add(mesh);
  }
  assemble('Panneaux d’entrée et de sortie',new THREE.BoxGeometry(1,1,1),boxes);
  assemble('Piquets souples de corde',new THREE.CylinderGeometry(1,1,1,8),posts);

  const tapeGeometry=new THREE.BufferGeometry();
  tapeGeometry.setAttribute('position',new THREE.Float32BufferAttribute(tapeVertices,3));
  tapeGeometry.setAttribute('color',new THREE.Float32BufferAttribute(tapeColors,3));
  tapeGeometry.computeBoundingSphere();
  const film=new THREE.Mesh(tapeGeometry,new THREE.MeshBasicMaterial({
    vertexColors:true,side:THREE.DoubleSide
  }));
  film.name='Chevrons et damiers réfléchissants';
  group.add(film);
  return group;
}
