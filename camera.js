(() => {
  const devices = navigator.mediaDevices;
  if (!devices?.getUserMedia) return;
  const acquire = devices.getUserMedia.bind(devices);

  devices.getUserMedia = async function(constraints) {
    const stream = await acquire(constraints);
    const raw = stream.getVideoTracks()[0];
    if (!raw || raw.getSettings().displaySurface) return stream;

    // Hand the isolated content script DOM references synchronously. Never put
    // the camera video in the page's visible document or send frames to a URL.
    const holder = document.createElement("div");
    const root = holder.attachShadow({mode:"open"});
    const video = document.createElement("video");
    video.muted = true;
    video.playsInline = true;
    video.srcObject = new MediaStream([raw]);
    const canvas = document.createElement("canvas");
    root.append(video, canvas);
    document.documentElement.append(holder);
    const accepted = !holder.dispatchEvent(new Event("snapaway-camera",{cancelable:true,bubbles:true}));
    holder.remove();
    if (!accepted) return stream;

    const output = canvas.captureStream(30).getVideoTracks()[0];
    const copies = new Set();
    function close() {
      clearInterval(watch);
      for (const track of copies) MediaStreamTrack.prototype.stop.call(track);
      copies.clear();
      raw.stop();
      video.dispatchEvent(new Event("snapaway-stop"));
      video.srcObject = null;
    }
    function sync() {
      for (const track of copies) if (track.readyState === "ended") copies.delete(track);
      if (!copies.size || raw.readyState === "ended") return close();
      raw.enabled = [...copies].some(track => track.enabled);
    }
    function wrap(track) {
      copies.add(track);
      const settings = track.getSettings.bind(track);
      track.getSettings = () => ({...raw.getSettings(), ...settings(), deviceId:raw.getSettings().deviceId});
      track.getCapabilities = () => raw.getCapabilities();
      track.getConstraints = () => raw.getConstraints();
      track.applyConstraints = options => raw.applyConstraints(options);
      track.stop = () => { MediaStreamTrack.prototype.stop.call(track); sync(); };
      track.clone = () => wrap(MediaStreamTrack.prototype.clone.call(track));
      return track;
    }
    const watch = setInterval(sync,250);
    raw.addEventListener("ended",close,{once:true});
    stream.removeTrack(raw);
    stream.addTrack(wrap(output));
    // MediaStream.clone() normally bypasses a track instance's clone method.
    // Count stream copies too so closing a preview keeps the sender alive.
    function followClones(current) {
      current.clone = () => followClones(new MediaStream(current.getTracks().map(t=>t.clone())));
      return current;
    }
    return followClones(stream);
  };
})();

