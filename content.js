(() => {
  const settings = {gesture:false, sound:true, intensity:70};

  let backend, request = 0, tracking = "Starting", cooldown = 0;
  const pending = new Map();

  // Run packaged WASM inside the extension origin, independent of page scripts.
  function connect() {
    const iframe = document.createElement("iframe");
    iframe.style.cssText = "position:fixed!important;width:1px!important;height:1px!important;opacity:0!important;pointer-events:none!important";
    iframe.tabIndex = -1;
    iframe.setAttribute("aria-hidden","true");
    const url = chrome.runtime.getURL("vision.html");
    iframe.src = url;
    const {port1, port2} = new MessageChannel();
    const ready = new Promise((resolve,reject) => {
      const timeout = setTimeout(() => reject(Error("Vision frame blocked")), 5000);
      port1.onmessage = ({data}) => {
        if (data.ready) { clearTimeout(timeout); resolve(port1); }
        else pending.get(data.id)?.(data);
      };
    });
    iframe.onload = () => iframe.contentWindow.postMessage("snapaway-init", new URL(url).origin, [port2]);
    document.documentElement.append(iframe);
    return {iframe, ready};
  }

  async function analyze(kind, source) {
    if (!backend?.iframe.isConnected) backend = connect();
    const port = await backend.ready;
    const bitmap = await createImageBitmap(source);
    const id = ++request;
    try {
      return await new Promise((resolve,reject) => {
        const timer = setTimeout(() => reject(Error("Vision timeout")), 6000);
        pending.set(id, ({value,error}) => {
          clearTimeout(timer);
          if (error) reject(Error(error));
          else resolve(value);
        });
        port.postMessage({id,kind,bitmap}, [bitmap]);
      });
    } finally { pending.delete(id); bitmap.close(); }
  }

  function surface(w,h) {
    const canvas=document.createElement("canvas");
    canvas.width=w;
    canvas.height=h;
    return canvas.getContext("2d",{willReadFrequently:true});
  }

  function snapshot(video,width) {
    const ctx=surface(width,Math.max(1,Math.round(width*(video.videoHeight||video.height)/(video.videoWidth||video.width))));
    ctx.drawImage(video,0,0,width,ctx.canvas.height);
    return ctx.canvas;
  }

  // When no empty-room photo exists, approximate occluded areas from the
  // nearest visible wall on each side. Only paint inside the expanded mask.
  function estimateRoom(photo,alpha,w,h) {
    const ctx=surface(w,h);
    ctx.drawImage(photo,0,0,w,h);
    const pixels=ctx.getImageData(0,0,w,h);
    const data=pixels.data;
    for(let y=0;y<h;y++) {
      let left=y*w, right=left+w-1;
      while(left<=right && !alpha[left]) left++;
      if(left>right) continue;
      while(!alpha[right]) right--;
      const a=left>y*w ? left-1 : right+1;
      const b=right<(y+1)*w-1 ? right+1 : a;
      for(let i=left;i<=right;i++) {
        const t=(i-left+1)/(right-left+2);
        for(let c=0;c<3;c++) data[4*i+c]=a>right && a===(y+1)*w ?
          (y ? data[4*(i-w)+c] : 160) : data[4*a+c]*(1-t)+data[4*b+c]*t;
      }
    }
    ctx.putImageData(pixels,0,0);
    return ctx.canvas;
  }

  function makeEffect(session,photo,mask,out) {
    const {width:w,height:h,data}=mask;
    const layer=surface(w,h), matte=surface(w,h);
    const image=matte.createImageData(w,h);
    const alpha=new Uint8ClampedArray(w*h);
    const timing=new Float32Array(w*h);
    layer.drawImage(photo,0,0,w,h);
    const rgb=layer.getImageData(0,0,w,h).data;
    const dust=[];
    let min=w,max=0,count=0;
    for(let i=0;i<data.length;i++) if(data[i]>.48) {
      min=Math.min(min,i%w);
      max=Math.max(max,i%w);
      count++;
    }
    if(count<w*h*.008) throw Error("No person detected. Face the camera and retry.");
    for(let i=0;i<data.length;i++) {
      const x=i%w,y=Math.floor(i/w);
      let confidence=data[i];
      for(let dy=-3;dy<=3;dy+=3) for(let dx=-3;dx<=3;dx+=3) {
        if(x+dx>=0 && x+dx<w && y+dy>=0 && y+dy<h)
          confidence=Math.max(confidence,data[i+dy*w+dx]);
      }
      alpha[i]=(confidence-.08)*1800;
      if(!alpha[i]) continue;
      const start=Math.max(0,Math.min(.64,.52*(max-x)/(max-min+1)+.055*Math.sin(y*.16)+Math.random()*.12));
      timing[i]=start;
      if(data[i]<.4 || Math.random()>settings.intensity*60/count) continue;
      const shade=.45+Math.random()*.65;
      dust.push({x,y,start,size:.35+Math.random()**3*1.8,
        dx:w*(.06+.42*Math.random()),dy:h*(Math.random()-.63)*.65,
        color:"rgb("+[0,1,2].map(c=>Math.round(rgb[4*i+c]*shade)).join(",")+")"});
    }
    const room=out ? session.room || estimateRoom(photo,alpha,w,h) : session.background;
    const ctx=session.ctx, W=ctx.canvas.width,H=ctx.canvas.height;
    const background=surface(W,H);
    if(!out) background.drawImage(room,0,0,W,H);
    else {
      background.drawImage(photo,0,0,W,H);
      for(let i=0;i<alpha.length;i++) image.data[4*i+3]=alpha[i];
      matte.putImageData(image,0,0);
      const patch=surface(W,H);
      patch.drawImage(room,0,0,W,H);
      patch.globalCompositeOperation="destination-in";
      patch.drawImage(matte.canvas,0,0,W,H);
      background.drawImage(patch.canvas,0,0);
    }
    // Reveal the clean plate through a noisy moving edge, then let fragments
    // drift out along the same path in reverse when materializing.
    const cut=surface(W,H);
    return {background:background.canvas,draw(progress) {
      const t=out ? progress : 1-progress;
      ctx.drawImage(background.canvas,0,0);
      for(let i=0;i<alpha.length;i++)
        image.data[4*i+3]=alpha[i]*Math.max(0,Math.min(1,(timing[i]+.09-t)/.09));
      matte.putImageData(image,0,0);
      cut.globalCompositeOperation="source-over";
      cut.drawImage(photo,0,0,W,H);
      cut.globalCompositeOperation="destination-in";
      cut.drawImage(matte.canvas,0,0,W,H);
      ctx.drawImage(cut.canvas,0,0);
      ctx.save();
      ctx.scale(W/w,H/h);
      for(const p of dust) {
        const f=(t-p.start)/.36;
        if(f<=0 || f>=1) continue;
        ctx.globalAlpha=Math.min(1,8*f)*(1-f*f);
        ctx.fillStyle=p.color;
        ctx.fillRect(p.x+p.dx*f**1.45,p.y+p.dy*f+Math.sin(f*8+p.x)*f*5,p.size,p.size*.79);
      }
      ctx.restore();
    }};
  }


  const sessions=new Set();
  let note="",until=0;
  function report(message,duration=3000) {
    note=message;
    until=performance.now()+duration;
    return message;
  }

  document.addEventListener("snapaway-camera",event=>{
    const root=event.target.shadowRoot;
    const source=root?.querySelector("video"), canvas=root?.querySelector("canvas");
    const track=source?.srcObject?.getVideoTracks()[0];
    if(!track || !canvas?.captureStream) return;
    const video=document.createElement("video");
    video.muted=true;
    video.playsInline=true;
    video.srcObject=source.srcObject;
    const info=track.getSettings();
    const ratio=Math.min(1,1280/(info.width||640));
    canvas.width=Math.round((info.width||640)*ratio);
    canvas.height=Math.round((info.height||480)*ratio);
    const ctx=canvas.getContext("2d",{alpha:false});
    const s={video,track,ctx,hidden:false,busy:false};
    sessions.add(s);
    event.preventDefault();
    setTimeout(()=>{if(sessions.has(s)) video.play().catch(error=>console.warn("[SnapAway] Camera playback",error));},0);
    const timer=setInterval(()=>{
      if(video.readyState<2 || !track.enabled) return;
      if(s.animation) {
        const t=Math.min(1,(performance.now()-s.start)/1600);
        s.animation.draw(t);
        if(t>=1) {
          s.hidden=!s.hidden;
          s.background=s.animation.background;
          s.animation=null;
          s.busy=false;
        }
      } else ctx.drawImage(s.hidden?s.background:video,0,0,canvas.width,canvas.height);
    },33);
    source.addEventListener("snapaway-stop",()=>{
      video.srcObject=null;
      clearInterval(timer);
      clearTimeout(s.capture);
      sessions.delete(s);
    },{once:true});
  },true);

  function active() {
    return [...sessions].filter(s=>s.track.enabled && s.video.readyState>=2);
  }
  function capture(s) {
    if(s.busy || s.hidden) return "Reappear before capturing the room";
    clearTimeout(s.capture);
    s.deadline=performance.now()+5000;
    s.capture=setTimeout(()=>{
      s.deadline=0;
      if(!s.track.enabled || s.video.readyState<2) return report("Camera unavailable");
      s.room=snapshot(s.video,s.ctx.canvas.width);
      report("Room saved. Return to your seat.",5000);
    },5000);
    return "Step out of view for 5 seconds";
  }
  async function toggle(s,out) {
    if(s.busy || s.deadline) return "Please wait";
    if(s.hidden===out) return out?"Already hidden":"Already visible";
    s.busy=true;
    try {
      const photo=snapshot(s.video,s.ctx.canvas.width);
      const mask=await analyze("mask",snapshot(photo,320));
      s.animation=makeEffect(s,photo,mask,out);
      s.start=performance.now();
      return out?"Dissolving on camera":"Reappearing on camera";
    } catch(error) {
      s.busy=false;
      console.warn("[SnapAway]",error);
      if(!out) {
        s.hidden=false;
        return report("Live camera restored without animation");
      }
      return report(error.message.startsWith("No person")?error.message:"Segmentation unavailable. Camera still live.");
    }
  }

  function gesture(s,hands,now) {
    if(s.busy || s.deadline || now<cooldown) { s.pinch=null; return; }
    const aspect=s.video.videoWidth/s.video.videoHeight;
    for(const hand of hands) {
      const gap=(a,b)=>Math.hypot((hand[a].x-hand[b].x)*aspect,hand[a].y-hand[b].y);
      const palm=Math.max(gap(0,9),gap(5,17));
      if(palm<.045) continue;
      const near=s.pinch && Math.hypot(hand[0].x-s.pinch.x,hand[0].y-s.pinch.y)<.23;
      if(near && now-s.pinch.time<1400 && gap(4,s.pinch.finger)/palm>.56) {
        s.pinch=null;
        cooldown=now+2200;
        run("DISAPPEAR",!s.hidden);
        return;
      }
      const finger=gap(4,8)<gap(4,12)?8:12;
      if(gap(4,finger)/palm<.34 && gap(0,4)>palm*.65 && (!s.pinch || near))
        s.pinch={finger,x:hand[0].x,y:hand[0].y,time:now};
    }
    if(s.pinch && now-s.pinch.time>1400) s.pinch=null;
    tracking=s.pinch?"Pinch detected · release now":hands.length?"Hand detected":"Show your hand";
  }

  let retry=0;
  async function loop() {
    if(!chrome.runtime?.id) return;
    const s=active().at(-1);
    const scan=s && settings.gesture && !s.busy && performance.now()>retry;
    if(scan) {
      try {
        const hands=await analyze("hands",snapshot(s.video,448));
        if(settings.gesture && sessions.has(s)) gesture(s,hands,performance.now());
      } catch(error) {
        tracking="Gesture unavailable";
        console.warn("[SnapAway]",error);
        retry=performance.now()+10000;
        if(!pending.size) backend?.iframe.remove();
      }
    }
    setTimeout(loop,scan?20:180);
  }
  async function run(action,out=action==="DISAPPEAR") {
    const cameras=active(), s=cameras.at(-1);
    if(!s) return "Enable camera or refresh the meeting tab";
    if(action==="STATUS") {
      if(s.deadline) return "Step away · "+Math.ceil((s.deadline-performance.now())/1000)+"s";
      if(performance.now()<until) return note;
      return (s.hidden?"Hidden":s.room?"Room saved":"Live")+" · "+(settings.gesture?tracking:"Manual");
    }
    if(action==="CAPTURE") return cameras.map(capture).at(-1);
    beep();
    return (await Promise.all(cameras.map(cam=>toggle(cam,out)))).at(-1);
  }

  chrome.runtime.onMessage.addListener((msg,sender,reply)=>{
    if(msg?.type!=="SNAPAWAY") return;
    if(msg.action==="SETTINGS") {
      for(const key of Object.keys(settings)) if(key in msg) settings[key]=msg[key];
      reply({message:"Settings updated"});
      return;
    }
    if(!sessions.size) return;
    run(msg.action).then(message=>reply({message}));
    return true;
  });
  chrome.storage.sync.get({...settings,gesture:true},saved=>{
    Object.assign(settings,saved);
    loop();
  });
  function beep() {
    if(!settings.sound) return;
    try {
      const AC=window.AudioContext||window.webkitAudioContext, ac=new AC();
      const o=ac.createOscillator(),g=ac.createGain();o.type="sine";o.frequency.setValueAtTime(880,ac.currentTime);o.frequency.exponentialRampToValueAtTime(180,ac.currentTime+.22);
      g.gain.setValueAtTime(.045,ac.currentTime);g.gain.exponentialRampToValueAtTime(.001,ac.currentTime+.24);
      o.connect(g);g.connect(ac.destination);o.onended=()=>ac.close();o.start();o.stop(ac.currentTime+.25);
    } catch(e){}
  }

})();






