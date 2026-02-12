/**
 * Player - DOM updates for display, scrubber, arc fill, and power state
 */
window.Player = (function () {
  'use strict';

  var els = {};
  var arcFillPath = null;
  var arcTotalLength = 0;

  // Slide transition state
  var isAnimating = false;
  var activeSlot = 'a'; // which cover img is currently showing: 'a' or 'b'
  var animationCleanup = null; // function to cancel current animation

  function init() {
    if (els.player) return; // Already initialized

    els.player = document.getElementById('player');
    els.coverA = document.getElementById('display-cover-a');
    els.coverB = document.getElementById('display-cover-b');
    els.overlay = document.getElementById('display-overlay');
    els.displayOff = document.getElementById('display-off');
    els.title = document.getElementById('display-title');
    els.artist = document.getElementById('display-artist');
    els.scrubberCurrent = document.getElementById('scrubber-current');
    els.scrubberRemaining = document.getElementById('scrubber-remaining');
    els.scrubberFill = document.getElementById('scrubber-fill');
    els.scrubberHead = document.getElementById('scrubber-head');
    els.arcFill = document.getElementById('arc-fill');
    els.knobIndicator = document.getElementById('knob-indicator');

    // Get the arc fill path for stroke-dashoffset animation
    arcFillPath = els.arcFill.querySelector('path');

    // We'll use clip-path approach for the arc fill instead of stroke-dashoffset
    // since the arc is a filled shape, not a stroked path
    updateArcFill(0.5); // Start at 50%
  }

  /**
   * Get the currently active and inactive cover elements
   */
  function getCovers() {
    if (activeSlot === 'a') {
      return { current: els.coverA, next: els.coverB };
    }
    return { current: els.coverB, next: els.coverA };
  }

  /**
   * Helper: listen for animationend, with a safety timeout fallback
   */
  function onAnimationEnd(el, callback, timeoutMs) {
    var done = false;
    function finish() {
      if (done) return;
      done = true;
      el.removeEventListener('animationend', finish);
      clearTimeout(timer);
      callback();
    }
    el.addEventListener('animationend', finish);
    var timer = setTimeout(finish, timeoutMs || 500);
    return function cancel() {
      done = true;
      el.removeEventListener('animationend', finish);
      clearTimeout(timer);
    };
  }

  /**
   * Cancel any in-progress animation and reset to clean state
   */
  function cancelAnimation() {
    var wasMidTransition = !!animationCleanup;

    if (animationCleanup) {
      animationCleanup();
      animationCleanup = null;
    }
    isAnimating = false;

    // Remove all animation classes
    var classes = ['slide-out-left', 'slide-out-right', 'slide-in-left', 'slide-in-right'];
    classes.forEach(function (cls) {
      els.coverA.classList.remove(cls);
      els.coverB.classList.remove(cls);
    });

    // If cancelled mid-transition, snap the incoming cover onto the current slot
    // so the user sees the most recent track, not a stale image
    if (wasMidTransition) {
      var covers = getCovers();
      // The incoming (next) element has the latest src — copy it to current
      if (covers.next.src && covers.next.src !== covers.current.src) {
        covers.current.src = covers.next.src;
      }
    }

    // Ensure active cover is visible, inactive is hidden
    var covers = getCovers();
    covers.current.style.opacity = '1';
    covers.current.style.transform = '';
    covers.next.style.opacity = '0';
    covers.next.style.transform = '';

    // Ensure overlay is visible
    els.overlay.classList.remove('is-fading');
  }

  /**
   * Update display with slide transition.
   * @param {Object} track - Track data (title, artist, cover)
   * @param {string} direction - 'left' (forward/auto-advance) or 'right' (backward), or null for instant
   * @param {Object} [callbacks] - { onSlideStart, onComplete }
   *   onSlideStart: called when the slide begins (after overlay fades out)
   *   onComplete:   called after the slide finishes and overlay fades back in
   */
  function updateDisplay(track, direction, callbacks) {
    var onSlideStart = callbacks && callbacks.onSlideStart;
    var onComplete = callbacks && callbacks.onComplete;

    // No direction = instant update (e.g., power on)
    if (!direction) {
      cancelAnimation();
      var covers = getCovers();
      covers.current.src = track.cover;
      els.title.textContent = track.title;
      els.artist.textContent = track.artist;
      if (onComplete) onComplete();
      return;
    }

    // Cancel any in-progress animation
    cancelAnimation();
    isAnimating = true;

    var covers = getCovers();
    var outgoing = covers.current;
    var incoming = covers.next;

    // Preload the new cover on the incoming element
    incoming.src = track.cover;

    // Determine animation classes
    // 'left' = forward: outgoing slides left, incoming slides in from right
    // 'right' = backward: outgoing slides right, incoming slides in from left
    var outClass = direction === 'left' ? 'slide-out-left' : 'slide-out-right';
    var inClass = direction === 'left' ? 'slide-in-left' : 'slide-in-right';

    // Phase 1: Fade out overlay (scrubber + text)
    els.overlay.classList.add('is-fading');

    var cleanupFns = [];

    var fadeOutTimer = setTimeout(function () {
      // Update text and reset scrubber while overlay is hidden (between phases)
      els.title.textContent = track.title;
      els.artist.textContent = track.artist;
      resetScrubber();

      // Phase 2: Slide covers
      // Show the incoming cover
      incoming.style.opacity = '1';

      outgoing.classList.add(outClass);
      incoming.classList.add(inClass);

      if (onSlideStart) onSlideStart();

      var cancelAnim = onAnimationEnd(incoming, function () {
        // Phase 3: Animation complete — clean up
        // Remove animation classes
        outgoing.classList.remove(outClass);
        incoming.classList.remove(inClass);

        // Hide the old cover, reset transforms
        outgoing.style.opacity = '0';
        outgoing.style.transform = '';
        incoming.style.transform = '';

        // Swap active slot
        activeSlot = activeSlot === 'a' ? 'b' : 'a';

        // Phase 3: Fade overlay back in
        els.overlay.classList.remove('is-fading');

        isAnimating = false;
        animationCleanup = null;

        if (onComplete) onComplete();
      }, 450);

      cleanupFns.push(cancelAnim);
    }, 200); // Wait for overlay fade out (matches CSS 0.2s transition)

    // Store cleanup function so cancelAnimation can abort everything
    animationCleanup = function () {
      clearTimeout(fadeOutTimer);
      cleanupFns.forEach(function (fn) { fn(); });
    };
  }

  function updateScrubber(currentTime, duration) {
    if (!isFinite(duration) || duration <= 0) duration = 30;
    var progress = Math.min(currentTime / duration, 1);
    var remaining = Math.max(duration - currentTime, 0);

    els.scrubberCurrent.textContent = formatTime(currentTime);
    els.scrubberRemaining.textContent = '-' + formatTime(remaining);
    els.scrubberFill.style.width = (progress * 100) + '%';

    // Position the head along the track
    els.scrubberHead.style.left = (progress * 100) + '%';
  }

  function resetScrubber() {
    els.scrubberCurrent.textContent = '0:00';
    els.scrubberRemaining.textContent = '-0:30';
    els.scrubberFill.style.width = '0%';
    els.scrubberHead.style.left = '0%';
  }

  function formatTime(seconds) {
    if (!isFinite(seconds) || seconds < 0) seconds = 0;
    var mins = Math.floor(seconds / 60);
    var secs = Math.floor(seconds % 60);
    return mins + ':' + (secs < 10 ? '0' : '') + secs;
  }

  /**
   * Update the orange arc fill based on volume (0 to 1).
   *
   * The arc SVG viewBox is 300 x 238.168. The arc traces a circular path with
   * center at (150, ~150) in SVG coords. The arc spans 270 degrees from
   * 225deg (7 o'clock) clockwise to 315deg (5 o'clock via 12 o'clock).
   *
   * We use a CSS clip-path polygon with percentage coordinates. Since the SVG
   * viewBox is 300 wide x 238.168 tall, we convert SVG coords to percentages:
   *   px% = svgX / 300 * 100
   *   py% = svgY / 238.168 * 100
   */
  function updateArcFill(volume) {
    if (volume <= 0.001) {
      els.arcFill.style.clipPath = 'polygon(0% 0%, 0% 0%, 0% 0%)';
      return;
    }

    if (volume >= 0.999) {
      els.arcFill.style.clipPath = 'none';
      return;
    }

    // Arc center in SVG coordinates
    var svgW = 300;
    var svgH = 238.168;
    // The arc's circle center. Based on the SVG path, the arc radius is ~144
    // and the arc spans from bottom-left to bottom-right via the top.
    // Looking at the path: at angle 0 (top), the outer edge is at y=0, inner at y=12.
    // The center of the arc circle is approximately at (150, 150) in a 300x300 space,
    // but our viewBox cuts off at y=238.168. Let's use (150, 150) as the radial center.
    var cx = 150;
    var cy = 150;
    var r = 160; // Radius for clip polygon (larger than arc to fully cover it)

    // Start angle: 225 degrees (7 o'clock position in standard compass notation)
    // In math coords: 225 degrees from north/12-o'clock clockwise
    // = 225 - 90 = 135 degrees in standard trig (counter-clockwise from east)
    // But we'll use our own: angle from 12 o'clock, clockwise positive
    var startAngle = 225;
    var endAngle = startAngle + 270 * volume;

    // Build polygon points
    var points = [];

    // Center point
    var cxP = (cx / svgW * 100);
    var cyP = (cy / svgH * 100);
    points.push(cxP + '% ' + cyP + '%');

    // Arc points from start to end
    var step = 3;
    for (var a = startAngle; a <= endAngle + 0.1; a += step) {
      var angle = Math.min(a, endAngle);
      // Convert compass angle (0=north, CW) to standard trig angle
      var rad = (angle - 90) * Math.PI / 180;
      var sx = cx + r * Math.cos(rad);
      var sy = cy + r * Math.sin(rad);
      // Clamp to valid percentage range
      var pxP = Math.max(-10, Math.min(110, sx / svgW * 100));
      var pyP = Math.max(-10, Math.min(110, sy / svgH * 100));
      points.push(pxP + '% ' + pyP + '%');
      if (angle >= endAngle) break;
    }

    els.arcFill.style.clipPath = 'polygon(' + points.join(', ') + ')';
  }

  function setPowerState(isOn) {
    if (isOn) {
      els.player.classList.remove('is-off');
    } else {
      els.player.classList.add('is-off');
    }
  }

  return {
    init: init,
    updateDisplay: updateDisplay,
    updateScrubber: updateScrubber,
    resetScrubber: resetScrubber,
    updateArcFill: updateArcFill,
    setPowerState: setPowerState
  };
})();
