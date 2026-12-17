# SnapAway 0.3

Reload this unpacked extension at chrome://extensions and refresh the meeting before joining. Grant camera access normally. The script runs on meet.google.com, zoom.us and its subdomains, teams.microsoft.com, teams.live.com and local HTTP test pages. Disable meeting background effects for the closest match.

## Camera effect

1. Keep the camera fixed. Click Capture empty room in 5s, leave the frame, then return after Room saved appears. Capture before joining if possible. The room image stays in memory for that camera session. Repeat if you move or reopen the camera.
2. Click Disappear or show your hand and briefly touch your thumb to your index or middle finger. Separate the fingers visibly. Repeat after the animation to return. This is a visual gesture. There is no microphone detection.
3. The camera stays on to track your hand. While hidden the room is a still image. Without a room capture SnapAway estimates covered pixels from the sides, which can smear detail. The mask can include multiple people or miss small objects.

## Compatibility

camera.js wraps new camera requests and returns a canvas video track while keeping audio unchanged. content.js renders up to 1280 pixels wide at a target of 30 fps. vision.html and vision.js run the packaged MediaPipe Tasks Vision 0.10.14 models. Settings use Chrome sync storage.

The effect reaches viewers when the site sends that track. A site that bypasses the hook, reopens the camera or applies additional processing can show a different result. A tab in the background may update slowly. Use the meeting camera-off control for privacy. This is a visual effect, not a privacy filter.

Test with a second participant before relying on this for a presentation. Check the console for [SnapAway] messages if detection fails.
