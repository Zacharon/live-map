// Reads and applies camera poses on whichever view is live: the Cesium globe
// when getGlobe() returns a handle, otherwise the Leaflet map. Also saves and
// restores the view around cockpit and director sessions.

const RAD = Math.PI / 180;

export function zoomFromAltitude(alt) {
  return Math.max(1, Math.min(18, Math.log2(4e7 / Math.max(50, alt))));
}

export function altitudeFromZoom(zoom) {
  return 4e7 / 2 ** zoom;
}

export function createCameraHost({getGlobe, map}) {
  const globe = () => {
    const handle = getGlobe?.();
    return handle?.ok && handle.viewer && !handle.viewer.isDestroyed?.() ? handle : null;
  };

  function readPose() {
    const g = globe();
    if (g) {
      const camera = g.viewer.camera;
      const carto = camera.positionCartographic;
      return {lat: carto.latitude / RAD, lon: carto.longitude / RAD, alt: Math.max(50, carto.height), heading: camera.heading / RAD, pitch: Math.max(-90, Math.min(0, camera.pitch / RAD)), roll: 0};
    }
    if (map) {
      const c = map.getCenter();
      return {lat: c.lat, lon: ((c.lng + 540) % 360) - 180, alt: altitudeFromZoom(map.getZoom()), heading: 0, pitch: -90, roll: 0};
    }
    return null;
  }

  function applyPose(pose) {
    const g = globe();
    if (g) {
      const {Cesium, viewer} = g;
      viewer.camera.setView({
        destination: Cesium.Cartesian3.fromDegrees(pose.lon, pose.lat, pose.alt),
        orientation: {heading: pose.heading * RAD, pitch: pose.pitch * RAD, roll: (pose.roll || 0) * RAD},
      });
      viewer.scene.requestRender();
      return 'globe';
    }
    if (map) {
      map.setView([pose.lat, pose.lon], zoomFromAltitude(pose.alt), {animate: false});
      return 'map';
    }
    return null;
  }

  function saveView() {
    const g = globe();
    if (g) {
      const camera = g.viewer.camera;
      return {kind: 'globe', position: camera.positionWC.clone(), heading: camera.heading, pitch: camera.pitch, roll: camera.roll};
    }
    if (map) return {kind: 'map', center: map.getCenter(), zoom: map.getZoom()};
    return null;
  }

  function restoreView(saved) {
    if (!saved) return false;
    const g = globe();
    if (saved.kind === 'globe' && g) {
      const {Cesium, viewer} = g;
      viewer.camera.lookAtTransform(Cesium.Matrix4.IDENTITY);
      viewer.camera.setView({destination: saved.position, orientation: {heading: saved.heading, pitch: saved.pitch, roll: saved.roll}});
      viewer.scene.requestRender();
      return true;
    }
    if (saved.kind === 'map' && map) {
      map.setView(saved.center, saved.zoom, {animate: false});
      return true;
    }
    return false;
  }

  /** Chase view on a target. Heading null keeps the camera north-up. */
  function chase({latitude, longitude, altitude, heading}, {range = 1500, pitch = -20} = {}) {
    const g = globe();
    if (g) {
      const {Cesium, viewer} = g;
      const center = Cesium.Cartesian3.fromDegrees(longitude, latitude, Math.max(0, altitude ?? 0));
      viewer.camera.lookAt(center, new Cesium.HeadingPitchRange((heading ?? 0) * RAD, pitch * RAD, range));
      viewer.scene.requestRender();
      return 'globe';
    }
    if (map) {
      map.setView([latitude, longitude], Math.max(map.getZoom(), 9), {animate: false});
      return 'map';
    }
    return null;
  }

  function release() {
    const g = globe();
    if (g) g.viewer.camera.lookAtTransform(g.Cesium.Matrix4.IDENTITY);
  }

  return {readPose, applyPose, saveView, restoreView, chase, release, hasGlobe: () => Boolean(globe())};
}
