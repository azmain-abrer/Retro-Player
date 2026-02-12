/**
 * App - Main orchestrator, state management, event wiring
 */
window.App = (function () {
  'use strict';

  var state = {
    power: false, // Start off, wait for user interaction
    currentTrack: 0,
    volume: 0.5,
    isPlaying: false,
    tracks: [
      {
        title: 'CONGRATULATIONS',
        artist: 'POST MALONE',
        cover: 'assets/images/cover-congratulations.png',
        query: 'Post Malone Congratulations',
        previewUrl: null,
        durationSeconds: 30
      },
      {
        title: "I'M GONNA BE",
        artist: 'POST MALONE',
        cover: 'assets/images/cover-im-gonna-be.png',
        query: "Post Malone I'm Gonna Be",
        previewUrl: null,
        durationSeconds: 30
      },
      {
        title: 'LEMON TREE',
        artist: 'POST MALONE',
        cover: 'assets/images/cover-lemon-tree.png',
        query: 'Post Malone Lemon Tree',
        previewUrl: null,
        durationSeconds: 30
      }
    ]
  };

  var lastTouchTime = 0;
  var _initialized = false;

  function init() {
    if (_initialized) return;
    _initialized = true;

    // Initialize modules
    RetroAudio.init(onTimeUpdate, onTrackEnded);
    Player.init();
    Knob.init(onVolumeChange, onPowerToggle);

    // Set initial UI state
    Player.setPowerState(false);
    Player.updateDisplay(state.tracks[0]);
    Player.resetScrubber();
    Knob.setAngle(0); // 50% volume = 12 o'clock

    // Wire skip buttons
    var btnFwd = document.getElementById('btn-forward');
    var btnBwd = document.getElementById('btn-backward');

    btnFwd.addEventListener('mousedown', onSkipBtnDown);
    btnFwd.addEventListener('touchstart', onSkipTouchStart, { passive: false });
    btnFwd.addEventListener('mouseup', onSkipBtnUp);
    btnFwd.addEventListener('mouseleave', onSkipBtnUp);
    btnFwd.addEventListener('touchend', function (e) { onSkipTouchEnd(e, skipForward); });
    btnFwd.addEventListener('click', function (e) { onSkipClick(e, skipForward); });

    btnBwd.addEventListener('mousedown', onSkipBtnDown);
    btnBwd.addEventListener('touchstart', onSkipTouchStart, { passive: false });
    btnBwd.addEventListener('mouseup', onSkipBtnUp);
    btnBwd.addEventListener('mouseleave', onSkipBtnUp);
    btnBwd.addEventListener('touchend', function (e) { onSkipTouchEnd(e, skipBackward); });
    btnBwd.addEventListener('click', function (e) { onSkipClick(e, skipBackward); });

    // Handle responsive scaling
    handleResize();
    window.addEventListener('resize', handleResize);

    // Fetch track previews from Deezer
    RetroAudio.fetchTrackPreviews(state.tracks);
  }

  // ---- Button press visual feedback + sound ----
  var MIN_PRESS_MS = 120;
  var _pressTimestamps = {};

  function onSkipBtnDown(e) {
    var btn = e.currentTarget;
    btn.classList.add('is-pressed');
    _pressTimestamps[btn.id] = Date.now();
    RetroAudio.playSkipClick();
  }

  function releaseBtn(btn, callback) {
    var elapsed = Date.now() - (_pressTimestamps[btn.id] || 0);
    var remaining = Math.max(0, MIN_PRESS_MS - elapsed);
    setTimeout(function () {
      btn.classList.remove('is-pressed');
      if (callback) callback();
    }, remaining);
  }

  function onSkipTouchStart(e) {
    e.preventDefault();
    lastTouchTime = Date.now();
    onSkipBtnDown(e);
  }

  function onSkipClick(e, action) {
    // Ignore synthetic click from touch (fires ~300ms after touchstart)
    if (Date.now() - lastTouchTime < 500) return;
    action();
  }

  function onSkipTouchEnd(e, action) {
    releaseBtn(e.currentTarget, action);
  }

  function onSkipBtnUp(e) {
    releaseBtn(e.currentTarget);
  }

  // ---- Volume Change (from knob drag) ----
  function onVolumeChange(volume, angle) {
    state.volume = volume;
    RetroAudio.setVolume(volume);
    Player.updateArcFill(volume);
  }

  var _playDelayTimer = null;

  // ---- Power Toggle (from knob click) ----
  function onPowerToggle() {
    RetroAudio.playPowerClick();

    if (state.power) {
      // Turn OFF
      state.power = false;
      state.isPlaying = false;
      _scrubberLocked = false;
      clearTimeout(_playDelayTimer);
      RetroAudio.stopPlayback();
      Player.setPowerState(false);
    } else {
      // Turn ON
      state.power = true;
      state.currentTrack = 0;
      Player.setPowerState(true);
      Player.updateDisplay(state.tracks[0]);
      Player.resetScrubber();
      Player.updateArcFill(state.volume);

      // Start playing first track
      playCurrentTrack();
    }
  }

  var _scrubberLocked = false;

  /**
   * Skip to a track with a transition: stop audio immediately, start the
   * new track muted (to keep the browser's autoplay gesture alive), run the
   * visual transition, then unmute + restart scrubber when transition ends.
   */
  function skipToTrack(direction) {
    clearTimeout(_playDelayTimer);
    _scrubberLocked = true;

    var track = state.tracks[state.currentTrack];

    // Start the new track muted inside the user gesture so Chrome allows it
    if (track.previewUrl) {
      RetroAudio.playTrackMuted(track.previewUrl);
      state.isPlaying = true;
    } else {
      RetroAudio.stopPlayback();
      state.isPlaying = false;
    }

    Player.updateDisplay(track, direction, {
      onSlideStart: function () {
        if (state.isPlaying) {
          RetroAudio.unmuteTrack(state.volume);
        }
      },
      onComplete: function () {
        _scrubberLocked = false;
      }
    });
  }

  // ---- Skip Forward ----
  function skipForward() {
    if (!state.power) return;

    state.currentTrack = (state.currentTrack + 1) % state.tracks.length;
    skipToTrack('left');
  }

  // ---- Skip Backward ----
  function skipBackward() {
    if (!state.power) return;

    state.currentTrack = (state.currentTrack - 1 + state.tracks.length) % state.tracks.length;
    skipToTrack('right');
  }

  // ---- Play Current Track (used for power-on and direct playback) ----
  function playCurrentTrack() {
    var track = state.tracks[state.currentTrack];
    if (track.previewUrl) {
      RetroAudio.playTrack(track.previewUrl, state.volume);
      state.isPlaying = true;
    } else {
      RetroAudio.stopPlayback();
      state.isPlaying = false;
    }
  }

  // ---- Scrubber Update (called via requestAnimationFrame from audio.js) ----
  function onTimeUpdate(currentTime, duration) {
    if (_scrubberLocked) return;
    Player.updateScrubber(currentTime, duration);
  }

  // ---- Track Ended ----
  function onTrackEnded() {
    if (!state.isPlaying) return;
    // Auto-advance to next track
    clearTimeout(_playDelayTimer);
    _scrubberLocked = true;
    state.currentTrack = (state.currentTrack + 1) % state.tracks.length;

    var track = state.tracks[state.currentTrack];

    // The 'ended' event is a trusted media event, so play() is allowed here
    if (track.previewUrl) {
      RetroAudio.playTrackMuted(track.previewUrl);
      state.isPlaying = true;
    } else {
      RetroAudio.stopPlayback();
      state.isPlaying = false;
    }

    Player.updateDisplay(track, 'left', {
      onSlideStart: function () {
        if (state.isPlaying) {
          RetroAudio.unmuteTrack(state.volume);
        }
      },
      onComplete: function () {
        _scrubberLocked = false;
      }
    });
  }

  // ---- Responsive Scaling ----
  function handleResize() {
    var playerEl = document.querySelector('.player');
    var viewportW = window.innerWidth;
    var viewportH = window.innerHeight;
    var padding = 24;

    var availW = viewportW - padding * 2;
    var availH = viewportH - padding * 2;

    var scaleW = availW / 852;
    var scaleH = availH / 1188;
    var scale = Math.min(scaleW, scaleH, 1); // Don't scale above 1

    playerEl.style.transform = 'scale(' + scale + ')';
  }

  // ---- Start ----
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }

  return {
    skipForward: skipForward,
    skipBackward: skipBackward,
    togglePower: onPowerToggle,
    getState: function () { return state; }
  };
})();
