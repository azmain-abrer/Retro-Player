/**
 * RetroAudio - Deezer API, HTML5 Audio playback, and Web Audio API sound effects
 *
 * All audio (music + SFX) is routed through the Web Audio API:
 *   audioEl → MediaElementSource → GainNode → destination
 *
 * This gives us:
 *  - Real volume control on mobile (audioEl.volume is ignored on iOS)
 *  - Click sounds that play even when the iOS ringer is off, because the
 *    <audio> element's session forces the "playback" audio category
 *  - A shared destination for music and SFX
 */
window.RetroAudio = (function () {
  'use strict';

  let audioEl = null;
  let audioCtx = null;
  let mediaSource = null;   // MediaElementAudioSourceNode
  let masterGain = null;    // GainNode for volume control
  let _onTimeUpdate = null;
  let _onEnded = null;
  let rafId = null;

  /**
   * Lazily create the AudioContext and wire up the audio graph.
   * Must be called from a user gesture the first time (for autoplay policy).
   */
  function ensureAudioGraph() {
    if (audioCtx) {
      if (audioCtx.state === 'suspended') audioCtx.resume();
      return;
    }

    audioCtx = new (window.AudioContext || window.webkitAudioContext)();

    // Wire: audioEl → mediaSource → masterGain → destination
    mediaSource = audioCtx.createMediaElementSource(audioEl);
    masterGain = audioCtx.createGain();
    masterGain.gain.value = 0.5; // default 50%
    mediaSource.connect(masterGain);
    masterGain.connect(audioCtx.destination);

    // iOS: play a silent clip through the audio element to force the audio
    // session into "playback" category (bypasses the hardware ringer switch).
    // Without this, Web Audio SFX are muted when the ringer is off and
    // no music has played yet.
    audioEl.src = 'data:audio/wav;base64,UklGRiQAAABXQVZFZm10IBAAAAABAAEAQB8AAIA+AAACABAAZGF0YQAAAAA=';
    audioEl.play().catch(function () {});
  }

  function init(onTimeUpdate, onEnded) {
    if (audioEl) return; // Already initialized

    audioEl = new Audio();
    audioEl.preload = 'auto';
    // On iOS, audioEl.volume is read-only / ignored. We set it to 1.0
    // and let the Web Audio GainNode handle actual volume.
    audioEl.volume = 1.0;
    audioEl.crossOrigin = 'anonymous'; // Required for createMediaElementSource with CORS audio
    _onTimeUpdate = onTimeUpdate;
    _onEnded = onEnded;

    audioEl.addEventListener('ended', function () {
      cancelAnimationFrame(rafId);
      if (_onEnded) _onEnded();
    });

    audioEl.addEventListener('play', function () {
      startScrubberLoop();
    });

    audioEl.addEventListener('pause', function () {
      cancelAnimationFrame(rafId);
    });

    // Prevent unhandled errors from destabilizing the page
    audioEl.addEventListener('error', function () {
      cancelAnimationFrame(rafId);
    });
  }

  function startScrubberLoop() {
    function update() {
      if (audioEl && !audioEl.paused && _onTimeUpdate) {
        _onTimeUpdate(audioEl.currentTime, audioEl.duration || 30);
      }
      if (audioEl && !audioEl.paused) {
        rafId = requestAnimationFrame(update);
      }
    }
    cancelAnimationFrame(rafId);
    rafId = requestAnimationFrame(update);
  }

  // ---- JSONP for Deezer API ----
  function jsonp(url) {
    return new Promise(function (resolve, reject) {
      var callbackName = 'deezerCb_' + Date.now() + '_' + Math.floor(Math.random() * 10000);
      var script = document.createElement('script');

      var timeout = setTimeout(function () {
        cleanup();
        reject(new Error('JSONP timeout'));
      }, 10000);

      function cleanup() {
        clearTimeout(timeout);
        delete window[callbackName];
        if (script.parentNode) script.parentNode.removeChild(script);
      }

      window[callbackName] = function (data) {
        cleanup();
        resolve(data);
      };

      script.onerror = function () {
        cleanup();
        reject(new Error('JSONP request failed'));
      };

      script.src = url + '&output=jsonp&callback=' + callbackName;
      document.head.appendChild(script);
    });
  }

  async function fetchTrackPreviews(tracks) {
    for (var i = 0; i < tracks.length; i++) {
      var track = tracks[i];
      try {
        var data = await jsonp(
          'https://api.deezer.com/search?q=' + encodeURIComponent(track.query) + '&limit=5'
        );
        if (data && data.data && data.data.length > 0) {
          // Find the best match with a preview URL
          for (var j = 0; j < data.data.length; j++) {
            if (data.data[j].preview) {
              track.previewUrl = data.data[j].preview;
              track.durationSeconds = 30; // Deezer previews are 30s
              break;
            }
          }
          if (!track.previewUrl) {
            // No preview URL available for this track
          }
        }
      } catch (err) {
        // Silently continue if a preview fetch fails
      }
    }
  }

  // ---- Playback ----
  var _playingPromise = null;

  function playTrack(previewUrl, volume) {
    if (!audioEl) return;
    ensureAudioGraph();

    // Always stop cleanly before starting a new track
    audioEl.pause();
    cancelAnimationFrame(rafId);

    audioEl.src = previewUrl;
    audioEl.muted = false;
    masterGain.gain.value = volume;
    _playingPromise = audioEl.play();
    if (_playingPromise) {
      _playingPromise.catch(function () {
        // Playback failed silently (e.g. autoplay policy)
      }).finally(function () {
        _playingPromise = null;
      });
    }
  }

  /**
   * Load and start a track muted. Call this within a user gesture so the
   * browser allows playback. Audio plays silently until unmuteTrack() is called.
   * The scrubber loop is NOT started — the caller controls when to begin updates.
   */
  function playTrackMuted(previewUrl) {
    if (!audioEl) return;
    ensureAudioGraph();

    audioEl.pause();
    cancelAnimationFrame(rafId);

    audioEl.src = previewUrl;
    audioEl.muted = true;
    audioEl.currentTime = 0;
    masterGain.gain.value = 0;
    _playingPromise = audioEl.play();
    if (_playingPromise) {
      _playingPromise.catch(function () {
        // Playback failed silently
      }).finally(function () {
        _playingPromise = null;
      });
    }
  }

  /**
   * Unmute a track that was started with playTrackMuted(), reset to the
   * beginning, and restore volume. The scrubber loop restarts automatically
   * because the audio element is already playing (the 'play' event already
   * fired). We manually kick the loop here since the track was muted.
   */
  function unmuteTrack(volume) {
    if (!audioEl) return;
    audioEl.muted = false;
    audioEl.currentTime = 0;
    if (masterGain) masterGain.gain.value = volume;
    startScrubberLoop();
  }

  function stopPlayback() {
    if (!audioEl) return;
    cancelAnimationFrame(rafId);
    audioEl.pause();
    audioEl.currentTime = 0;
    audioEl.muted = false;
    // Use a silent data URI to cleanly reset the audio element without
    // triggering error events (empty string would fire an error)
    audioEl.src = 'data:audio/wav;base64,UklGRiQAAABXQVZFZm10IBAAAAABAAEAQB8AAIA+AAACABAAZGF0YQAAAAA=';
  }

  function setVolume(vol) {
    vol = Math.max(0, Math.min(1, vol));
    if (masterGain) {
      masterGain.gain.value = vol;
    }
  }

  function getCurrentTime() {
    return audioEl ? audioEl.currentTime : 0;
  }

  function getDuration() {
    return audioEl && audioEl.duration && isFinite(audioEl.duration) ? audioEl.duration : 30;
  }

  // ---- Web Audio API Sound Effects ----

  /**
   * Skip button click - short, snappy mechanical click
   */
  function playSkipClick() {
    ensureAudioGraph();
    _playSkipClickNow();
  }

  function _playSkipClickNow() {
    var ctx = audioCtx;
    var now = ctx.currentTime;

    // White noise burst (20ms)
    var bufferSize = Math.floor(ctx.sampleRate * 0.02);
    var buffer = ctx.createBuffer(1, bufferSize, ctx.sampleRate);
    var data = buffer.getChannelData(0);
    for (var i = 0; i < bufferSize; i++) {
      data[i] = (Math.random() * 2 - 1) * 0.6;
    }

    var noise = ctx.createBufferSource();
    noise.buffer = buffer;

    // Bandpass filter to shape the click
    var filter = ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.value = 3000;
    filter.Q.value = 1.2;

    // Envelope
    var gain = ctx.createGain();
    gain.gain.setValueAtTime(1.0, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.05);

    noise.connect(filter);
    filter.connect(gain);
    gain.connect(ctx.destination);
    noise.start(now);
    noise.stop(now + 0.04);

    // Disconnect nodes after sound finishes to prevent memory leak
    noise.onended = function () {
      noise.disconnect();
      filter.disconnect();
      gain.disconnect();
    };
  }

  /**
   * Power button click - deeper, more resonant mechanical click/thump
   */
  function playPowerClick() {
    ensureAudioGraph();
    _playPowerClickNow();
  }

  function _playPowerClickNow() {
    var ctx = audioCtx;
    var now = ctx.currentTime;

    // Low-frequency oscillator "thump"
    var osc = ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(150, now);
    osc.frequency.exponentialRampToValueAtTime(40, now + 0.08);

    var oscGain = ctx.createGain();
    oscGain.gain.setValueAtTime(0.7, now);
    oscGain.gain.exponentialRampToValueAtTime(0.001, now + 0.1);

    // Noise layer for texture
    var bufferSize = Math.floor(ctx.sampleRate * 0.04);
    var buffer = ctx.createBuffer(1, bufferSize, ctx.sampleRate);
    var data = buffer.getChannelData(0);
    for (var i = 0; i < bufferSize; i++) {
      data[i] = (Math.random() * 2 - 1) * 0.15;
    }

    var noise = ctx.createBufferSource();
    noise.buffer = buffer;

    var filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value = 2000;

    var noiseGain = ctx.createGain();
    noiseGain.gain.setValueAtTime(0.5, now);
    noiseGain.gain.exponentialRampToValueAtTime(0.001, now + 0.06);

    osc.connect(oscGain);
    oscGain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + 0.12);

    noise.connect(filter);
    filter.connect(noiseGain);
    noiseGain.connect(ctx.destination);
    noise.start(now);
    noise.stop(now + 0.06);

    // Disconnect nodes after sounds finish to prevent memory leak
    osc.onended = function () {
      osc.disconnect();
      oscGain.disconnect();
    };
    noise.onended = function () {
      noise.disconnect();
      filter.disconnect();
      noiseGain.disconnect();
    };
  }

  return {
    init: init,
    fetchTrackPreviews: fetchTrackPreviews,
    playTrack: playTrack,
    playTrackMuted: playTrackMuted,
    unmuteTrack: unmuteTrack,
    stopPlayback: stopPlayback,
    setVolume: setVolume,
    getCurrentTime: getCurrentTime,
    getDuration: getDuration,
    playSkipClick: playSkipClick,
    playPowerClick: playPowerClick
  };
})();
