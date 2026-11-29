const clamp01 = value => Math.max(0, Math.min(1, value));

// Each control owns its contact until that finger lifts, even outside the button.
function bindThumb(button, onPress, onMove, onRelease) {
  const win = button.ownerDocument.defaultView;
  let pointerId = null;

  function release() {
    if (pointerId === null) return;
    const id = pointerId;
    pointerId = null;
    button.classList.remove('held');
    onRelease();
    if (button.hasPointerCapture?.(id)) button.releasePointerCapture(id);
  }

  button.addEventListener('pointerdown', event => {
    if (event.button !== 0) return;
    event.preventDefault();
    if (pointerId !== null) return;
    pointerId = event.pointerId;
    try { button.setPointerCapture(pointerId); } catch { /* Window listeners also track this contact. */ }
    button.classList.add('held');
    onPress(event);
  });
  if (onMove) win.addEventListener('pointermove', event => {
    if (event.pointerId === pointerId) onMove(event);
  });
  for (const type of ['pointerup', 'pointercancel']) {
    win.addEventListener(type, event => {
      if (event.pointerId === pointerId) release();
    });
  }
  button.addEventListener('lostpointercapture', event => {
    if (event.pointerId === pointerId && !button.hasPointerCapture?.(pointerId)) release();
  });
  button.addEventListener('contextmenu', event => event.preventDefault());
  return release;
}

export function createTouchControls(wheel, lever, pedalLabel) {
  const state = {throttle: 0, brake: 0, steer: 0, handbrake: 0};
  const win = wheel.ownerDocument.defaultView;
  let originX, originY, leftTravel, rightTravel, pedalTravel;

  function paintWheel(label) {
    wheel.style.setProperty('--wheel-angle', (-state.steer * 108) + 'deg');
    wheel.style.setProperty('--pedal-level', Math.max(state.throttle, state.brake));
    wheel.classList.toggle('braking', state.brake > 0);
    if (pedalLabel.textContent !== label) pedalLabel.textContent = label;
  }

  function moveWheel(event) {
    const dx = event.clientX - originX;
    const lateral = Math.abs(dx) / (dx < 0 ? leftTravel : rightTravel);
    state.steer = -Math.sign(dx) * clamp01((lateral - 0.07) / 0.93);
    const down = (event.clientY - originY) / pedalTravel;
    state.throttle = clamp01((0.52 - down) / 0.34);
    state.brake = clamp01((down - 0.70) / 0.30);
    paintWheel(state.brake > 0 ? 'Frein' : state.throttle > 0 ? 'Gaz' : 'Roue libre');
  }

  const releaseWheel = bindThumb(wheel, event => {
    originX = event.clientX;
    originY = event.clientY;
    const width = wheel.getBoundingClientRect().width;
    const reach = Math.max(32, Math.min(54, width * 0.35));
    // A thumb resting near the screen edge can still reach full lock and full brake.
    leftTravel = Math.min(reach * 0.85, Math.max(12, originX - 4));
    rightTravel = Math.min(reach * 0.85, Math.max(12, win.innerWidth - originX - 4));
    pedalTravel = Math.min(reach, Math.max(12, win.innerHeight - originY - 4));
    moveWheel(event);
  }, moveWheel, () => {
    state.throttle = state.brake = state.steer = 0;
    paintWheel('Volant · Gaz');
  });

  let progressive=false, leverY=0, upTravel=40, downTravel=30;
  const liveLabel=lever.querySelector('.drive-caption');
  function pullLever(amount) {
    state.handbrake=clamp01(amount);
    lever.style.setProperty('--lever-angle',(state.handbrake*-40)+'deg');
    lever.setAttribute('aria-pressed',String(state.handbrake>0));
    if(liveLabel)liveLabel.textContent=progressive&&state.handbrake>0?Math.round(state.handbrake*100)+' %':'Frein à main';
  }
  const releaseLever=bindThumb(lever,event=>{
    leverY=event.clientY;
    const reach=Math.max(30,Math.min(52,(lever.getBoundingClientRect().width||64)*.64));
    upTravel=Math.max(12,Math.min(reach,leverY-4));downTravel=Math.max(10,Math.min(reach,win.innerHeight-leverY-4));
    pullLever(progressive?.55:1);
  },event=>{
    if(!progressive)return;
    const dy=leverY-event.clientY;
    pullLever(.55+dy*(dy>=0?.45/upTravel:.55/downTravel));
  },()=>pullLever(0));
  return {state,setProgressive(value){
    progressive=!!value;releaseLever();pullLever(0);
    lever.setAttribute('aria-label',progressive?'Frein à main progressif. Appuie pour amorcer la glisse, tire vers le haut pour serrer davantage.':'Frein à main. Maintiens pour le serrer.');
  },reset(){releaseWheel();releaseLever();}};
}
