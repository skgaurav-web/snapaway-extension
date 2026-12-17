import { FilesetResolver, HandLandmarker, ImageSegmenter } from "./vendor/vision_bundle.mjs";

let files, hands, selfie;
async function analyze(kind, bitmap) {
  files ??= await FilesetResolver.forVisionTasks(chrome.runtime.getURL("vendor/wasm"));
  if (kind === "hands") {
    hands ??= await HandLandmarker.createFromOptions(files, {
      baseOptions: { modelAssetPath: "vendor/hand.task" }, runningMode: "VIDEO", numHands: 2, minHandDetectionConfidence: 0.42, minHandPresenceConfidence: 0.42, minTrackingConfidence: 0.4
    });
    return hands.detectForVideo(bitmap, performance.now()).landmarks;
  }
  selfie ??= await ImageSegmenter.createFromOptions(files, {
    baseOptions: { modelAssetPath: "vendor/selfie.tflite" }, outputConfidenceMasks: true
  });
  const result = selfie.segment(bitmap);
  try {
    const mask = result.confidenceMasks[0];
    return { width: mask.width, height: mask.height, data: mask.getAsFloat32Array().slice() };
  } finally { result.close(); }
}

// Only accept frames over the private channel established by the parent.
window.addEventListener("message", event => {
  if (event.source !== parent || event.data !== "snapaway-init" || !event.ports[0]) return;
  const port = event.ports[0];
  port.onmessage = async ({data: {id, kind, bitmap}}) => {
    try {
      const value = await analyze(kind, bitmap);
      port.postMessage({id, value});
    } catch (error) {
      port.postMessage({id, error: String(error)});
    } finally { bitmap.close(); }
  };
  port.postMessage({ready:true});
}, {once:true});

