import { createPartsViewportProvider, type PartsViewportHost } from '../../web/parts-viewport-provider.ts';
import { createViewportController, createViewportState } from '../../web/viewport-controller.ts';

export function createPartsViewport(host: PartsViewportHost) {
  const state = createViewportState();
  state.cameraSync = false;
  return createViewportController(createPartsViewportProvider(host, state), state);
}
