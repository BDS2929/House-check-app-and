/*
 * The flood map on Google Maps: the Environment Agency's flood risk layers (rivers and the sea,
 * surface water) drawn over a Google map, with the house and a 50 m ring, so you can see how
 * close the mapped flood areas are. Uses the Google Maps key from Settings.
 */
(function (root) {
  'use strict';

  var loading = null, authFailed = false, current = null, code = null;

  /* Google Maps reports key problems only in the console, as "...MapError" codes. */
  var HELP = {
    ApiNotActivatedMapError: 'Maps JavaScript API is not turned on for this key\'s project. Turn it on in Google Cloud.',
    ApiTargetBlockedMapError: 'The key\'s API restrictions leave out Maps JavaScript API. Edit the key and tick it.',
    RefererNotAllowedMapError: 'The key\'s website restriction does not match the app. Add https://appassets.androidplatform.net/* to it.',
    BillingNotEnabledMapError: 'Billing is not turned on for this key\'s project.',
    InvalidKeyMapError: 'Google says the key is not valid. Copy it again from the Credentials page.',
    ExpiredKeyMapError: 'The key has expired. Create a new one on the Credentials page.'
  };
  function problem(text) {
    if (current) current.innerHTML = '<div style="padding:18px">' + text + '</div>';
  }
  ['error', 'warn'].forEach(function (k) {
    var orig = console[k];
    console[k] = function () {
      try {
        var t = Array.prototype.map.call(arguments, function (a) { return a && a.message ? a.message : String(a); }).join(' ');
        var c = (t.match(/([A-Za-z]+MapError)/) || [])[1];
        if (c && c !== code) { code = c; problem('The flood map could not be shown. ' + (HELP[c] || 'Google Maps reported a problem with the key.') + ' (Google error: ' + c + ')'); }
      } catch (e) { /* ignore */ }
      return orig.apply(console, arguments);
    };
  });

  /** Loads the Google Maps script once. */
  function loadMaps(key) {
    if (root.google && root.google.maps && root.google.maps.Map) return Promise.resolve();
    if (loading) return loading;
    loading = new Promise(function (resolve, reject) {
      root.gm_authFailure = function () {
        authFailed = true;
        var msg = 'Google did not accept the Maps key. Check it in Settings, that Maps JavaScript API is turned on for it, and that any website restriction includes https://appassets.androidplatform.net/*';
        setTimeout(function () { if (!code) problem(msg); }, 400);
        reject(new Error(msg));
      };
      root.__gmReady = function () { resolve(); };
      var sc = document.createElement('script');
      sc.src = 'https://maps.googleapis.com/maps/api/js?key=' + encodeURIComponent(key) + '&callback=__gmReady&v=weekly&loading=async';
      sc.async = true;
      sc.onerror = function () { loading = null; reject(new Error('Google Maps could not be loaded. Check the internet connection.')); };
      document.head.appendChild(sc);
      setTimeout(function () { reject(new Error('Google Maps took too long to load.')); }, 20000);
    });
    return loading;
  }

  /** A small red dot that stays the same size at every zoom. */
  function houseDot(map, pos) {
    var g = root.google.maps;
    function Dot() { this.setMap(map); }
    Dot.prototype = new g.OverlayView();
    Dot.prototype.onAdd = function () {
      this.div = document.createElement('div');
      this.div.style.cssText = 'position:absolute;width:14px;height:14px;margin:-7px 0 0 -7px;border-radius:50%;background:#E0313B;border:3px solid #fff;box-shadow:0 1px 4px rgba(0,0,0,.5)';
      this.getPanes().overlayMouseTarget.appendChild(this.div);
    };
    Dot.prototype.draw = function () {
      var pt = this.getProjection().fromLatLngToDivPixel(new g.LatLng(pos.lat, pos.lng));
      if (pt && this.div) { this.div.style.left = pt.x + 'px'; this.div.style.top = pt.y + 'px'; }
    };
    Dot.prototype.onRemove = function () { if (this.div) this.div.remove(); };
    return new Dot();
  }

  function layer(src) {
    var g = root.google.maps;
    return new g.ImageMapType({
      name: src.name, tileSize: new g.Size(256, 256), opacity: 0.7, maxZoom: 20,
      getTileUrl: function (c, z) {
        var n = Math.pow(2, z), x = ((c.x % n) + n) % n;
        return Checks.wmsBox(src, Checks.tileBox(x, c.y, z), 256, 256);
      }
    });
  }

  /**
   * Shows the map in el. which: 'rivers', 'surface' or 'both'. Returns {show(which)} to switch layers.
   */
  function show(el, key, lat, lng, which, sources) {
    current = el;
    var src = sources || Checks.EA;
    return loadMaps(key).then(function () {
      var g = root.google.maps;
      var map = new g.Map(el, {
        center: { lat: lat, lng: lng }, zoom: 17, mapTypeId: 'hybrid', tilt: 0,
        gestureHandling: 'cooperative', streetViewControl: false, rotateControl: false, fullscreenControl: true,
        mapTypeControl: true, mapTypeControlOptions: { mapTypeIds: ['roadmap', 'hybrid'] }
      });
      var layers = { rivers: layer(src.rivers), surface: layer(src.surface) };
      new g.Circle({ map: map, center: { lat: lat, lng: lng }, radius: 50, strokeColor: '#FFFFFF', strokeOpacity: 0.95, strokeWeight: 2, fillOpacity: 0, clickable: false });
      new g.Circle({ map: map, center: { lat: lat, lng: lng }, radius: 150, strokeColor: '#FACC15', strokeOpacity: 0.8, strokeWeight: 1.5, fillOpacity: 0, clickable: false });
      houseDot(map, { lat: lat, lng: lng });
      function set(w) {
        map.overlayMapTypes.clear();
        if (w === 'rivers' || w === 'both') map.overlayMapTypes.push(layers.rivers);
        if (w === 'surface' || w === 'both') map.overlayMapTypes.push(layers.surface);
      }
      set(which || 'both');
      return { show: set, map: map, layers: layers };
    });
  }

  root.FloodMap = { show: show, loadMaps: loadMaps, failed: function () { return authFailed; } };
})(window);
