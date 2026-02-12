/**
 * Knob - Rotary volume knob with click (power toggle) vs drag (volume) detection
 *
 * Uses Pointer Events API for unified mouse + touch handling.
 * setPointerCapture() ensures all move/up events route to the knob element,
 * which is more reliable on mobile than document-level touch listeners.
 */
window.Knob = (function () {
  'use strict';

  var DRAG_THRESHOLD = 5;     // pixels before it's considered a drag
  var CLICK_TIME_LIMIT = 300; // ms - click must be faster than this
  var MIN_ANGLE = -135;
  var MAX_ANGLE = 135;

  var knobEl = null;
  var knobAreaEl = null;
  var _onVolumeChange = null;
  var _onPowerToggle = null;

  var currentAngle = 0; // degrees: -135 = mute, 0 = mid, 135 = max

  var dragState = {
    active: false,
    isDragging: false,
    pointerId: null,
    startX: 0,
    startY: 0,
    startTime: 0,
    startAngle: 0,
    startKnobAngle: 0,
    knobCenter: { x: 0, y: 0 }
  };

  function init(onVolumeChange, onPowerToggle) {
    if (knobEl) return; // Already initialized

    knobEl = document.getElementById('knob');
    knobAreaEl = document.getElementById('knob-area');
    _onVolumeChange = onVolumeChange;
    _onPowerToggle = onPowerToggle;

    // Pointer Events: unified mouse + touch + pen
    knobEl.addEventListener('pointerdown', onPointerDown);
    knobEl.addEventListener('pointermove', onPointerMove);
    knobEl.addEventListener('pointerup', onPointerUp);
    knobEl.addEventListener('pointercancel', onPointerUp);

    // Fallback: prevent default touch behavior on the knob
    knobEl.addEventListener('touchstart', function (e) { e.preventDefault(); }, { passive: false });
  }

  function setAngle(angle) {
    currentAngle = Math.max(MIN_ANGLE, Math.min(MAX_ANGLE, angle));
    updateKnobVisual();
  }

  function getAngle() {
    return currentAngle;
  }

  function getVolume() {
    return (currentAngle - MIN_ANGLE) / (MAX_ANGLE - MIN_ANGLE);
  }

  function getKnobCenter() {
    var rect = knobEl.getBoundingClientRect();
    return {
      x: rect.left + rect.width / 2,
      y: rect.top + rect.height / 2
    };
  }

  function getAngleFromPointer(pos, center) {
    var dx = pos.x - center.x;
    var dy = pos.y - center.y;
    // atan2(dx, -dy) gives angle from 12 o'clock, clockwise positive
    var angle = Math.atan2(dx, -dy) * (180 / Math.PI);
    return angle;
  }

  function onPointerDown(event) {
    event.preventDefault();

    // Capture all future pointer events to this element, even if the
    // finger/cursor moves outside its bounds. This is the key to reliable
    // mobile drag — no document-level listeners needed.
    knobEl.setPointerCapture(event.pointerId);

    var pos = { x: event.clientX, y: event.clientY };

    dragState.active = true;
    dragState.isDragging = false;
    dragState.pointerId = event.pointerId;
    dragState.startX = pos.x;
    dragState.startY = pos.y;
    dragState.startTime = Date.now();
    dragState.knobCenter = getKnobCenter();
    dragState.startAngle = getAngleFromPointer(pos, dragState.knobCenter);
    dragState.startKnobAngle = currentAngle;
  }

  function onPointerMove(event) {
    if (!dragState.active || event.pointerId !== dragState.pointerId) return;
    event.preventDefault();

    var pos = { x: event.clientX, y: event.clientY };
    var dist = Math.hypot(pos.x - dragState.startX, pos.y - dragState.startY);

    if (dist > DRAG_THRESHOLD) {
      dragState.isDragging = true;
    }

    if (dragState.isDragging) {
      var pointerAngle = getAngleFromPointer(pos, dragState.knobCenter);
      var deltaAngle = pointerAngle - dragState.startAngle;

      // Handle wraparound
      if (deltaAngle > 180) deltaAngle -= 360;
      if (deltaAngle < -180) deltaAngle += 360;

      var newAngle = dragState.startKnobAngle + deltaAngle;
      newAngle = Math.max(MIN_ANGLE, Math.min(MAX_ANGLE, newAngle));

      currentAngle = newAngle;
      dragState.startAngle = pointerAngle;
      dragState.startKnobAngle = newAngle;

      updateKnobVisual();

      var volume = getVolume();
      if (_onVolumeChange) _onVolumeChange(volume, currentAngle);
    }
  }

  function onPointerUp(event) {
    if (!dragState.active || event.pointerId !== dragState.pointerId) return;

    var elapsed = Date.now() - dragState.startTime;

    if (!dragState.isDragging && elapsed < CLICK_TIME_LIMIT) {
      // It was a click -> power toggle
      if (_onPowerToggle) _onPowerToggle();
    }

    dragState.active = false;
    dragState.isDragging = false;
    dragState.pointerId = null;
  }

  function updateKnobVisual() {
    knobEl.style.setProperty('--knob-rotation', currentAngle + 'deg');
  }

  return {
    init: init,
    setAngle: setAngle,
    getAngle: getAngle,
    getVolume: getVolume
  };
})();
