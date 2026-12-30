
export const activeBottomTabs = '.workspace-bottom-tabs > .block-row:not([hidden])';
export const requireAnimationControl = `(selector) => {
  const control = document.querySelector(selector);
  if (!control) throw Error('COMPARE_ANIMATION_CONTROL_MISSING ' + selector);
  return control;
}`;

export const focusCompareSide = `(side) => {
  const viewport = document.getElementById(side + '-viewport');
  document.activeElement?.blur();
  let nativeFocusIn = false;
  const observeFocus = event => { if (event.target === viewport) nativeFocusIn = true; };
  document.addEventListener('focusin', observeFocus, true);
  try {
    viewport.focus({ preventScroll: true });
  } finally {
    document.removeEventListener('focusin', observeFocus, true);
  }
  // Headless CDP can update activeElement without delivering focusin.
  if (!nativeFocusIn && document.activeElement === viewport) {
    viewport.dispatchEvent(new window.FocusEvent('focusin', { bubbles: true, composed: true }));
  }
  const picked = window.rigReviewEditor.pickedSide();
  if (document.activeElement !== viewport || picked !== side) {
    throw Error('COMPARE_EDIT_SIDE_MISMATCH ' + JSON.stringify({
      requested: side, picked, focus: document.activeElement?.id, documentFocused: document.hasFocus(), nativeFocusIn,
    }));
  }
}`;
