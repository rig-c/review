import {suiteControllerSource} from './helpers/suite-controller-source.ts';
import {registerStage1Preview} from './stage1-corrections-live-model.ts';

// Resolve the real stage draft once for both the combined controller slice and the standalone binding.
registerStage1Preview(suiteControllerSource());
