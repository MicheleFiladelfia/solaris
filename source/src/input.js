// ============================================================================
// input.js — installs all input listeners. Composition only.
// ============================================================================

/** Install every input listener. Call once during boot. */
function initInput() {
  initTouchPad();
  bindHudButtons();
  bindSearch();
  bindListKeyboardNavigation('pkl', 'pks');
  bindListKeyboardNavigation('evl', null);
  bindDateInput();
  bindHashChange();
  bindGlobalKeyboard();
  bindPointerLook();
  bindMenu();
}
